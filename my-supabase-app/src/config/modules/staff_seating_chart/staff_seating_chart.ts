import { showCardSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { confirmModal, showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import { supabase } from "../../../supabase.ts";
import { requireStaff, logoutStaff, protectBackForwardCache, type StaffContext } from "../shared/staffSession.ts";
import {
  fetchOtherReservationsByCustomerIds,
  formatOtherReservationsNoticeText,
  getOtherReservationsFor,
  renderOtherReservationsModalSection,
  type OtherReservationItem,
} from "../shared/customerOtherReservations.ts";

type TableRow = {
  table_id: number;
  table_number: string;
  capacity: number;
  seating_area: string;
  description?: string | null;
  is_active: boolean;
};
type Reservation = {
  reservation_id: number;
  customer_id: number;
  reservation_date: string;
  reservation_time: string;
  time_block: string;
  status: "pending" | "approved" | "done" | "rejected" | "cancelled" | "no_show";
  guest_count: number;
  available_table_id: number | null;
  seated_at: string | null;
  confirmation_code: string | null;
  customeraccountdb: { first_name: string; last_name: string; phone: string | null; email: string | null } | null;
};
type View = {
  table: TableRow;
  status: "available" | "reserved" | "occupied" | "closed";
  reservation: Reservation | null;
};

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const block = $("#timeBlockFilter") as HTMLSelectElement;
const dateFilter = $("#seatingDateFilter") as HTMLInputElement;
const timeFilter = $("#reservationTimeFilter") as HTMLSelectElement;
const overlay = $("#modal-overlay");

const NO_SHOW_GRACE_MINUTES = 15;

let staff: StaffContext | null = null;
let tables: TableRow[] = [];
let reservations: Reservation[] = [];
let otherReservationsMap = new Map<number, OtherReservationItem[]>();
let selected: View | null = null;
let refreshInFlight: Promise<void> | null = null;
let refreshAgain = false;
let realtimeRefreshTimer: number | undefined;
let graceRefreshTimer: number | undefined;
let channel: ReturnType<typeof supabase.channel> | null = null;
let preorderLoadSequence = 0;
let selectedDateClosed = false;
let selectedDateClosedReason = "";
let seatingActionInFlight = false;

function today(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
}
function area(value: string): "alfresco" | "dine_inside" {
  return value.toLowerCase().replace(/[\s-]+/g, "_") === "alfresco" ? "alfresco" : "dine_inside";
}
function minutes(time: string): number {
  const [hours, mins] = time.slice(0, 5).split(":").map(Number);
  return hours * 60 + mins;
}
function currentManilaMinutes(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}
function selectCurrentMealPeriod(): void {
  if (dateFilter.value === today()) {
    block.value = currentManilaMinutes() >= 17 * 60 ? "dinner" : "lunch";
  }
}
function formatTime(time: string): string {
  const [hours, mins] = time.slice(0, 5).split(":").map(Number);
  return new Date(2000, 0, 1, hours, mins).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
}
function formatRange(time: string): string {
  const end = new Date(`2000-01-01T${time.slice(0, 8)}`);
  end.setMinutes(end.getMinutes() + 90);
  return `${formatTime(time)} – ${formatTime(end.toTimeString().slice(0, 8))}`;
}
function selectedMoment(): number {
  const selected = new Date(`${dateFilter.value}T${timeFilter.value || "12:00"}:00+08:00`).getTime();
  // FORKFUL: On today's chart, a newly seated party is occupied immediately,
  // even when the viewing time dropdown is behind the current clock.
  return dateFilter.value === today() ? Math.max(selected, Date.now()) : selected;
}
function reservationStartTimestamp(reservation: Reservation): number {
  return new Date(`${reservation.reservation_date}T${reservation.reservation_time.slice(0, 8)}+08:00`).getTime();
}
function isNoShowEligible(reservation: Reservation, now = Date.now()): boolean {
  if (reservation.status !== "approved" || reservation.seated_at !== null) return false;
  if (reservation.reservation_date !== today()) return false;
  return now >= reservationStartTimestamp(reservation) + NO_SHOW_GRACE_MINUTES * 60_000;
}
function minutesPastGrace(reservation: Reservation, now = Date.now()): number {
  const graceEndsAt = reservationStartTimestamp(reservation) + NO_SHOW_GRACE_MINUTES * 60_000;
  return Math.max(0, Math.floor((now - graceEndsAt) / 60_000));
}
function noShowEligibleReservations(): Reservation[] {
  return reservations.filter((reservation) => isNoShowEligible(reservation))
    .sort((a, b) => reservationStartTimestamp(a) - reservationStartTimestamp(b));
}
function isSeatedByMoment(reservation: Reservation, moment: number): boolean {
  return reservation.seated_at !== null && new Date(reservation.seated_at).getTime() <= moment;
}
function populateTimes(): void {
  const first = block.value === "lunch" ? 12 * 60 : 17 * 60;
  // This is a viewing control, not a booking-start control. Include the entire
  // service period so staff can view tables after the latest possible start.
  const last = block.value === "lunch" ? 17 * 60 : 23 * 60;
  timeFilter.innerHTML = "";
  for (let value = first; value <= last; value += 30) {
    const time = `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
    const option = document.createElement("option");
    option.value = time;
    option.textContent = formatTime(time);
    timeFilter.appendChild(option);
  }
  let selected = first;
  if (dateFilter.value === today()) {
    const current = Math.floor(currentManilaMinutes() / 30) * 30;
    selected = Math.min(last, Math.max(first, current));
  }
  timeFilter.value = `${String(Math.floor(selected / 60)).padStart(2, "0")}:${String(selected % 60).padStart(2, "0")}`;
}

let currentViews: View[] = [];
function views(): View[] {
  if (selectedDateClosed) return tables.map((table): View => ({ table, reservation: null, status: "closed" }));
  const selectedMinutes = minutes(timeFilter.value || (block.value === "lunch" ? "12:00" : "17:00"));
  const moment = selectedMoment();
  return tables.map((table) => {
    const reservation = reservations
      .filter((row) => row.available_table_id === table.table_id && row.status !== "done")
      .filter((row) => {
        const start = minutes(row.reservation_time);
        const insideScheduledWindow = start <= selectedMinutes && selectedMinutes < start + 90;
        // Once guests are physically seated, show the table as occupied from
        // the actual seated_at timestamp until staff finishes dining.
        return insideScheduledWindow || isSeatedByMoment(row, moment);
      })
      .sort((a, b) => a.reservation_time.localeCompare(b.reservation_time))[0] ?? null;
    return {
      table,
      reservation,
      status: reservation && isSeatedByMoment(reservation, moment) ? "occupied" : reservation ? "reserved" : "available",
    };
  });
}

async function refreshNow(): Promise<void> {
  const insideGrid = document.getElementById("dine-inside-grid");
  const alfrescoGrid = document.getElementById("alfresco-grid");
  if (insideGrid) showCardSkeleton(insideGrid, 3);
  if (alfrescoGrid) showCardSkeleton(alfrescoGrid, 3);
  const minimumDate = today();
  dateFilter.min = minimumDate;
  if (dateFilter.value && dateFilter.value < minimumDate) {
    dateFilter.value = minimumDate;
    showResultModal("Past dates are not allowed. Showing today's seating chart.", "warning", "Past dates are read-only");
  }
  const date = dateFilter.value || minimumDate;
  const selectedTime = timeFilter.value || (block.value === "lunch" ? "12:00" : "17:00");
  setLoadedText($("#seating-date"), `Seating for ${new Date(`${date}T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", dateStyle: "full" })} · ${formatTime(selectedTime)}`);
  try {
    const [tableResult, reservationResult, closedResult] = await Promise.all([
      supabase.from("available_tables")
        .select("table_id,table_number,capacity,seating_area,description,is_active")
        .eq("is_active", true).order("table_number"),
      supabase.from("tablereservationdb")
        .select("reservation_id,customer_id,reservation_date,time_block,status,guest_count,available_table_id,seated_at,reservation_time,confirmation_code,customeraccountdb(first_name,last_name,phone,email)")
        .eq("reservation_date", date)
        .in("status", ["pending", "approved"])
        .not("available_table_id", "is", null)
        .order("reservation_time", { ascending: true }),
      supabase.from("closed_dates").select("closed_date,reason").eq("closed_date", date).maybeSingle(),
    ]);
    if (tableResult.error) throw tableResult.error;
    if (reservationResult.error) throw reservationResult.error;
    if (closedResult.error) throw closedResult.error;
    tables = (tableResult.data ?? []) as TableRow[];
    reservations = (reservationResult.data ?? []) as unknown as Reservation[];
    otherReservationsMap = await fetchOtherReservationsByCustomerIds(reservations.map((row) => row.customer_id));
    selectedDateClosed = Boolean(closedResult.data);
    selectedDateClosedReason = closedResult.data?.reason ?? "";
    const closedBanner = document.querySelector<HTMLElement>("#restaurantClosedBanner");
    const closedReason = document.querySelector<HTMLElement>("#restaurantClosedReason");
    if (closedBanner) closedBanner.hidden = !selectedDateClosed;
    if (closedReason) closedReason.textContent = selectedDateClosedReason;
    currentViews = views();
    finishSkeleton(insideGrid);
    finishSkeleton(alfrescoGrid);
    draw();
    drawNoShowAlerts();
    const reserved = currentViews.filter((view) => view.status === "reserved" || view.status === "occupied").length;
    const occupied = currentViews.filter((view) => view.status === "occupied").length;
    $("#seatingNotice").textContent = selectedDateClosed
      ? `${tables.length} active tables · all tables are closed for this date`
      : `${tables.length} active tables · ${reserved} reserved at ${formatTime(selectedTime)} · ${occupied} occupied`;
  } catch (error) {
    finishSkeleton(insideGrid);
    finishSkeleton(alfrescoGrid);
    if (insideGrid) insideGrid.innerHTML = "<p>No table data to display.</p>";
    if (alfrescoGrid) alfrescoGrid.innerHTML = "<p>No table data to display.</p>";
    showResultModal(`Unable to load seating chart: ${error instanceof Error ? error.message : "Unknown error"}`, "error", "Unable to load seating chart");
  }
}

async function refresh(): Promise<void> {
  if (refreshInFlight) {
    refreshAgain = true;
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    do {
      refreshAgain = false;
      await refreshNow();
    } while (refreshAgain);
  })();
  try {
    await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}
function scheduleRealtimeRefresh(): void {
  if (realtimeRefreshTimer !== undefined) window.clearTimeout(realtimeRefreshTimer);
  realtimeRefreshTimer = window.setTimeout(() => {
    realtimeRefreshTimer = undefined;
    void refresh();
  }, 300);
}

function draw(): void {
  const lateByTable = new Map<number, number>();
  for (const reservation of noShowEligibleReservations()) {
    if (reservation.available_table_id === null) continue;
    lateByTable.set(reservation.available_table_id, (lateByTable.get(reservation.available_table_id) ?? 0) + 1);
  }
  for (const [elementId, key] of [["dine-inside-grid", "dine_inside"], ["alfresco-grid", "alfresco"]] as const) {
    const element = document.getElementById(elementId)!;
    const subset = currentViews.filter((view) => area(view.table.seating_area) === key);
    element.innerHTML = subset.length ? subset.map((view) => {
      const lateCount = lateByTable.get(view.table.table_id) ?? 0;
      const lateBadge = !selectedDateClosed && lateCount > 0
        ? `<span class="table-late-badge" aria-label="${lateCount} no-show eligible reservation${lateCount === 1 ? "" : "s"}">LATE${lateCount > 1 ? ` · ${lateCount}` : ""}</span>`
        : "";
      const otherReservations = !selectedDateClosed && view.reservation
        ? getOtherReservationsFor(otherReservationsMap, view.reservation)
        : [];
      const otherNoticeText = otherReservations.length ? formatOtherReservationsNoticeText(otherReservations) : "";
      const otherBadge = otherReservations.length > 0
        ? `<span class="table-other-res-badge" title="${esc(otherNoticeText)}" aria-label="${esc(otherNoticeText)}"><i class="fa-solid fa-layer-group" aria-hidden="true"></i>+${otherReservations.length}</span>`
        : "";
      return `
      <button type="button" class="table-graphics-node" data-table-id="${view.table.table_id}" aria-label="${esc(view.table.table_number)} ${view.status}${lateCount ? ", no-show eligible reservation" : ""}${otherReservations.length ? `, ${esc(otherNoticeText)}` : ""}">
        <div class="chairs-row">${"<span class='chair-dot'></span>".repeat(Math.min(view.table.capacity, 6))}</div>
        <div class="table-top ${view.status}">
          ${otherBadge}
          ${lateBadge}
          <span class="table-label">${esc(view.table.table_number)}</span>
          <span class="table-capacity-tag">${view.table.capacity}-seater</span>
          ${view.status === "closed" ? '<span class="table-status-tag">Closed</span>' : ""}
        </div>
        <div class="chairs-row">${"<span class='chair-dot'></span>".repeat(Math.min(view.table.capacity, 6))}</div>
      </button>`;
    }).join("") : "<p>No tables configured in this seating area.</p>";
    element.querySelectorAll<HTMLButtonElement>("[data-table-id]").forEach((button) => {
      button.addEventListener("click", () => {
        const view = currentViews.find((item) => item.table.table_id === Number(button.dataset.tableId));
        if (view) openModal(view);
      });
    });
  }
}

function drawNoShowAlerts(): void {
  const panel = $("#noShowAlertPanel");
  const list = $("#noShowEligibleList");
  const header = $("#noShowAlertHeading");
  const eligible = selectedDateClosed ? [] : noShowEligibleReservations();
  panel.classList.toggle("hidden", eligible.length === 0);
  header.textContent = eligible.length === 1
    ? "1 reservation is past the 15-minute grace period"
    : `${eligible.length} reservations are past the 15-minute grace period`;
  list.innerHTML = eligible.map((reservation) => {
    const customer = reservation.customeraccountdb
      ? `${reservation.customeraccountdb.first_name} ${reservation.customeraccountdb.last_name}`.trim()
      : "Customer name unavailable";
    const table = tables.find((item) => item.table_id === reservation.available_table_id);
    const tableLabel = table ? `Table ${table.table_number}` : "Table unavailable";
    const lateMinutes = minutesPastGrace(reservation);
    return `<li class="no-show-alert-item">
      <div class="no-show-alert-copy">
        <strong>${esc(customer)}</strong>
        <span>${esc(tableLabel)} · ${esc(formatTime(reservation.reservation_time))} · ${reservation.guest_count} guest${reservation.guest_count === 1 ? "" : "s"}</span>
        <small>Grace period exceeded · ${lateMinutes} minute${lateMinutes === 1 ? "" : "s"} past grace</small>
      </div>
      <button type="button" class="no-show-review-button" data-review-no-show="${reservation.reservation_id}">Review</button>
    </li>`;
  }).join("");
}

function openNoShowReservation(reservationId: number): void {
  const reservation = reservations.find((row) => row.reservation_id === reservationId);
  if (!reservation || !isNoShowEligible(reservation)) return;
  const table = tables.find((row) => row.table_id === reservation.available_table_id);
  if (!table) {
    $("#seatingNotice").textContent = `Reservation #${reservation.reservation_id} is no-show eligible, but its assigned table is not active in the seating chart.`;
    return;
  }
  openModal({ table, status: "reserved", reservation });
}

async function loadReservationPreorder(reservationId: number | null, sequence: number): Promise<void> {
  const section = document.querySelector<HTMLElement>("#modal-preorder-details");
  const items = document.querySelector<HTMLElement>("#modal-preorder-items");
  if (!section || !items) return;
  if (!reservationId) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  items.innerHTML = "<li>Loading pre-order…</li>";
  const { data: order, error } = await supabase.from("reservation_orders")
    .select("reservation_order_id,order_total,reservation_fee,balance_due")
    .eq("reservation_id", reservationId).maybeSingle();
  if (sequence !== preorderLoadSequence || selected?.reservation?.reservation_id !== reservationId) return;
  if (error) {
    section.hidden = true;
    showResultModal(`Unable to load pre-order: ${error.message}`, "error", "Unable to load pre-order");
    return;
  }
  if (!order) {
    section.hidden = true;
    return;
  }
  const { data: orderItems, error: itemError } = await supabase.from("reservation_order_items")
    .select("item_name,quantity,unit_price,line_total")
    .eq("reservation_order_id", order.reservation_order_id)
    .order("reservation_order_item_id", { ascending: true });
  if (sequence !== preorderLoadSequence || selected?.reservation?.reservation_id !== reservationId) return;
  if (itemError) {
    items.innerHTML = "<li>No pre-order items to display.</li>";
    showResultModal(`Unable to load pre-order items: ${itemError.message}`, "error", "Unable to load pre-order items");
  } else {
    items.innerHTML = (orderItems ?? []).length
      ? (orderItems ?? []).map((item) => `<li>${esc(item.item_name)} × ${Number(item.quantity)}</li>`).join("")
      : "<li>No pre-order items.</li>";
  }
  const peso = (value: unknown) => `₱${Number(value ?? 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.querySelector<HTMLElement>("#modal-preorder-total")!.textContent = peso(order.order_total);
  document.querySelector<HTMLElement>("#modal-preorder-fee")!.textContent = peso(order.reservation_fee);
  document.querySelector<HTMLElement>("#modal-preorder-balance")!.textContent = peso(order.balance_due);
}

function openModal(view: View): void {
  selected = view;
  const preorderSequence = ++preorderLoadSequence;
  const reservation = view.reservation;
  const guest = reservation?.customeraccountdb
    ? `${reservation.customeraccountdb.first_name} ${reservation.customeraccountdb.last_name}`
    : "None";
  $("#modal-table-number").textContent = `Table ${view.table.table_number}`;
  const noShowEligible = Boolean(reservation && isNoShowEligible(reservation));
  const statusText = view.status === "closed"
    ? "CLOSED"
    : reservation?.status === "pending"
      ? "RESERVED · PENDING APPROVAL"
      : noShowEligible
        ? "GRACE PERIOD EXCEEDED · NO-SHOW ELIGIBLE"
        : view.status.toUpperCase();
  $("#modal-table-status").textContent = `Status: ${statusText}`;
  $("#modal-table-status").style.color = noShowEligible ? "#b42318" : view.status === "available" ? "#5fc45f" : view.status === "occupied" ? "#e34d4d" : "#8d887f";
  $("#modal-table-capacity").textContent = `${view.table.capacity} Guests`;
  $("#modal-table-guest").textContent = guest;
  $("#modal-customer-phone").textContent = reservation?.customeraccountdb?.phone || "N/A";
  $("#modal-customer-email").textContent = reservation?.customeraccountdb?.email || "N/A";
  $("#modal-confirmation-code").textContent = reservation?.confirmation_code || "N/A";
  $("#modal-reservation-guests").textContent = reservation ? String(reservation.guest_count) : "N/A";
  $("#modal-time-block").textContent = reservation ? (reservation.time_block === "lunch" ? "Lunch" : "Dinner") : "N/A";
  $("#modal-reservation-status").textContent = reservation?.status ? reservation.status.replace(/_/g, " ").toUpperCase() : (view.status === "closed" ? "CLOSED" : "N/A");
  $("#modal-table-source").textContent = reservation ? "Customer Reservation" : "N/A";
  $("#modal-table-time").textContent = reservation
    ? `${reservation.time_block === "lunch" ? "Lunch" : "Dinner"} · ${formatRange(reservation.reservation_time)}`
    : "N/A";
  $("#modal-reservation-date").textContent = reservation?.reservation_date || (view.status === "closed" ? dateFilter.value : "N/A");
  $("#modal-reservation-id").textContent = reservation ? `#${reservation.reservation_id}` : "N/A";
  $("#modal-seated-at").textContent = reservation?.seated_at
    ? new Date(reservation.seated_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })
    : "N/A";
  const graceWarning = $("#modal-grace-warning");
  graceWarning.hidden = !noShowEligible;
  graceWarning.textContent = noShowEligible && reservation
    ? `The customer is ${minutesPastGrace(reservation)} minute(s) past the ${NO_SHOW_GRACE_MINUTES}-minute grace period. Staff may mark this reservation as No-Show.`
    : "";
  const otherSection = document.querySelector<HTMLElement>("#modal-other-reservations");
  if (otherSection) {
    const otherReservations = reservation ? getOtherReservationsFor(otherReservationsMap, reservation) : [];
    if (reservation && otherReservations.length > 0) {
      otherSection.hidden = false;
      otherSection.innerHTML = renderOtherReservationsModalSection(reservation, otherReservations, today());
    } else {
      otherSection.hidden = true;
      otherSection.innerHTML = "";
    }
  }
  const now = Date.now();
  const reservationStart = new Date(`${dateFilter.value}T${reservation?.reservation_time.slice(0, 8) ?? "00:00:00"}+08:00`).getTime();
  const canMarkSeated = Boolean(!selectedDateClosed && reservation && reservation.status === "approved" && !reservation.seated_at
    && dateFilter.value === today() && now >= reservationStart && now < reservationStart + 90 * 60_000);
  const canFinishDining = Boolean(!selectedDateClosed && reservation && reservation.status === "approved" && view.status === "occupied"
    && reservation.seated_at && new Date(reservation.seated_at).getTime() <= now);
  $("#markSeatedButton").style.display = canMarkSeated ? "" : "none";
  $("#finishSeatingButton").style.display = canFinishDining ? "" : "none";
  $("#markNoShowButton").style.display = !selectedDateClosed && noShowEligible ? "" : "none";
  $("#modal-action-notice").textContent = "";
  overlay.classList.remove("hidden");
  void loadReservationPreorder(reservation?.reservation_id ?? null, preorderSequence);
}

async function action(kind: "seat" | "finish" | "no_show"): Promise<void> {
  if (!selected?.reservation) return;
  const reservation = selected.reservation;
  const confirmation = kind === "seat"
    ? "Mark guests as seated?"
    : kind === "finish"
      ? "Finish dining and release the table?"
      : `Mark reservation #${reservation.reservation_id} as No-Show? The table will be released. The payment/downpayment will remain unchanged.`;
  const confirmed = await confirmModal({
    title: kind === "no_show" ? "Mark No Show?" : kind === "seat" ? "Mark guests as seated?" : "Finish dining?",
    message: confirmation,
    confirmText: kind === "no_show" ? "Mark No Show" : kind === "seat" ? "Mark seated" : "Finish dining",
    danger: kind === "no_show",
  });
  if (!confirmed) return;
  if (seatingActionInFlight) return;
  seatingActionInFlight = true;
  const actionButton = $(kind === "seat" ? "#markSeatedButton" : kind === "finish" ? "#finishSeatingButton" : "#markNoShowButton") as HTMLButtonElement;
  setButtonLoading(actionButton, true, kind === "no_show" ? "Recording no-show..." : kind === "seat" ? "Marking seated..." : "Finishing dining...");
  const message = $("#modal-action-notice");
  message.textContent = kind === "no_show" ? "Recording no-show…" : "Updating seating…";
  const rpcName = kind === "seat"
    ? "mark_reservation_seated"
    : kind === "finish"
      ? "finish_reservation_seating"
      : "mark_reservation_no_show";
  try {
    const { data: updatedReservation, error } = await supabase.rpc(rpcName, { p_reservation_id: reservation.reservation_id });
    if (error) throw error;
    const tableId = selected.table.table_id;
    if (kind === "seat") {
      // The RPC persists seated_at in tablereservationdb. Apply its returned row
      // locally first so the table turns occupied without waiting for a refetch.
      const saved = updatedReservation as Reservation | null;
      const index = reservations.findIndex(row => row.reservation_id === reservation.reservation_id);
      if (index >= 0) reservations[index] = { ...reservations[index], seated_at: saved?.seated_at ?? new Date().toISOString() };
      currentViews = views();
      draw();
      drawNoShowAlerts();
    }
    await refresh();
    const updated = currentViews.find((view) => view.table.table_id === tableId);
    if (updated) openModal(updated);
    else overlay.classList.add("hidden");
    message.textContent = "";
    showResultModal(
      kind === "no_show" ? "Reservation marked No-Show. The missed booking no longer blocks the table."
        : kind === "seat" ? "Guests marked as seated."
          : "Dining finished and the table has been released.",
      "success",
      kind === "no_show" ? "No-show recorded" : kind === "seat" ? "Guests seated" : "Dining finished",
    );
  } catch (error) {
    message.textContent = "";
    showResultModal(error instanceof Error ? error.message : "Unable to update reservation.", "error", "Unable to update seating");
  } finally {
    setButtonLoading(actionButton, false);
    seatingActionInFlight = false;
  }
}

$("#markSeatedButton").addEventListener("click", () => void action("seat"));
$("#finishSeatingButton").addEventListener("click", () => void action("finish"));
$("#markNoShowButton").addEventListener("click", () => void action("no_show"));
$("#noShowEligibleList").addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-review-no-show]");
  if (!button) return;
  openNoShowReservation(Number(button.dataset.reviewNoShow));
});
$("#closeDetailsButton").addEventListener("click", () => overlay.classList.add("hidden"));
overlay.addEventListener("click", (event) => {
  if (event.target === overlay) overlay.classList.add("hidden");
});
block.addEventListener("change", () => { populateTimes(); void refresh(); });
dateFilter.addEventListener("change", () => {
  dateFilter.min = today();
  if (!dateFilter.value || dateFilter.value < dateFilter.min) {
    dateFilter.value = dateFilter.min;
    showResultModal("Past dates are not allowed. Choose today or a future date.", "warning", "Choose a valid date");
  }
  selectCurrentMealPeriod();
  populateTimes();
  void refresh();
});
timeFilter.addEventListener("change", () => void refresh());
$("#logoutButton")?.addEventListener("click", async () => {
  if (staff && await confirmModal({ title: "Sign out?", message: "Are you sure you want to log out of the staff account?", confirmText: "Sign out", danger: true })) await logoutStaff(staff);
});

async function init(): Promise<void> {
  protectBackForwardCache();
  staff = await requireStaff();
  if (!staff) return;
  dateFilter.min = today();
  dateFilter.value = today();
  selectCurrentMealPeriod();
  populateTimes();
  await refresh();
  // Grace eligibility is time-based, so refresh periodically even when no
  // database change or staff interaction occurs.
  graceRefreshTimer = window.setInterval(() => {
    if (dateFilter.value === today()) void refresh();
  }, 30_000);
  channel = supabase.channel("staff-seating-refresh")
    .on("postgres_changes", { event: "*", schema: "public", table: "tablereservationdb" }, scheduleRealtimeRefresh)
    .subscribe();
}
window.addEventListener("beforeunload", () => {
  if (realtimeRefreshTimer !== undefined) window.clearTimeout(realtimeRefreshTimer);
  if (graceRefreshTimer !== undefined) window.clearInterval(graceRefreshTimer);
  if (channel) void supabase.removeChannel(channel);
});
void init();