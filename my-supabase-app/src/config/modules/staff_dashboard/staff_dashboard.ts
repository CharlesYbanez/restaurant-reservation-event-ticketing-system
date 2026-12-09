import { showTableSkeleton, showCardSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { confirmModal, showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import {
  requireStaff,
  logoutStaff,
  protectBackForwardCache,
  type StaffContext,
} from "../shared/staffSession.ts";

type Booking = {
  reservation_id: number;
  reservation_date: string;
  reservation_time: string | null;
  time_block: string;
  guest_count: number;
  status: string;
  available_table_id: number | null;
  customeraccountdb: { first_name: string; last_name: string } | null;
  available_tables: { table_number: string } | null;
};

type Activity = {
  log_id: number;
  action: string;
  description: string;
  created_at: string;
};

// FORKFUL: Keep dashboard elements nullable so a missing optional button
// cannot stop the dashboard and activity log from initializing.
const body = document.querySelector<HTMLTableSectionElement>("#bookings-table-body");
const activityList = document.querySelector<HTMLElement>("#activity-log-list");
const activityMessage = document.querySelector<HTMLElement>("#activity-message");
const period = document.querySelector<HTMLSelectElement>("#activityPeriodFilter");
const olderButton = document.querySelector<HTMLButtonElement>("#loadOlderActivityButton");
const refreshButton = document.querySelector<HTMLButtonElement>("#refreshActivityButton");
const logoutButton = document.querySelector<HTMLButtonElement>("#logoutButton");

let staff: StaffContext | null = null;
let offset = 0;
let more = true;
let busy = false;

function todayPH(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

function showActivityMessage(message: string): void {
  if (activityMessage) activityMessage.textContent = message;
}

async function loadBookings(): Promise<void> {
  if (!body) {
    console.error("Forkful staff dashboard: #bookings-table-body was not found.");
    return;
  }

  const date = todayPH();
  const dateText = document.querySelector<HTMLElement>("#current-date-text");
  setLoadedText(dateText, new Date(`${date}T12:00:00+08:00`).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "full",
  }));

  showTableSkeleton(body, 6, 4);

  try {
    const { data, error } = await supabase
      .from("tablereservationdb")
      .select("reservation_id,reservation_date,reservation_time,time_block,guest_count,status,available_table_id,customeraccountdb(first_name,last_name),available_tables(table_number)")
      .eq("reservation_date", date);

    if (error) throw error;

    const rows = (data ?? []) as unknown as Booking[];
    rows.sort((a, b) =>
      (a.time_block ?? "").localeCompare(b.time_block ?? "") ||
      String(a.available_tables?.table_number ?? "").localeCompare(
        String(b.available_tables?.table_number ?? ""),
        undefined,
        { numeric: true },
      ),
    );

    if (!rows.length) {
      finishSkeleton(body);
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No bookings for today.</td></tr>';
      return;
    }

    finishSkeleton(body);
    body.innerHTML = rows.map((row) => {
      const normalized = String(row.status ?? "unknown").trim().toLowerCase();
      const safeStatus = ["pending", "approved", "rejected", "cancelled", "done", "no_show"].includes(normalized)
        ? normalized
        : "unknown";
      const statusLabel = safeStatus === "no_show" ? "No Show" : safeStatus.charAt(0).toUpperCase() + safeStatus.slice(1);
      const customerName = row.customeraccountdb
        ? `${row.customeraccountdb.first_name} ${row.customeraccountdb.last_name}`
        : "Customer";
      const tableName = row.available_tables?.table_number
        ? `Table ${row.available_tables.table_number}`
        : "Not assigned";
      const blockName = row.time_block === "lunch" ? "Lunch · 12 PM–5 PM" : "Dinner · 5 PM–11 PM";

      return `<tr>
        <td>${esc(customerName)}</td>
        <td>${esc(tableName)}</td>
        <td>${row.guest_count}</td>
        <td>${esc(blockName)}</td>
        <td>Customer Request</td>
        <td><span class="status-badge status-${safeStatus}">${esc(statusLabel)}</span></td>
      </tr>`;
    }).join("");
  } catch (error) {
    finishSkeleton(body);
    body.innerHTML = '<tr><td colspan="6">Bookings could not be loaded. See the notification for details.</td></tr>';
    showResultModal(error instanceof Error ? error.message : "Unknown error", "error", "Could not load today’s bookings");
  }
}

function getActivityRange(periodValue: string): { start: string | null; end: string } {
  const today = todayPH();
  const endDate = new Date(`${today}T00:00:00+08:00`);
  endDate.setDate(endDate.getDate() + 1);
  const end = endDate.toISOString();

  if (periodValue === "all") return { start: null, end };
  if (periodValue === "month") return { start: `${today.slice(0, 7)}-01T00:00:00+08:00`, end };

  const weekday = new Date().toLocaleDateString("en-US", {
    timeZone: "Asia/Manila",
    weekday: "short",
  });
  const daysSinceMonday = ({ Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<string, number>)[weekday] ?? 0;
  const monday = new Date(`${today}T00:00:00+08:00`);
  monday.setDate(monday.getDate() - daysSinceMonday);
  return { start: monday.toISOString(), end };
}

async function loadActivity(reset: boolean): Promise<void> {
  if (!staff || busy) return;

  if (!activityList) {
    showActivityMessage("Unable to display activity: #activity-log-list is missing from the page.");
    return;
  }

  if (reset) {
    offset = 0;
    more = true;
    showCardSkeleton(activityList, 3);
  }
  if (!more) return;

  busy = true;
  if (olderButton) olderButton.disabled = true;
  if (refreshButton) refreshButton.disabled = true;
  showActivityMessage("Loading activity…");

  try {
    const selectedPeriod = period?.value ?? "week";
    const dateRange = getActivityRange(selectedPeriod);

    let query = supabase
      .from("activitylogdb")
      .select("log_id,action,description,created_at")
      .eq("actor_employee_id", staff.employee_id)
      .lt("created_at", dateRange.end)
      .order("created_at", { ascending: false })
      .order("log_id", { ascending: false })
      .range(offset, offset + 19);

    if (dateRange.start) query = query.gte("created_at", dateRange.start);

    const { data, error } = await query;
    if (error) throw error;

    const rows = (data ?? []) as Activity[];
    if (reset) { finishSkeleton(activityList); activityList.replaceChildren(); }

    if (!rows.length && offset === 0) {
      activityList.innerHTML = "<p>No activity found for this period.</p>";
    } else if (rows.length) {
      activityList.insertAdjacentHTML("beforeend", rows.map((activity) => {
        const action = esc(String(activity.action ?? "Activity").replace(/_/g, " "));
        const description = esc(activity.description || "No description provided.");
        const timestamp = esc(new Date(activity.created_at).toLocaleString("en-PH", {
          timeZone: "Asia/Manila",
          dateStyle: "medium",
          timeStyle: "short",
        }));
        return `<article class="activity-entry" style="padding:.8rem;border:1px solid #ddd;border-radius:8px;margin-bottom:.65rem">
          <strong>${action}</strong>
          <small style="float:right">${timestamp}</small>
          <p>${description}</p>
        </article>`;
      }).join(""));
    }

    offset += rows.length;
    more = rows.length === 20;
    if (olderButton) olderButton.style.display = more ? "" : "none";
    showActivityMessage(`Showing ${offset} entr${offset === 1 ? "y" : "ies"}.`);
  } catch (error) {
    finishSkeleton(activityList);
    if (reset && activityList) activityList.textContent = "Activity could not be loaded. See the notification for details.";
    showActivityMessage("Activity could not be loaded.");
    showResultModal(error instanceof Error ? error.message : "Unknown error", "error", "Could not load activity");
    console.error("Forkful staff activity log query failed:", error);
  } finally {
    busy = false;
    if (olderButton) olderButton.disabled = false;
    if (refreshButton) refreshButton.disabled = false;
  }
}

// FORKFUL: Bind optional controls only when the matching HTML element exists.
period?.addEventListener("change", () => void loadActivity(true));
olderButton?.addEventListener("click", () => void loadActivity(false));
refreshButton?.addEventListener("click", () => void loadActivity(true));
logoutButton?.addEventListener("click", async () => {
  if (!staff) return;
  const confirmed = await confirmModal({
    title: "Log out?",
    message: "Are you sure you want to end your staff session?",
    confirmText: "Log out"
  });
  if (!confirmed) return;
  setButtonLoading(logoutButton, true, "Signing out…");
  try {
    await logoutStaff(staff);
  } catch (error) {
    setButtonLoading(logoutButton, false);
    showResultModal(error instanceof Error ? error.message : "Unable to log out. Please try again.", "error", "Unable to log out");
  }
});

let staffCalendarCursor = new Date();
let staffCalendarEvents = new Map<string, string[]>();
let staffCalendarClosed = new Map<string, string>();
function staffDateKey(date: Date): string { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`; }
async function loadStaffCalendar(): Promise<void> {
  const host = document.querySelector<HTMLElement>("#staffCalendarDays");
  const month = document.querySelector<HTMLElement>("#staffCalendarMonth");
  const notice = document.querySelector<HTMLElement>("#staffCalendarNotice");
  if (!host || !month) return;
  month.textContent = staffCalendarCursor.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
  const first = new Date(staffCalendarCursor.getFullYear(), staffCalendarCursor.getMonth(), 1);
  first.setDate(first.getDate() - first.getDay());
  const start = staffDateKey(first);
  const endDate = new Date(first); endDate.setDate(endDate.getDate()+41);
  const end = staffDateKey(endDate);
  try {
    const [events, closed] = await Promise.all([
      supabase.from("restauranteventsdb").select("title,event_date,status,is_archived").gte("event_date",start).lte("event_date",end).eq("status","upcoming").eq("is_archived",false),
      supabase.from("closed_dates").select("closed_date,reason").gte("closed_date",start).lte("closed_date",end),
    ]);
    if (events.error) throw events.error;
    if (closed.error) throw closed.error;
    staffCalendarEvents = new Map();
    for (const event of events.data ?? []) { const key=String(event.event_date).slice(0,10); const list=staffCalendarEvents.get(key)??[]; list.push(event.title); staffCalendarEvents.set(key,list); }
    staffCalendarClosed = new Map<string, string>((closed.data ?? []).map((item) => [String(item.closed_date).slice(0,10), item.reason || "Restaurant closed"] as [string, string]));
    host.innerHTML = Array.from({length:42},(_,i)=>{ const d=new Date(first); d.setDate(first.getDate()+i); const key=staffDateKey(d); const outside=d.getMonth()!==staffCalendarCursor.getMonth(); const hasEvent=staffCalendarEvents.has(key); const isClosed=staffCalendarClosed.has(key); return `<button type="button" class="staff-calendar-day${outside?" outside":""}${hasEvent?" has-event":""}${isClosed?" is-closed":""}" data-staff-calendar-date="${key}" aria-label="${esc(key)}${hasEvent?", event":""}${isClosed?", closed":""}">${d.getDate()}</button>`; }).join("");
    host.querySelectorAll<HTMLButtonElement>("[data-staff-calendar-date]").forEach((button)=>button.addEventListener("click",()=>{ const key=button.dataset.staffCalendarDate??""; host.querySelectorAll(".selected").forEach((el)=>el.classList.remove("selected")); button.classList.add("selected"); const eventNames=staffCalendarEvents.get(key)??[]; const reason=staffCalendarClosed.get(key); if(notice) notice.textContent=[reason?`Closed: ${reason}`:"",eventNames.length?`Events: ${eventNames.join(", ")}`:""].filter(Boolean).join(" · ") || "No event or closure recorded for this date."; }));
    if (notice) notice.textContent = "Select a marked date to see the event name or closure reason.";
  } catch (error) {
    host.textContent = "Calendar could not be loaded. See the notification for details.";
    if (notice) notice.textContent = "Calendar information is temporarily unavailable.";
    showResultModal(error instanceof Error ? error.message : "Unable to load restaurant calendar.", "error", "Could not load restaurant calendar");
  }
}

document.querySelector("#staffCalendarPrevious")?.addEventListener("click",()=>{staffCalendarCursor=new Date(staffCalendarCursor.getFullYear(),staffCalendarCursor.getMonth()-1,1);void loadStaffCalendar();});
document.querySelector("#staffCalendarNext")?.addEventListener("click",()=>{staffCalendarCursor=new Date(staffCalendarCursor.getFullYear(),staffCalendarCursor.getMonth()+1,1);void loadStaffCalendar();});

async function init(): Promise<void> {
  protectBackForwardCache();

  // FORKFUL: Report missing required dashboard containers without crashing.
  if (!body) console.error("Forkful staff dashboard is missing #bookings-table-body.");
  if (!activityList) showActivityMessage("Activity log container is missing from the dashboard HTML.");

  staff = await requireStaff();
  if (!staff) return;

  const welcome = document.querySelector<HTMLElement>("#welcome-heading");
  setLoadedText(welcome, `Welcome Back, ${staff.first_name}!`);

  await Promise.all([loadBookings(), loadActivity(true), loadStaffCalendar()]);
}

void init();
