import { showCardSkeleton, finishSkeleton } from "../shared/skeleton.ts";

import { requireSession, getCurrentCustomer } from "../../../services/customerService";
import {
  getEvents,
  getMyRegistrations,
  getEventTicketTypes,
  type EventFilter
} from "../../../services/eventService";
import {
  createEventPayment,
  completeMockPayment,
  cancelMockPayment,
  registerForFreeEvent,
  type MockPayment
} from "../../../services/mockPaymentService";
import type { RestaurantEvent } from "../../../services/types";

// ==========================================
// DOM ELEMENTS
// ==========================================

const grid = document.querySelector<HTMLElement>("#eventsGrid");
const search = document.querySelector<HTMLInputElement>("#searchInput");
const modal = document.querySelector<HTMLElement>("#bookingModal");

let activeFilter: EventFilter = "all";
let selectedEvent: RestaurantEvent | null = null;
let myRegistrations: Awaited<ReturnType<typeof getMyRegistrations>>["data"] = [];

type TicketType = {
  ticket_type_id: number;
  event_id: number;
  ticket_type: string;
  description?: string;
  price: number;
  quantity_available: number;
  quantity_sold: number;
  is_active?: boolean;
};

let selectedTicketTypes: TicketType[] = [];
let isSubmitting = false;

// ==========================================
// FORMATTING HELPERS
// ==========================================

const dateLabel = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString("en-PH", {
    month: "long",
    day: "numeric",
    year: "numeric"
  });

const timeLabel = (t: string) =>
  new Date(`2000-01-01T${t.slice(0, 8)}`).toLocaleTimeString("en-PH", {
    hour: "numeric",
    minute: "2-digit"
  });

const EVENT_CARD_IMAGE = "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=85";

const peso = (n: number) =>
  n === 0
    ? "Free"
    : `₱${n.toLocaleString("en-PH", {
        minimumFractionDigits: 2
      })}`;

// ==========================================
// NOTICE / ERROR MESSAGE
// ==========================================

function showNotice(message: string, isError = false) {
  let el = document.querySelector<HTMLElement>("#eventsNotice");

  if (!el) {
    el = document.createElement("p");
    el.id = "eventsNotice";
    el.setAttribute("role", "status");

    if (grid) grid.before(el);
  }

  if (!el) {
    console.error(message);
    return;
  }

  el.textContent = message;
  el.style.color = isError ? "#b42318" : "#18794e";
}

// ==========================================
// EMAIL CONFIRMATION NOTICE
// ==========================================

function showEmailConfirmationNotice() {
  let overlay = document.querySelector<HTMLElement>("#forkfulEmailNoticeModal");

  if (!overlay) {
    const style = document.createElement("style");
    style.id = "forkfulEmailNoticeModalStyles";
    style.textContent = `
      #forkfulEmailNoticeModal { position:fixed; inset:0; z-index:11000; display:flex; align-items:center; justify-content:center; padding:20px; background:rgba(35,18,17,.62); backdrop-filter:blur(4px); }
      #forkfulEmailNoticeModal .email-notice-card { width:100%; max-width:460px; padding:32px 28px 26px; border-radius:18px; background:#fffdf9; box-shadow:0 20px 60px rgba(0,0,0,.24); text-align:center; color:#3d1717; }
      #forkfulEmailNoticeModal .email-notice-icon { display:grid; place-items:center; width:62px; height:62px; margin:0 auto 16px; border-radius:50%; background:#f5e9e1; color:#812323; font-size:27px; }
      #forkfulEmailNoticeModal h2 { margin:0 0 10px; font-family:Georgia,serif; font-size:25px; }
      #forkfulEmailNoticeModal p { margin:0 0 14px; color:#62534e; font-size:14px; line-height:1.7; }
      #forkfulEmailNoticeModal .email-notice-spam { margin:0 0 20px; padding:12px 14px; border-radius:10px; background:#f8f2e9; color:#674b3e; }
      #forkfulEmailNoticeModal button { width:100%; padding:13px 18px; border:0; border-radius:28px; background:#851d1d; color:#fff; font-weight:700; cursor:pointer; }
      #forkfulEmailNoticeModal button:hover { background:#681515; }
      @media(max-width:480px) { #forkfulEmailNoticeModal .email-notice-card { padding:28px 21px 22px; } }
    `;
    document.head.appendChild(style);
    overlay = document.createElement("div");
    overlay.id = "forkfulEmailNoticeModal";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "forkfulEmailNoticeTitle");
    overlay.innerHTML = `
      <section class="email-notice-card">
        <div class="email-notice-icon" aria-hidden="true">✉</div>
        <h2 id="forkfulEmailNoticeTitle">Registration confirmed!</h2>
        <p>Your event registration is saved. We’re sending a confirmation email to the email address registered to your Forkful account. It may take a few minutes to arrive.</p>
        <p class="email-notice-spam">If you don’t see the email in your inbox, please check your <strong>Spam</strong> or <strong>Junk</strong> folder.</p>
        <button type="button">Continue</button>
      </section>`;
    document.body.appendChild(overlay);
  }

  const close = () => {
    overlay?.remove();
    document.getElementById("forkfulEmailNoticeModalStyles")?.remove();
  };
  overlay.querySelector("button")?.addEventListener("click", close, { once: true });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  }, { once: true });
}

// ==========================================
// INSUFFICIENT TICKET MODAL
// ==========================================

function createAvailabilityModal() {
  let noticeModal = document.querySelector<HTMLElement>(
    "#ticketAvailabilityModal"
  );

  if (noticeModal) return noticeModal;

  const style = document.createElement("style");
  style.id = "ticketAvailabilityModalStyles";
  style.textContent = `
    #ticketAvailabilityModal {
      position: fixed;
      inset: 0;
      z-index: 10000;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(75, 32, 32, 0.68);
      backdrop-filter: blur(5px);
    }
    #ticketAvailabilityModal.active {
      display: flex;
    }
    #ticketAvailabilityModal .availability-content {
      position: relative;
      width: 100%;
      max-width: 470px;
      padding: 34px 30px 30px;
      background: #fff;
      border-radius: 20px;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.2);
      text-align: center;
      animation: ticketAvailabilityAppear 0.2s ease-out;
    }
    #ticketAvailabilityModal .availability-close {
      position: absolute;
      top: 15px;
      right: 17px;
      border: none;
      background: transparent;
      color: #74615d;
      font-size: 27px;
      line-height: 1;
      cursor: pointer;
    }
    #ticketAvailabilityModal .availability-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 66px;
      height: 66px;
      margin: 0 auto 18px;
      border-radius: 50%;
      background: #f8e9e5;
      color: #871f1f;
      font-size: 28px;
    }
    #ticketAvailabilityModal .availability-label {
      margin-bottom: 8px;
      color: #9b2525;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 1.5px;
      text-transform: uppercase;
    }
    #ticketAvailabilityModal .availability-title {
      margin: 0 0 12px;
      color: #3d1717;
      font-family: Georgia, serif;
      font-size: 25px;
      font-weight: 700;
    }
    #ticketAvailabilityModal .availability-message {
      margin: 0 0 20px;
      color: #5c514d;
      font-size: 15px;
      line-height: 1.7;
    }
    #ticketAvailabilityModal .availability-count {
      display: inline-block;
      margin-bottom: 23px;
      padding: 9px 16px;
      border-radius: 8px;
      background: #f8f3ed;
      color: #742020;
      font-size: 14px;
      font-weight: 700;
    }
    #ticketAvailabilityModal .availability-button {
      width: 100%;
      padding: 14px 20px;
      border: none;
      border-radius: 30px;
      background: #851d1d;
      color: white;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      transition: background 0.2s;
    }
    #ticketAvailabilityModal .availability-button:hover {
      background: #681515;
    }
    @keyframes ticketAvailabilityAppear {
      from { opacity: 0; transform: translateY(12px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @media (max-width: 480px) {
      #ticketAvailabilityModal .availability-content {
        padding: 32px 22px 24px;
      }
    }
  `;

  document.head.appendChild(style);

  noticeModal = document.createElement("div");
  noticeModal.id = "ticketAvailabilityModal";
  noticeModal.setAttribute("role", "alertdialog");
  noticeModal.setAttribute("aria-modal", "true");
  noticeModal.setAttribute("aria-labelledby", "availabilityTitle");

  noticeModal.innerHTML = `
    <div class="availability-content">
      <button type="button" class="availability-close"
        data-close-availability aria-label="Close">&times;</button>
      <div class="availability-icon">
        <i class="fa-solid fa-ticket"></i>
      </div>
      <div class="availability-label">Ticket availability</div>
      <h2 class="availability-title" id="availabilityTitle">
        Not enough tickets available
      </h2>
      <p class="availability-message" id="availabilityMessage"></p>
      <div class="availability-count" id="availabilityCount"></div>
      <button type="button" class="availability-button"
        data-close-availability>
        Choose Another Quantity
      </button>
    </div>
  `;

  document.body.appendChild(noticeModal);

  noticeModal.querySelectorAll("[data-close-availability]").forEach(button => {
    button.addEventListener("click", () => {
      noticeModal?.classList.remove("active");
    });
  });

  noticeModal.addEventListener("click", event => {
    if (event.target === noticeModal) {
      noticeModal.classList.remove("active");
    }
  });

  return noticeModal;
}

function showAvailabilityModal(
  requested: number,
  available: number,
  ticketName: string
) {
  const noticeModal = createAvailabilityModal();

  const message = noticeModal.querySelector<HTMLElement>(
    "#availabilityMessage"
  );
  const count = noticeModal.querySelector<HTMLElement>(
    "#availabilityCount"
  );

  if (message) {
    message.textContent =
      available > 0
        ? `Sorry! You selected ${requested} ${requested === 1 ? "ticket" : "tickets"} for ${ticketName}, but only ${available} ${available === 1 ? "ticket is" : "tickets are"} remaining. Please choose a smaller quantity.`
        : `Sorry! There are no tickets remaining for ${ticketName}. Please select another ticket type if one is available.`;
  }

  if (count) {
    count.textContent =
      available > 0
        ? `${available} ${available === 1 ? "ticket" : "tickets"} available`
        : "Currently sold out";
  }

  noticeModal.classList.add("active");
}

// ==========================================
// TICKET QUANTITY HELPERS
// ==========================================

function getAvailableQuantity(ticketTypeId: number | null): number {
  if (ticketTypeId !== null) {
    const ticket = selectedTicketTypes.find(
      t => t.ticket_type_id === ticketTypeId
    );

    if (!ticket) return 0;

    return Math.max(0, ticket.quantity_available - ticket.quantity_sold);
  }

  if (!selectedEvent) return 0;

  return Math.max(
    0,
    selectedEvent.max_tickets - selectedEvent.tickets_sold
  );
}

function updateQuantityOptions(available: number, preferredQuantity = 1) {
  const quantity = document.querySelector<HTMLSelectElement>("#ticketQty");
  if (!quantity) return;

  quantity.innerHTML = "";

  for (let i = 1; i <= available; i++) {
    const option = document.createElement("option");
    option.value = String(i);
    option.textContent = `${i} ${i === 1 ? "Ticket" : "Tickets"}`;
    quantity.appendChild(option);
  }

  if (available > 0) {
    quantity.value = String(
      Math.min(Math.max(1, preferredQuantity), available)
    );
  } else {
    const option = document.createElement("option");
    option.value = "0";
    option.textContent = "No tickets available";
    quantity.appendChild(option);
    quantity.value = "0";
  }
}

function getSelectedTicketType(): TicketType | undefined {
  const ticketSelect = document.querySelector<HTMLSelectElement>(
    "#ticketTypeId"
  );

  if (!ticketSelect?.value) return undefined;

  return selectedTicketTypes.find(
    t => String(t.ticket_type_id) === ticketSelect.value
  );
}

// ==========================================
// REFRESH TICKET AVAILABILITY
// ==========================================

async function refreshTicketAvailability() {
  if (!selectedEvent) return 0;

  const result = await getEventTicketTypes(selectedEvent.event_id);

  if (result.error) {
    console.error("Unable to refresh ticket availability:", result.error);
    return 0;
  }

  selectedTicketTypes = (result.data ?? []) as TicketType[];

  const ticketSelect = document.querySelector<HTMLSelectElement>(
    "#ticketTypeId"
  );

  const previousTicketId = ticketSelect?.value ?? "";

  if (ticketSelect && selectedTicketTypes.length) {
    const availableTypes = selectedTicketTypes.filter(
      t => t.is_active !== false && t.quantity_available > t.quantity_sold
    );

    ticketSelect.innerHTML = "";

    availableTypes.forEach(ticket => {
      const option = document.createElement("option");
      option.value = String(ticket.ticket_type_id);
      option.textContent =
        `${ticket.ticket_type} — ${peso(Number(ticket.price))} · ` +
        `${ticket.quantity_available - ticket.quantity_sold} available`;
      ticketSelect.appendChild(option);
    });

    if (
      availableTypes.some(t => String(t.ticket_type_id) === previousTicketId)
    ) {
      ticketSelect.value = previousTicketId;
    }
  }

  const selectedTicket = getSelectedTicketType();

  const available = selectedTicket
    ? getAvailableQuantity(selectedTicket.ticket_type_id)
    : selectedTicketTypes.length
      ? 0
      : getAvailableQuantity(null);

  updateQuantityOptions(available);

  const price = document.querySelector<HTMLElement>("#modalEventPrice");

  if (price && selectedEvent) {
    price.textContent = selectedTicket
      ? `${peso(Number(selectedTicket.price))} (${selectedEvent.price_unit})`
      : `${peso(Number(selectedEvent.price))} (${selectedEvent.price_unit})`;
  }

  return available;
}

// ==========================================
// RENDER EVENT CARDS
// ==========================================

function render(events: RestaurantEvent[]) {
  if (!grid) {
    console.error('Element "#eventsGrid" was not found.');
    return;
  }

  if (!events.length) {
    grid.innerHTML =
      '<p class="empty-state">No upcoming events match your search.</p>';
    return;
  }

  grid.innerHTML = events
    .map(event => {
      const remaining = Math.max(
        0,
        event.max_tickets - event.tickets_sold
      );

      const soldOut = remaining === 0;
      const limited = !soldOut && remaining <= 5;

      const myRegistration = (myRegistrations ?? []).find(
        registration => registration.event_id === event.event_id
      );

      const isRegistered = Boolean(
        myRegistration && myRegistration.status !== "cancelled"
      );

      const wasCancelled = Boolean(
        myRegistration && myRegistration.status === "cancelled"
      );

      const buttonLabel = isRegistered
        ? "Already Registered"
        : soldOut
          ? "Sold out"
          : wasCancelled
            ? "Register Again"
            : "Book Ticket";

      const priceUnit =
        event.price_unit === "person"
          ? " / person"
          : event.price_unit === "team"
            ? " / team"
            : " / entry";

      return `
        <article class="event-card">
          <div class="card-image-placeholder">
            <img alt="" loading="lazy">
          </div>
          <div class="card-content">
            <div class="tags-row">
              <span class="status-badge ${soldOut ? "limited" : "available"}">
                ${soldOut ? "Sold out" : "Available"}
              </span>
              ${
                limited
                  ? '<span class="status-badge limited">Limited tickets</span>'
                  : ""
              }
            </div>
            <h2 class="event-title"></h2>
            <p class="event-description"></p>
            <div class="event-meta">
              <div class="meta-item">
                <i class="fa-regular fa-calendar"></i>
                <span>${dateLabel(event.event_date)}</span>
              </div>
              <div class="meta-item">
                <i class="fa-regular fa-clock"></i>
                <span>${timeLabel(event.start_time)} - ${timeLabel(event.end_time)}</span>
              </div>
              <div class="meta-item">
                <i class="fa-solid fa-location-dot"></i>
                <span></span>
              </div>
              <div class="meta-item">
                <i class="fa-solid fa-ticket"></i>
                <span>${remaining} tickets remaining</span>
              </div>
            </div>
            <div class="card-footer">
              <div class="price-tag">
                <span class="amount">${peso(Number(event.price))}</span>
                <span class="per">${priceUnit}</span>
              </div>
              <button type="button" class="btn btn-primary"
                data-book-event="${event.event_id}"
                ${(soldOut || isRegistered) ? "disabled" : ""}>
                ${buttonLabel}
                <i class="fa-solid fa-arrow-right"></i>
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  const cards = Array.from(
    grid.querySelectorAll<HTMLElement>(".event-card")
  );

  cards.forEach((card, index) => {
    const event = events[index];

    const title = card.querySelector<HTMLElement>(".event-title");
    const description = card.querySelector<HTMLElement>(".event-description");
    const location = card.querySelectorAll<HTMLElement>(".meta-item span")[2];
    // [CHANGE] Match the landing page: render the stored public image_url per event.
    const image = card.querySelector<HTMLImageElement>(".card-image-placeholder img");

    if (title) title.textContent = event.title;
    if (description) description.textContent = event.description;
    if (location) location.textContent = event.location;
    if (image) {
      const eventImageUrl = typeof event.image_url === "string" ? event.image_url.trim() : "";
      image.alt = event.title || "Forkful event";
      image.onerror = () => {
        if (eventImageUrl && image.src !== EVENT_CARD_IMAGE) {
          image.src = EVENT_CARD_IMAGE;
          return;
        }
        image.onerror = null;
        image.src = "/forkful-image-fallback.svg";
      };
      image.src = eventImageUrl || EVENT_CARD_IMAGE;
    }
  });
}

// ==========================================
// LOAD EVENTS FROM SUPABASE
// ==========================================

async function load() {
  if (grid) showCardSkeleton(grid, 3);
  try {
    const [result, registrationsResult] = await Promise.all([
      getEvents(activeFilter, search?.value ?? ""),
      getMyRegistrations()
    ]);

    if (result.error) {
      console.error("Failed to load events:", result.error);
      finishSkeleton(grid);
      grid && (grid.innerHTML = '<p class="empty-state">Events could not be loaded.</p>');
      showNotice(result.error, true);
      return;
    }

    if (registrationsResult.error) {
      console.error(
        "Failed to load your event registrations:",
        registrationsResult.error
      );

      finishSkeleton(grid);
      grid && (grid.innerHTML = '<p class="empty-state">Event registration status could not be loaded.</p>');
      showNotice(
        "Events loaded, but your registration status could not be checked. Please refresh.",
        true
      );

      return;
    }

    myRegistrations = registrationsResult.data ?? [];
    finishSkeleton(grid);
    render(result.data ?? []);
  } catch (error) {
    finishSkeleton(grid);
    if (grid) grid.innerHTML = '<p class="empty-state">Events could not be loaded.</p>';
    console.error("Unexpected error loading events:", error);
    showNotice("Unable to load events. Please try again.", true);
  }
}

// ==========================================
// OPEN BOOKING MODAL
// ==========================================

async function openBooking(eventId: number) {
  try {
    const result = await getEvents("all", "");

    if (result.error) {
      showNotice(result.error, true);
      return;
    }

    selectedEvent =
      result.data?.find(event => event.event_id === eventId) ?? null;

    if (!selectedEvent || !modal) {
      showNotice("This event is no longer available.", true);
      return;
    }

    const title = document.querySelector<HTMLElement>("#modalEventTitle");
    const time = document.querySelector<HTMLElement>("#modalEventTime");
    const price = document.querySelector<HTMLElement>("#modalEventPrice");
    const quantity = document.querySelector<HTMLSelectElement>("#ticketQty");
    const ticketTypeSelect = document.querySelector<HTMLSelectElement>(
      "#ticketTypeId"
    );

    if (title) title.textContent = selectedEvent.title;

    if (time) {
      time.textContent =
        `${dateLabel(selectedEvent.event_date)} • ` +
        `${timeLabel(selectedEvent.start_time)}`;
    }

    if (price) {
      price.textContent =
        `${peso(Number(selectedEvent.price))} (${selectedEvent.price_unit})`;
    }

    selectedTicketTypes = [];

    if (ticketTypeSelect) {
      ticketTypeSelect.innerHTML =
        '<option value="">Loading ticket types…</option>';

      const ticketResult = await getEventTicketTypes(selectedEvent.event_id);

      if (ticketResult.error) {
        showNotice(ticketResult.error, true);
        return;
      }

      selectedTicketTypes = (ticketResult.data ?? []) as TicketType[];

      const availableTypes = selectedTicketTypes.filter(
        t => t.is_active !== false && t.quantity_available > t.quantity_sold
      );

      if (availableTypes.length) {
        ticketTypeSelect.innerHTML = "";

        availableTypes.forEach(ticket => {
          const option = document.createElement("option");
          option.value = String(ticket.ticket_type_id);
          option.textContent =
            `${ticket.ticket_type} — ${peso(Number(ticket.price))} · ` +
            `${ticket.quantity_available - ticket.quantity_sold} available`;
          ticketTypeSelect.appendChild(option);
        });
      } else if (selectedTicketTypes.length) {
        ticketTypeSelect.innerHTML =
          '<option value="">No tickets available</option>';

        showNotice("All ticket types for this event are sold out.", true);
        return;
      } else {
        ticketTypeSelect.innerHTML =
          `<option value="">Standard admission — ${peso(Number(selectedEvent.price))}</option>`;
      }

      ticketTypeSelect.onchange = () => {
        const chosen = getSelectedTicketType();

        if (price) {
          price.textContent = chosen
            ? `${peso(Number(chosen.price))} (${selectedEvent?.price_unit ?? "entry"})`
            : `${peso(Number(selectedEvent?.price ?? 0))} (${selectedEvent?.price_unit ?? "entry"})`;
        }

        const available = chosen
          ? getAvailableQuantity(chosen.ticket_type_id)
          : getAvailableQuantity(null);

        updateQuantityOptions(available);
      };

      ticketTypeSelect.dispatchEvent(new Event("change"));
    } else if (quantity) {
      updateQuantityOptions(
        Math.max(0, selectedEvent.max_tickets - selectedEvent.tickets_sold)
      );
    }

    if (quantity && !ticketTypeSelect) {
      quantity.value = "1";
    }

    modal.classList.add("active");
  } catch (error) {
    console.error("Unable to open booking modal:", error);
    showNotice("Unable to open event booking. Please try again.", true);
  }
}

// ==========================================
// MOCK EVENT CHECKOUT
// ==========================================

function pesoCheckout(amount: number): string {
  return `₱${amount.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

type EventCheckoutResult = {
  status: "paid" | "cancelled" | "failed";
  referenceNumber?: string;
};

function runEventMockCheckout(
  eventId: number,
  quantity: number,
  ticketTypeId: number | null,
  amount: number
): Promise<EventCheckoutResult> {
  return new Promise(resolve => {
    void (async () => {
      const customerResult = await getCurrentCustomer();

      if (customerResult.error || !customerResult.data) {
        showNotice(
          `Unable to load your customer profile: ${customerResult.error || "Profile not found."}`,
          true
        );
        resolve({ status: "failed" });
        return;
      }

      const savedPhone = customerResult.data.phone ?? "";

      const event = selectedEvent?.event_id === eventId ? selectedEvent : null;
      const selectedTicket = ticketTypeId === null
        ? undefined
        : selectedTicketTypes.find((ticket) => ticket.ticket_type_id === ticketTypeId);
      const eventName = event?.title ?? "Forkful Event";
      const eventDate = event ? dateLabel(event.event_date) : "Date unavailable";
      const ticketName = selectedTicket?.ticket_type ?? "Standard admission";
      const unitLabel = event?.price_unit === "person"
        ? "per person"
        : event?.price_unit === "team"
          ? "per team"
          : "per entry";
      const safe = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      })[character]!);

      const overlay = document.createElement("div");
      overlay.className = "forkful-payment-overlay";
      overlay.innerHTML = `
        <section class="forkful-payment-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="eventPaymentTitle">
          <button type="button" class="forkful-payment-close" aria-label="Close">&times;</button>
          <p class="forkful-payment-eyebrow">SECURE CHECKOUT · SANDBOX</p>
          <h2 id="eventPaymentTitle">Event Ticket Checkout</h2>
          <p class="forkful-payment-copy">Review your ticket order, choose a payment method, and confirm your mobile number.</p>

          <div class="forkful-order-summary">
            <p class="forkful-order-summary-title">ORDER SUMMARY</p>
            <div class="forkful-order-row"><span>Event</span><strong>${safe(eventName)}</strong></div>
            <div class="forkful-order-row"><span>Date</span><strong>${safe(eventDate)}</strong></div>
            <div class="forkful-order-row"><span>Ticket</span><strong>${safe(ticketName)}</strong></div>
            <div class="forkful-order-row"><span>Quantity</span><strong>${quantity} × ${safe(unitLabel)}</strong></div>
          </div>
          <div class="forkful-total"><span>Total due</span><strong>${pesoCheckout(amount)}</strong></div>

          <span class="forkful-payment-label">PAY WITH</span>
          <div class="forkful-payment-methods">
            <label class="forkful-method"><input type="radio" name="eventPaymentMethod" value="gcash" checked><span class="forkful-brandmark gcash">G</span><span class="forkful-method-name">GCash</span></label>
            <label class="forkful-method"><input type="radio" name="eventPaymentMethod" value="maya"><span class="forkful-brandmark maya">M</span><span class="forkful-method-name">Maya</span></label>
          </div>

          <label class="forkful-payment-label" for="eventPaymentMobile">MOBILE NUMBER</label>
          <input id="eventPaymentMobile" class="forkful-payment-input" type="tel" inputmode="tel" maxlength="13" placeholder="09XXXXXXXXX" autocomplete="tel">
          <p class="forkful-payment-hint">Your saved account number is pre-filled. You may edit it before continuing.</p>

          <label class="forkful-check">
            <input type="checkbox" id="eventNonRefundable">
            <span>I understand that this event ticket purchase is non-refundable.</span>
          </label>

          <div id="eventOtpSection" hidden>
            <hr>
            <p class="forkful-payment-copy">Your mock payment session is ready. Enter the sandbox OTP to complete payment.</p>
            <label class="forkful-payment-label" for="eventPaymentOtp">SANDBOX OTP</label>
            <input id="eventPaymentOtp" class="forkful-payment-input" inputmode="numeric" maxlength="6" placeholder="Enter 123456" autocomplete="one-time-code">
            <p class="forkful-payment-hint">Demo only: 123456 approves; 000000 declines. No real payment is collected.</p>
          </div>

          <p class="forkful-payment-error" aria-live="polite"></p>
          <button type="button" class="forkful-payment-primary">Continue to Payment</button>
          <button type="button" class="forkful-payment-secondary">Cancel payment</button>
        </section>
      `;

      // FORKFUL: Use the same shared stylesheet as the table-reservation mock checkout.
      const style = document.createElement("style");
      style.dataset.forkfulPaymentStyle = "shared";

      document.head.appendChild(style);
      document.body.appendChild(overlay);

      const close = overlay.querySelector<HTMLButtonElement>(
        ".forkful-payment-close"
      )!;

      const cancel = overlay.querySelector<HTMLButtonElement>(
        ".forkful-payment-secondary"
      )!;

      const pay = overlay.querySelector<HTMLButtonElement>(
        ".forkful-payment-primary"
      )!;

      const methodInputs = overlay.querySelectorAll<HTMLInputElement>(
        'input[name="eventPaymentMethod"]'
      );
      const getSelectedMethod = (): "gcash" | "maya" =>
        (overlay.querySelector<HTMLInputElement>('input[name="eventPaymentMethod"]:checked')?.value ?? "gcash") as "gcash" | "maya";

      const mobile = overlay.querySelector<HTMLInputElement>(
        "#eventPaymentMobile"
      )!;

      const otp = overlay.querySelector<HTMLInputElement>(
        "#eventPaymentOtp"
      )!;

      const consent = overlay.querySelector<HTMLInputElement>(
        "#eventNonRefundable"
      )!;

      const otpSection = overlay.querySelector<HTMLElement>(
        "#eventOtpSection"
      )!;

      const error = overlay.querySelector<HTMLElement>(
        ".forkful-payment-error"
      )!;

      mobile.value = savedPhone;

      let payment: MockPayment | null = null;
      let finished = false;
      let processing = false;

      // FORKFUL: Consent is required every time a fresh payment modal opens.
      consent.checked = false;
      pay.disabled = true;
      consent.addEventListener("change", () => {
        pay.disabled = processing || (!payment && !consent.checked);
      });

      const removeOverlay = () => {
        overlay.remove();
        style.remove();
      };

      const finish = async (
        status: "paid" | "cancelled" | "failed",
        referenceNumber?: string
      ) => {
        if (finished) return;

        finished = true;

        if (status !== "paid" && payment) {
          const cancelResult = await cancelMockPayment(payment.payment_id);

          if (cancelResult.error) {
            console.error(
              "Unable to cancel mock payment session:",
              cancelResult.error
            );
          }
        }

        removeOverlay();
        resolve({ status, referenceNumber });
      };

      const cancelCheckout = () => {
        if (processing || finished) return;
        void finish("cancelled");
      };

      close.addEventListener("click", cancelCheckout);
      cancel.addEventListener("click", cancelCheckout);

      overlay.addEventListener("click", event => {
        if (event.target === overlay) cancelCheckout();
      });

      pay.addEventListener("click", async () => {
        if (processing || finished) return;

        error.textContent = "";

        if (!consent.checked) {
          error.textContent =
            "Please accept the non-refundable ticket policy.";
          return;
        }

        const mobileNumber = mobile.value.trim().replace(/[\s-]/g, "");

        if (!/^(\+?63|0)9\d{9}$/.test(mobileNumber)) {
          error.textContent =
            "Enter a valid Philippine mobile number, such as 09XXXXXXXXX.";
          return;
        }

        processing = true;
        pay.disabled = true;

        try {
          // First step: create the payment session using the selected provider and number.
          if (!payment) {
            pay.textContent = "Creating payment session...";

            const paymentResult = await createEventPayment(
              eventId,
              quantity,
              ticketTypeId,
              getSelectedMethod(),
              mobileNumber
            );

            if (paymentResult.error || !paymentResult.data) {
              error.textContent =
                paymentResult.error || "Unable to create payment session.";
              pay.textContent = "Continue to Payment";
              return;
            }

            payment = paymentResult.data;

            methodInputs.forEach((input) => { input.disabled = true; });
            mobile.disabled = true;
            consent.disabled = true;

            otpSection.hidden = false;
            otp.focus();

            pay.textContent = `Pay ${pesoCheckout(payment.amount)}`;
            return;
          }

          // Second step: complete the mock payment using the sandbox OTP.
          const otpValue = otp.value.trim();

          if (!/^\d{6}$/.test(otpValue)) {
            error.textContent = "Enter the 6-digit sandbox OTP.";
            return;
          }

          pay.textContent = "Processing payment...";

          const completion = await completeMockPayment(
            payment.payment_id,
            otpValue
          );

          if (completion.error) {
            error.textContent = completion.error;
            pay.textContent = `Pay ${pesoCheckout(payment.amount)}`;
            return;
          }

          const raw = completion.data as any;

          const status = String(
            raw?.status ??
            raw?.payment_status ??
            (raw?.success === false ? "failed" : "paid")
          ).toLowerCase();

          if (
            status === "failed" ||
            status === "declined" ||
            status === "cancelled"
          ) {
            // The completion RPC has already handled the declined payment.
            finished = true;
            removeOverlay();
            resolve({ status: "failed" });
            return;
          }

          finished = true;
          removeOverlay();

          resolve({
            status: "paid",
            referenceNumber: payment.reference_number
          });
        } catch (checkoutError) {
          console.error("Mock checkout error:", checkoutError);

          error.textContent =
            checkoutError instanceof Error
              ? checkoutError.message
              : "An unexpected checkout error occurred.";

          pay.textContent = payment
            ? `Pay ${pesoCheckout(payment.amount)}`
            : "Continue to Payment";
        } finally {
          processing = false;

          if (!finished) {
            pay.disabled = processing || (!payment && !consent.checked);
          }
        }
      });
    })();
  });
}

// ==========================================
// INITIALIZE PAGE AND EVENT LISTENERS
// ==========================================

async function init() {
  try {
    const session = await requireSession();

    if (!session.data) return;

    // --------------------------------------
    // EVENT FILTER BUTTONS
    // --------------------------------------

    document
      .querySelectorAll<HTMLButtonElement>(".tab-btn")
      .forEach(button => {
        button.addEventListener("click", () => {
          document.querySelectorAll(".tab-btn").forEach(tab => {
            tab.classList.remove("active");
          });

          button.classList.add("active");
          activeFilter =
            (button.dataset.filter as EventFilter) || "all";

          void load();
        });
      });

    // --------------------------------------
    // SEARCH EVENTS
    // --------------------------------------

    search?.addEventListener("input", () => {
      void load();
    });

    // --------------------------------------
    // BOOK TICKET BUTTONS
    // --------------------------------------

    grid?.addEventListener("click", event => {
      const target = event.target;

      if (!(target instanceof HTMLElement)) return;

      const button = target.closest<HTMLButtonElement>(
        "[data-book-event]"
      );

      if (!button || button.disabled) return;

      const eventId = Number(button.dataset.bookEvent);

      if (!Number.isInteger(eventId) || eventId <= 0) {
        showNotice("Invalid event selected.", true);
        return;
      }

      void openBooking(eventId);
    });

    // --------------------------------------
    // CLOSE BOOKING MODAL
    // --------------------------------------

    document
      .querySelectorAll<HTMLElement>("[data-close-booking]")
      .forEach(element => {
        element.addEventListener("click", () => {
          modal?.classList.remove("active");
          selectedEvent = null;
          selectedTicketTypes = [];
        });
      });

    // --------------------------------------
    // CONFIRM EVENT TICKET
    // --------------------------------------

    const confirmButton = document.querySelector<HTMLButtonElement>(
      "#confirmEventBookingButton"
    );

    if (!confirmButton) {
      console.error(
        'Confirm button not found. Check your HTML for ' +
        'id="confirmEventBookingButton".'
      );
    }

    confirmButton?.addEventListener("click", async event => {
      event.preventDefault();

      if (isSubmitting) return;

      if (!selectedEvent) {
        showNotice("Please select an event before confirming.", true);
        return;
      }

      const ticketSelect = document.querySelector<HTMLSelectElement>(
        "#ticketQty"
      );

      const qty = Number(ticketSelect?.value ?? 1);

      const ticketTypeSelect = document.querySelector<HTMLSelectElement>(
        "#ticketTypeId"
      );

      const ticketTypeId = ticketTypeSelect?.value
        ? Number(ticketTypeSelect.value)
        : null;

      if (!Number.isInteger(qty) || qty < 1) {
        showNotice("Please select a valid ticket quantity.", true);
        return;
      }

      const available = getAvailableQuantity(ticketTypeId);

      if (qty > available) {
        showAvailabilityModal(
          qty,
          available,
          getSelectedTicketType()?.ticket_type ?? "this ticket type"
        );

        updateQuantityOptions(available);
        return;
      }

      isSubmitting = true;
      confirmButton.disabled = true;
      confirmButton.textContent = "Processing...";

      try {
        console.log("Registering for event:", selectedEvent.event_id);
        console.log("Ticket quantity:", qty);

        const chosenTicket = getSelectedTicketType();

        const unitPrice = chosenTicket
          ? Number(chosenTicket.price)
          : Number(selectedEvent.price);

        // Free event: register directly.
        if (unitPrice <= 0) {
          const freeResult = await registerForFreeEvent(
            selectedEvent.event_id,
            qty,
            ticketTypeId
          );

          if (freeResult.error || !freeResult.data) {
            showNotice(
              `Registration failed: ${freeResult.error || "Unable to register."}`,
              true
            );
            return;
          }

          modal?.classList.remove("active");
          selectedEvent = null;
          selectedTicketTypes = [];

          showNotice("Your free event ticket registration is confirmed.");
          showEmailConfirmationNotice();
          await load();
          return;
        }

        // Paid event: collect payment method and mobile number in checkout.
        const checkout = await runEventMockCheckout(
          selectedEvent.event_id,
          qty,
          ticketTypeId,
          unitPrice * qty
        );

        if (checkout.status === "paid") {
          modal?.classList.remove("active");
          selectedEvent = null;
          selectedTicketTypes = [];

          showNotice(
            checkout.referenceNumber
              ? `Payment successful! Your event ticket registration is confirmed. Reference: ${checkout.referenceNumber}`
              : "Payment successful! Your event ticket registration is confirmed."
          );
          showEmailConfirmationNotice();
        } else if (checkout.status === "failed") {
          showNotice(
            "Payment was declined or could not be completed. No successful registration was confirmed.",
            true
          );
        } else {
          showNotice(
            "Payment cancelled. No registration or ticket inventory was used.",
            true
          );
        }

        await load();
      } catch (error) {
        console.error("Unexpected registration error:", error);

        const message =
          error instanceof Error ? error.message : String(error);

        if (
          /not enough tickets|insufficient|P0001|quantity available/i.test(message)
        ) {
          const refreshedAvailable = await refreshTicketAvailability();

          showAvailabilityModal(
            qty,
            refreshedAvailable,
            getSelectedTicketType()?.ticket_type ?? "this ticket type"
          );
        } else {
          showNotice(`Booking failed: ${message}`, true);
        }
      } finally {
        isSubmitting = false;
        confirmButton.disabled = false;
        confirmButton.textContent = "Confirm Event Ticket";
      }
    });

    // --------------------------------------
    // LOAD EVENTS WHEN PAGE OPENS
    // --------------------------------------

    await load();
  } catch (error) {
    console.error("Page initialization failed:", error);

    showNotice(
      "Unable to initialize the events page. Check the browser console.",
      true
    );
  }
}

// Start the page.
void init();
