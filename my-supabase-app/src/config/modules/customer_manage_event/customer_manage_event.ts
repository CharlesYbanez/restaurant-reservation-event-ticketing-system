import { showTableSkeleton, finishSkeleton } from "../shared/skeleton.ts";
import { showToast } from "../shared/forkfulUI.ts";
import { requireSession } from "../../../services/customerService";
import { getMyBookings } from "../../../services/bookingService";
import { cancelPendingReservationRequest } from "../../../services/reservationWorkflowService";
import { cancelRegistration } from "../../../services/eventService";
import type { MyBookingRow } from "../../../services/types";

const tbody = document.querySelector<HTMLElement>("#reservationsTbody");
const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "\'": "&#39;" }[char] ?? char));
const search = document.querySelector<HTMLInputElement>("#searchInput");
let filter: "all" | "upcoming" | "done" | "rejected" | "cancelled" | "no_show" = "all";
let currentRows: MyBookingRow[] = [];
let pendingCancellation: MyBookingRow | null = null;

function statusLabel(status: string) {
  const labels: Record<string, string> = { pending: "Pending", approved: "Approved", rejected: "Rejected", upcoming: "Upcoming", done: "Done", cancelled: "Cancelled", no_show: "No-Show" };
  return labels[status] ?? status;
}
function displayDate(d: string) { return new Date(`${d}T00:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }); }
function displayTime(t: string) { return new Date(`2000-01-01T${t.slice(0, 8)}`).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }); }
const pesoFormatter = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });
function formatPeso(value: number | undefined) { return value !== undefined && Number.isFinite(value) ? pesoFormatter.format(value) : "—"; }
function displayReservationRange(t: string) {
  const end = new Date(`2000-01-01T${t.slice(0, 8)}`);
  end.setMinutes(end.getMinutes() + 90);
  return `${displayTime(t)} – ${displayTime(end.toTimeString().slice(0, 8))}`;
}
function notice(message: string, bad = false) {
  let el = document.querySelector<HTMLElement>("#bookingsNotice");
  if (!el) { el = document.createElement("p"); el.id = "bookingsNotice"; tbody?.closest(".table-card")?.before(el); }
  el.textContent = message; el.style.color = bad ? "#b42318" : "#18794e";
}

async function load() {
  if (tbody) showTableSkeleton(tbody, 8, 4);
  const result = await getMyBookings(filter, search?.value ?? "");
  if (result.error || !result.data) {
    finishSkeleton(tbody);
    if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="empty-state">Bookings could not be loaded.</td></tr>';
    notice(result.error ?? "Unable to load bookings.", true);
    return;
  }
  finishSkeleton(tbody);
  currentRows = result.data.rows;
  const counts = result.data.counts;
  document.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach(btn => {
    const key = btn.dataset.filter as keyof typeof counts;
    const badge = btn.querySelector<HTMLElement>(".badge");
    if (badge && key in counts) {
      badge.classList.remove("skeleton", "skeleton-text");
      badge.textContent = String(counts[key]);
    }
  });
  render();
}
function render() {
  if (!tbody) return;
  if (!currentRows.length) { tbody.innerHTML = '<tr><td colspan="8" class="empty-state">No bookings found.</td></tr>'; return; }
  tbody.innerHTML = currentRows.map((r, i) => {
    const isReservation = r.source === "reservation";
    const areaLabel = isReservation ? (r.seatingArea === "alfresco" ? "Alfresco Dining" : "Dine-in") : `Event · ${r.category || "General"}`;
    const countLabel = isReservation ? `${r.guestOrTicketCount} ${r.guestOrTicketCount === 1 ? "Guest" : "Guests"}` : `${r.guestOrTicketCount} ${r.guestOrTicketCount === 1 ? "Ticket" : "Tickets"}`;
    const icon = r.type === "Event" ? "fa-calendar-check" : r.seatingArea === "alfresco" ? "fa-umbrella-beach" : "fa-utensils";
    const normalizedTableNumber = String(r.tableNumber ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
    const tableNumberLabel = isReservation && normalizedTableNumber ? `Table ${escapeHtml(normalizedTableNumber)}` : "—";
    return `<tr class="table-row" data-index="${i}" data-status="${r.status}">
      <td data-label="Table No." class="table-number-cell"><span class="table-number-text">${tableNumberLabel}</span></td>
      <td data-label="Event / Reservation" class="event-cell"><div class="event-icon ${r.seatingArea === "alfresco" && isReservation ? "alfresco-icon" : ""}"><i class="fa-solid ${icon}"></i></div><div class="event-info"><span class="event-name">${escapeHtml(r.name)}</span>${r.confirmationCode ? `<span class="event-sub">${escapeHtml(r.confirmationCode)}</span>` : ""}</div></td>
      <td data-label="Guests / Tickets">${countLabel}</td>
      <td data-label="Type / Area">${escapeHtml(areaLabel)}${isReservation ? `<span class="booking-block-label"> · ${r.timeBlock === "lunch" ? "Lunch" : "Dinner"}</span>` : ""}</td>
      <td data-label="Date" class="date-cell">${displayDate(r.date)}</td>
      <td data-label="Time" class="time-cell">${isReservation ? displayReservationRange(r.time) : displayTime(r.time)}</td>
      <td data-label="Status"><span class="status-pill ${r.status}">${statusLabel(r.status)}</span></td>
      <td data-label="Actions" class="actions-cell"><button class="action-btn view-btn" data-action="view" data-index="${i}" title="View details" aria-label="View details"><i class="fa-regular fa-eye"></i></button>
      ${isReservation && r.status === "pending"
        ? `<button class="action-btn cancel-btn" data-action="cancel" data-index="${i}" title="Cancel pending request" aria-label="Cancel pending request"><i class="fa-solid fa-xmark"></i></button>`
        : r.source === "registration" && r.status === "upcoming"
          ? `<button class="action-btn cancel-btn" data-action="cancel" data-index="${i}" title="Cancel registration" aria-label="Cancel registration"><i class="fa-solid fa-xmark"></i></button>`
          : ""}</td>
      </tr>`;
  }).join("");
}

function openDetails(row: MyBookingRow) {
  const put = (id: string, value: string) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };

  put("modalTitle", row.name);
  put("modalDate", displayDate(row.date));
  put("modalTime", row.source === "reservation" ? displayReservationRange(row.time) : displayTime(row.time));
  put("modalStatus", statusLabel(row.status));
  put("modalParty", row.subLabel);
  const tableRow = document.getElementById("modalAssignedTable")?.closest<HTMLElement>(".modal-detail-item");
  if (tableRow) tableRow.hidden = row.source !== "reservation";
  put("modalAssignedTable", row.source === "reservation"
    ? row.tableNumber ? `Table ${row.tableNumber}` : "Not available"
    : "Not applicable");
  put("modalConfirmationCode", row.confirmationCode || "Not available");
  put("modalRejectionReason", row.rejectionReason || "No reason provided.");
  const rejectionRow = document.getElementById("rejectionReasonDetail");
  if (rejectionRow) rejectionRow.hidden = row.status !== "rejected";

  const orderSection = document.getElementById("modalOrderSection");
  const orderList = document.getElementById("modalOrderItems");
  const orderCount = document.getElementById("modalOrderCount");
  const orderSummary = document.getElementById("modalOrderSummary");
  if (orderSection && orderList && orderCount) {
    const showOrder = row.source === "reservation";
    orderSection.hidden = !showOrder;
    orderList.replaceChildren();
    orderCount.textContent = "";
    if (orderSummary) orderSummary.hidden = true;

    if (showOrder) {
      if (!row.orderItems) {
        const message = document.createElement("li");
        message.className = "modal-order-empty";
        message.textContent = "Order details could not be loaded. Please close and try again.";
        orderList.append(message);
      } else if (row.orderItems.length === 0) {
        const message = document.createElement("li");
        message.className = "modal-order-empty";
        message.textContent = "No pre-order was recorded for this reservation.";
        orderList.append(message);
      } else {
        const totalQuantity = row.orderItems.reduce((sum, item) => sum + item.quantity, 0);
        orderCount.textContent = `${row.orderItems.length} ${row.orderItems.length === 1 ? "dish" : "dishes"} · ${totalQuantity} ${totalQuantity === 1 ? "item" : "items"}`;

        row.orderItems.forEach(item => {
          const line = document.createElement("li");
          line.className = "modal-order-line";

          const itemInfo = document.createElement("div");
          itemInfo.className = "modal-order-item-info";

          const name = document.createElement("span");
          name.className = "modal-order-name";
          name.textContent = item.itemName;

          const quantityAndPrice = document.createElement("span");
          quantityAndPrice.className = "modal-order-quantity";
          quantityAndPrice.textContent = `${item.quantity} × ${formatPeso(item.unitPrice)}`;

          const lineTotal = document.createElement("strong");
          lineTotal.className = "modal-order-line-total";
          lineTotal.textContent = formatPeso(item.lineTotal);

          itemInfo.append(name, quantityAndPrice);
          line.append(itemInfo, lineTotal);
          orderList.append(line);
        });

        const setSummaryValue = (id: string, value: string) => {
          const target = document.getElementById(id);
          if (target) target.textContent = value;
        };
        setSummaryValue("modalOrderTotalQuantity", `${totalQuantity} ${totalQuantity === 1 ? "item" : "items"}`);
        setSummaryValue("modalOrderTotal", formatPeso(row.orderTotal));
        setSummaryValue("modalReservationFee", formatPeso(row.reservationFee));
        setSummaryValue("modalBalanceDue", formatPeso(row.balanceDue));
        if (orderSummary) orderSummary.hidden = false;
      }
    }
  }

  document.querySelector<HTMLElement>("#detailsModal")?.classList.add("active");
}


function openCancelModal(row: MyBookingRow) {
  if (row.source === "reservation" && row.status !== "pending") {
    notice("Only pending reservation requests can be cancelled by customers.", true);
    return;
  }

  pendingCancellation = row;

  const modal = document.querySelector<HTMLElement>("#cancelConfirmationModal");
  const message = document.querySelector<HTMLElement>("#cancelModalMessage");
  const eventName = document.querySelector<HTMLElement>("#cancelEventName");
  const warning = document.querySelector<HTMLElement>("#nonRefundableWarning");
  const confirmButton = document.querySelector<HTMLButtonElement>("#confirmCancelBtn");
  const keepButton = document.querySelector<HTMLButtonElement>("#keepBookingBtn");

  if (!modal || !message || !eventName || !warning || !confirmButton || !keepButton) {
    notice("The cancellation modal could not be opened.", true);
    return;
  }

  const isEventRegistration = row.source === "registration";

  message.textContent = isEventRegistration
    ? "Are you sure you want to cancel this event registration? Please review the warning below before continuing."
    : "Are you sure you want to cancel this pending reservation request?";

  eventName.textContent = row.name;
  warning.hidden = !isEventRegistration;
  confirmButton.textContent = isEventRegistration
    ? "Confirm Cancellation"
    : "Cancel Reservation";

  keepButton.textContent = isEventRegistration
    ? "Keep Registration"
    : "Keep Reservation";

  modal.classList.add("active");
}

function closeCancelModal() {
  document.querySelector<HTMLElement>("#cancelConfirmationModal")?.classList.remove("active");
  pendingCancellation = null;
}

async function confirmCancellation() {
  const row = pendingCancellation;
  if (!row) return;

  const confirmButton = document.querySelector<HTMLButtonElement>("#confirmCancelBtn");
  if (confirmButton) confirmButton.disabled = true;

  try {
    const result = row.source === "reservation"
      ? await cancelPendingReservationRequest(row.sourceId)
      : await cancelRegistration(row.sourceId);

    if (result.error) {
      notice(result.error, true);
      showToast(result.error, "error");
      return;
    }

    closeCancelModal();
    notice("Booking cancelled.");
    await load();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to cancel this booking.";
    notice(message, true);
    showToast(message, "error");
  } finally {
    if (confirmButton) confirmButton.disabled = false;
  }
}

async function init() {
  const session = await requireSession();
  if (!session.data) return;
  document.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach(btn => btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active"); filter = (btn.dataset.filter as typeof filter) || "all"; void load();
  }));
  search?.addEventListener("input", () => void load());
  tbody?.addEventListener("click", event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-action]");
    if (!button) return;
    const row = currentRows[Number(button.dataset.index)];
    if (!row) return;
    if (button.dataset.action === "view") openDetails(row);
    if (button.dataset.action === "cancel") openCancelModal(row);
  });

  document.querySelector("#keepBookingBtn")
  ?.addEventListener("click", closeCancelModal);

  document.querySelector("#closeCancelModal")
  ?.addEventListener("click", closeCancelModal);

  document.querySelector("#confirmCancelBtn")
  ?.addEventListener("click", () => void confirmCancellation());

  document.querySelector("#cancelConfirmationModal")
  ?.addEventListener("click", event => {
    if (event.target === event.currentTarget) {
      closeCancelModal();
    }
  });

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeCancelModal();
  }
});




  document.querySelectorAll<HTMLElement>("[data-close-details]").forEach(el => el.addEventListener("click", () => document.querySelector("#detailsModal")?.classList.remove("active")));
  await load();





  
}
void init();
