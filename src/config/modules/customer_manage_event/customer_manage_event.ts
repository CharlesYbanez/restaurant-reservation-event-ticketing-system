import { showTableSkeleton, finishSkeleton } from "../shared/skeleton.ts";
import { showToast } from "../shared/forkfulUI.ts";
import { requireSession } from "../../../services/customerService";
import { getMyBookings } from "../../../services/bookingService";
import { cancelPendingReservationRequest } from "../../../services/reservationWorkflowService";
import { cancelRegistration } from "../../../services/eventService";
import type { MyBookingRow } from "../../../services/types";

const tbody = document.querySelector<HTMLElement>("#reservationsTbody");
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
  if (tbody) showTableSkeleton(tbody, 5, 4);
  const result = await getMyBookings(filter, search?.value ?? "");
  if (result.error || !result.data) {
    finishSkeleton(tbody);
    if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="empty-state">Bookings could not be loaded.</td></tr>';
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
  if (!currentRows.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No bookings found.</td></tr>'; return; }
  tbody.innerHTML = currentRows.map((r, i) => `<tr class="table-row" data-index="${i}" data-status="${r.status}">
    <td class="event-cell"><div class="event-icon"><i class="fa-solid ${r.type === "Event" ? "fa-calendar-check" : "fa-utensils"}"></i></div><div class="event-info"><span class="event-name"></span><span class="event-sub"></span></div></td>
    <td class="date-cell"><i class="fa-regular fa-calendar"></i><span>${displayDate(r.date)}</span></td>
    <td class="time-cell"><i class="fa-regular fa-clock"></i><span>${r.source === "reservation" ? displayReservationRange(r.time) : displayTime(r.time)}</span></td>
    <td><span class="status-pill ${r.status}">${statusLabel(r.status)}</span></td>
    <td class="actions-cell"><button class="action-btn view-btn" data-action="view" data-index="${i}" title="View details"><i class="fa-regular fa-eye"></i></button>
   ${r.source === "reservation" && r.status === "pending"
  ? `<button class="action-btn cancel-btn" data-action="cancel" data-index="${i}" title="Cancel pending request">
       <i class="fa-solid fa-xmark"></i>
     </button>`
  : r.source === "registration" && r.status === "upcoming"
    ? `<button class="action-btn cancel-btn" data-action="cancel" data-index="${i}" title="Cancel registration">
         <i class="fa-solid fa-xmark"></i>
       </button>`
    : ""}</td>
    </tr>`).join("");
  tbody.querySelectorAll<HTMLTableRowElement>("tr[data-index]").forEach(row => {
    const r = currentRows[Number(row.dataset.index)];
    row.querySelector(".event-name")!.textContent = r.name;
    row.querySelector(".event-sub")!.textContent = r.subLabel;
  });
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
