import { supabase } from "../../../supabase.ts";
import { requireStaff, protectBackForwardCache } from "../shared/staffSession.ts";
import { showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import { matchesTextAndDateSearch } from "../shared/dateSearch.ts";

type RequestLog = {
  log_id: number;
  actor_auth_user_id: string;
  action: "approved" | "rejected" | string;
  new_status: string;
  created_at: string;
  tablereservationdb: {
    reservation_id: number;
    confirmation_code: string | null;
    reservation_date: string;
    reservation_time: string | null;
    guest_count: number;
    status: string;
    customeraccountdb: { first_name: string | null; last_name: string | null; email: string | null } | null;
  } | null;
};

const rowsHost = document.querySelector<HTMLTableSectionElement>("#requestLogRows");
const message = document.querySelector<HTMLElement>("#requestLogMessage");
const search = document.querySelector<HTMLInputElement>("#requestLogSearch");
const actionFilter = document.querySelector<HTMLSelectElement>("#requestLogActionFilter");
const dateFilter = document.querySelector<HTMLInputElement>("#requestLogDateFilter");
let logs: RequestLog[] = [];
let signedInUserId = "";

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
function displayDate(value: string): string {
  return new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
}
function localActionDate(value: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function customerName(row: RequestLog): string {
  return `${row.tablereservationdb?.customeraccountdb?.first_name ?? ""} ${row.tablereservationdb?.customeraccountdb?.last_name ?? ""}`.trim() || "Customer";
}
function render(): void {
  if (!rowsHost) return;
  const query = (search?.value ?? "").trim().toLowerCase();
  const action = actionFilter?.value ?? "all";
  const date = dateFilter?.value ?? "";
  const filtered = logs.filter((log) => {
    const reservation = log.tablereservationdb;
    if (action !== "all" && log.action !== action) return false;
    if (date && localActionDate(log.created_at) !== date) return false;
    return matchesTextAndDateSearch(query,
      [reservation?.confirmation_code, customerName(log), reservation?.status, log.new_status, log.action],
      [reservation?.reservation_date, log.created_at]);
  });
  rowsHost.innerHTML = filtered.length ? filtered.map((log) => {
    const reservation = log.tablereservationdb;
    return `<tr>
      <td>${esc(displayDate(log.created_at))}</td>
      <td>${esc(reservation?.confirmation_code || (reservation ? `#${reservation.reservation_id}` : "—"))}</td>
      <td>${esc(customerName(log))}</td>
      <td><span class="log-action ${esc(log.action)}">${esc(log.action)}</span></td>
      <td>${esc(log.new_status || reservation?.status || "—")}</td>
      <td>${esc(reservation?.reservation_date || "—")}</td>
    </tr>`;
  }).join("") : '<tr><td colspan="6">No reservation approval or rejection actions match these filters.</td></tr>';
  if (message) message.textContent = `Showing ${filtered.length} of ${logs.length} action log(s) performed by your account.`;
}

async function load(): Promise<void> {
  if (!rowsHost || !signedInUserId) return;
  rowsHost.innerHTML = '<tr><td colspan="6">Loading your reservation actions…</td></tr>';
  const result = await supabase.from("reservation_action_log")
    .select("log_id,actor_auth_user_id,action,new_status,created_at,tablereservationdb(reservation_id,confirmation_code,reservation_date,reservation_time,guest_count,status,customeraccountdb(first_name,last_name,email))")
    .eq("actor_auth_user_id", signedInUserId)
    .in("action", ["approved", "rejected"])
    .order("created_at", { ascending: false });
  if (result.error) {
    rowsHost.innerHTML = '<tr><td colspan="6">Request logs are unavailable. See the notification for details.</td></tr>';
    if (message) message.textContent = "";
    showResultModal(result.error.message, "error", "Could not load reservation logs");
    return;
  }
  logs = (result.data ?? []) as unknown as RequestLog[];
  render();
}

search?.addEventListener("input", render);
actionFilter?.addEventListener("change", render);
dateFilter?.addEventListener("change", render);
document.querySelector("#clearRequestLogFilters")?.addEventListener("click", () => {
  if (search) search.value = "";
  if (actionFilter) actionFilter.value = "all";
  if (dateFilter) dateFilter.value = "";
  render();
});
document.querySelector<HTMLButtonElement>("#refreshRequestLogs")?.addEventListener("click", async event => {
  const button = event.currentTarget as HTMLButtonElement;
  setButtonLoading(button, true, "Refreshing…");
  try { await load(); }
  finally { setButtonLoading(button, false); }
});

async function init(): Promise<void> {
  protectBackForwardCache();
  const staff = await requireStaff();
  if (!staff) return;
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    if (message) message.textContent = "";
    showResultModal("Sign in again to view your reservation request logs.", "error", "Session unavailable");
    return;
  }
  signedInUserId = data.user.id;
  await load();
}
void init();
