import { supabase } from "../../../supabase.ts";
import { protectAdminBackForwardCache } from "../shared/adminSession.ts";
import { confirmModal, showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import { matchesTextAndDateSearch } from "../shared/dateSearch.ts";
import {
  fetchOtherReservationsByCustomerIds,
  getOtherReservationsFor,
  renderOtherReservationsInlineNotice,
  renderOtherReservationsModalSection,
  type OtherReservationItem,
} from "../shared/customerOtherReservations.ts";
import {
  getAdminReservationApprovalRequests,
  reviewReservationRequest,
  type AdminReservationApprovalRequest,
} from "../../../services/reservationWorkflowService.ts";

protectAdminBackForwardCache();

const tableBody = document.querySelector<HTMLTableSectionElement>("#approvalTableBody")!;
const pageMessage = document.querySelector<HTMLElement>("#approvalPageMessage")!;
const searchInput = document.querySelector<HTMLInputElement>("#approvalSearch")!;
const dateFilter = document.querySelector<HTMLInputElement>("#approvalDateFilter")!;
const guestFilter = document.querySelector<HTMLSelectElement>("#approvalGuestFilter")!;
const historyStatusField = document.querySelector<HTMLElement>("#approvalHistoryStatusField")!;
const historyStatusFilter = document.querySelector<HTMLSelectElement>("#approvalHistoryStatusFilter")!;
const pendingTab = document.querySelector<HTMLButtonElement>("#pendingApprovalTab")!;
const historyTab = document.querySelector<HTMLButtonElement>("#historyApprovalTab")!;
const pendingTabCount = document.querySelector<HTMLElement>("#pendingTabCount")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#refreshApprovalRequests")!;
const clearFiltersButton = document.querySelector<HTMLButtonElement>("#clearApprovalFilters")!;
const detailsModal = document.querySelector<HTMLElement>("#requestDetailsModal")!;
const detailsTitle = document.querySelector<HTMLElement>("#requestDetailsTitle")!;
const detailsContent = document.querySelector<HTMLElement>("#requestDetailsContent")!;
const closeDetailsButton = document.querySelector<HTMLButtonElement>("#closeRequestDetails")!;
const closeDetailsFooterButton = document.querySelector<HTMLButtonElement>("#closeRequestDetailsFooter")!;
const closeHistoryDetailsButton = document.querySelector<HTMLButtonElement>("#closeHistoryDetails")!;
const reviewActions = document.querySelector<HTMLElement>("#requestReviewActions")!;
const historyActions = document.querySelector<HTMLElement>("#historyModalActions")!;
const reviewMessage = document.querySelector<HTMLElement>("#requestReviewMessage")!;
const rejectionReason = document.querySelector<HTMLTextAreaElement>("#adminRejectionReason")!;
const approveButton = document.querySelector<HTMLButtonElement>("#approveRequestButton")!;
const rejectButton = document.querySelector<HTMLButtonElement>("#rejectRequestButton")!;

let currentView: "pending" | "history" = "pending";
let currentRequests: AdminReservationApprovalRequest[] = [];
let otherReservationsMap = new Map<number, OtherReservationItem[]>();
let selectedRequest: AdminReservationApprovalRequest | null = null;
let loading = false;

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
function peso(value: unknown): string {
  return Number(value ?? 0).toLocaleString("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function formatDate(value: string): string {
  const date = new Date(`${value}T12:00:00+08:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric" });
}
function formatTime(value: string): string {
  const parts = String(value ?? "").split(":");
  const hour = Number(parts[0] ?? 0);
  const minute = Number(parts[1] ?? 0);
  const date = new Date(2000, 0, 1, hour, minute);
  return date.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
}
function customerName(row: AdminReservationApprovalRequest): string {
  return [row.customeraccountdb?.first_name, row.customeraccountdb?.last_name].filter(Boolean).join(" ") || `Customer #${row.customer_id}`;
}
function tableLabel(row: AdminReservationApprovalRequest): string {
  const table = row.available_tables;
  return table?.table_number ? `Table ${table.table_number}${table.capacity ? ` (${table.capacity}-seater)` : ""}` : "Not assigned";
}
function paymentRecord(row: AdminReservationApprovalRequest) {
  const payments = row.payments ?? [];
  return payments.find((payment) => payment.status === "paid")
    ?? payments.find((payment) => payment.status === "refunded")
    ?? payments[0]
    ?? null;
}
function paymentLabel(row: AdminReservationApprovalRequest): string {
  return row.payment_status || paymentRecord(row)?.status || "Not recorded";
}
function orderRecord(row: AdminReservationApprovalRequest) {
  const value = row.reservation_orders;
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}
function reservationTimeLabel(row: AdminReservationApprovalRequest): string {
  return `${row.time_block === "lunch" ? "Lunch" : "Dinner"} · ${formatTime(row.reservation_time)}`;
}
function isReservationTimePassed(row: AdminReservationApprovalRequest): boolean {
  const reservationStart = new Date(`${row.reservation_date}T${String(row.reservation_time).slice(0, 8)}+08:00`);
  return !Number.isNaN(reservationStart.getTime()) && reservationStart.getTime() <= Date.now();
}

function selectedGuestRange(): { min?: number; max?: number } {
  const value = guestFilter.value;
  if (value === "1-2") return { min: 1, max: 2 };
  if (value === "3-4") return { min: 3, max: 4 };
  if (value === "5-6") return { min: 5, max: 6 };
  if (value === "7+") return { min: 7 };
  return {};
}

function filteredRequests(): AdminReservationApprovalRequest[] {
  const query = searchInput.value.trim().toLowerCase();
  return currentRequests.filter((row) => {
    if (!query) return true;
    return matchesTextAndDateSearch(query, [
      row.confirmation_code, row.reservation_id, customerName(row), row.customeraccountdb?.phone,
      row.customeraccountdb?.email, row.time_block, row.guest_count,
      tableLabel(row), paymentLabel(row), row.status,
    ], [row.reservation_date]);
  });
}

function renderTable(): void {
  const rows = filteredRequests();
  if (!rows.length) {
    const emptyText = currentView === "pending" ? "No pending reservation requests match these filters." : "No approved or rejected reservations match these filters.";
    tableBody.innerHTML = `<tr><td colspan="11" class="table-empty-cell">${emptyText}</td></tr>`;
    pageMessage.textContent = `Showing 0 of ${currentRequests.length} request(s).`;
    return;
  }
  tableBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.confirmation_code || `#${row.reservation_id}`)}</td>
      <td>${escapeHtml(customerName(row))}${renderOtherReservationsInlineNotice(row, getOtherReservationsFor(otherReservationsMap, row))}</td>
      <td>${escapeHtml(row.customeraccountdb?.phone || "—")}</td>
      <td>${escapeHtml(row.customeraccountdb?.email || "—")}</td>
      <td>${escapeHtml(formatDate(row.reservation_date))}</td>
      <td>${escapeHtml(reservationTimeLabel(row))}</td>
      <td>${row.guest_count}</td>
      <td>${escapeHtml(tableLabel(row))}</td>
      <td><span class="payment-text">${escapeHtml(paymentLabel(row))}</span></td>
      <td><span class="approval-status ${escapeHtml(row.status)}">${escapeHtml(row.status.replaceAll("_", " "))}</span></td>
      <td><button type="button" class="view-button" data-view-id="${row.reservation_id}">View</button></td>
    </tr>`).join("");
  pageMessage.textContent = `Showing ${rows.length} of ${currentRequests.length} ${currentView === "pending" ? "pending request(s)" : "historical request(s)"}.`;
}

async function loadRequests(): Promise<void> {
  if (loading) return;
  loading = true;
  refreshButton.disabled = true;
  tableBody.innerHTML = '<tr><td colspan="11" class="table-empty-cell">Loading reservation requests…</td></tr>';
  pageMessage.textContent = "Loading reservation requests…";
  const guestRange = selectedGuestRange();
  try {
    const result = await getAdminReservationApprovalRequests({
      view: currentView,
      date: dateFilter.value || undefined,
      historyStatus: historyStatusFilter.value as "all" | "approved" | "rejected",
      guestMin: guestRange.min,
      guestMax: guestRange.max,
    });
    if (result.error || !result.data) throw new Error(result.error || "Could not load reservation requests.");
    currentRequests = result.data;
    otherReservationsMap = await fetchOtherReservationsByCustomerIds(currentRequests.map((row) => row.customer_id));
    if (currentView === "pending") pendingTabCount.textContent = String(currentRequests.length);
    renderTable();
  } catch (error) {
    currentRequests = [];
    tableBody.innerHTML = '<tr><td colspan="11" class="table-empty-cell">No reservation requests to display.</td></tr>';
    pageMessage.textContent = "";
    showResultModal(error instanceof Error ? error.message : "Unexpected error loading reservation requests.", "error", "Unable to load reservation requests");
  } finally {
    loading = false;
    refreshButton.disabled = false;
  }
}

function renderRequestDetails(row: AdminReservationApprovalRequest): void {
  selectedRequest = row;
  const customer = customerName(row);
  const table = tableLabel(row);
  const payment = paymentRecord(row);
  const order = orderRecord(row);
  const items = order?.reservation_order_items ?? [];
  detailsTitle.textContent = `${row.confirmation_code || `Reservation #${row.reservation_id}`} · ${customer}`;

  const details = [
    ["Customer name", customer],
    ["Phone number", row.customeraccountdb?.phone || "Not provided"],
    ["Email address", row.customeraccountdb?.email || "Not provided"],
    ["Reservation code / ticket", row.confirmation_code || `#${row.reservation_id}`],
    ["Date", formatDate(row.reservation_date)],
    ["Time block", reservationTimeLabel(row)],
    ["Guests", `${row.guest_count} ${row.guest_count === 1 ? "guest" : "guests"}`],
    ["Seating preference", row.seating_area === "alfresco" ? "Alfresco" : "Dine Inside"],
    ["Assigned table", table],
    ["Request status", row.status.replaceAll("_", " ")],
    ["Reservation payment status", row.payment_status || "Not recorded"],
    ["Payment transaction", payment ? `${payment.status ?? "Payment"} · ${peso(payment.amount)} · ${payment.payment_method ?? "method unavailable"}` : "No linked payment transaction"],
    ["Payment reference", payment?.reference_number || "—"],
    ["Requested at", new Date(row.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })],
    ["Reviewed at", row.reviewed_at ? new Date(row.reviewed_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "Not reviewed"],
    ["Special requests", row.special_requests || "None"],
    ["Rejection reason", row.rejection_reason || "—"],
  ];

  const itemTable = items.length
    ? `<div class="table-responsive table-scroll"><table class="preorder-table table-sticky"><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>${items.map((item) => `<tr><td>${escapeHtml(item.item_name || "Menu item")}</td><td>${Number(item.quantity ?? 0)}</td><td>${peso(item.unit_price)}</td><td>${peso(item.line_total)}</td></tr>`).join("")}</tbody></table></div>`
    : '<p class="preorder-empty">No pre-order items are attached to this reservation.</p>';
  const orderTotals = order
    ? `<div class="order-totals"><span>Pre-order total: <strong>${peso(order.order_total)}</strong></span><span>Reservation fee: <strong>${peso(order.reservation_fee)}</strong></span><span>Remaining balance: <strong>${peso(order.balance_due)}</strong></span></div>`
    : "";

  const otherReservationsHtml = renderOtherReservationsModalSection(row, getOtherReservationsFor(otherReservationsMap, row));
  detailsContent.innerHTML = `
    <div class="details-grid">${details.map(([label, value]) => `<div class="detail-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}</div>
    ${otherReservationsHtml}
    <section class="detail-section"><h3>Pre-order items</h3>${itemTable}${orderTotals}</section>`;

  const canReview = row.status === "pending";
  reviewActions.hidden = !canReview;
  historyActions.hidden = canReview;
  rejectionReason.value = "";
  reviewMessage.textContent = "";
  approveButton.disabled = false;
  rejectButton.disabled = !rejectionReason.value.trim();
  detailsModal.hidden = false;
}

function closeDetails(): void {
  detailsModal.hidden = true;
  selectedRequest = null;
  reviewMessage.textContent = "";
}

async function processReview(decision: "approved" | "rejected"): Promise<void> {
  if (!selectedRequest || selectedRequest.status !== "pending") return;
  if (decision === "approved" && isReservationTimePassed(selectedRequest)) {
    showResultModal("This reservation time has already passed and cannot be approved.", "warning", "Reservation time has passed");
    return;
  }
  const reason = rejectionReason.value.trim();
  if (decision === "rejected" && !reason) {
    showResultModal("Enter a rejection reason before rejecting this request.", "warning", "Rejection reason required");
    rejectionReason.focus();
    return;
  }
  const confirmed = await confirmModal({
    title: decision === "approved" ? "Approve reservation?" : "Reject reservation?",
    message: decision === "approved"
      ? "Approve this reservation request? The existing booking and table-allocation rules will be applied."
      : "Reject this reservation request? The existing rejection and payment-refund workflow will be applied.",
    confirmText: decision === "approved" ? "Approve reservation" : "Reject reservation",
    danger: decision === "rejected",
  });
  if (!confirmed) return;

  const actionButton = decision === "approved" ? approveButton : rejectButton;
  const otherButton = decision === "approved" ? rejectButton : approveButton;
  setButtonLoading(actionButton, true, decision === "approved" ? "Approving..." : "Rejecting...");
  otherButton.disabled = true;
  rejectionReason.disabled = true;
  reviewMessage.textContent = decision === "approved" ? "Approving reservation…" : "Rejecting reservation…";
  try {
    const result = await reviewReservationRequest(selectedRequest.reservation_id, decision, reason);
    if (result.error) {
      reviewMessage.textContent = "";
      showResultModal(result.error, "error", "Reservation review failed");
      return;
    }

    selectedRequest = null;
    reviewMessage.textContent = "";
    detailsModal.hidden = true;
    pageMessage.textContent = "";
    showResultModal(
      `Reservation ${decision}. The existing review workflow and audit logging have been applied.`,
      "success",
      decision === "approved" ? "Reservation approved" : "Reservation rejected",
    );
    window.dispatchEvent(new Event("forkful:reservation-approvals-changed"));
    await loadRequests();
  } catch (error) {
    showResultModal(error instanceof Error ? error.message : "Unable to review this reservation.", "error", "Reservation review failed");
  } finally {
    setButtonLoading(actionButton, false);
    rejectionReason.disabled = false;
    otherButton.disabled = decision === "approved" ? !rejectionReason.value.trim() : false;
  }
}

async function verifyAdmin(): Promise<boolean> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    window.location.replace("../staff_login/staff_login.html");
    return false;
  }
  const { data: role, error: roleError } = await supabase.rpc("current_employee_role");
  if (roleError || !["Admin", "Superadmin"].includes(String(role))) {
    window.location.replace("../staff_dashboard/staff_dashboard.html");
    return false;
  }
  return true;
}

function setView(view: "pending" | "history"): void {
  currentView = view;
  pendingTab.classList.toggle("active", view === "pending");
  historyTab.classList.toggle("active", view === "history");
  pendingTab.setAttribute("aria-selected", String(view === "pending"));
  historyTab.setAttribute("aria-selected", String(view === "history"));
  historyStatusField.hidden = view !== "history";
  void loadRequests();
}

pendingTab.addEventListener("click", () => setView("pending"));
historyTab.addEventListener("click", () => setView("history"));
refreshButton.addEventListener("click", () => void loadRequests());
clearFiltersButton.addEventListener("click", () => {
  searchInput.value = "";
  dateFilter.value = "";
  guestFilter.value = "all";
  historyStatusFilter.value = "all";
  void loadRequests();
});
for (const filter of [dateFilter, guestFilter, historyStatusFilter]) filter.addEventListener("change", () => void loadRequests());
searchInput.addEventListener("input", renderTable);
tableBody.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const button = target.closest<HTMLButtonElement>("[data-view-id]");
  if (!button) return;
  const row = currentRequests.find((item) => item.reservation_id === Number(button.dataset.viewId));
  if (row) renderRequestDetails(row);
});
closeDetailsButton.addEventListener("click", closeDetails);
closeDetailsFooterButton.addEventListener("click", closeDetails);
closeHistoryDetailsButton.addEventListener("click", closeDetails);
detailsModal.addEventListener("click", (event) => { if (event.target === detailsModal) closeDetails(); });
rejectionReason.addEventListener("input", () => {
  if (!rejectionReason.disabled && rejectButton.dataset.forkfulLoading !== "true") {
    rejectButton.disabled = !rejectionReason.value.trim();
  }
});
approveButton.addEventListener("click", () => void processReview("approved"));
rejectButton.addEventListener("click", () => void processReview("rejected"));
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !detailsModal.hidden) closeDetails(); });

(async () => {
  if (!(await verifyAdmin())) return;
  await loadRequests();
})();
window.addEventListener("focus", () => {
  void verifyAdmin().then((allowed) => { if (allowed) void loadRequests(); });
});
