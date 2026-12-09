import { supabase } from "../../../supabase.ts";
import { requireStaff, protectBackForwardCache } from "../shared/staffSession.ts";
import { setButtonLoading } from "../shared/forkfulUI.ts";
import { matchesTextAndDateSearch } from "../shared/dateSearch.ts";

type Related<T> = T | T[] | null;
type RegistrationRow = {
  registration_id: number;
  event_id: number;
  customer_id: number;
  ticket_qty: number;
  status: string;
  confirmation_code: string | null;
  created_at: string;
  restauranteventsdb?: Related<{ title?: string; event_date?: string; start_time?: string; end_time?: string; location?: string }>;
  customeraccountdb?: Related<{ first_name?: string; last_name?: string; email?: string; phone?: string }>;
};

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
let registrations: RegistrationRow[] = [];
let busy = false;

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
function one<T>(value: Related<T> | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}
function eventOf(row: RegistrationRow) { return one(row.restauranteventsdb); }
function customerOf(row: RegistrationRow) { return one(row.customeraccountdb); }
function customerName(row: RegistrationRow): string {
  const customer = customerOf(row);
  return [customer?.first_name, customer?.last_name].filter(Boolean).join(" ") || "Customer";
}
function eventTitle(row: RegistrationRow): string {
  return eventOf(row)?.title || `Event #${row.event_id}`;
}
function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T12:00:00+08:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" });
}
function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const parts = value.slice(0, 5).split(":").map(Number);
  const date = new Date(2000, 0, 1, parts[0] || 0, parts[1] || 0);
  return date.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
}
function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
}
function setMessage(message: string): void {
  const element = $("#eventRegistrationsMessage");
  if (element) element.textContent = message;
}

function refreshEventFilter(): void {
  const select = $("#eventRegistrationEventFilter") as HTMLSelectElement | null;
  if (!select) return;
  const selected = select.value || "all";
  const unique = new Map<number, string>();
  registrations.forEach(row => unique.set(row.event_id, eventTitle(row)));
  const options = [...unique.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  select.innerHTML = '<option value="all">All events</option>' + options.map(([id, title]) => `<option value="${id}">${esc(title)}</option>`).join("");
  select.value = [...unique.keys()].some(id => String(id) === selected) ? selected : "all";
}

function filteredRegistrations(): RegistrationRow[] {
  const search = $("#eventRegistrationSearch") as HTMLInputElement | null;
  const eventFilter = $("#eventRegistrationEventFilter") as HTMLSelectElement | null;
  const statusFilter = $("#eventRegistrationStatusFilter") as HTMLSelectElement | null;
  const from = ($("#eventRegistrationDateFrom") as HTMLInputElement | null)?.value || "";
  const to = ($("#eventRegistrationDateTo") as HTMLInputElement | null)?.value || "";
  const query = (search?.value || "").trim().toLowerCase();
  const eventId = eventFilter?.value || "all";
  const status = statusFilter?.value || "all";
  return registrations.filter(row => {
    const event = eventOf(row);
    const customer = customerOf(row);
    const eventDate = event?.event_date || "";
    const matchesSearch = matchesTextAndDateSearch(query,
      [row.registration_id, row.confirmation_code, eventTitle(row), customerName(row), customer?.email, customer?.phone, row.status],
      [eventDate, row.created_at]);
    return (eventId === "all" || String(row.event_id) === eventId)
      && (status === "all" || row.status.toLowerCase() === status)
      && (!from || eventDate >= from)
      && (!to || eventDate <= to)
      && matchesSearch;
  });
}

function renderRegistrations(): void {
  const body = $("#eventRegistrationsBody");
  if (!body) return;
  const rows = filteredRegistrations();
  body.innerHTML = rows.length ? rows.map(row => {
    const event = eventOf(row);
    const code = row.confirmation_code || `#${row.registration_id}`;
    const status = row.status.toLowerCase();
    return `<tr>
      <td>${esc(code)}</td>
      <td>${esc(eventTitle(row))}</td>
      <td>${esc(customerName(row))}</td>
      <td>${Number(row.ticket_qty)}</td>
      <td>${esc(formatDate(event?.event_date))}</td>
      <td><span class="event-status-badge event-status-${esc(status)}">${esc(row.status)}</span></td>
      <td>${esc(formatDateTime(row.created_at))}</td>
      <td><button type="button" data-view-registration="${row.registration_id}">View</button></td>
    </tr>`;
  }).join("") : '<tr><td colspan="8" class="empty-state">No event registrations match your filters.</td></tr>';
  const count = rows.length;
  const message = $("#eventRegistrationsMessage");
  if (message) message.textContent = `${count} registration${count === 1 ? "" : "s"} shown`;
}

async function loadEventRegistrations(): Promise<void> {
  if (busy) return;
  busy = true;
  const body = $("#eventRegistrationsBody");
  if (body) body.innerHTML = '<tr><td colspan="8">Loading event registrations…</td></tr>';
  setMessage("Loading event registrations…");
  try {
    const pageSize = 1000;
    const rows: RegistrationRow[] = [];
    for (let offset = 0; ; offset += pageSize) {
      // Only registration and display fields are requested from Supabase.
      const { data, error } = await supabase.from("eventregistrationdb").select(
        "registration_id,event_id,customer_id,ticket_qty,status,confirmation_code,created_at,restauranteventsdb(title,event_date,start_time,end_time,location),customeraccountdb(first_name,last_name,email,phone)"
      ).order("created_at", { ascending: false }).range(offset, offset + pageSize - 1);
      if (error) throw new Error(error.message);
      const batch = (data ?? []) as unknown as RegistrationRow[];
      rows.push(...batch);
      if (batch.length < pageSize) break;
    }
    registrations = rows;
    refreshEventFilter();
    renderRegistrations();
  } catch (error) {
    if (body) body.innerHTML = '<tr><td colspan="8" class="empty-state">Event registrations could not be loaded.</td></tr>';
    setMessage(error instanceof Error ? `Could not load event registrations: ${error.message}` : "Could not load event registrations.");
  } finally {
    busy = false;
  }
}

function closeDetails(): void {
  const modal = $("#eventRegistrationDetailsModal");
  if (modal) modal.hidden = true;
}
function showDetails(row: RegistrationRow): void {
  const modal = $("#eventRegistrationDetailsModal");
  const host = $("#eventRegistrationModalBody");
  if (!modal || !host) return;
  const event = eventOf(row);
  const customer = customerOf(row);
  const timeRange = event ? `${formatTime(event.start_time)} – ${formatTime(event.end_time)}` : "—";
  const details: Array<[string, string, boolean?]> = [
    ["Registration ID", `#${row.registration_id}`],
    ["Confirmation Code", row.confirmation_code || "—"],
    ["Event", eventTitle(row), true],
    ["Event Date", formatDate(event?.event_date)],
    ["Event Time", timeRange],
    ["Location", event?.location || "—", true],
    ["Customer", customerName(row)],
    ["Email", customer?.email || "—"],
    ["Phone", customer?.phone || "—"],
    ["Tickets", String(row.ticket_qty)],
    ["Registration Status", row.status],
    ["Registered At", formatDateTime(row.created_at), true],
  ];
  host.innerHTML = details.map(([label, value, wide]) => `<div class="event-detail${wide ? " wide" : ""}"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`).join("");
  modal.hidden = false;
}

$("#eventRegistrationSearch")?.addEventListener("input", renderRegistrations);
["eventRegistrationEventFilter", "eventRegistrationStatusFilter", "eventRegistrationDateFrom", "eventRegistrationDateTo"].forEach(id => {
  document.getElementById(id)?.addEventListener("change", renderRegistrations);
});
$("#clearEventRegistrationFilters")?.addEventListener("click", () => {
  ["eventRegistrationSearch", "eventRegistrationDateFrom", "eventRegistrationDateTo"].forEach(id => {
    const input = document.getElementById(id) as HTMLInputElement | null;
    if (input) input.value = "";
  });
  const eventFilter = $("#eventRegistrationEventFilter") as HTMLSelectElement | null;
  const statusFilter = $("#eventRegistrationStatusFilter") as HTMLSelectElement | null;
  if (eventFilter) eventFilter.value = "all";
  if (statusFilter) statusFilter.value = "all";
  renderRegistrations();
});
$("#refreshEventRegistrations")?.addEventListener("click", async event => {
  const button = event.currentTarget as HTMLButtonElement;
  setButtonLoading(button, true, "Refreshing…");
  try { await loadEventRegistrations(); }
  finally { setButtonLoading(button, false); }
});
$("#eventRegistrationsBody")?.addEventListener("click", event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-view-registration]");
  if (!button) return;
  const id = Number(button.dataset.viewRegistration);
  const row = registrations.find(item => item.registration_id === id);
  if (row) showDetails(row);
});
$("#closeEventRegistrationModal")?.addEventListener("click", closeDetails);
$("#closeEventRegistrationModalFooter")?.addEventListener("click", closeDetails);
$("#eventRegistrationDetailsModal")?.addEventListener("click", event => {
  if (event.target === event.currentTarget) closeDetails();
});
document.addEventListener("keydown", event => { if (event.key === "Escape") closeDetails(); });

async function init(): Promise<void> {
  protectBackForwardCache();
  const staff = await requireStaff();
  if (!staff) return;
  await loadEventRegistrations();
}
void init();
