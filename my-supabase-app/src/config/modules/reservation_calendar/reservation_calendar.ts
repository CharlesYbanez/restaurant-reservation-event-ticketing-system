import { showGridSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { showResultModal } from "../shared/forkfulUI.ts";
import { getReservationTimeSlots, type ReservationSlotAvailability, type SeatingArea, type ReservationTimeBlock } from "../../../services/reservationWorkflowService";

type DayAvailability = {
  reservation_date: string;
  date_status: "past" | "available" | "limited" | "fully_booked" | "closed";
  lunch_available_count: number;
  lunch_total_count: number;
  dinner_available_count: number;
  dinner_total_count: number;
};

const guestSelect = document.querySelector<HTMLSelectElement>("#guestCount")!;
const calendarGrid = document.querySelector<HTMLElement>("#calendarGrid")!;
const monthLabel = document.querySelector<HTMLElement>("#monthLabel")!;
const calendarNotice = document.querySelector<HTMLElement>("#calendarNotice")!;
const blockPanel = document.querySelector<HTMLElement>("#blockPanel")!;
const selectedDateLabel = document.querySelector<HTMLElement>("#selectedDateLabel")!;
const lunchAvailability = document.querySelector<HTMLElement>("#lunchAvailability")!;
const dinnerAvailability = document.querySelector<HTMLElement>("#dinnerAvailability")!;
const continueButton = document.querySelector<HTMLButtonElement>("#continueButton")!;
const continueButtonText = document.querySelector<HTMLElement>("#continueButtonText");
const continueSpinner = document.querySelector<HTMLElement>("#continueSpinner");
const reservationTimeField = document.querySelector<HTMLElement>("#reservationTimeField")!;
const reservationTimeSelect = document.querySelector<HTMLSelectElement>("#calendarReservationTime")!;
const reservationTimeHint = document.querySelector<HTMLElement>("#calendarReservationTimeHint")!;
const blockButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-block]"));

const today = new Date();
today.setHours(0, 0, 0, 0);
let monthCursor = new Date(today.getFullYear(), today.getMonth(), 1);
let selectedDate = "";
let selectedBlock: ReservationTimeBlock | "" = "";
let daysCache = new Map<string, DayAvailability>();
let closedDates = new Set<string>();
let loadToken = 0;
let slotLoadToken = 0;
let selectedTimeAvailable = false;
let continuing = false;
const PUBLIC_RESERVATION_SELECTION_KEY = "forkful-public-reservation-selection-v1";

function seatingArea(): SeatingArea {
  return document.querySelector<HTMLInputElement>('input[name="seatingArea"]:checked')!.value as SeatingArea;
}
function localDateString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function monthStartMonday(date: Date): Date {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const mondayOffset = (first.getDay() + 6) % 7;
  first.setDate(first.getDate() - mondayOffset);
  return first;
}

function addMinutes(time: string, amount: number): string {
  const [hours, minutes] = time.slice(0, 5).split(":").map(Number);
  const total = (hours * 60 + minutes + amount) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function timeLabel(time: string): string {
  const [hours, minutes] = time.slice(0, 5).split(":").map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString("en-PH", {
    hour: "numeric", minute: "2-digit",
  });
}

function updateContinueButton(): void {
  continueButton.disabled = continuing || !selectedDate || !selectedBlock
    || !guestSelect.value || !reservationTimeSelect.value || !selectedTimeAvailable;
  continueButton.setAttribute("aria-busy", String(continuing));
  if (continueButtonText) continueButtonText.textContent = continuing ? "Checking availability…" : "Continue with selected time";
  continueSpinner?.classList.toggle("d-none", !continuing);
}

function resetTimeSelection(message = "Choose Lunch or Dinner first"): void {
  slotLoadToken += 1;
  reservationTimeField.hidden = !selectedBlock;
  selectedTimeAvailable = false;
  reservationTimeSelect.disabled = true;
  reservationTimeSelect.innerHTML = `<option value="">${message}</option>`;
  reservationTimeHint.textContent = "Choose a meal period to view exact available start times.";
  updateContinueButton();
}

async function refreshTimeSlots(): Promise<void> {
  if (!selectedDate || !selectedBlock) {
    resetTimeSelection();
    return;
  }

  const token = ++slotLoadToken;
  reservationTimeField.hidden = false;
  const previouslySelected = reservationTimeSelect.value;
  selectedTimeAvailable = false;
  reservationTimeSelect.disabled = true;
  reservationTimeSelect.innerHTML = '<option value="">Checking available times…</option>';
  updateContinueButton();

  const result = await getReservationTimeSlots(
    selectedDate,
    selectedBlock,
    Number(guestSelect.value),
    seatingArea(),
  );
  if (token !== slotLoadToken) return;

  if (result.error || !result.data) {
    reservationTimeSelect.innerHTML = '<option value="">Availability could not be checked</option>';
    reservationTimeHint.textContent = "Refresh the page or try another date.";
    const message = result.error || "Exact reservation times could not be loaded.";
    calendarNotice.textContent = "";
    showResultModal(message, "error", "Availability could not be checked");
    updateContinueButton();
    return;
  }

  const slots: ReservationSlotAvailability[] = result.data;
  const availableCount = slots.filter((slot) => slot.is_available).length;
  reservationTimeSelect.innerHTML = '<option value="">Select an available time</option>';

  if (!slots.length || availableCount === 0) {
    reservationTimeSelect.innerHTML = '<option value="">No available times for this selection</option>';
    reservationTimeSelect.disabled = true;
    reservationTimeHint.textContent = `No free ${Math.ceil(Number(guestSelect.value) / 2) * 2}-seat table is available for this meal period. Try another date or seating area.`;
    calendarNotice.textContent = "";
    updateContinueButton();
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
  reservationTimeHint.textContent = `${availableCount} available start time${availableCount === 1 ? "" : "s"}. Your party is matched to an exact ${Math.ceil(Number(guestSelect.value) / 2) * 2}-seat table. Each booking lasts 90 minutes and starts every 30 minutes.`;
  calendarNotice.textContent = selectedTimeAvailable ? "" : "Choose one of the available exact reservation times.";
  updateContinueButton();
}

async function loadMonth(): Promise<void> {
  const token = ++loadToken;
  selectedDate = "";
  selectedBlock = "";
  blockPanel.hidden = true;
  resetTimeSelection();
  calendarNotice.textContent = "";
  showGridSkeleton(calendarGrid, 42);
  setLoadedText(monthLabel, monthCursor.toLocaleDateString(undefined, { month: "long", year: "numeric" }));
  const gridStart = monthStartMonday(monthCursor);
  const startDate = localDateString(gridStart);
  const endDate = new Date(gridStart);
  endDate.setDate(endDate.getDate() + 41);
  let availabilityResult: any;
  let closedDatesResult: any;
  try {
    [availabilityResult, closedDatesResult] = await Promise.all([
      supabase.rpc("get_reservation_calendar_availability", {
        p_start_date: startDate,
        p_days: 42,
        p_guest_count: Number(guestSelect.value),
        p_seating_area: seatingArea(),
      }),
      supabase.from("closed_dates").select("closed_date")
        .gte("closed_date", startDate).lte("closed_date", localDateString(endDate)),
    ]);
  } catch (error) {
    if (token !== loadToken) return;
    finishSkeleton(calendarGrid);
    calendarGrid.innerHTML = '<p class="calendar-message">Availability could not be loaded. Please refresh or try again later.</p>';
    const message = error instanceof Error ? error.message : "Could not verify restaurant availability.";
    calendarNotice.textContent = "";
    showResultModal(message, "error", "Calendar could not be loaded");
    return;
  }
  if (token !== loadToken) return;
  if (availabilityResult.error || closedDatesResult.error) {
    finishSkeleton(calendarGrid);
    calendarGrid.innerHTML = '<p class="calendar-message">Availability could not be loaded. Please refresh or try again later.</p>';
    const message = availabilityResult.error?.message ?? closedDatesResult.error?.message ?? "Could not verify restaurant closure dates.";
    calendarNotice.textContent = "";
    showResultModal(message, "error", "Calendar could not be loaded");
    return;
  }
  closedDates = new Set((closedDatesResult.data ?? []).map((row: { closed_date: string }) => String(row.closed_date).slice(0, 10)));
  daysCache = new Map((availabilityResult.data as DayAvailability[] ?? []).map((day) => [
    day.reservation_date,
    closedDates.has(day.reservation_date) ? { ...day, date_status: "closed" as DayAvailability["date_status"] } : day,
  ]));
  renderCalendar(gridStart);
}

function renderCalendar(gridStart: Date): void {
  finishSkeleton(calendarGrid);
  calendarGrid.innerHTML = "";
  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);
    const dateString = localDateString(date);
    const day = daysCache.get(dateString);
    const outside = date.getMonth() !== monthCursor.getMonth();
    const status = day?.date_status ?? "fully_booked";
    const disabled = !day || status === "past" || status === "fully_booked" || closedDates.has(dateString);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `calendar-day ${status}${outside ? " outside-month" : ""}`;
    button.disabled = disabled;
    button.dataset.date = dateString;
    const label = closedDates.has(dateString) ? "Closed" : status === "past" ? "Past" : status === "fully_booked" ? "Full" : status === "limited" ? "Limited" : "Available";
    button.setAttribute("aria-label", `${date.toLocaleDateString(undefined, { dateStyle: "full" })}: ${label}`);
    button.innerHTML = `<span class="day-number">${date.getDate()}</span><span class="day-status">${label}</span>`;
    button.addEventListener("click", () => void chooseDate(dateString));
    calendarGrid.appendChild(button);
  }
}

async function chooseDate(date: string): Promise<void> {
  if (closedDates.has(date)) {
    selectedDate = "";
    selectedBlock = "";
    resetTimeSelection();
    blockPanel.hidden = true;
    calendarNotice.textContent = "";
    showResultModal("The restaurant is closed on this date. Please choose another date.", "warning", "Restaurant closed");
    return;
  }
  // Re-check the selected date so a closure made after the month loaded cannot be bypassed.
  const { data: closure, error: closureError } = await supabase.from("closed_dates")
    .select("closed_date").eq("closed_date", date).maybeSingle();
  if (closureError) {
    calendarNotice.textContent = "";
    showResultModal("Could not verify whether the restaurant is open on this date. Please try again.", "error", "Date could not be verified");
    return;
  }
  if (closure) {
    closedDates.add(date);
    const cachedDay = daysCache.get(date);
    if (cachedDay) daysCache.set(date, { ...cachedDay, date_status: "closed" });
    selectedDate = "";
    selectedBlock = "";
    resetTimeSelection();
    renderCalendar(monthStartMonday(monthCursor));
    blockPanel.hidden = true;
    calendarNotice.textContent = "";
    showResultModal("The restaurant is closed on this date. Please choose another date.", "warning", "Restaurant closed");
    return;
  }
  selectedDate = date;
  selectedBlock = "";
  resetTimeSelection();
  blockButtons.forEach((button) => button.classList.remove("selected"));
  const parsed = new Date(`${date}T12:00:00`);
  selectedDateLabel.textContent = parsed.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  blockPanel.hidden = false;
  lunchAvailability.textContent = "Checking…";
  dinnerAvailability.textContent = "Checking…";
  blockButtons.forEach((button) => button.disabled = true);
  calendarGrid.querySelectorAll<HTMLButtonElement>(".calendar-day").forEach((button) => button.classList.toggle("selected", button.dataset.date === date));

  const { data, error } = await supabase.rpc("get_reservation_block_availability", {
    p_reservation_date: date,
    p_guest_count: Number(guestSelect.value),
    p_seating_area: seatingArea(),
  });
  if (error) {
    blockButtons.forEach((button) => { button.disabled = false; });
    calendarNotice.textContent = "";
    showResultModal(`Couldn't check the selected date: ${error.message}`, "error", "Availability could not be checked");
    return;
  }
  const rows = data as Array<{ time_block: ReservationTimeBlock; total_suitable_tables: number; available_table_count: number; availability_status: string }>;
  for (const row of rows) {
    const button = blockButtons.find((item) => item.dataset.block === row.time_block)!;
    const label = row.time_block === "lunch" ? lunchAvailability : dinnerAvailability;
    label.textContent = row.available_table_count === 0
      ? "Fully booked"
      : `${row.available_table_count} of ${row.total_suitable_tables} suitable tables available`;
    button.disabled = row.available_table_count === 0;
  }
  calendarNotice.textContent = "";
}

async function chooseBlock(block: ReservationTimeBlock): Promise<void> {
  const button = blockButtons.find((item) => item.dataset.block === block);
  if (!button || button.disabled) return;
  selectedBlock = block;
  resetTimeSelection("Checking available times…");
  blockButtons.forEach((item) => item.classList.toggle("selected", item === button));
  await refreshTimeSlots();
}

blockButtons.forEach((button) => button.addEventListener("click", () => {
  if (button.disabled) return;
  void chooseBlock(button.dataset.block as ReservationTimeBlock);
}));

reservationTimeSelect.addEventListener("change", () => {
  selectedTimeAvailable = reservationTimeSelect.selectedOptions[0]?.dataset.available === "true";
  calendarNotice.textContent = selectedTimeAvailable
    ? "Selected time is available for 90 minutes."
    : "Please choose an available exact reservation time.";
  updateContinueButton();
});

async function refreshCalendarPreferences(): Promise<void> {
  const previousDate = selectedDate;
  const previousBlock = selectedBlock;
  await loadMonth();
  if (!previousDate || !daysCache.has(previousDate) || closedDates.has(previousDate)) return;
  await chooseDate(previousDate);
  if (previousBlock) await chooseBlock(previousBlock);
}

document.querySelector<HTMLButtonElement>("#previousMonth")!.addEventListener("click", () => {
  monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1);
  const thisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  if (monthCursor < thisMonth) monthCursor = thisMonth;
  void loadMonth();
});
document.querySelector<HTMLButtonElement>("#nextMonth")!.addEventListener("click", () => {
  monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1);
  void loadMonth();
});
guestSelect.addEventListener("change", () => void refreshCalendarPreferences());
document.querySelectorAll<HTMLInputElement>('input[name="seatingArea"]').forEach((input) => input.addEventListener("change", () => void refreshCalendarPreferences()));

continueButton.addEventListener("click", async () => {
  const selectedTime = reservationTimeSelect.value;
  if (continuing || !selectedDate || !selectedBlock || !guestSelect.value || !selectedTime || !selectedTimeAvailable) return;

  continuing = true;
  updateContinueButton();
  calendarNotice.textContent = "Verifying your selected reservation time…";
  try {
    const { data: closure, error: closureError } = await supabase.from("closed_dates")
      .select("closed_date").eq("closed_date", selectedDate).maybeSingle();
    if (closureError) throw new Error("Could not verify the restaurant calendar. Please try again.");
    if (closure) {
      closedDates.add(selectedDate);
      selectedDate = "";
      selectedBlock = "";
      blockPanel.hidden = true;
      resetTimeSelection();
      renderCalendar(monthStartMonday(monthCursor));
      calendarNotice.textContent = "";
      showResultModal("The restaurant is closed on this date. Please choose another date.", "warning", "Restaurant closed");
      return;
    }

    // FORKFUL: Recheck the exact start time immediately before handing off to checkout.
    const latestSlots = await getReservationTimeSlots(
      selectedDate, selectedBlock, Number(guestSelect.value), seatingArea(),
    );
    if (latestSlots.error || !latestSlots.data) {
      throw new Error(latestSlots.error || "Could not verify the selected reservation time.");
    }
    const latestSelection = latestSlots.data.find((slot) => slot.reservation_time.slice(0, 5) === selectedTime);
    if (!latestSelection?.is_available) {
      calendarNotice.textContent = "";
      showResultModal("That reservation time is no longer available. Please choose another time.", "warning", "Time no longer available");
      selectedTimeAvailable = false;
      reservationTimeSelect.value = "";
      await refreshTimeSlots();
      return;
    }

    const area = seatingArea();
    const selection = {
      date: selectedDate,
      guests: Number(guestSelect.value),
      block: selectedBlock,
      time: selectedTime,
      seating_area: area,
    };
    try {
      sessionStorage.setItem(PUBLIC_RESERVATION_SELECTION_KEY, JSON.stringify(selection));
    } catch {
      // The return URL also carries the selection if browser storage is unavailable.
    }

    const params = new URLSearchParams({
      date: selection.date,
      block: selection.block,
      time: selection.time,
      seating_area: selection.seating_area,
      guests: String(selection.guests),
    });
    const returnTo = `../customer_reservation/customer_reservation.html?${params.toString()}`;
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      window.location.assign(`../login/login.html?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }
    window.location.assign(returnTo);
  } catch (error) {
    calendarNotice.textContent = "";
    showResultModal(error instanceof Error ? error.message : "Unable to continue with this reservation. Please try again.", "error", "Could not continue");
  } finally {
    continuing = false;
    updateContinueButton();
  }
});

void loadMonth();
