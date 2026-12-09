import { showCardSkeleton, finishSkeleton } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { initializeIdleTimeout } from "../shared/idleTimeout.ts";
import "../shared/activeNav.ts";
import { confirmModal, showToast } from "../shared/forkfulUI.ts";
import {
  fetchOtherReservationsByCustomerIds,
  getOtherReservationsFor,
  renderOtherReservationsInlineNotice,
  renderOtherReservationsModalSection,
  type OtherReservationItem,
} from "../shared/customerOtherReservations.ts";
import {
  getStaffReservationRequests,
  reviewReservationRequest,
  type ReservationRequest,
  type ReservationRequestStatus,
} from "../../../services/reservationWorkflowService";

const list = document.querySelector<HTMLElement>("#requestList")!;
const notice = document.querySelector<HTMLElement>("#pageNotice")!;
const dateFilter = document.querySelector<HTMLInputElement>("#filterDate")!;
const blockFilter = document.querySelector<HTMLSelectElement>("#filterBlock")!;
const statusFilter = document.querySelector<HTMLSelectElement>("#filterStatus")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#refreshButton")!;
const rejectModalOverlay = document.querySelector<HTMLElement>("#rejectModalOverlay")!;
const rejectModalDetails = document.querySelector<HTMLElement>("#rejectModalDetails")!;
const rejectModalOtherReservations = document.querySelector<HTMLElement>("#rejectModalOtherReservations")!;
const rejectModalMessage = document.querySelector<HTMLElement>("#rejectModalMessage")!;
const confirmRejectButton = document.querySelector<HTMLButtonElement>("#confirmRejectButton")!;
const cancelRejectButton = document.querySelector<HTMLButtonElement>("#cancelRejectButton")!;
const closeRejectModalButton = document.querySelector<HTMLButtonElement>("#closeRejectModal")!;

initializeIdleTimeout("../staff_login/staff_login.html");

let currentRequests: ReservationRequest[] = [];
let otherReservationsMap = new Map<number, OtherReservationItem[]>();
let pendingRejection: { id: number; reason: string } | null = null;
let isRejecting = false;

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

function displayTime(time: string): string {
  return new Date(`2000-01-01T${String(time).slice(0, 8)}`).toLocaleTimeString("en-PH", {
    hour: "numeric", minute: "2-digit",
  });
}
function reservationTimeRange(time: string): string {
  const end = new Date(`2000-01-01T${String(time).slice(0, 8)}`);
  end.setMinutes(end.getMinutes() + 90);
  return `${displayTime(time)} – ${displayTime(end.toTimeString().slice(0, 8))}`;
}
function blockLabel(block: string, time: string): string {
  return `${block === "lunch" ? "Lunch" : "Dinner"} · ${reservationTimeRange(time)}`;
}

function isReservationTimePassed(row: ReservationRequest): boolean {
  const start = new Date(`${row.reservation_date}T${String(row.reservation_time).slice(0, 8)}`);
  return !Number.isNaN(start.getTime()) && start.getTime() <= Date.now();
}

function showPastReservationModal(): void {
  const modal = document.querySelector<HTMLElement>("#pastReservationModal");
  if (modal) modal.hidden = false;
}

async function verifyStaffAccess(): Promise<boolean> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    notice.textContent = "Please sign in with your staff account to continue.";
    return false;
  }
  const { data, error: accessError } = await supabase
    .from("reservation_staff_access")
    .select("staff_role")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (accessError || !data) {
    notice.textContent = "This account is not listed as Forkful staff. Ask an administrator to grant access.";
    return false;
  }
  return true;
}

async function loadRequests(preserveNotice = false): Promise<void> {
  refreshButton.disabled = true;
  showCardSkeleton(list, 3);
  if (!preserveNotice) notice.textContent = "";
  try {
    const result = await getStaffReservationRequests(statusFilter.value as "all" | ReservationRequestStatus);
    if (result.error || !result.data) throw new Error(result.error || "Could not load requests.");
    const filtered = result.data.filter((row) =>
      (!dateFilter.value || row.reservation_date === dateFilter.value) &&
      (blockFilter.value === "all" || row.time_block === blockFilter.value)
    );
    currentRequests = filtered;
    otherReservationsMap = await fetchOtherReservationsByCustomerIds(filtered.map((row) => row.customer_id));
    finishSkeleton(list);
    if (!filtered.length) {
      list.innerHTML = '<p class="empty-state">No reservation requests match these filters.</p>';
      return;
    }
    list.innerHTML = filtered.map((row) => renderCard(row)).join("");
    list.querySelectorAll<HTMLButtonElement>("[data-decision]").forEach((button) => {
      button.addEventListener("click", () => void handleReview(button));
    });
    list.querySelectorAll<HTMLElement>("[data-past-approval]").forEach((wrapper) => {
      wrapper.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        showPastReservationModal();
      });
    });
  } catch (error) {
    finishSkeleton(list);
    list.innerHTML = '<p class="empty-state">Reservation requests could not be loaded.</p>';
    notice.textContent = error instanceof Error ? error.message : "Unexpected error loading requests.";
  } finally {
    refreshButton.disabled = false;
  }
}

function renderCard(row: ReservationRequest): string {
  const extended = row as ReservationRequest & {
    customeraccountdb?: { first_name?: string; last_name?: string; email?: string } | null;
    available_tables?: { table_number?: string; capacity?: number; description?: string } | null;
    payments?: Array<{ reference_number?: string | null; amount?: number | string; payment_method?: string | null; status?: string | null; paid_at?: string | null; refund_status?: string | null; refund_amount?: number | string | null; refunded_at?: string | null }> | null;
  };
  const customer = [extended.customeraccountdb?.first_name, extended.customeraccountdb?.last_name].filter(Boolean).join(" ") || "Customer";
  const table = extended.available_tables?.table_number ? `Table ${extended.available_tables.table_number}` : "No table assigned";
  const canReview = row.status === "pending";
  const timePassed = canReview && isReservationTimePassed(row);
  const payment = extended.payments?.find((item) => item.status === "paid")
    ?? extended.payments?.find((item) => item.status === "refunded")
    ?? extended.payments?.[0];
  const paymentLabel = payment?.payment_method ? payment.payment_method.toUpperCase() : "Payment";
  const paymentReference = payment?.reference_number || "Reference unavailable";
  const paymentAmount = Number(payment?.amount ?? 0).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
  const paymentIsRefunded = payment?.status === "refunded";
  const paymentPanel = payment ? `<div class="payment-proof ${paymentIsRefunded ? "payment-proof-refunded" : ""}"><strong>${paymentIsRefunded ? "PAYMENT REFUNDED · MOCK" : payment.status === "paid" ? "PAYMENT RECEIVED" : `PAYMENT ${escapeHtml(payment.status ?? "RECORD")}`}</strong><span>${escapeHtml(paymentIsRefunded ? Number(payment.refund_amount ?? payment.amount ?? 0).toLocaleString("en-PH", { style: "currency", currency: "PHP" }) : paymentAmount)} via ${escapeHtml(paymentLabel)} (SANDBOX)</span><span>Reference: <b>${escapeHtml(paymentReference)}</b>${paymentIsRefunded && payment.refunded_at ? ` · Refunded: ${escapeHtml(new Date(payment.refunded_at).toLocaleString())}` : payment.paid_at ? ` · Paid: ${escapeHtml(new Date(payment.paid_at).toLocaleString())}` : ""}</span></div>` : `<div class="payment-proof payment-proof-missing"><strong>PAYMENT RECORD</strong><span>No linked payment record was returned.</span></div>`;
  return `<article class="request-card" data-id="${row.reservation_id}">
    <div class="request-top"><div><h2>Request #${row.reservation_id} · ${escapeHtml(customer)}</h2><div class="muted">${escapeHtml(extended.customeraccountdb?.email || "No email available")}</div></div><span class="status ${escapeHtml(row.status)}">${escapeHtml(row.status)}</span></div>
    ${renderOtherReservationsInlineNotice(row, getOtherReservationsFor(otherReservationsMap, row))}
    <div class="details">
      <div class="detail"><strong>Date</strong><span>${escapeHtml(row.reservation_date)}</span></div>
      <div class="detail"><strong>Reserved time</strong><span>${escapeHtml(blockLabel(row.time_block, row.reservation_time))}</span></div>
      <div class="detail"><strong>Guests</strong><span>${row.guest_count}</span></div>
      <div class="detail"><strong>Seating preference</strong><span>${row.seating_area === "alfresco" ? "Alfresco" : "Dine Inside"}</span></div>
      <div class="detail"><strong>Table</strong><span>${escapeHtml(table)}</span></div>
      <div class="detail"><strong>Requested</strong><span>${escapeHtml(new Date(row.created_at).toLocaleString())}</span></div>
    </div>
    ${paymentPanel}
    <p><strong>Special requests:</strong> <span class="special">${escapeHtml(row.special_requests || "None")}</span></p>
    ${row.rejection_reason ? `<p><strong>Rejection reason:</strong> ${escapeHtml(row.rejection_reason)}</p>` : ""}
    ${canReview ? `<textarea class="reason" aria-label="Rejection reason for request ${row.reservation_id}" placeholder="Reason required only if rejecting"></textarea><div class="actions">${timePassed ? `<span class="past-approve-wrap" data-past-approval title="Reservation time has passed"><button type="button" class="action-button" disabled aria-disabled="true">Approve Reservation</button></span>` : `<button class="action-button" data-decision="approved" data-id="${row.reservation_id}">Approve Reservation</button>`}<button class="action-button reject" data-decision="rejected" data-id="${row.reservation_id}">Reject Request</button></div>` : ""}
  </article>`;
}

function closeRejectModal(): void {
  if (isRejecting) return;
  rejectModalOverlay.hidden = true;
  pendingRejection = null;
  rejectModalMessage.textContent = "";
}

function openRejectModal(id: number, reason: string): void {
  const row = currentRequests.find((item) => item.reservation_id === id);
  if (!row) {
    notice.textContent = "This reservation could not be found. Refresh the list and try again.";
    return;
  }

  const extended = row as ReservationRequest & {
    customeraccountdb?: { first_name?: string; last_name?: string } | null;
    available_tables?: { table_number?: string } | null;
  };
  const customer = [extended.customeraccountdb?.first_name, extended.customeraccountdb?.last_name]
    .filter(Boolean).join(" ") || "Customer";
  const date = new Date(`${row.reservation_date}T00:00:00`).toLocaleDateString("en-PH", {
    month: "long", day: "numeric", year: "numeric",
  });
  const table = extended.available_tables?.table_number
    ? `Table ${extended.available_tables.table_number}`
    : "Not assigned yet";

  pendingRejection = { id, reason };
  rejectModalMessage.textContent = "";
  rejectModalOtherReservations.innerHTML = renderOtherReservationsModalSection(row, getOtherReservationsFor(otherReservationsMap, row));
  rejectModalDetails.innerHTML = `
    <div class="reject-modal-detail"><span>Customer</span><strong>${escapeHtml(customer)}</strong></div>
    <div class="reject-modal-detail"><span>Date</span><strong>${escapeHtml(date)}</strong></div>
    <div class="reject-modal-detail"><span>Reserved time</span><strong>${escapeHtml(blockLabel(row.time_block, row.reservation_time))}</strong></div>
    <div class="reject-modal-detail"><span>Table</span><strong>${escapeHtml(table)}</strong></div>
    <div class="reject-modal-detail"><span>Guest count</span><strong>${row.guest_count} ${row.guest_count === 1 ? "guest" : "guests"}</strong></div>
    <div class="reject-modal-detail"><span>Rejection reason</span><strong>${escapeHtml(reason)}</strong></div>
  `;
  confirmRejectButton.disabled = false;
  confirmRejectButton.textContent = "Yes, Reject";
  cancelRejectButton.disabled = false;
  closeRejectModalButton.disabled = false;
  rejectModalOverlay.hidden = false;
}

async function runReview(id: number, decision: "approved" | "rejected", reason: string): Promise<void> {
  const request = currentRequests.find((item) => item.reservation_id === id);
  if (decision === "approved" && request && isReservationTimePassed(request)) {
    showPastReservationModal();
    return;
  }
  const card = list.querySelector<HTMLElement>(`.request-card[data-id="${id}"]`);
  const buttons = card?.querySelectorAll<HTMLButtonElement>("button") ?? [];
  buttons.forEach((item) => { item.disabled = true; });

  const result = await reviewReservationRequest(id, decision, reason);
  if (result.error) {
    notice.textContent = result.error;
    showToast(result.error, "error");
    if (decision === "approved") buttons.forEach((item) => { item.disabled = false; });
    return;
  }

  notice.textContent = decision === "approved"
    ? "Reservation approved. Its held table assignment has been retained."
    : "Request rejected. Any linked paid downpayment has been marked refunded (simulated).";
  showToast(notice.textContent, "success");
  window.dispatchEvent(new Event("forkful:reservation-approvals-changed"));
  await loadRequests(true);
}

async function handleReview(button: HTMLButtonElement): Promise<void> {
  const id = Number(button.dataset.id);
  const decision = button.dataset.decision as "approved" | "rejected";
  const card = button.closest<HTMLElement>(".request-card");
  const reason = card?.querySelector<HTMLTextAreaElement>(".reason")?.value.trim() ?? "";
  const request = currentRequests.find((item) => item.reservation_id === id);

  if (decision === "approved" && request && isReservationTimePassed(request)) {
    showPastReservationModal();
    return;
  }

  if (decision === "rejected") {
    if (!reason) {
      notice.textContent = "Enter a rejection reason before rejecting this request.";
      card?.querySelector<HTMLTextAreaElement>(".reason")?.focus();
      return;
    }
    openRejectModal(id, reason);
    return;
  }

  // The table was allocated during payment finalization and is revalidated by the database.
  const confirmPromise = confirmModal({
    title: "Approve reservation?",
    message: "Approve this request and retain its reserved table?",
    confirmText: "Approve reservation",
  });
  if (request) {
    const otherHtml = renderOtherReservationsModalSection(request, getOtherReservationsFor(otherReservationsMap, request));
    const confirmBody = document.querySelector<HTMLElement>(".forkful-confirm-modal .forkful-modal-body");
    if (otherHtml && confirmBody) {
      const noticeWrap = document.createElement("div");
      noticeWrap.innerHTML = otherHtml;
      confirmBody.appendChild(noticeWrap);
    }
  }
  const confirmed = await confirmPromise;
  if (!confirmed) return;
  await runReview(id, "approved", reason);
}

async function confirmRejection(): Promise<void> {
  if (!pendingRejection || isRejecting) return;
  isRejecting = true;
  confirmRejectButton.disabled = true;
  cancelRejectButton.disabled = true;
  closeRejectModalButton.disabled = true;
  confirmRejectButton.textContent = "Rejecting…";
  rejectModalMessage.textContent = "Processing rejection and simulated refund…";
  rejectModalMessage.style.color = "#806d68";

  const { id, reason } = pendingRejection;
  const result = await reviewReservationRequest(id, "rejected", reason);
  if (result.error) {
    rejectModalMessage.textContent = result.error;
    rejectModalMessage.style.color = "#b42318";
    showToast(result.error, "error");
    isRejecting = false;
    confirmRejectButton.disabled = false;
    confirmRejectButton.textContent = "Yes, Reject";
    cancelRejectButton.disabled = false;
    closeRejectModalButton.disabled = false;
    return;
  }

  rejectModalOverlay.hidden = true;
  pendingRejection = null;
  rejectModalMessage.textContent = "";
  notice.textContent = "Request rejected and linked paid downpayment marked refunded (simulated).";
  showToast(notice.textContent, "success");
  window.dispatchEvent(new Event("forkful:reservation-approvals-changed"));
  isRejecting = false;
  await loadRequests(true);
}

document.querySelector<HTMLButtonElement>("#closePastReservationModal")?.addEventListener("click", () => {
  const modal = document.querySelector<HTMLElement>("#pastReservationModal");
  if (modal) modal.hidden = true;
});
document.querySelector<HTMLElement>("#pastReservationModal")?.addEventListener("click", (event) => {
  if (event.target === event.currentTarget) (event.currentTarget as HTMLElement).hidden = true;
});

confirmRejectButton.addEventListener("click", () => void confirmRejection());
cancelRejectButton.addEventListener("click", closeRejectModal);
closeRejectModalButton.addEventListener("click", closeRejectModal);
rejectModalOverlay.addEventListener("click", (event) => {
  if (event.target === rejectModalOverlay) closeRejectModal();
});

refreshButton.addEventListener("click", () => void loadRequests());
[dateFilter, blockFilter, statusFilter].forEach((input) => input.addEventListener("change", () => void loadRequests()));

if (await verifyStaffAccess()) await loadRequests();
else list.innerHTML = '<p class="empty-state">Staff access is required to view reservation requests.</p>';
