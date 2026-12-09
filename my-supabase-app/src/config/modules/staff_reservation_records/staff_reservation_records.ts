import { supabase } from "../../../supabase.ts";
import { requireStaff, protectBackForwardCache } from "../shared/staffSession.ts";
import { showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import { matchesTextAndDateSearch } from "../shared/dateSearch.ts";

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

type ReservationRecord = {
  reservation_id: number; confirmation_code: string | null; reservation_date: string; reservation_time: string | null;
  time_block: string; guest_count: number; status: string; payment_status?: string | null; special_requests?: string | null;
  customeraccountdb?: { first_name?: string; last_name?: string; email?: string; phone?: string } | null;
  available_tables?: { table_number?: string; capacity?: number; seating_area?: string } | null;
};
let reservationRecords: ReservationRecord[] = [];
const recordsBody = document.querySelector<HTMLTableSectionElement>("#reservationRecordsBody");
const recordsSearch = document.querySelector<HTMLInputElement>("#reservationRecordsSearch");
const recordsMessage = document.querySelector<HTMLElement>("#reservationRecordsMessage");

function recordCustomer(row: ReservationRecord): string {
  return `${row.customeraccountdb?.first_name ?? ""} ${row.customeraccountdb?.last_name ?? ""}`.trim() || "Customer";
}
function applyRecordSearch(): void {
  if (!recordsBody) return;
  const query = (recordsSearch?.value ?? "").trim().toLowerCase();
  const filtered = reservationRecords.filter((row) => matchesTextAndDateSearch(query, [
    recordCustomer(row), row.confirmation_code, row.customeraccountdb?.phone, row.customeraccountdb?.email,
    row.status, row.time_block, row.reservation_time,
  ], [row.reservation_date]));
  recordsBody.innerHTML = filtered.length ? filtered.map((row) => `<tr>
    <td>${esc(recordCustomer(row))}</td><td>${esc(row.confirmation_code || `#${row.reservation_id}`)}</td>
    <td>${esc(row.reservation_date)}</td><td>${esc(row.reservation_time?.slice(0,5) || "—")}</td><td>${row.guest_count}</td>
    <td>${esc(row.available_tables?.table_number ? `Table ${row.available_tables.table_number}` : "Not assigned")}</td>
    <td><span class="status-badge status-${esc(String(row.status).toLowerCase())}">${esc(row.status)}</span></td>
    <td><button type="button" data-view-reservation="${row.reservation_id}">View</button></td></tr>`).join("")
    : '<tr><td colspan="8" class="empty-state">No reservations match your search.</td></tr>';
  if (recordsMessage) recordsMessage.textContent = `Showing ${filtered.length} of ${reservationRecords.length} reservation record(s).`;
}

async function loadReservationRecords(): Promise<void> {
  if (!recordsBody) return;
  recordsBody.innerHTML = '<tr><td colspan="8">Loading reservation records…</td></tr>';
  try {
    const rows: ReservationRecord[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.from("tablereservationdb")
        .select("reservation_id,confirmation_code,reservation_date,reservation_time,time_block,guest_count,status,payment_status,special_requests,customeraccountdb(first_name,last_name,email,phone),available_tables(table_number,capacity,seating_area)")
        .order("reservation_date", { ascending: false }).order("reservation_time", { ascending: false })
        .range(offset, offset + 999);
      if (error) throw error;
      rows.push(...((data ?? []) as unknown as ReservationRecord[]));
      if (!data || data.length < 1000) break;
    }
    reservationRecords = rows;
    applyRecordSearch();
  } catch (error) {
    recordsBody.innerHTML = '<tr><td colspan="8">Reservation records are unavailable. See the notification for details.</td></tr>';
    if (recordsMessage) recordsMessage.textContent = "";
    showResultModal(error instanceof Error ? error.message : "Unknown error", "error", "Could not load reservation records");
  }
}

async function openReservationRecord(reservationId: number): Promise<void> {
  const modal = document.querySelector<HTMLElement>("#reservationRecordModal");
  const host = document.querySelector<HTMLElement>("#reservationRecordModalBody");
  const row = reservationRecords.find((item) => item.reservation_id === reservationId);
  if (!modal || !host || !row) return;
  modal.hidden = false;
  host.innerHTML = '<p class="record-wide">Loading complete reservation details…</p>';
  const peso = (value: unknown) => `₱${Number(value ?? 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  try {
    const { data: order, error: orderError } = await supabase.from("reservation_orders")
      .select("reservation_order_id,order_total,reservation_fee,balance_due")
      .eq("reservation_id", reservationId).maybeSingle();
    if (orderError) throw orderError;
    let items: Array<{ item_name: string; quantity: number; unit_price: number; line_total: number }> = [];
    if (order) {
      const itemResult = await supabase.from("reservation_order_items")
        .select("item_name,quantity,unit_price,line_total")
        .eq("reservation_order_id", order.reservation_order_id).order("reservation_order_item_id");
      if (itemResult.error) throw itemResult.error;
      items = (itemResult.data ?? []) as typeof items;
    }
    const details: Array<[string, string, boolean?]> = [
      ["Customer Name", recordCustomer(row)], ["Phone", row.customeraccountdb?.phone || "—"],
      ["Email", row.customeraccountdb?.email || "—"], ["Reservation Code / Ticket", row.confirmation_code || `#${row.reservation_id}`],
      ["Date", row.reservation_date], ["Time Block", row.time_block === "lunch" ? "Lunch" : "Dinner"],
      ["Exact Time", row.reservation_time?.slice(0,5) || "—"], ["Guests", String(row.guest_count)],
      ["Table", row.available_tables?.table_number ? `Table ${row.available_tables.table_number} · ${row.available_tables.capacity}-seater` : "Not assigned"],
      ["Seating Area", row.available_tables?.seating_area || "—"], ["Status", row.status], ["Payment Status", row.payment_status || "—"],
      ["Special Requests", row.special_requests || "None", true],
      ["Pre-order Items", order ? (items.length ? items.map((item) => `${item.item_name} × ${item.quantity} (${peso(item.line_total)})`).join("; ") : "No pre-order items") : "No pre-order/payment record", true],
      ["Order Total", order ? peso(order.order_total) : "—"], ["Reservation Fee Paid", order ? peso(order.reservation_fee) : "—"],
      ["Remaining Balance", order ? peso(order.balance_due) : "—"],
    ];
    host.innerHTML = details.map(([label, value, wide]) => `<div class="record-detail${wide ? " record-wide" : ""}"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`).join("");
  } catch (error) {
    host.innerHTML = '<p class="record-wide">Reservation details are unavailable. See the notification for details.</p>';
    showResultModal(error instanceof Error ? error.message : "Unknown error", "error", "Could not load reservation details");
  }
}

recordsSearch?.addEventListener("input", applyRecordSearch);
document.querySelector<HTMLButtonElement>("#refreshReservationRecords")?.addEventListener("click", async event => {
  const button = event.currentTarget as HTMLButtonElement;
  setButtonLoading(button, true, "Refreshing…");
  try { await loadReservationRecords(); }
  finally { setButtonLoading(button, false); }
});
recordsBody?.addEventListener("click", async event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-view-reservation]");
  if (!button) return;
  setButtonLoading(button, true, "Loading…");
  try { await openReservationRecord(Number(button.dataset.viewReservation)); }
  finally { setButtonLoading(button, false); }
});
const closeRecordModal = () => {
  const modal = document.querySelector<HTMLElement>("#reservationRecordModal");
  if (modal) modal.hidden = true;
};
document.querySelector("#closeReservationRecordModal")?.addEventListener("click", closeRecordModal);
document.querySelector("#closeReservationRecordModalFooter")?.addEventListener("click", closeRecordModal);
document.querySelector("#reservationRecordModal")?.addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closeRecordModal();
});

async function init(): Promise<void> {
  protectBackForwardCache();
  const staff = await requireStaff();
  if (!staff) return;
  await loadReservationRecords();
}
void init();
