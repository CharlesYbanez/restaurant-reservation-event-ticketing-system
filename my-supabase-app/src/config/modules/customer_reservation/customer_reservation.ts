import { setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { getCurrentCustomer, requireSession } from "../../../services/customerService";
import {
  getReservationTimeSlots,
  type ReservationSlotAvailability,
  type ReservationTimeBlock,
  type SeatingArea,
} from "../../../services/reservationWorkflowService";
import { createReservationPayment, completeMockPayment, cancelMockPayment, type MockPayment } from "../../../services/mockPaymentService";
import {
  attachPreorderToPayment,
  getCurrentPreorderMenuItems,
  getPreorderMenu,
  getReservationPreorderFee,
  type PreorderMenuItem,
  type PreorderSelection,
} from "../../../services/reservationOrderService";

const form = document.querySelector<HTMLFormElement>("#reservationForm");
const dateInput = document.querySelector<HTMLInputElement>("#reservationDate");
const guestSelect = document.querySelector<HTMLSelectElement>("#guestCount");
const reservationTimeSelect = document.querySelector<HTMLSelectElement>("#reservationTime");
const reservationTimeHint = document.querySelector<HTMLElement>("#reservationTimeHint");
const notesInput = document.querySelector<HTMLTextAreaElement>("#specialRequests");
const confirmButton = document.querySelector<HTMLButtonElement>("#confirmReservationButton");
const blockInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="timeBlock"]'));
const seatingInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="seatingArea"]'));
const summaryParty = document.querySelector<HTMLElement>("#summaryParty");
const summaryDateTime = document.querySelector<HTMLElement>("#summaryDateTime");
const summarySeating = document.querySelector<HTMLElement>("#summarySeating");
const summaryNotes = document.querySelector<HTMLElement>("#summaryNotes");
const reservationGrid = document.querySelector<HTMLElement>("#reservationGrid");
const orderStep = document.querySelector<HTMLElement>("#orderStep");
const preorderMenu = document.querySelector<HTMLElement>("#preorderMenu");
const preorderMenuMessage = document.querySelector<HTMLElement>("#preorderMenuMessage");
const preorderGuests = document.querySelector<HTMLElement>("#preorderGuests");
const preorderDate = document.querySelector<HTMLElement>("#preorderDate");
const preorderBlock = document.querySelector<HTMLElement>("#preorderBlock");
const preorderTime = document.querySelector<HTMLElement>("#preorderTime");
const preorderSeating = document.querySelector<HTMLElement>("#preorderSeating");
const preorderDishProgress = document.querySelector<HTMLElement>("#preorderDishProgress");
const preorderSelectedItems = document.querySelector<HTMLElement>("#preorderSelectedItems");
const preorderRuleMessage = document.querySelector<HTMLElement>("#preorderRuleMessage");
const preorderSubtotal = document.querySelector<HTMLElement>("#preorderSubtotal");
const preorderFee = document.querySelector<HTMLElement>("#preorderFee");
const preorderBalance = document.querySelector<HTMLElement>("#preorderBalance");
const backToReservationButton = document.querySelector<HTMLButtonElement>("#backToReservationButton");
const submitReservationOrderButton = document.querySelector<HTMLButtonElement>("#submitReservationOrderButton");

const PREORDER_DRAFT_KEY = "forkful-reservation-preorder-draft-v1";
const PUBLIC_RESERVATION_SELECTION_KEY = "forkful-public-reservation-selection-v1";
const PREORDER_FALLBACK_IMAGE = "/forkful-image-fallback.svg";
type SavedDraft = {
  reservationDate?: string;
  guestCount?: number;
  timeBlock?: ReservationTimeBlock | null;
  reservationTime?: string;
  seatingArea?: SeatingArea;
  specialRequests?: string;
  step?: "reservation" | "order";
  items?: Array<{ id: number; quantity: number; unitPrice: number }>;
};
type PublicCalendarSelection = {
  date: string;
  guests: number;
  block: ReservationTimeBlock;
  time: string;
  seating_area: SeatingArea;
};

function readPublicCalendarSelection(): PublicCalendarSelection | null {
  try {
    const raw = sessionStorage.getItem(PUBLIC_RESERVATION_SELECTION_KEY);
    if (!raw) return null;
    const selection = JSON.parse(raw) as Partial<PublicCalendarSelection>;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selection.date ?? "")
      || !Number.isInteger(selection.guests) || Number(selection.guests) < 1 || Number(selection.guests) > 8
      || (selection.block !== "lunch" && selection.block !== "dinner")
      || !/^\d{2}:\d{2}$/.test(selection.time ?? "")
      || (selection.seating_area !== "alfresco" && selection.seating_area !== "dine_inside")) {
      sessionStorage.removeItem(PUBLIC_RESERVATION_SELECTION_KEY);
      return null;
    }
    return selection as PublicCalendarSelection;
  } catch {
    return null;
  }
}
type CheckoutLine = { id: number; name: string; quantity: number; unitPrice: number; lineTotal: number };

let preorderMenuItems: PreorderMenuItem[] = [];
let selectedQuantities = new Map<number, number>();
let selectedPrices = new Map<number, number>();
let reservationFee: number | null = null;
let orderStepVisible = false;
let preorderLoading = false;
let orderSubmitInProgress = false;
let priceReviewRequired = false;
let savedDraft: SavedDraft | null = null;

let refreshToken = 0;
let selectedTimeAvailable = false;
let closedReservationDates = new Set<string>();
let closedDateReasons = new Map<string, string>();
let calendarMonthCursor = new Date();
let calendarAvailability = new Map<string, string>();
let calendarEvents = new Map<string, Array<{ title: string; description?: string }>>();
let calendarClosedDates = new Map<string, string>();

function todayLocal(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.slice(0, 5).split(":").map(Number);
  return hours * 60 + minutes;
}

function addMinutes(time: string, amount: number): string {
  const total = (minutesOf(time) + amount) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function timeLabel(time: string): string {
  const [hours, minutes] = time.slice(0, 5).split(":").map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString("en-PH", {
    hour: "numeric", minute: "2-digit",
  });
}

function chosenBlock(): ReservationTimeBlock | null {
  return document.querySelector<HTMLInputElement>('input[name="timeBlock"]:checked')?.value as ReservationTimeBlock | undefined ?? null;
}

function chosenArea(): SeatingArea {
  return (document.querySelector<HTMLInputElement>('input[name="seatingArea"]:checked')?.value ?? "dine_inside") as SeatingArea;
}

function showNotice(message: string, isError = false): void {
  let node = document.querySelector<HTMLElement>("#reservationNotice");

  if (!node) {
    node = document.createElement("p");
    node.id = "reservationNotice";
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    form?.prepend(node);
  }

  node.textContent = message;
  node.classList.toggle("reservation-notice-error", isError);
  node.classList.toggle("reservation-notice-success", !isError && message.length > 0);
  node.hidden = !message;
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function calendarGridStart(month: Date): Date {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  first.setDate(first.getDate() - first.getDay());
  return first;
}

function formatDateKey(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" });
}

function renderCustomerCalendar(): void {
  const monthLabel = document.querySelector<HTMLElement>("#customerCalendarMonth");
  const days = document.querySelector<HTMLElement>("#customerCalendarDays");
  if (!monthLabel || !days) return;
  monthLabel.textContent = calendarMonthCursor.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
  const start = calendarGridStart(calendarMonthCursor);
  const today = todayLocal();
  days.innerHTML = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const key = dateKey(date);
    const outside = date.getMonth() !== calendarMonthCursor.getMonth();
    const status = calendarAvailability.get(key) ?? (key < today ? "past" : "fully_booked");
    const closed = calendarClosedDates.has(key);
    const past = key < today;
    const events = calendarEvents.get(key) ?? [];
    const eventNames = events.map((event) => event.title).filter(Boolean);
    const label = `${key}${closed ? `, Closed: ${calendarClosedDates.get(key)}` : past ? ", past date" : `, ${status.replace(/_/g, " ")}`}${eventNames.length ? `, Event: ${eventNames.join(", ")}` : ""}`;
    const classes = ["customer-calendar-day", outside ? "outside" : "", closed ? "closed" : past ? "past" : status, eventNames.length ? "has-event" : "", dateInput?.value === key ? "selected" : ""].filter(Boolean).join(" ");
    return `<button type="button" class="${classes}" data-calendar-date="${key}" title="${escapeHtml(eventNames.join(" · ") || (closed ? calendarClosedDates.get(key) : ""))}" aria-label="${escapeHtml(label)}" aria-disabled="${closed || past || status === "fully_booked"}">${date.getDate()}</button>`;
  }).join("");
}

async function loadCustomerCalendarMonth(): Promise<void> {
  const days = document.querySelector<HTMLElement>("#customerCalendarDays");
  const notice = document.querySelector<HTMLElement>("#customerCalendarNotice");
  if (!days || !guestSelect) return;
  const start = calendarGridStart(calendarMonthCursor);
  const startKey = dateKey(start);
  const end = new Date(start);
  end.setDate(end.getDate() + 41);
  const endKey = dateKey(end);
  days.innerHTML = '<p class="announcement-empty">Loading dates…</p>';
  try {
    const [availability, closed, events] = await Promise.all([
      supabase.rpc("get_reservation_calendar_availability", {
        p_start_date: startKey, p_days: 42, p_guest_count: Number(guestSelect.value), p_seating_area: chosenArea(),
      }),
      supabase.from("closed_dates").select("closed_date,reason").gte("closed_date", startKey).lte("closed_date", endKey),
      supabase.from("restauranteventsdb").select("event_id,title,description,event_date,status,is_archived").gte("event_date", startKey).lte("event_date", endKey).eq("status", "upcoming").eq("is_archived", false).order("event_date"),
    ]);
    if (availability.error) throw availability.error;
    if (closed.error) throw closed.error;
    if (events.error) throw events.error;
    calendarAvailability = new Map<string, string>((availability.data ?? []).map((row: { reservation_date: string; date_status: string }) => [String(row.reservation_date).slice(0, 10), row.date_status] as [string, string]));
    calendarClosedDates = new Map<string, string>((closed.data ?? []).map((row: { closed_date: string; reason: string }) => [String(row.closed_date).slice(0, 10), row.reason || "Restaurant closed"] as [string, string]));
    calendarEvents = new Map();
    for (const event of events.data ?? []) {
      const key = String(event.event_date).slice(0, 10);
      const list = calendarEvents.get(key) ?? [];
      list.push({ title: event.title, description: event.description });
      calendarEvents.set(key, list);
    }
    for (const key of calendarClosedDates.keys()) {
      closedReservationDates.add(key);
      closedDateReasons.set(key, calendarClosedDates.get(key) || "Restaurant closed");
    }
    renderCustomerCalendar();
    if (notice) notice.textContent = "";
  } catch (error) {
    days.innerHTML = '<p class="announcement-empty">Calendar dates could not be loaded.</p>';
    if (notice) notice.textContent = error instanceof Error ? error.message : "Unable to check calendar dates.";
  }
}

async function loadCustomerAnnouncements(): Promise<void> {
  const host = document.querySelector<HTMLElement>("#customerAnnouncements");
  if (!host) return;
  const start = todayLocal();
  const end = shiftDateKey(start, 90);
  try {
    const [events, closed] = await Promise.all([
      supabase.from("restauranteventsdb").select("event_id,title,description,event_date,start_time,status,is_archived").gte("event_date", start).lte("event_date", end).eq("status", "upcoming").eq("is_archived", false).order("event_date"),
      supabase.from("closed_dates").select("closed_date,reason").gte("closed_date", start).lte("closed_date", end).order("closed_date"),
    ]);
    if (events.error) throw events.error;
    if (closed.error) throw closed.error;
    const items = [
      ...(events.data ?? []).map((event) => ({ kind: "event", date: String(event.event_date).slice(0, 10), title: event.title, detail: event.description || "Upcoming restaurant event." })),
      ...(closed.data ?? []).map((row) => ({ kind: "closed", date: String(row.closed_date).slice(0, 10), title: "Restaurant Closed", detail: row.reason || "Restaurant closed" })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    for (const row of closed.data ?? []) {
      const key = String(row.closed_date).slice(0, 10);
      calendarClosedDates.set(key, row.reason || "Restaurant closed");
      closedReservationDates.add(key);
      closedDateReasons.set(key, row.reason || "Restaurant closed");
    }
    host.innerHTML = items.length ? items.map((item) => `<article class="announcement-item ${item.kind === "closed" ? "closed-item" : "event-item"}"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(formatDateKey(item.date))}</small><p>${escapeHtml(item.detail)}</p></article>`).join("") : '<p class="announcement-empty">No upcoming events or restaurant notices. We look forward to welcoming you!</p>';
    updateSelectedDateAnnouncement();
  } catch (error) {
    host.innerHTML = `<p class="announcement-empty">Announcements could not be loaded: ${escapeHtml(error instanceof Error ? error.message : "Please refresh the page.")}</p>`;
  }
}

function updateSelectedDateAnnouncement(): void {
  const notice = document.querySelector<HTMLElement>("#announcementSelectionNotice");
  if (!notice || !dateInput?.value) { if (notice) notice.hidden = true; return; }
  const key = dateInput.value;
  const names = (calendarEvents.get(key) ?? []).map((event) => event.title);
  if (calendarClosedDates.has(key)) {
    notice.textContent = `${formatDateKey(key)} is closed: ${calendarClosedDates.get(key)}`;
    notice.hidden = false;
  } else if (names.length) {
    notice.textContent = `${formatDateKey(key)} has ${names.join(", ")}. Reservations remain subject to available tables.`;
    notice.hidden = false;
  } else notice.hidden = true;
}

function renderBookingSummary(customer: { first_name?: string | null; last_name?: string | null; phone?: string | null; email?: string | null }): void {
  const date = dateInput?.value ?? "";
  const block = chosenBlock();
  const time = reservationTimeSelect?.value ?? "";
  const guests = Number(guestSelect?.value ?? 1);
  const capacity = Math.ceil(guests / 2) * 2;
  const name = `${customer.first_name ?? ""} ${customer.last_name ?? ""}`.trim();
  const values: Record<string, string> = {
    bookingSummaryDate: formatDateKey(date),
    bookingSummaryTime: `${block === "lunch" ? "Lunch" : "Dinner"} · ${timeLabel(time)}–${timeLabel(addMinutes(time, 90))}`,
    bookingSummaryGuests: `${guests} ${guests === 1 ? "guest" : "guests"}`,
    bookingSummaryTable: `${chosenArea() === "alfresco" ? "Alfresco" : "Dine Inside"} · ${capacity}-seater table`,
    bookingSummaryName: name || "Not provided",
    bookingSummaryPhone: customer.phone || "Not provided",
    bookingSummaryEmail: customer.email || "Not provided",
  };
  for (const [id, value] of Object.entries(values)) {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  }
  const modal = document.querySelector<HTMLElement>("#bookingSummaryModal");
  if (modal) modal.hidden = false;
}

async function openBookingSummary(): Promise<void> {
  const result = await getCurrentCustomer();
  if (result.error || !result.data) {
    showNotice(result.error || "Your customer contact details could not be loaded.", true);
    return;
  }
  renderBookingSummary(result.data);
}

function updateSummary(): void {
  if (summaryParty && guestSelect) {
    summaryParty.textContent = `${guestSelect.value} ${Number(guestSelect.value) === 1 ? "Guest" : "Guests"}`;
  }

  if (summaryDateTime && dateInput) {
    const selectedTime = reservationTimeSelect?.value ?? "";
    if (!dateInput.value || !chosenBlock() || !selectedTime) {
      summaryDateTime.textContent = "Choose a date and exact reservation time";
    } else {
      const date = new Date(`${dateInput.value}T12:00:00`);
      const dateLabel = date.toLocaleDateString("en-PH", {
        month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila",
      });
      summaryDateTime.textContent = `${dateLabel} · ${timeLabel(selectedTime)}–${timeLabel(addMinutes(selectedTime, 90))}`;
    }
  }

  if (summarySeating) {
    summarySeating.textContent = chosenArea() === "alfresco" ? "Alfresco" : "Dine Inside";
  }

  if (summaryNotes && notesInput) {
    summaryNotes.textContent = notesInput.value.trim() || "None";
  }
}

function shiftDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function nextOpenReservationDate(startDate: string): string {
  let candidate = startDate;
  for (let index = 0; index < 366; index += 1) {
    if (!closedReservationDates.has(candidate)) return candidate;
    candidate = shiftDateKey(candidate, 1);
  }
  return startDate;
}

async function checkClosedReservationDate(date: string): Promise<boolean> {
  if (!date) return false;
  const { data, error } = await supabase
    .from("closed_dates")
    .select("closed_date")
    .eq("closed_date", date)
    .maybeSingle();
  if (error) throw error;
  if (data) closedReservationDates.add(date);
  else closedReservationDates.delete(date);
  return Boolean(data);
}

function blockClosedReservationDate(): void {
  if (dateInput) dateInput.value = "";
  if (reservationTimeSelect) {
    reservationTimeSelect.innerHTML = '<option value="">Choose another date</option>';
    reservationTimeSelect.disabled = true;
  }
  selectedTimeAvailable = false;
  if (confirmButton) confirmButton.disabled = true;
  showNotice("Forkful is closed on this date. Please choose another date for your reservation.", true);
  updateSummary();
  saveDraft("reservation");
}

async function refreshAvailability(): Promise<void> {
  if (!dateInput || !guestSelect || !confirmButton || !reservationTimeSelect) return;

  const token = ++refreshToken;
  const previouslySelected = reservationTimeSelect.value;
  selectedTimeAvailable = false;
  confirmButton.disabled = true;
  reservationTimeSelect.disabled = true;
  reservationTimeSelect.innerHTML = '<option value="">Checking available times…</option>';

  if (dateInput.value && closedReservationDates.has(dateInput.value)) {
    blockClosedReservationDate();
    return;
  }

  const block = chosenBlock();
  if (!dateInput.value || !block) {
    reservationTimeSelect.innerHTML = '<option value="">Choose a date and meal period first</option>';
    showNotice("Choose a date and a meal period to check exact reservation times.");
    if (reservationTimeHint) reservationTimeHint.textContent = "Tables are matched to the exact seating pair for your party size. Each booking lasts 90 minutes, with 30-minute start intervals.";
    updateSummary();
    return;
  }

  const result = await getReservationTimeSlots(
    dateInput.value,
    block,
    Number(guestSelect.value),
    chosenArea(),
  );

  if (token !== refreshToken) return;

  if (result.error || !result.data) {
    reservationTimeSelect.innerHTML = '<option value="">Availability could not be checked</option>';
    showNotice(result.error || "Exact reservation times could not be loaded.", true);
    if (reservationTimeHint) reservationTimeHint.textContent = "Refresh the page or try another date.";
    updateSummary();
    return;
  }

  const slots: ReservationSlotAvailability[] = result.data;
  const availableCount = slots.filter((slot) => slot.is_available).length;
  reservationTimeSelect.innerHTML = '<option value="">Select an available time</option>';

  if (!slots.length || availableCount === 0) {
    reservationTimeSelect.innerHTML = '<option value="">No available times for this selection</option>';
    reservationTimeSelect.disabled = true;
    const requiredCapacity = Math.ceil(Number(guestSelect.value) / 2) * 2;
    if (reservationTimeHint) reservationTimeHint.textContent = `No free ${requiredCapacity}-seat table is available for this meal period. Try another date or seating area.`;
    showNotice(`No reservation time is available. This party size requires an exact ${requiredCapacity}-seat table.`, true);
    updateSummary();
    return;
  }

  for (const slot of slots) {
    const start = slot.reservation_time.slice(0, 5);
    const end = addMinutes(start, 90);
    const option = document.createElement("option");
    option.value = start;
    option.disabled = !slot.is_available;
    option.dataset.available = String(slot.is_available);
    option.textContent = slot.is_available
      ? `${timeLabel(start)} – ${timeLabel(end)} · ${slot.available_table_count} table${slot.available_table_count === 1 ? "" : "s"} available`
      : `${timeLabel(start)} – ${timeLabel(end)} · Fully booked`;
    reservationTimeSelect.appendChild(option);
  }

  const canRestorePrevious = slots.some((slot) => slot.is_available && slot.reservation_time.slice(0, 5) === previouslySelected);
  if (canRestorePrevious) reservationTimeSelect.value = previouslySelected;
  reservationTimeSelect.disabled = false;
  selectedTimeAvailable = reservationTimeSelect.selectedOptions[0]?.dataset.available === "true";
  confirmButton.disabled = !selectedTimeAvailable;

  if (reservationTimeHint) {
    const requiredCapacity = Math.ceil(Number(guestSelect.value) / 2) * 2;
    reservationTimeHint.textContent = `${availableCount} available start time${availableCount === 1 ? "" : "s"}. Your party is matched to an exact ${requiredCapacity}-seat table. Each booking lasts 90 minutes, starts every 30 minutes, and has no extra turnover buffer.`;
  }
  // FORKFUL: Keep the form clear until a valid reservation and payment mobile number are supplied.
  showNotice(selectedTimeAvailable ? "" : "Choose one of the available exact reservation times.", !selectedTimeAvailable);
  updateSummary();
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
}

function readSavedDraft(): SavedDraft | null {
  try {
    const raw = sessionStorage.getItem(PREORDER_DRAFT_KEY);
    return raw ? JSON.parse(raw) as SavedDraft : null;
  } catch {
    return null;
  }
}

function saveDraft(step: "reservation" | "order" = orderStepVisible ? "order" : "reservation"): void {
  try {
    const draft: SavedDraft = {
      reservationDate: dateInput?.value ?? "",
      guestCount: Number(guestSelect?.value ?? 1),
      timeBlock: chosenBlock(),
      reservationTime: reservationTimeSelect?.value ?? "",
      seatingArea: chosenArea(),
      specialRequests: notesInput?.value ?? "",
      step,
      items: [...selectedQuantities.entries()].filter(([, quantity]) => quantity > 0).map(([id, quantity]) => ({
        id,
        quantity,
        unitPrice: selectedPrices.get(id) ?? Number(preorderMenuItems.find((item) => item.id === id)?.price ?? 0),
      })),
    };
    sessionStorage.setItem(PREORDER_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // The page still works when sessionStorage is unavailable; the in-memory draft remains active.
  }
}

function restoreSavedDraft(): void {
  savedDraft = readSavedDraft();
  if (!savedDraft) return;
  if (savedDraft.reservationDate && dateInput) dateInput.value = savedDraft.reservationDate;
  if (savedDraft.guestCount && guestSelect && savedDraft.guestCount >= 1 && savedDraft.guestCount <= 8) {
    guestSelect.value = String(savedDraft.guestCount);
  }
  if (savedDraft.timeBlock === "lunch" || savedDraft.timeBlock === "dinner") {
    const input = document.querySelector<HTMLInputElement>(`input[name="timeBlock"][value="${savedDraft.timeBlock}"]`);
    if (input) input.checked = true;
  }
  if (savedDraft.seatingArea === "alfresco" || savedDraft.seatingArea === "dine_inside") {
    const input = document.querySelector<HTMLInputElement>(`input[name="seatingArea"][value="${savedDraft.seatingArea}"]`);
    if (input) input.checked = true;
  }
  if (notesInput) notesInput.value = savedDraft.specialRequests ?? "";
  selectedQuantities = new Map((savedDraft.items ?? []).map((item): [number, number] => [Number(item.id), Number(item.quantity)]).filter(([id, quantity]) => Number.isInteger(id) && Number.isInteger(quantity) && quantity > 0));
  selectedPrices = new Map((savedDraft.items ?? []).map((item): [number, number] => [Number(item.id), Number(item.unitPrice)]).filter(([id, price]) => Number.isInteger(id) && Number.isFinite(price) && price >= 0));
}

function selectedQuantityTotal(): number {
  return [...selectedQuantities.values()].reduce((sum, quantity) => sum + quantity, 0);
}

function currentOrderTotal(): number {
  return [...selectedQuantities.entries()].reduce((sum, [id, quantity]) => {
    const item = preorderMenuItems.find((menuItem) => menuItem.id === id);
    const price = item?.price ?? selectedPrices.get(id) ?? 0;
    return sum + price * quantity;
  }, 0);
}

function currentOrderLines(): CheckoutLine[] {
  return [...selectedQuantities.entries()].filter(([, quantity]) => quantity > 0).map(([id, quantity]) => {
    const item = preorderMenuItems.find((menuItem) => menuItem.id === id);
    const unitPrice = item?.price ?? selectedPrices.get(id) ?? 0;
    return {
      id,
      name: item?.name ?? "Unavailable menu item",
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
    };
  });
}

function selectedUnavailableNames(): string[] {
  return [...selectedQuantities.keys()].filter((id) => {
    const item = preorderMenuItems.find((menuItem) => menuItem.id === id);
    return !item || !item.is_available;
  }).map((id) => preorderMenuItems.find((item) => item.id === id)?.name ?? "A selected dish");
}

function setPreorderMessage(message: string, isError = false): void {
  if (!preorderMenuMessage) return;
  preorderMenuMessage.textContent = message;
  preorderMenuMessage.hidden = !message;
  preorderMenuMessage.classList.toggle("is-error", isError);
  preorderMenuMessage.classList.toggle("is-success", !isError && !!message);
}

function renderPreorderMenu(): void {
  if (!preorderMenu) return;
  const visibleItems = preorderMenuItems.filter((item) => item.is_available || (selectedQuantities.get(item.id) ?? 0) > 0);
  if (!visibleItems.length) {
    preorderMenu.innerHTML = '<p class="preorder-menu-loading">No menu items are currently available.</p>';
    return;
  }
  const categoryLabel = (value: string) => ["Red Sauce", "White Sauce", "Oil-Based"].includes(value) ? "Main Course (Pasta)" : value;
  const categoryOrder = ["Appetizers", "Main Course (Pasta)", "Desserts", "Drinks"];
  const categoryRank = (value: string) => { const rank = categoryOrder.indexOf(categoryLabel(value)); return rank < 0 ? categoryOrder.length : rank; };
  const categories = new Map<string, PreorderMenuItem[]>();
  for (const item of visibleItems) {
    const label = categoryLabel(item.category);
    const categoryItems = categories.get(label) ?? [];
    categoryItems.push(item);
    categories.set(label, categoryItems);
  }
  preorderMenu.innerHTML = [...categories.entries()].sort(([a], [b]) => categoryRank(a) - categoryRank(b)).map(([category, items]) => `
    <section class="preorder-category">
      <h3>${escapeHtml(category)}</h3>
      <div class="preorder-item-grid">
        ${items.map((item) => {
          const quantity = selectedQuantities.get(item.id) ?? 0;
          const unavailable = !item.is_available;
          const image = `<img src="${escapeHtml(item.image || PREORDER_FALLBACK_IMAGE)}" alt="${escapeHtml(item.name)} from the Forkful Pasta Bar menu" loading="lazy" onerror="this.onerror=null;this.src='/forkful-image-fallback.svg'">`;
          return `
            <article class="preorder-menu-item${unavailable ? " is-unavailable" : ""}">
              <div class="preorder-menu-image">${image}</div>
              <div class="preorder-menu-copy">
                <div class="preorder-menu-title-row"><h4>${escapeHtml(item.name)}</h4><strong>${peso(item.price)}</strong></div>
                <p>${escapeHtml(item.description || "Freshly prepared by Forkful.")}</p>
                ${unavailable ? '<span class="preorder-unavailable-label">Currently unavailable · remove from your order</span>' : ""}
                <div class="preorder-quantity-stepper" aria-label="Quantity for ${escapeHtml(item.name)}">
                  <button type="button" data-order-action="minus" data-menu-item-id="${item.id}" aria-label="Remove one ${escapeHtml(item.name)}" ${quantity <= 0 ? "disabled" : ""}>−</button>
                  <output>${quantity}</output>
                  <button type="button" data-order-action="plus" data-menu-item-id="${item.id}" aria-label="Add one ${escapeHtml(item.name)}" ${unavailable ? "disabled" : ""}>+</button>
                </div>
              </div>
            </article>`;
        }).join("")}
      </div>
    </section>`).join("");
}

function updateOrderSummary(): void {
  const guests = Number(guestSelect?.value ?? 0);
  const block = chosenBlock();
  const reservationTime = reservationTimeSelect?.value ?? "";
  if (preorderGuests) preorderGuests.textContent = `${guests} ${guests === 1 ? "Guest" : "Guests"}`;
  if (preorderDate && dateInput?.value) {
    preorderDate.textContent = new Date(`${dateInput.value}T12:00:00+08:00`).toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric",
    });
  }
  if (preorderBlock) preorderBlock.textContent = block === "lunch" ? "Lunch" : block === "dinner" ? "Dinner" : "—";
  if (preorderTime) preorderTime.textContent = reservationTime ? timeLabel(reservationTime) : "—";
  if (preorderSeating) preorderSeating.textContent = chosenArea() === "alfresco" ? "Alfresco" : "Dine Inside";

  const quantity = selectedQuantityTotal();
  const total = currentOrderTotal();
  const lines = currentOrderLines();
  if (preorderDishProgress) preorderDishProgress.textContent = `${quantity} / ${guests} dishes`;
  if (preorderSelectedItems) {
    preorderSelectedItems.innerHTML = lines.length ? lines.map((line) => {
      const unavailable = selectedUnavailableNames().includes(line.name);
      return `<div class="preorder-selected-row"><span>${escapeHtml(line.name)} × ${line.quantity}${unavailable ? ' <em>(unavailable)</em>' : ""}</span><strong>${peso(line.lineTotal)}</strong></div>`;
    }).join("") : '<p class="preorder-empty">No dishes selected yet.</p>';
  }
  if (preorderSubtotal) {
    if (preorderLoading && reservationFee === null) {
      preorderSubtotal.classList.add("skeleton", "skeleton-text");
      preorderSubtotal.textContent = "";
    } else setLoadedText(preorderSubtotal, peso(total));
  }
  if (preorderFee) preorderFee.textContent = reservationFee === null ? "Calculating…" : peso(reservationFee);
  if (preorderBalance) preorderBalance.textContent = reservationFee === null ? "—" : peso(Math.max(0, total - reservationFee));

  const unavailable = selectedUnavailableNames();
  let message = "";
  if (preorderLoading && reservationFee === null) message = "Loading the current reservation fee…";
  else if (unavailable.length) message = `Remove unavailable dish${unavailable.length === 1 ? "" : "es"}: ${unavailable.join(", ")}.`;
  else if (!selectedTimeAvailable) message = "The selected reservation time is no longer available. Go back and choose another time.";
  else if (quantity < guests) message = `Choose at least one dish per guest (${quantity} of ${guests} selected).`;
  else if (reservationFee === null) message = "The current reservation fee could not be confirmed yet.";
  else if (total < reservationFee) message = `Your order subtotal must be at least ${peso(reservationFee)} (the reservation fee).`;
  else if (priceReviewRequired) message = "A menu price changed. Review the updated dish prices and submit again.";
  else if (preorderLoading) message = "Checking your order…";
  else message = "Your order meets the pre-order requirements.";
  if (preorderRuleMessage) {
    preorderRuleMessage.textContent = message;
    preorderRuleMessage.classList.toggle("is-valid", !message || message.startsWith("Your order meets"));
    preorderRuleMessage.classList.toggle("is-invalid", !!message && !message.startsWith("Your order meets"));
  }
  if (submitReservationOrderButton) {
    submitReservationOrderButton.disabled = preorderLoading || orderSubmitInProgress || !selectedTimeAvailable || reservationFee === null
      || quantity < guests || total < reservationFee || unavailable.length > 0;
  }
}

async function loadPreorderStep(): Promise<void> {
  if (!reservationGrid || !orderStep) return;
  orderStepVisible = true;
  reservationGrid.hidden = true;
  orderStep.hidden = false;
  preorderLoading = true;
  setPreorderMessage("Loading available dishes and the current reservation fee…");
  updateOrderSummary();
  const [menuResult, feeResult] = await Promise.all([
    getPreorderMenu(),
    chosenBlock() ? getReservationPreorderFee(Number(guestSelect?.value ?? 1), chosenBlock()!) : Promise.resolve({ data: null, error: "Choose a meal period first." }),
  ]);
  if (menuResult.error || !menuResult.data) {
    preorderLoading = false;
    setPreorderMessage(menuResult.error || "The menu could not be loaded. Please try again.", true);
    updateOrderSummary();
    return;
  }
  const currentItems = new Map(menuResult.data.map((item) => [item.id, item]));
  for (const id of selectedQuantities.keys()) {
    if (!currentItems.has(id)) {
      currentItems.set(id, {
        id, name: "Unavailable menu item", category: "Unavailable", description: "This dish is no longer on the menu.",
        price: selectedPrices.get(id) ?? 0, image: "", is_available: false, sort_order: 9999,
      });
    }
  }
  const categoryRank = (value: string) => { const label = ["Red Sauce", "White Sauce", "Oil-Based"].includes(value) ? "Main Course (Pasta)" : value; const index = ["Appetizers", "Main Course (Pasta)", "Desserts", "Drinks"].indexOf(label); return index < 0 ? 4 : index; };
  preorderMenuItems = [...currentItems.values()].sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  for (const [id, quantity] of selectedQuantities) {
    const item = preorderMenuItems.find((menuItem) => menuItem.id === id);
    if (item && !selectedPrices.has(id)) selectedPrices.set(id, item.price);
    if (quantity <= 0) selectedQuantities.delete(id);
  }
  if (feeResult.error || feeResult.data === null) {
    reservationFee = null;
    setPreorderMessage(feeResult.error || "The reservation fee could not be loaded.", true);
  } else {
    reservationFee = feeResult.data;
    setPreorderMessage("");
  }
  preorderLoading = false;
  renderPreorderMenu();
  updateOrderSummary();
  saveDraft("order");
}

function returnToReservation(): void {
  orderStepVisible = false;
  if (reservationGrid) reservationGrid.hidden = false;
  if (orderStep) orderStep.hidden = true;
  saveDraft("reservation");
  updateSummary();
  showNotice(selectedQuantityTotal() > 0 && selectedQuantityTotal() < Number(guestSelect?.value ?? 0)
    ? `Your order has ${selectedQuantityTotal()} dishes for ${Number(guestSelect?.value ?? 0)} guests. Add more dishes in the order step.`
    : "");
}

function selectedOrderPayload(): PreorderSelection[] {
  return currentOrderLines().map((line) => ({
    menu_item_id: line.id,
    quantity: line.quantity,
    unit_price: line.unitPrice,
  }));
}

async function refreshAndValidateSelectedMenu(): Promise<boolean> {
  const ids = [...selectedQuantities.keys()];
  const result = await getCurrentPreorderMenuItems(ids);
  if (result.error || !result.data) {
    setPreorderMessage(result.error || "Menu availability could not be checked. Please try again.", true);
    return false;
  }
  const freshById = new Map(result.data.map((item) => [item.id, item]));
  const oldById = new Map(preorderMenuItems.map((item) => [item.id, item]));
  const changedPrices: string[] = [];
  for (const id of ids) {
    const fresh = freshById.get(id);
    const previous = oldById.get(id);
    if (!fresh) {
      if (previous) previous.is_available = false;
      continue;
    }
    const displayedPrice = selectedPrices.get(id) ?? previous?.price ?? fresh.price;
    if (fresh.is_available && Math.round(fresh.price * 100) !== Math.round(displayedPrice * 100)) {
      changedPrices.push(fresh.name);
      selectedPrices.set(id, fresh.price);
    }
    const index = preorderMenuItems.findIndex((item) => item.id === id);
    if (index >= 0) preorderMenuItems[index] = fresh;
    else preorderMenuItems.push(fresh);
  }
  if (changedPrices.length) {
    // The first attempt is blocked; current prices are now shown and a fresh
    // validation is required on the customer's next submit click.
    priceReviewRequired = true;
    setPreorderMessage(`The price changed for ${changedPrices.join(", ")}. The updated prices are shown below; review your new subtotal and submit again.`, true);
    renderPreorderMenu();
    updateOrderSummary();
    saveDraft("order");
    return false;
  }
  const unavailable = selectedUnavailableNames();
  if (unavailable.length) {
    setPreorderMessage(`A selected dish is no longer available: ${unavailable.join(", ")}. Remove it to continue.`, true);
    renderPreorderMenu();
    updateOrderSummary();
    return false;
  }
  priceReviewRequired = false;
  renderPreorderMenu();
  updateOrderSummary();
  return true;
}

function showPosOrderSummary(lines: CheckoutLine[], orderTotal: number, fee: number): Promise<boolean> {
  return new Promise((resolve) => {
    const { overlay, card, style } = makePaymentOverlay("Pre-order summary");
    card.classList.add("forkful-payment-card--order");
    const rows = lines.map((line) => `<tr><td>${escapeHtml(line.name)}</td><td class="pos-qty">${line.quantity}</td><td>${peso(line.unitPrice)}</td><td>${peso(line.lineTotal)}</td></tr>`).join("");
    card.innerHTML = `
      <button type="button" class="forkful-payment-close" aria-label="Close">&times;</button>
      <p class="forkful-payment-eyebrow">ORDER REVIEW</p><h2>Review your pre-order</h2>
      <p class="forkful-payment-copy">Check each item and quantity before continuing to payment.</p>
      <div class="forkful-pos-table-wrap table-responsive table-scroll"><table class="forkful-pos-table table-sticky"><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="forkful-pos-totals"><div><span>Order total</span><strong>${peso(orderTotal)}</strong></div><div><span>Reservation fee to pay now</span><strong>${peso(fee)}</strong></div><div><span>Remaining balance</span><strong>${peso(orderTotal - fee)}</strong></div></div>
      <p class="forkful-payment-hint">Your reservation fee will be deducted from your final bill.</p>
      <button type="button" class="forkful-payment-primary">Continue to payment</button><button type="button" class="forkful-payment-secondary">Back to order</button>`;
    let finished = false;
    const finish = (value: boolean) => { if (finished) return; finished = true; overlay.remove(); style.remove(); resolve(value); };
    card.querySelector(".forkful-payment-close")!.addEventListener("click", () => finish(false));
    card.querySelector(".forkful-payment-secondary")!.addEventListener("click", () => finish(false));
    card.querySelector(".forkful-payment-primary")!.addEventListener("click", () => finish(true));
  });
}

function peso(amount: number): string {
  return `₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type ReservationCheckoutDetails = {
  payment_method: "gcash" | "maya";
  mobile_number: string;
};

function paymentStyles(): HTMLStyleElement {
  // FORKFUL: Visual rules are shared by both customer checkout flows in shared/forkfulPayment.css.
  const style = document.createElement("style");
  style.dataset.forkfulPaymentStyle = "shared";
  document.head.appendChild(style);
  return style;
}

function makePaymentOverlay(title: string): { overlay: HTMLDivElement; card: HTMLElement; style: HTMLStyleElement } {
  const overlay = document.createElement("div");
  overlay.className = "forkful-payment-overlay forkful-reservation-payment-overlay";
  overlay.innerHTML = `<section class="forkful-payment-card" role="dialog" aria-modal="true" aria-label="${title}"></section>`;
  document.body.appendChild(overlay);
  return { overlay, card: overlay.querySelector<HTMLElement>(".forkful-payment-card")!, style: paymentStyles() };
}

function collectReservationCheckoutDetails(defaultPhone: string, orderTotal: number, reservationFeeAmount: number): Promise<ReservationCheckoutDetails | null> {
  return new Promise((resolve) => {
    const { overlay, card, style } = makePaymentOverlay("Secure payment");
    card.innerHTML = `
      <button type="button" class="forkful-payment-close" aria-label="Close">&times;</button>
      <p class="forkful-payment-eyebrow">SECURE PAYMENT</p><h2>Choose payment method</h2>
      <p class="forkful-payment-copy">Select your preferred sandbox payment provider for the reservation fee.</p>
      <div class="forkful-pos-totals"><div><span>Order total</span><strong>${peso(orderTotal)}</strong></div><div><span>Reservation fee to pay now</span><strong>${peso(reservationFeeAmount)}</strong></div><div><span>Remaining balance</span><strong>${peso(orderTotal - reservationFeeAmount)}</strong></div></div>
      <p class="forkful-payment-hint">Your reservation fee will be deducted from your final bill.</p>
      <span class="forkful-payment-label">PAY WITH</span>
      <div class="forkful-payment-methods">
        <label class="forkful-method"><input type="radio" name="fkPaymentMethod" value="gcash" checked><span class="forkful-brandmark gcash">G</span><span class="forkful-method-name">GCash</span></label>
        <label class="forkful-method"><input type="radio" name="fkPaymentMethod" value="maya"><span class="forkful-brandmark maya">M</span><span class="forkful-method-name">Maya</span></label>
      </div>
      <label class="forkful-payment-label" for="forkfulPaymentMobile">MOBILE NUMBER</label>
      <input id="forkfulPaymentMobile" class="forkful-payment-input" type="tel" inputmode="numeric" autocomplete="tel" maxlength="11" pattern="09[0-9]{9}" aria-describedby="forkfulPaymentMobileError">
      <p class="forkful-payment-hint">Your saved customer phone number is prefilled. You may edit it for this payment without changing your profile.</p>
      <p id="forkfulPaymentMobileError" class="forkful-payment-error" aria-live="polite"></p>
      <button type="button" class="forkful-payment-primary">Continue</button><button type="button" class="forkful-payment-secondary">Cancel</button>`;
    const mobileInput = card.querySelector<HTMLInputElement>("#forkfulPaymentMobile")!;
    const error = card.querySelector<HTMLElement>(".forkful-payment-error")!;
    mobileInput.value = defaultPhone;
    mobileInput.addEventListener("input", () => {
      if (/^09\d{9}$/.test(mobileInput.value.trim())) error.textContent = "";
    });
    let finished = false;
    const finish = (value: ReservationCheckoutDetails | null) => { if (finished) return; finished = true; overlay.remove(); style.remove(); resolve(value); };
    card.querySelector(".forkful-payment-close")!.addEventListener("click", () => finish(null));
    card.querySelector(".forkful-payment-secondary")!.addEventListener("click", () => finish(null));
    card.querySelector<HTMLButtonElement>(".forkful-payment-primary")!.addEventListener("click", () => {
      const mobile = mobileInput.value.trim();
      if (!/^09\d{9}$/.test(mobile)) {
        error.textContent = "Enter a valid Philippine mobile number: exactly 11 digits starting with 09.";
        mobileInput.setAttribute("aria-invalid", "true");
        mobileInput.focus();
        return;
      }
      error.textContent = "";
      mobileInput.removeAttribute("aria-invalid");
      const method = card.querySelector<HTMLInputElement>('input[name="fkPaymentMethod"]:checked')!.value as "gcash" | "maya";
      finish({ payment_method: method, mobile_number: mobile });
    });
  });
}

function showPaymentLoading(paymentMethod: "gcash" | "maya", message: string): { overlay: HTMLDivElement; card: HTMLElement; style: HTMLStyleElement } {
  const view = makePaymentOverlay("Processing payment");
  view.card.innerHTML = `<div class="forkful-loading"><span class="forkful-payment-eyebrow">SANDBOX · NO REAL MONEY</span><div class="forkful-loader" aria-hidden="true"></div><h2>${message}</h2><p>Contacting ${paymentMethod === "gcash" ? "GCash" : "Maya"} sandbox…<br>Please don't close this window.</p></div>`;
  return view;
}

function showPaymentSuccess(payment: MockPayment, paymentMethod: "gcash" | "maya", details: { date: string; block: string; time: string; endTime: string; guests: number; orderTotal: number; balanceDue: number }): void {
  const { overlay, card, style } = makePaymentOverlay("Payment successful");
  const reference = payment.reference_number || `FKF-${payment.payment_id}`;
  card.innerHTML = `
    <div class="forkful-success-icon">✓</div><p class="forkful-payment-eyebrow" style="text-align:center">PAYMENT SUCCESSFUL</p>
    <h2 style="text-align:center">Your payment is confirmed!</h2>
    <p class="forkful-payment-copy" style="text-align:center">Your reservation request has been saved and is now waiting for staff approval.</p>
    <div class="forkful-reference"><span>PAYMENT REFERENCE NUMBER</span><strong>${reference.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!) )}</strong></div>
    <div class="forkful-total"><span>Reservation fee paid via ${paymentMethod === "gcash" ? "GCash" : "Maya"}</span><strong>${peso(payment.amount)}</strong></div>
    <div class="forkful-pos-totals"><div><span>Order total</span><strong>${peso(details.orderTotal)}</strong></div><div><span>Reservation fee paid</span><strong>${peso(payment.amount)}</strong></div><div><span>Remaining balance at restaurant</span><strong>${peso(details.balanceDue)}</strong></div></div>
    <div class="forkful-success-details"><div><small>Reservation date</small><b>${details.date}</b></div><div><small>Meal period</small><b>${details.block}</b></div><div><small>Reserved time</small><b>${details.time} – ${details.endTime}</b></div><div><small>Guests / status</small><b>${details.guests} · Pending approval</b></div></div>
    <p class="forkful-payment-hint">Please keep this reference number. Forkful staff can use it to verify your payment.</p>
    <div role="status" aria-live="polite" style="margin:16px 0;padding:14px 16px;border:1px solid #eadfcf;border-radius:12px;background:#fbf7f0;text-align:left;color:#4b3730;line-height:1.6">
      <strong style="display:block;margin-bottom:4px;color:#702020">✉ Confirmation email</strong>
      <span>We’re sending a reservation confirmation email to the email address registered to your Forkful account. It may take a few minutes to arrive. If you don’t see it in your inbox, please check your Spam or Junk folder.</span>
    </div>
    <button type="button" class="forkful-payment-primary">View my reservations</button>`;
  card.querySelector("button")!.addEventListener("click", () => window.location.assign("../customer_manage_event/customer_manage_event.html"));
  overlay.addEventListener("click", event => { if (event.target === overlay) { overlay.remove(); style.remove(); window.location.assign("../customer_manage_event/customer_manage_event.html"); } });
}

function showPaymentFailed(payment: MockPayment, paymentMethod: "gcash" | "maya", message: string): Promise<void> {
  return new Promise((resolve) => {
    const { overlay, card, style } = makePaymentOverlay("Payment failed");
    const reference = payment.reference_number || `FKF-${payment.payment_id}`;
    const safeReference = reference.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
    card.innerHTML = `
      <div style="width:58px;height:58px;border-radius:50%;display:grid;place-items:center;margin:8px auto 14px;background:#fde9e7;color:#b42318;font-size:30px;font-weight:900">!</div>
      <p class="forkful-payment-eyebrow" style="text-align:center;color:#b42318">PAYMENT FAILED</p>
      <h2 style="text-align:center">We couldn't process your payment</h2>
      <p class="forkful-payment-copy" style="text-align:center">${message}</p>
      <div class="forkful-reference"><span>PAYMENT REFERENCE NUMBER</span><strong>${safeReference}</strong></div>
      <div class="forkful-total"><span>Attempted payment via ${paymentMethod === "gcash" ? "GCash" : "Maya"}</span><strong>${peso(payment.amount)}</strong></div>
      <p class="forkful-payment-hint">No reservation was created from this declined payment. Keep the reference number if you need help from Forkful.</p>
      <button type="button" class="forkful-payment-primary">Try again</button>
      <button type="button" class="forkful-payment-secondary">Close</button>`;
    const finish = () => { overlay.remove(); style.remove(); resolve(); };
    card.querySelectorAll("button").forEach(button => button.addEventListener("click", finish));
    overlay.addEventListener("click", event => { if (event.target === overlay) finish(); });
  });
}

function delay(ms: number): Promise<void> { return new Promise(resolve => window.setTimeout(resolve, ms)); }

async function openMockCheckout(payment: MockPayment, paymentMethod: "gcash" | "maya", details: { date: string; block: string; time: string; endTime: string; guests: number }, orderLines: CheckoutLine[], orderTotal: number, reservationFeeAmount: number): Promise<"paid" | "cancelled" | "failed"> {
  return new Promise((resolve) => {
    const { overlay, card, style } = makePaymentOverlay("Secure checkout");
    card.classList.add("forkful-payment-card--order");
    card.innerHTML = `
      <button type="button" class="forkful-payment-close" aria-label="Close">&times;</button>
      <p class="forkful-payment-eyebrow">SECURE PAYMENT · SANDBOX</p><h2>Reservation bill</h2>
      <p class="forkful-payment-copy">Table reservation with pre-order · ${details.guests} guest${details.guests === 1 ? "" : "s"}<br>${details.date} · ${details.block} · ${details.time}–${details.endTime}</p>
      <div class="forkful-pos-table-wrap table-responsive table-scroll"><table class="forkful-pos-table table-sticky"><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>${orderLines.map((line) => `<tr><td>${escapeHtml(line.name)}</td><td class="pos-qty">${line.quantity}</td><td>${peso(line.unitPrice)}</td><td>${peso(line.lineTotal)}</td></tr>`).join("")}</tbody></table></div>
      <div class="forkful-pos-totals"><div><span>Order total</span><strong>${peso(orderTotal)}</strong></div><div><span>Reservation fee to pay now</span><strong>${peso(reservationFeeAmount)}</strong></div><div><span>Remaining balance (at restaurant)</span><strong>${peso(orderTotal - reservationFeeAmount)}</strong></div></div>
      <div class="forkful-total"><span>Total to pay now</span><strong>${peso(payment.amount)}</strong></div>
      <p class="forkful-payment-hint">Your reservation fee will be deducted from your final bill.</p>
      <div class="forkful-policy"><b>Reservation payment policy</b><br>Once paid, your request will be sent to staff for approval. If staff rejects your request, the payment will be flagged for refund. Cancellation terms apply.</div>
      <label class="forkful-payment-label" for="forkfulPaymentOtp">SANDBOX OTP</label>
      <input id="forkfulPaymentOtp" class="forkful-payment-input" inputmode="numeric" maxlength="6" placeholder="Enter 123456" autocomplete="one-time-code">
      <p class="forkful-payment-hint">Demo only: 123456 approves; 000000 declines. No real payment is collected.</p><p class="forkful-payment-error" aria-live="polite"></p>
      <button type="button" class="forkful-payment-primary">Pay ${peso(payment.amount)}</button><button type="button" class="forkful-payment-secondary">Cancel payment</button>`;
    let finished = false;
    const finish = async (status: "paid" | "cancelled" | "failed") => { if (finished) return; finished = true; if (status !== "paid") await cancelMockPayment(payment.payment_id); overlay.remove(); style.remove(); resolve(status); };
    card.querySelector(".forkful-payment-close")!.addEventListener("click", () => void finish("cancelled"));
    card.querySelector(".forkful-payment-secondary")!.addEventListener("click", () => void finish("cancelled"));
    card.querySelector<HTMLButtonElement>(".forkful-payment-primary")!.addEventListener("click", async (event) => {
      const otpInput = card.querySelector<HTMLInputElement>("#forkfulPaymentOtp")!;
      const error = card.querySelector<HTMLElement>(".forkful-payment-error")!;
      const payButton = event.currentTarget as HTMLButtonElement;
      const otp = otpInput.value.trim();
      if (!/^\d{6}$/.test(otp)) { error.textContent = "Enter the 6-digit sandbox OTP."; otpInput.focus(); return; }
      payButton.disabled = true;
      const loading = showPaymentLoading(paymentMethod, "Processing payment");
      overlay.remove(); style.remove();
      await delay(900);
      const result = await completeMockPayment(payment.payment_id, otp);
      if (result.error) {
        loading.overlay.remove(); loading.style.remove();
        await showPaymentFailed(payment, paymentMethod, result.error || "The payment could not be confirmed. Please review your order and start a new payment attempt. No reservation was created by this failed attempt.");
        resolve("failed");
        return;
      }
      const raw = result.data as any;
      const status = String(raw?.status ?? raw?.payment_status ?? (raw?.success === false ? "failed" : "paid")).toLowerCase();
      if (["failed", "declined", "cancelled"].includes(status)) {
        loading.overlay.remove(); loading.style.remove();
        await showPaymentFailed(payment, paymentMethod, status === "declined" || status === "failed"
          ? "Your sandbox OTP was declined. Check the code and start a new payment attempt."
          : "This payment attempt was cancelled. You can start a new attempt whenever you're ready.");
        resolve("failed");
        return;
      }
      loading.card.innerHTML = `<div class="forkful-loading"><span class="forkful-payment-eyebrow">SANDBOX · NO REAL MONEY</span><div class="forkful-loader"></div><h2>Saving your booking</h2><p>Payment approved. Saving your reservation…<br>Please don't close this window.</p></div>`;
      await delay(750);
      loading.overlay.remove(); loading.style.remove();
      showPaymentSuccess(payment, paymentMethod, {
        ...details,
        orderTotal,
        balanceDue: Math.max(0, orderTotal - reservationFeeAmount),
      });
      resolve("paid");
    });
  });
}

async function submitPreorderReservation(): Promise<void> {
  if (orderSubmitInProgress || !submitReservationOrderButton) return;
  orderSubmitInProgress = true;
  preorderLoading = true;
  updateOrderSummary();
  try {
    const menuIsValid = await refreshAndValidateSelectedMenu();
    if (!menuIsValid) return;

    const guests = Number(guestSelect?.value ?? 0);
    const quantity = selectedQuantityTotal();
    const orderTotal = currentOrderTotal();
    const fee = reservationFee;
    const lines = currentOrderLines();
    if (!dateInput?.value || !chosenBlock() || !reservationTimeSelect?.value || !selectedTimeAvailable) {
      setPreorderMessage("Your reservation time is no longer available. Go back and choose another time.", true);
      return;
    }
    if (quantity < guests || fee === null || orderTotal < fee || !lines.length) {
      updateOrderSummary();
      return;
    }

    const reviewed = await showPosOrderSummary(lines, orderTotal, fee);
    if (!reviewed) return;

    const customerResult = await getCurrentCustomer();
    if (customerResult.error || !customerResult.data) {
      setPreorderMessage(customerResult.error || "Unable to load your customer profile.", true);
      return;
    }
    const checkoutDetails = await collectReservationCheckoutDetails(customerResult.data.phone ?? "", orderTotal, fee);
    if (!checkoutDetails) return;

    const block = chosenBlock();
    if (!block) return;
    const result = await createReservationPayment({
      reservation_date: dateInput.value,
      time_block: block,
      reservation_time: reservationTimeSelect.value,
      guest_count: guests,
      seating_area: chosenArea(),
      special_requests: notesInput?.value.trim() ?? "",
      mobile_number: checkoutDetails.mobile_number,
      payment_method: checkoutDetails.payment_method,
    });

    if (result.error || !result.data) {
      setPreorderMessage(result.error || "Unable to start payment.", true);
      await refreshAvailability();
      return;
    }

    // The existing payment RPC remains the sole authority for the reservation fee.
    if (Math.round(result.data.amount * 100) !== Math.round(fee * 100)) {
      await cancelMockPayment(result.data.payment_id);
      reservationFee = result.data.amount;
      setPreorderMessage("The reservation fee changed. Review the updated fee and order total before submitting again.", true);
      updateOrderSummary();
      return;
    }

    const attachResult = await attachPreorderToPayment(result.data.payment_id, selectedOrderPayload());
    if (attachResult.error || !attachResult.data) {
      await cancelMockPayment(result.data.payment_id);
      setPreorderMessage(attachResult.error || "Your order could not be validated. Please review it and try again.", true);
      return;
    }
    const validatedOrderTotal = attachResult.data.order_total;
    const validatedReservationFee = attachResult.data.reservation_fee;
    if (Math.round(validatedOrderTotal * 100) !== Math.round(orderTotal * 100)
      || Math.round(validatedReservationFee * 100) !== Math.round(fee * 100)) {
      await cancelMockPayment(result.data.payment_id);
      setPreorderMessage("The menu prices or reservation fee changed during checkout. Review the updated order and submit again.", true);
      return;
    }

    const reservationDateLabel = new Date(`${dateInput.value}T12:00:00`).toLocaleDateString("en-PH", {
      month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila",
    });
    const paymentResult = await openMockCheckout(result.data, checkoutDetails.payment_method, {
      date: reservationDateLabel,
      block: block === "lunch" ? "Lunch" : "Dinner",
      time: timeLabel(reservationTimeSelect.value),
      endTime: timeLabel(addMinutes(reservationTimeSelect.value, 90)),
      guests,
    }, lines, validatedOrderTotal, validatedReservationFee);

    if (paymentResult === "paid") {
      try { sessionStorage.removeItem(PREORDER_DRAFT_KEY); } catch { /* ignore unavailable storage */ }
      selectedQuantities.clear();
      selectedPrices.clear();
      confirmButton && (confirmButton.disabled = true);
      if (submitReservationOrderButton) submitReservationOrderButton.disabled = true;
    } else if (paymentResult === "failed") {
      setPreorderMessage("Payment failed. No reservation or pre-order was saved. Review your order and start a new payment attempt.", true);
      await refreshAvailability();
    } else {
      setPreorderMessage("Payment cancelled. No reservation or pre-order was saved. Your order draft is still here.", true);
      await refreshAvailability();
    }
  } catch (error) {
    setPreorderMessage(error instanceof Error ? error.message : "Unable to submit your pre-order.", true);
  } finally {
    orderSubmitInProgress = false;
    preorderLoading = false;
    updateOrderSummary();
  }
}

async function init(): Promise<void> {
  const session = await requireSession();
  if (!session.data) return;

  if (!form || !dateInput || !guestSelect || !confirmButton || !reservationTimeSelect) {
    console.error("Reservation form is missing required IDs.");
    return;
  }

  dateInput.min = todayLocal();
  dateInput.required = false;
  const { data: closedRows, error: closedDatesError } = await supabase
    .from("closed_dates")
    .select("closed_date,reason")
    .gte("closed_date", dateInput.min);
  if (closedDatesError) {
    showNotice("Restaurant closed dates could not be checked. Refresh the page before booking.", true);
    console.error("Could not load closed restaurant dates:", closedDatesError);
    return;
  }
  closedReservationDates = new Set((closedRows ?? []).map((row: { closed_date: string }) => String(row.closed_date).slice(0, 10)));
  closedDateReasons = new Map<string, string>((closedRows ?? []).map((row: { closed_date: string; reason?: string }) => [String(row.closed_date).slice(0, 10), row.reason || "Restaurant closed"] as [string, string]));

  const params = new URLSearchParams(window.location.search);
  const requestedDate = params.get("date");
  const requestedBlock = params.get("block");
  const requestedTime = params.get("time");
  const requestedArea = params.get("seating_area");
  const requestedGuests = Number(params.get("guests"));

  dateInput.value = requestedDate && requestedDate >= dateInput.min ? requestedDate : dateInput.min;
  if (Number.isInteger(requestedGuests) && requestedGuests >= 1 && requestedGuests <= 8) {
    guestSelect.value = String(requestedGuests);
  }
  if (requestedBlock === "lunch" || requestedBlock === "dinner") {
    const input = document.querySelector<HTMLInputElement>(`input[name="timeBlock"][value="${requestedBlock}"]`);
    if (input) input.checked = true;
  }
  if (requestedArea === "alfresco" || requestedArea === "dine_inside") {
    const input = document.querySelector<HTMLInputElement>(`input[name="seatingArea"][value="${requestedArea}"]`);
    if (input) input.checked = true;
  } else if (!document.querySelector<HTMLInputElement>('input[name="seatingArea"]:checked')) {
    const defaultArea = document.querySelector<HTMLInputElement>('input[name="seatingArea"][value="dine_inside"]');
    if (defaultArea) defaultArea.checked = true;
  }

  const storedPublicSelection = readPublicCalendarSelection();
  restoreSavedDraft();
  const candidatePublicSelection = storedPublicSelection ?? (
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      && (requestedBlock === "lunch" || requestedBlock === "dinner")
      && /^\d{2}:\d{2}$/.test(requestedTime ?? "")
      && (requestedArea === "alfresco" || requestedArea === "dine_inside")
      && Number.isInteger(requestedGuests) && requestedGuests >= 1 && requestedGuests <= 8
      ? { date: requestedDate, guests: requestedGuests, block: requestedBlock, time: requestedTime!, seating_area: requestedArea }
      : null
  );
  const publicSelectionExpired = Boolean(candidatePublicSelection && candidatePublicSelection.date < dateInput.min);
  const publicSelection = publicSelectionExpired ? null : candidatePublicSelection;
  if (publicSelection) {
    dateInput.value = publicSelection.date;
    guestSelect.value = String(publicSelection.guests);
    const publicBlock = document.querySelector<HTMLInputElement>(`input[name="timeBlock"][value="${publicSelection.block}"]`);
    if (publicBlock) publicBlock.checked = true;
    const publicArea = document.querySelector<HTMLInputElement>(`input[name="seatingArea"][value="${publicSelection.seating_area}"]`);
    if (publicArea) publicArea.checked = true;
  }
  if (!dateInput.value || dateInput.value < dateInput.min) dateInput.value = dateInput.min;
  if (closedReservationDates.has(dateInput.value)) {
    const closedDraftDate = dateInput.value;
    dateInput.value = nextOpenReservationDate(closedDraftDate);
    showNotice(`Forkful is closed on ${closedDraftDate}. The reservation date was moved to the next available date.`, true);
  }
  const publicSelectionDateChanged = Boolean(publicSelection && dateInput.value !== publicSelection.date);
  if (publicSelectionExpired) {
    showNotice("Your selected reservation date has passed. Please choose a new date and time.", true);
  }
  calendarMonthCursor = new Date(`${dateInput.value || todayLocal()}T12:00:00`);
  await Promise.all([loadCustomerCalendarMonth(), loadCustomerAnnouncements()]);
  await refreshAvailability();
  const restoreTime = publicSelectionDateChanged || publicSelectionExpired
    ? ""
    : publicSelection?.time || savedDraft?.reservationTime || requestedTime || "";
  if (restoreTime && Array.from(reservationTimeSelect.options).some((option) => option.value === restoreTime && !option.disabled)) {
    reservationTimeSelect.value = restoreTime;
    selectedTimeAvailable = reservationTimeSelect.selectedOptions[0]?.dataset.available === "true";
    confirmButton.disabled = !selectedTimeAvailable;
    updateSummary();
  }
  if (publicSelection || publicSelectionExpired) {
    try { sessionStorage.removeItem(PUBLIC_RESERVATION_SELECTION_KEY); } catch { /* ignore unavailable storage */ }
    saveDraft("reservation");
  }

  dateInput.addEventListener("change", async () => {
    saveDraft("reservation");
    updateSelectedDateAnnouncement();
    renderCustomerCalendar();
    if (!dateInput.value) {
      void refreshAvailability();
      return;
    }
    try {
      if (await checkClosedReservationDate(dateInput.value)) {
        blockClosedReservationDate();
        return;
      }
      await refreshAvailability();
    } catch (error) {
      blockClosedReservationDate();
      showNotice(error instanceof Error ? error.message : "Could not verify this reservation date.", true);
    }
  });
  guestSelect.addEventListener("change", () => {
    saveDraft("reservation");
    void loadCustomerCalendarMonth();
    void refreshAvailability().then(() => {
      if (selectedQuantityTotal() > 0 && selectedQuantityTotal() < Number(guestSelect.value)) {
        showNotice(`Your order currently has ${selectedQuantityTotal()} dishes for ${Number(guestSelect.value)} guests. Add more dishes in the order step.`, true);
      }
    });
  });
  reservationTimeSelect.addEventListener("change", () => {
    selectedTimeAvailable = reservationTimeSelect.selectedOptions[0]?.dataset.available === "true";
    confirmButton.disabled = !selectedTimeAvailable;
    updateSummary();
    saveDraft("reservation");
    showNotice(selectedTimeAvailable ? "Selected time is available for 90 minutes." : "Please choose an available time.", !selectedTimeAvailable);
  });
  [...blockInputs, ...seatingInputs].forEach((input) => {
    input.addEventListener("change", () => {
      updateSummary();
      saveDraft("reservation");
      if (input.name === "seatingArea") void loadCustomerCalendarMonth();
      if (input.name === "seatingArea" || input.name === "timeBlock") void refreshAvailability();
    });
  });
  notesInput?.addEventListener("input", () => { updateSummary(); saveDraft(); });

  confirmButton.addEventListener("click", async () => {
    if (confirmButton.disabled) return;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const block = chosenBlock();
    const reservationTime = reservationTimeSelect.value;
    if (!dateInput.value || !block || !reservationTime || !selectedTimeAvailable) {
      showNotice("Please choose a date, meal period, and available exact reservation time.", true);
      return;
    }
    try {
      if (await checkClosedReservationDate(dateInput.value)) {
        blockClosedReservationDate();
        return;
      }
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not verify this reservation date.", true);
      return;
    }
    await openBookingSummary();
  });

  const bookingSummaryModal = document.querySelector<HTMLElement>("#bookingSummaryModal");
  const closeBookingSummary = () => { if (bookingSummaryModal) bookingSummaryModal.hidden = true; };
  document.querySelector("#bookingSummaryBack")?.addEventListener("click", closeBookingSummary);
  document.querySelector("#bookingSummaryClose")?.addEventListener("click", closeBookingSummary);
  bookingSummaryModal?.addEventListener("click", (event) => { if (event.target === bookingSummaryModal) closeBookingSummary(); });
  document.querySelector("#bookingSummaryConfirm")?.addEventListener("click", async () => {
    closeBookingSummary();
    confirmButton.disabled = true;
    await loadPreorderStep();
    confirmButton.disabled = !selectedTimeAvailable;
    if (!preorderMenuItems.length) setPreorderMessage("No menu items are currently available. You can go back and try again later.", true);
  });
  document.querySelector("#customerCalendarPrevious")?.addEventListener("click", () => {
    calendarMonthCursor = new Date(calendarMonthCursor.getFullYear(), calendarMonthCursor.getMonth() - 1, 1);
    void loadCustomerCalendarMonth();
  });
  document.querySelector("#customerCalendarNext")?.addEventListener("click", () => {
    calendarMonthCursor = new Date(calendarMonthCursor.getFullYear(), calendarMonthCursor.getMonth() + 1, 1);
    void loadCustomerCalendarMonth();
  });
  document.querySelector("#customerCalendarDays")?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-calendar-date]");
    if (!button || !dateInput) return;
    const key = button.dataset.calendarDate ?? "";
    if (!key) return;
    const eventNames = (calendarEvents.get(key) ?? []).map((event) => event.title).filter(Boolean);
    const eventNotice = eventNames.length ? ` Event: ${eventNames.join(", ")}.` : "";
    if (key < todayLocal()) {
      const message = `Past dates cannot be selected for a reservation.${eventNotice}`;
      const calendarNotice = document.querySelector<HTMLElement>("#customerCalendarNotice");
      if (calendarNotice) calendarNotice.textContent = message;
      showNotice(message, true);
      return;
    }
    if (calendarClosedDates.has(key) || closedReservationDates.has(key)) {
      const reason = calendarClosedDates.get(key) || closedDateReasons.get(key) || "Restaurant closed";
      const message = `The restaurant is closed on this date: ${reason}.${eventNotice}`;
      const calendarNotice = document.querySelector<HTMLElement>("#customerCalendarNotice");
      if (calendarNotice) calendarNotice.textContent = message;
      showNotice(message, true);
      return;
    }
    if (calendarAvailability.get(key) === "fully_booked") {
      const message = `No tables are available on this date for your selected party size and seating area.${eventNotice}`;
      const calendarNotice = document.querySelector<HTMLElement>("#customerCalendarNotice");
      if (calendarNotice) calendarNotice.textContent = message;
      showNotice(message, true);
      return;
    }
    dateInput.value = key;
    calendarMonthCursor = new Date(`${key}T12:00:00`);
    const calendarNotice = document.querySelector<HTMLElement>("#customerCalendarNotice");
    if (calendarNotice) calendarNotice.textContent = "";
    renderCustomerCalendar();
    updateSelectedDateAnnouncement();
    saveDraft("reservation");
    void refreshAvailability();
  });

  backToReservationButton?.addEventListener("click", returnToReservation);
  preorderMenu?.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-order-action]");
    if (!target) return;
    const id = Number(target.dataset.menuItemId);
    const action = target.dataset.orderAction;
    const item = preorderMenuItems.find((menuItem) => menuItem.id === id);
    if (!item || !Number.isInteger(id)) return;
    const current = selectedQuantities.get(id) ?? 0;
    if (action === "plus") {
      if (!item.is_available) return;
      if (current === 0) selectedPrices.set(id, item.price);
      selectedQuantities.set(id, current + 1);
    } else if (action === "minus") {
      if (current <= 1) {
        selectedQuantities.delete(id);
        selectedPrices.delete(id);
      } else {
        selectedQuantities.set(id, current - 1);
      }
    }
    renderPreorderMenu();
    updateOrderSummary();
    saveDraft("order");
  });
  submitReservationOrderButton?.addEventListener("click", () => void submitPreorderReservation());

  if (!publicSelectionExpired && !publicSelectionDateChanged
    && (publicSelection || savedDraft?.step === "order") && selectedTimeAvailable) {
    await loadPreorderStep();
  }
  updateSummary();
  saveDraft(orderStepVisible ? "order" : "reservation");
}

void init();
