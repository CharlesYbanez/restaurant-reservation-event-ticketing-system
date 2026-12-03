import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.10.1";
import { buildEmail, type EmailPayload, type EmailType } from "./templates.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const allowedTypes: EmailType[] = [
  "RESERVATION_PENDING", "RESERVATION_APPROVED", "RESERVATION_REJECTED",
  "EVENT_REGISTERED", "EVENT_CANCELLED",
];

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const gmailUser = Deno.env.get("GMAIL_USER");
const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
const fromName = Deno.env.get("MAIL_FROM_NAME") || "Forkful";

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function dateString(value: string | null | undefined) {
  return value ? String(value).slice(0, 10) : "";
}
function timeString(value: string | null | undefined) {
  return value ? String(value).slice(0, 5) : "";
}
function nameOf(row: any) {
  return [row?.first_name, row?.last_name].filter(Boolean).join(" ") || "Forkful Guest";
}
function failMessage(error: any) {
  return String(error?.message || error || "Unknown error");
}

async function authorize(type: EmailType, recordId: number, token: string) {
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error } = await caller.auth.getUser(token);
  if (error || !user) throw new Error("Unauthorized.");

  const staffOnly = type === "RESERVATION_APPROVED" || type === "RESERVATION_REJECTED" || type === "EVENT_CANCELLED";
  if (staffOnly) {
    // Use the caller's JWT for the role RPC; service role has no employee identity.
    const { data: callerRole, error: callerRoleError } = await caller.rpc("current_employee_role");
    const allowed = type === "EVENT_CANCELLED"
      ? ["Admin", "Superadmin"].includes(String(callerRole ?? ""))
      : ["Staff", "Admin", "Superadmin"].includes(String(callerRole ?? ""));
    if (callerRoleError || !callerRole || !allowed) {
      throw new Error(type === "EVENT_CANCELLED" ? "Admin or Superadmin permission required." : "Staff permission required.");
    }
    return user;
  }

  const { data: customer, error: customerError } = await admin
    .from("customeraccountdb").select("customer_id").eq("auth_user_id", user.id).maybeSingle();
  if (customerError || !customer) throw new Error("Customer profile not found.");

  let ownerId: number | null = null;
  if (type.startsWith("RESERVATION_")) {
    const { data, error: rowError } = await admin.from("tablereservationdb")
      .select("customer_id").eq("reservation_id", recordId).maybeSingle();
    if (rowError || !data) throw new Error("Reservation not found.");
    ownerId = data.customer_id;
  } else {
    const { data, error: rowError } = await admin.from("eventregistrationdb")
      .select("customer_id").eq("registration_id", recordId).maybeSingle();
    if (rowError || !data) throw new Error("Registration not found.");
    ownerId = data.customer_id;
  }
  if (ownerId !== customer.customer_id) throw new Error("You cannot request an email for another customer's record.");
  return user;
}

async function reservationPayload(type: EmailType, id: number): Promise<EmailPayload> {
  const { data: r, error } = await admin.from("tablereservationdb")
    .select("*, customer:customeraccountdb(first_name,last_name,email), table:available_tables(table_number)")
    .eq("reservation_id", id).single();
  if (error || !r) throw new Error("Reservation details could not be loaded: " + failMessage(error));
  const { data: payments, error: paymentError } = await admin.from("payments")
    .select("payment_id,amount,reference_number,status,refund_status,refund_amount,refunded_at,paid_at")
    .eq("reservation_id", id).eq("payment_type", "reservation_downpayment")
    .order("created_at", { ascending: false });
  if (paymentError) throw paymentError;
  const payment = (payments || []).find((x: any) => x.status === "refunded")
    || (payments || []).find((x: any) => x.status === "paid") || (payments || [])[0];
  const { data: order, error: orderError } = await admin.from("reservation_orders")
    .select("reservation_order_id,order_total,reservation_fee,balance_due")
    .eq("reservation_id", id).maybeSingle();
  if (orderError) throw orderError;
  let orderItems: Array<{ itemName: string; quantity: number; unitPrice: number; lineTotal: number }> = [];
  if (order) {
    const { data: items, error: itemError } = await admin.from("reservation_order_items")
      .select("item_name,quantity,unit_price,line_total")
      .eq("reservation_order_id", order.reservation_order_id)
      .order("reservation_order_item_id", { ascending: true });
    if (itemError) throw itemError;
    orderItems = (items ?? []).map((item: any) => ({
      itemName: String(item.item_name),
      quantity: Number(item.quantity),
      unitPrice: Number(item.unit_price),
      lineTotal: Number(item.line_total),
    }));
  }
  if (type === "RESERVATION_PENDING" && (!payment || payment.status !== "paid")) {
    throw new Error("Reservation downpayment is not confirmed as paid.");
  }
  if (type === "RESERVATION_REJECTED" && r.status !== "rejected") throw new Error("Reservation is not rejected.");
  if (type === "RESERVATION_APPROVED" && r.status !== "approved") throw new Error("Reservation is not approved.");

  return {
    recipient: r.customer?.email || "",
    customerName: nameOf(r.customer),
    reservationId: id,
    reservationReference: r.confirmation_code || `#${id}`,
    reservationDate: dateString(r.reservation_date),
    reservationTime: timeString(r.reservation_time),
    timeBlock: r.time_block,
    guestCount: r.guest_count,
    seatingArea: r.seating_area,
    tableNumber: r.table?.table_number ? String(r.table.table_number) : "",
    paymentReference: payment?.reference_number || "",
    paymentAmount: Number(payment?.amount || 0),
    refundAmount: Number(payment?.refund_amount ?? (payment?.status === "refunded" ? payment?.amount : 0)),
    refundStatus: payment?.refund_status || "",
    rejectionReason: r.rejection_reason || "",
    ...(order ? {
      orderItems,
      orderTotal: Number(order.order_total),
      reservationFeePaid: Number(order.reservation_fee),
      remainingBalance: Number(order.balance_due),
    } : {}),
  };
}

async function eventPayload(type: EmailType, id: number): Promise<EmailPayload> {
  const { data: r, error } = await admin.from("eventregistrationdb")
    .select("*, customer:customeraccountdb(first_name,last_name,email), event:restauranteventsdb(title,event_date,start_time,end_time,location), ticket:ticketsdb(ticket_type)")
    .eq("registration_id", id).single();
  if (error || !r) throw new Error("Registration details could not be loaded: " + failMessage(error));
  // FORKFUL: Free registrations need no payment; paid registrations must be paid.
  const registrationTotal = Number(r.total_price ?? 0);
  if (type === "EVENT_REGISTERED" && (
    r.status === "cancelled" || (registrationTotal > 0 && r.payment_status !== "paid")
  )) {
    throw new Error("Registration is not currently active or its payment is not confirmed.");
  }
  if (type === "EVENT_CANCELLED" && r.status !== "cancelled") throw new Error("Registration is not cancelled.");

  const { data: tickets, error: ticketsError } = await admin.from("restauranteventticketsdb")
    .select("ticket_code").eq("registration_id", id);
  if (ticketsError) throw ticketsError;

  const { data: payments, error: paymentError } = await admin.from("payments")
    .select("reference_number,amount,status,refund_amount,refund_status,refunded_at")
    .eq("event_registration_id", id).eq("payment_type", "event_ticket")
    .order("created_at", { ascending: false });
  if (paymentError) throw paymentError;
  // Prefer the refunded attempt so the cancellation email reports the exact amount returned.
  const payment = (payments ?? []).find((item: any) => item.status === "refunded")
    ?? (payments ?? []).find((item: any) => item.status === "paid")
    ?? (payments ?? [])[0]
    ?? null;

  return {
    recipient: r.customer?.email || "",
    customerName: nameOf(r.customer),
    eventName: r.event?.title || "Forkful event",
    eventDate: dateString(r.event?.event_date),
    eventStartTime: timeString(r.event?.start_time),
    eventEndTime: timeString(r.event?.end_time),
    venue: r.event?.location || "Forkful Pasta Bar",
    registrationId: id,
    registrationReference: r.confirmation_code || `#${id}`,
    ticketCodes: (tickets || []).map((t: any) => t.ticket_code),
    ticketQty: r.ticket_qty,
    paymentReference: payment?.reference_number || "",
    amountPaid: Number(payment?.amount ?? r.total_price ?? 0),
    refundAmount: Number(payment?.refund_amount ?? (payment?.status === "refunded" ? payment?.amount : 0)),
    paymentRequired: registrationTotal > 0,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  let type: EmailType | null = null;
  let recordId = 0;
  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Authorization required." }, 401);

    const body = await req.json();
    type = body?.type;
    recordId = Number(body?.record_id);
    if (!allowedTypes.includes(type as EmailType) || !Number.isSafeInteger(recordId) || recordId < 1) {
      return json({ error: "Provide a valid email type and record_id." }, 400);
    }
    await authorize(type, recordId, token);

    const claim = await admin.rpc("claim_forkful_email", {
      p_email_type: type, p_record_id: recordId,
    });
    if (claim.error) throw claim.error;
    if (!claim.data) return json({ ok: true, duplicate: true, message: "Email already sent or currently processing." });

    if (!gmailUser || !gmailPassword) throw new Error("GMAIL_USER or GMAIL_APP_PASSWORD secret is missing.");

    const payload = type.startsWith("RESERVATION_")
      ? await reservationPayload(type, recordId)
      : await eventPayload(type, recordId);
    if (!payload.recipient || !payload.recipient.includes("@")) throw new Error("Customer email address is missing or invalid.");

    const message = buildEmail(type, payload);
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: gmailUser, pass: gmailPassword },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });

    try {
      await transport.sendMail({
        from: `"${fromName.replace(/["\r\n]/g, "")}" <${gmailUser}>`,
        to: payload.recipient,
        subject: ({
          RESERVATION_PENDING: "Forkful | Reservation request received",
          RESERVATION_APPROVED: "Forkful | Reservation approved",
          RESERVATION_REJECTED: "Forkful | Reservation update",
          EVENT_REGISTERED: "Forkful | Event registration confirmed",
          EVENT_CANCELLED: "Forkful | Event registration cancelled",
        } as Record<EmailType, string>)[type],
        html: message.html,
        text: message.text,
      });
    } finally {
      transport.close();
    }

    const finish = await admin.rpc("finish_forkful_email", {
      p_email_type: type, p_record_id: recordId, p_status: "sent",
      p_recipient: payload.recipient, p_error: null,
    });
    if (finish.error) throw finish.error;
    return json({ ok: true, sent: true });
  } catch (error) {
    const message = failMessage(error);
    if (type && recordId > 0) {
      try {
        await admin.rpc("finish_forkful_email", {
          p_email_type: type, p_record_id: recordId, p_status: "failed",
          p_recipient: null, p_error: message,
        });
        await admin.from("activitylogdb").insert({
          actor_role: "System", module: "email", action: "email_failed",
          description: `Transactional email ${type} failed for record ${recordId}`,
          details: { email_type: type, record_id: recordId, error: message },
        });
      } catch (loggingError) {
        console.error("Email failure logging also failed:", loggingError);
      }
    }
    console.error("send-email failed:", message);
    const status = message === "Unauthorized." ? 401 : message.includes("permission") ? 403 : 500;
    return json({ error: message }, status);
  }
});


