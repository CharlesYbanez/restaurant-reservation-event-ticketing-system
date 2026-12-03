export type EmailType =
  | "RESERVATION_PENDING"
  | "RESERVATION_APPROVED"
  | "RESERVATION_REJECTED"
  | "EVENT_REGISTERED"
  | "EVENT_CANCELLED";

export type EmailPayload = {
  customerName: string;
  recipient: string;
  reservationId?: number;
  reservationReference?: string;
  reservationDate?: string;
  reservationTime?: string;
  timeBlock?: "lunch" | "dinner";
  guestCount?: number;
  seatingArea?: string;
  tableNumber?: string;
  paymentReference?: string;
  paymentAmount?: number;
  refundAmount?: number;
  refundStatus?: string;
  rejectionReason?: string;
  eventName?: string;
  eventDate?: string;
  eventStartTime?: string;
  eventEndTime?: string;
  venue?: string;
  registrationId?: number;
  registrationReference?: string;
  ticketCodes?: string[];
  ticketQty?: number;
  amountPaid?: number;
  paymentRequired?: boolean;
  orderItems?: Array<{ itemName: string; quantity: number; unitPrice: number; lineTotal: number }>;
  orderTotal?: number;
  reservationFeePaid?: number;
  remainingBalance?: number;
};

const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]!));

const peso = (value?: number) =>
  `₱${Number(value ?? 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function dateLabel(value?: string) {
  if (!value) return "To be confirmed";
  const d = new Date(`${value}T12:00:00+08:00`);
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila", month: "long", day: "numeric", year: "numeric",
  }).format(d);
}

function timeLabel(value?: string) {
  if (!value) return "";
  const [h, m] = value.slice(0, 5).split(":").map(Number);
  const d = new Date(Date.UTC(2020, 0, 1, h - 8, m));
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit",
  }).format(d);
}

function blockLabel(block?: string) {
  return block === "lunch" ? "Lunch (12:00 PM–5:00 PM)" : "Dinner (5:00 PM–11:00 PM)";
}

function detailsTable(rows: Array<[string, string]>) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:18px 0;">${
    rows.map(([k, v]) => `<tr><td style="padding:11px 10px;border-bottom:1px solid #eee7df;color:#766b63;font-size:13px;width:42%;">${esc(k)}</td><td style="padding:11px 10px;border-bottom:1px solid #eee7df;color:#2b211e;font-size:14px;font-weight:600;">${esc(v)}</td></tr>`).join("")
  }</table>`;
}

function preorderSection(p: EmailPayload) {
  if (!p.orderItems?.length) return { html: "", text: "" };
  const rows = p.orderItems.map((item) => `
    <tr>
      <td style="padding:9px 8px;border-bottom:1px solid #eee7df;color:#2b211e;font-size:13px;">${esc(item.itemName)}</td>
      <td style="padding:9px 8px;border-bottom:1px solid #eee7df;color:#2b211e;font-size:13px;text-align:center;">${Number(item.quantity)}</td>
      <td style="padding:9px 8px;border-bottom:1px solid #eee7df;color:#2b211e;font-size:13px;text-align:right;white-space:nowrap;">${peso(item.unitPrice)}</td>
      <td style="padding:9px 8px;border-bottom:1px solid #eee7df;color:#2b211e;font-size:13px;text-align:right;white-space:nowrap;">${peso(item.lineTotal)}</td>
    </tr>`).join("");
  const totals: Array<[string, string]> = [
    ["Order Total", peso(p.orderTotal)],
    ["Reservation Fee Paid", peso(p.reservationFeePaid)],
    ["Remaining Balance", peso(p.remainingBalance)],
  ];
  const html = `
    <h2 style="font-family:Georgia,serif;font-size:19px;color:#4a0e0e;margin:24px 0 8px;">Your pre-order</h2>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 13px;">
      <thead><tr style="background:#faf8f4;">
        <th align="left" style="padding:9px 8px;color:#766b63;font-size:10px;text-transform:uppercase;">Item</th>
        <th align="center" style="padding:9px 8px;color:#766b63;font-size:10px;text-transform:uppercase;">Qty</th>
        <th align="right" style="padding:9px 8px;color:#766b63;font-size:10px;text-transform:uppercase;">Price</th>
        <th align="right" style="padding:9px 8px;color:#766b63;font-size:10px;text-transform:uppercase;">Subtotal</th>
      </tr></thead><tbody>${rows}</tbody>
    </table>
    ${detailsTable(totals)}`;
  const text = `Pre-order:\n${p.orderItems.map((item) => `${item.itemName} x ${item.quantity} · ${peso(item.unitPrice)} each · ${peso(item.lineTotal)}`).join("\n")}\nOrder Total: ${peso(p.orderTotal)}\nReservation Fee Paid: ${peso(p.reservationFeePaid)}\nRemaining Balance: ${peso(p.remainingBalance)}`;
  return { html, text };
}

function layout(title: string, intro: string, body: string, plain: string) {
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f0e9;font-family:Arial,Helvetica,sans-serif;color:#2b211e;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f0e9;padding:24px 10px;"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:12px;overflow:hidden;">
  <tr><td style="background:#4a0e0e;padding:25px 30px;text-align:center;"><div style="font-family:Georgia,serif;color:#f1d9a6;font-size:28px;font-weight:bold;letter-spacing:1px;">FORKFUL</div><div style="color:#fff;font-size:10px;letter-spacing:3px;margin-top:5px;">PASTA BAR</div></td></tr>
  <tr><td style="padding:30px 30px 12px;"><h1 style="font-family:Georgia,serif;font-size:25px;line-height:1.25;color:#4a0e0e;margin:0 0 13px;">${esc(title)}</h1><p style="font-size:15px;line-height:1.65;color:#514640;margin:0;">${esc(intro)}</p>${body}</td></tr>
  <tr><td style="padding:20px 30px 28px;background:#faf8f4;color:#766b63;font-size:12px;line-height:1.7;text-align:center;">Thank you for choosing Forkful Pasta Bar.<br>For assistance, contact us at <a href="mailto:YOUR_RESTAURANT_EMAIL" style="color:#4a0e0e;">YOUR_RESTAURANT_EMAIL</a> or YOUR_RESTAURANT_PHONE.<br><span style="color:#9b9189;">This is an automated transactional message. Please do not reply directly.</span></td></tr>
  </table></td></tr></table></body></html>`;
  return { html, text: `FORKFUL PASTA BAR\n${title}\n\n${plain}\n\nFor assistance: YOUR_RESTAURANT_EMAIL | YOUR_RESTAURANT_PHONE` };
}

export function reservationPendingEmail(p: EmailPayload) {
  const ref = p.reservationReference || `#${p.reservationId}`;
  const rows: Array<[string, string]> = [
    ["Customer", p.customerName],
    ["Reservation reference", ref],
    ["Date", dateLabel(p.reservationDate)],
    ["Meal period", blockLabel(p.timeBlock)],
    ["Selected time", `${timeLabel(p.reservationTime)} (90-minute seating)`],
    ["Guests", String(p.guestCount ?? "")],
    ["Seating", p.seatingArea === "alfresco" ? "Alfresco" : "Dine Inside"],
    ["Table", p.tableNumber || "Assigned by Forkful"],
    ["Payment reference", p.paymentReference || "Not available"],
    ["Downpayment received", peso(p.paymentAmount)],
  ];
  const preorder = preorderSection(p);
  return layout("Your reservation request is received", `Hello ${p.customerName}, we have received your downpayment and reservation request.`, detailsTable(rows) + preorder.html +
    `<p style="font-size:14px;line-height:1.7;color:#514640;">Your reservation is currently <strong>waiting for staff approval</strong>. We will send you another email as soon as our team reviews your request. Please keep your reservation reference for future inquiries.</p>`,
    `Hello ${p.customerName},\nYour reservation request is awaiting staff approval.\n${rows.map(([k,v])=>`${k}: ${v}`).join("\n")}\n${preorder.text}\nWe will email you after staff review.`);
}

export function reservationApprovedEmail(p: EmailPayload) {
  const rows: Array<[string, string]> = [
    ["Reservation reference", p.reservationReference || `#${p.reservationId}`],
    ["Date", dateLabel(p.reservationDate)],
    ["Meal period", blockLabel(p.timeBlock)],
    ["Selected time", timeLabel(p.reservationTime)],
    ["Guests", String(p.guestCount ?? "")],
    ["Seating", p.seatingArea === "alfresco" ? "Alfresco" : "Dine Inside"],
    ["Table", p.tableNumber || "Please ask our host"],
  ];
  const preorder = preorderSection(p);
  return layout("Your reservation is approved", `Good news, ${p.customerName}! Our team has approved your reservation.`, detailsTable(rows) + preorder.html +
    `<p style="font-size:14px;line-height:1.7;color:#514640;">Please arrive on time and present your reservation reference to our host when you arrive. We look forward to welcoming you.</p>`,
    `Hello ${p.customerName}, your reservation is approved.\n${rows.map(([k,v])=>`${k}: ${v}`).join("\n")}\n${preorder.text}\nPlease arrive on time and show your reservation reference.`);
}

export function reservationRejectedEmail(p: EmailPayload) {
  const rows: Array<[string, string]> = [
    ["Reservation reference", p.reservationReference || `#${p.reservationId}`],
    ["Date", dateLabel(p.reservationDate)],
    ["Meal period", blockLabel(p.timeBlock)],
    ["Selected time", timeLabel(p.reservationTime)],
    ["Guests", String(p.guestCount ?? "")],
    ["Seating", p.seatingArea === "alfresco" ? "Alfresco" : "Dine Inside"],
    ["Reason", p.rejectionReason || "Please contact Forkful for details."],
    ["Payment reference", p.paymentReference || "Not available"],
    ["Refund amount", peso(p.refundAmount)],
  ];
  const preorder = preorderSection(p);
  const refundNote = p.refundStatus === "mock_refunded"
    ? "The refund shown is a simulated refund in the current Forkful payment sandbox. No actual funds were transferred. In a live payment integration, the refund is returned through the original payment provider and its processing time depends on that provider."
    : "The refund will be returned through the original payment method after it is processed. Processing time depends on the payment provider.";
  return layout("Update about your reservation", `Hello ${p.customerName}, unfortunately we are unable to approve your reservation request.`, detailsTable(rows) + preorder.html +
    `<p style="font-size:14px;line-height:1.7;color:#514640;">${esc(refundNote)}</p>`,
    `Hello ${p.customerName}, your reservation was rejected.\n${rows.map(([k,v])=>`${k}: ${v}`).join("\n")}\n${preorder.text}\n${refundNote}`);
}

export function eventRegisteredEmail(p: EmailPayload) {
  const rows: Array<[string, string]> = [
    ["Event", p.eventName || "Forkful event"],
    ["Date", dateLabel(p.eventDate)],
    ["Time", `${timeLabel(p.eventStartTime)} – ${timeLabel(p.eventEndTime)}`],
    ["Venue", p.venue || "Forkful Pasta Bar"],
    ["Registration reference", p.registrationReference || `#${p.registrationId}`],
    ["Tickets", String(p.ticketQty ?? 0)],
    ["Ticket codes", (p.ticketCodes || []).join(", ") || "See your account"],
    ["Payment reference", p.paymentRequired === false ? "No payment required" : (p.paymentReference || "Not available")],
    ["Amount paid", p.paymentRequired === false ? "₱0.00 (Free registration)" : peso(p.amountPaid)],
  ];
  return layout("Your event registration is confirmed", `Hello ${p.customerName}, your registration for ${p.eventName || "our event"} is successful.`, detailsTable(rows) +
    `<p style="font-size:14px;line-height:1.7;color:#514640;">Your registration is confirmed. Please keep your ticket codes and present them at event check-in. <strong>Event tickets are non-refundable if cancelled.</strong></p>`,
    `Hello ${p.customerName}, your event registration is confirmed.\n${rows.map(([k,v])=>`${k}: ${v}`).join("\n")}\nTickets are non-refundable if cancelled.`);
}

export function eventCancelledEmail(p: EmailPayload) {
  const rows: Array<[string, string]> = [
    ["Event", p.eventName || "Forkful event"],
    ["Date", dateLabel(p.eventDate)],
    ["Time", `${timeLabel(p.eventStartTime)} – ${timeLabel(p.eventEndTime)}`],
    ["Venue", p.venue || "Forkful Pasta Bar"],
    ["Registration reference", p.registrationReference || `#${p.registrationId}`],
    ["Tickets", String(p.ticketQty ?? 0)],
    ["Ticket codes", (p.ticketCodes || []).join(", ") || "See your account"],
    ["Amount refunded", p.paymentRequired === false ? "No payment required" : (Number(p.refundAmount ?? 0) > 0 ? peso(p.refundAmount) : "No completed payment was recorded")],
  ];
  const refundNote = Number(p.refundAmount ?? 0) > 0
    ? `The amount of ${peso(p.refundAmount)} has been marked as refunded in Forkful's mock payment system. This is a simulated refund only; no actual funds were transferred.`
    : "No completed payment was recorded for this registration, so no refund was necessary.";
  return layout("Event cancelled — refund recorded", `Hello ${p.customerName}, Forkful Pasta Bar has cancelled ${p.eventName || "the event"}. We are sorry for the inconvenience.`, detailsTable(rows) +
    `<p style="font-size:14px;line-height:1.7;color:#514640;">${esc(refundNote)}</p>`,
    `Hello ${p.customerName}, ${p.eventName || "the event"} has been cancelled.\n${rows.map(([k,v])=>`${k}: ${v}`).join("\n")}\n${refundNote}`);
}

export function buildEmail(type: EmailType, payload: EmailPayload) {
  switch (type) {
    case "RESERVATION_PENDING": return reservationPendingEmail(payload);
    case "RESERVATION_APPROVED": return reservationApprovedEmail(payload);
    case "RESERVATION_REJECTED": return reservationRejectedEmail(payload);
    case "EVENT_REGISTERED": return eventRegisteredEmail(payload);
    case "EVENT_CANCELLED": return eventCancelledEmail(payload);
  }
}
