// Deploy as Supabase Edge Function: employee-admin
// Required secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, BOOTSTRAP_SECRET
// Never expose SUPABASE_SERVICE_ROLE_KEY or BOOTSTRAP_SECRET in browser code.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // Restrict to your deployed app origin before production.
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const allowedRoles = ["Superadmin", "Admin", "Staff"] as const;
type EmployeeRole = typeof allowedRoles[number];

const employeeNamePattern = /^[\p{L} '-]+$/u;
const employeeEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function validateEmployeeDetails(firstName: string, lastName: string, email: string | null | undefined, phone: string | null | undefined) {
  if (!firstName || !employeeNamePattern.test(firstName)) throw new Error("First name may contain letters, spaces, hyphens, and apostrophes only.");
  if (!lastName || !employeeNamePattern.test(lastName)) throw new Error("Last name may contain letters, spaces, hyphens, and apostrophes only.");
  const contactEmail = (email ?? "").trim();
  if (contactEmail && !employeeEmailPattern.test(contactEmail)) throw new Error("Enter a valid contact email address.");
  const contactPhone = (phone ?? "").trim();
  if (contactPhone && !/^09\d{9}$/.test(contactPhone)) throw new Error("Contact number must contain 11 digits and start with 09.");
}

type Payload = {
  action: string;
  bootstrap_secret?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  password?: string;
  employee_id?: number;
  role_name?: EmployeeRole;
  is_active?: boolean;
  event_id?: number;
  registration_id?: number;
  ticket_type_id?: number;
  title?: string;
  description?: string;
  category?: string;
  event_date?: string;
  start_time?: string;
  end_time?: string;
  location?: string;
  price?: number;
  price_unit?: string;
  max_tickets?: number;
  image_url?: string | null;
  status?: string;
  ticket_type?: string;
  quantity_available?: number;
  payment_status?: string;
  auth_action?: string;
};

async function writeAudit(input: {
  actorAuthUserId: string | null; actorEmployeeId: number | null; actorCode: string | null; actorRole: string;
  module: string; action: string; description: string; details?: Record<string, unknown>;
}) {
  const { error } = await admin.from("activitylogdb").insert({
    actor_auth_user_id: input.actorAuthUserId,
    actor_employee_id: input.actorEmployeeId,
    actor_employee_code: input.actorCode,
    actor_role: input.actorRole,
    module: input.module,
    action: input.action,
    description: input.description,
    details: input.details ?? {},
  });
  if (error) console.error("Audit insert failed:", error.message);
}

async function getCaller(req: Request) {
  const authorization = req.headers.get("Authorization");
  if (!authorization) throw new Error("Sign in with an employee account first.");
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData.user) throw new Error("Your session is invalid or expired.");
  const { data: employee, error: employeeError } = await admin.from("employeedb")
    .select("employee_id, employee_code, is_active, auth_user_id")
    .eq("auth_user_id", userData.user.id).maybeSingle();
  if (employeeError || !employee || !employee.is_active) throw new Error("Active employee account not found.");
  const { data: role, error: roleError } = await admin.from("staffdb")
    .select("roledb(role_name)").eq("employee_id", employee.employee_id).maybeSingle();
  if (roleError || !role) throw new Error("Employee role not found.");
  const roleData = role.roledb as unknown as { role_name: string } | null;
  return { user: userData.user, employee, role: roleData?.role_name ?? "" };
}


function manilaDatePlusDays(days: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const date = new Date(Date.UTC(value("year"), value("month") - 1, value("day") + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function manilaNowLocalString() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:${value("second")}`;
}

function eventHasEnded(event: { event_date: string; end_time: string }) {
  return `${event.event_date}T${String(event.end_time).slice(0, 8)}` <= manilaNowLocalString();
}

function validateNewEventDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < manilaDatePlusDays(2)) {
    throw new Error("Event date must be at least 2 days after today. Choose a later date.");
  }
}

async function assertNoEventOnDate(date: string, exceptEventId?: number) {
  let query = admin.from("restauranteventsdb").select("event_id").eq("event_date", date).eq("is_archived", false);
  if (exceptEventId) query = query.neq("event_id", exceptEventId);
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw error;
  if (data) throw new Error("An event already exists on this date. Choose another date.");
}

async function getEventForManagement(eventId: number) {
  const { data, error } = await admin.from("restauranteventsdb")
    .select("event_id,title,status,event_date,start_time,end_time,is_archived,archived_at")
    .eq("event_id", eventId).maybeSingle();
  if (error || !data) throw new Error("Event not found.");
  return data;
}

async function assertEventManageable(eventId: number) {
  const event = await getEventForManagement(eventId);
  if (event.is_archived) throw new Error("This event is archived. Restore it before making changes.");
  if (event.status === "done" || eventHasEnded(event)) {
    throw new Error("Completed events cannot be modified or deleted.");
  }
  return event;
}

async function createEmployee(payload: Payload, actor: { userId: string | null; employeeId: number | null; code: string | null; role: string }) {
  const firstName = payload.first_name?.trim();
  const lastName = payload.last_name?.trim();
  const password = payload.password ?? "";
  const requestedRole = payload.role_name ?? "Staff";
  if (!firstName || !lastName) throw new Error("First and last name are required.");
  validateEmployeeDetails(firstName, lastName, payload.email, payload.phone);
  if (password.length < 8) throw new Error("Temporary password must be at least 8 characters.");
  if (!allowedRoles.includes(requestedRole)) throw new Error("Invalid employee role.");
  if (requestedRole === "Superadmin" && actor.role !== "Bootstrap") throw new Error("Only the one-time bootstrap action can create the first Superadmin.");
  if (actor.role !== "Bootstrap") {
    if (!(["Superadmin", "Admin"].includes(actor.role))) throw new Error("You do not have permission to create employees.");
    if (requestedRole === "Admin" && actor.role !== "Superadmin") throw new Error("Only a Superadmin can assign the Admin role.");
  }

  const { data: code, error: codeError } = await admin.rpc("next_employee_code");
  if (codeError || !code) throw new Error(`Could not generate employee code: ${codeError?.message ?? "unknown error"}`);
  const authEmail = `${String(code).toLowerCase()}@forkful.internal`;
  const { data: createdAuth, error: authError } = await admin.auth.admin.createUser({
    email: authEmail, password, email_confirm: true,
    user_metadata: { employee_code: code, employee: true },
  });
  if (authError || !createdAuth.user) throw new Error(authError?.message ?? "Could not create Auth account.");

  const { data: employee, error: employeeError } = await admin.from("employeedb").insert({
    employee_code: code, first_name: firstName, last_name: lastName,
    email: payload.email?.trim() || null, phone: payload.phone?.trim() || null,
    auth_user_id: createdAuth.user.id, is_active: true,
  }).select("employee_id, employee_code, first_name, last_name, email, phone, is_active").single();
  if (employeeError || !employee) {
    await admin.auth.admin.deleteUser(createdAuth.user.id);
    throw new Error(`Employee record could not be created: ${employeeError?.message ?? "unknown error"}`);
  }
  const { data: roleRow, error: roleLookupError } = await admin.from("roledb").select("role_id").eq("role_name", requestedRole).single();
  if (roleLookupError || !roleRow) {
    await admin.from("employeedb").delete().eq("employee_id", employee.employee_id);
    await admin.auth.admin.deleteUser(createdAuth.user.id);
    throw new Error("Requested role was not found.");
  }
  const { error: staffError } = await admin.from("staffdb").insert({ employee_id: employee.employee_id, role_id: roleRow.role_id });
  if (staffError) {
    await admin.from("employeedb").delete().eq("employee_id", employee.employee_id);
    await admin.auth.admin.deleteUser(createdAuth.user.id);
    throw new Error(`Role assignment failed: ${staffError.message}`);
  }
  await writeAudit({ actorAuthUserId: actor.userId, actorEmployeeId: actor.employeeId, actorCode: actor.code,
    actorRole: actor.role, module: "employees", action: "create", description: `Created ${code} with role ${requestedRole}`,
    details: { target_employee_id: employee.employee_id, employee_code: code, role_name: requestedRole } });
  return { employee, employee_code: code, login_email: authEmail };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  try {
    const payload = await req.json() as Payload;
    if (payload.action === "bootstrap_superadmin") {
      const secret = Deno.env.get("BOOTSTRAP_SECRET");
      if (!secret || !payload.bootstrap_secret || payload.bootstrap_secret !== secret) return json({ error: "Invalid bootstrap secret." }, 401);
      const { count, error } = await admin.from("staffdb").select("employee_id", { count: "exact", head: true })
        .eq("role_id", (await admin.from("roledb").select("role_id").eq("role_name", "Superadmin").single()).data?.role_id ?? -1);
      if (error) throw error;
      if ((count ?? 0) > 0) return json({ error: "Bootstrap is already complete." }, 409);
      const created = await createEmployee({ ...payload, role_name: "Superadmin" }, { userId: null, employeeId: null, code: null, role: "Bootstrap" });
      await writeAudit({ actorAuthUserId: null, actorEmployeeId: null, actorCode: null, actorRole: "Bootstrap",
        module: "employees", action: "bootstrap", description: "Initial Superadmin account created",
        details: { employee_code: created.employee_code } });
      return json({ data: created }, 201);
    }

    const caller = await getCaller(req);
    if (payload.action === "log_auth_event") {
      if (!["login", "logout"].includes(payload.auth_action ?? "")) return json({ error: "Invalid authentication event." }, 400);
      await writeAudit({ actorAuthUserId: caller.user.id, actorEmployeeId: caller.employee.employee_id,
        actorCode: caller.employee.employee_code, actorRole: caller.role, module: "auth", action: payload.auth_action!,
        description: `Employee ${payload.auth_action}`, details: {} });
      return json({ success: true });
    }
    if (!["Superadmin", "Admin"].includes(caller.role)) return json({ error: "You do not have permission to manage employees." }, 403);
    const actor = { userId: caller.user.id, employeeId: caller.employee.employee_id, code: caller.employee.employee_code, role: caller.role };
    const auditActor = { actorAuthUserId: actor.userId, actorEmployeeId: actor.employeeId, actorCode: actor.code, actorRole: actor.role };

    if (payload.action === "create_employee") {
      const result = await createEmployee(payload, actor);
      return json({ data: result }, 201);
    }

    const requireAdmin = () => {
      if (!["Superadmin", "Admin"].includes(caller.role)) throw new Error("Only Admin or Superadmin can manage events and tickets.");
    };
    if (["create_event", "edit_event", "set_event_status", "delete_event", "archive_event", "restore_archived_event", "permanently_delete_archived_event", "create_ticket_type", "edit_ticket_type", "delete_ticket_type", "set_registration_payment", "cancel_registration", "cancel_event"].includes(payload.action)) {
      requireAdmin();
      if (payload.action === "create_event") {
        const title = payload.title?.trim();
        if (!title || title.length < 2) throw new Error("Event title must be at least 2 characters.");
        if (!Number.isInteger(Number(payload.max_tickets)) || Number(payload.max_tickets) < 1) throw new Error("Event capacity must be at least 1 ticket.");
        if (!payload.event_date || !payload.start_time || !payload.end_time || payload.end_time <= payload.start_time) throw new Error("Enter a valid event date and time range.");
        validateNewEventDate(payload.event_date);
        await assertNoEventOnDate(payload.event_date);
        const { data, error } = await admin.from("restauranteventsdb").insert({
          title, description: payload.description?.trim() ?? "", category: payload.category?.trim() || "Other",
          event_date: payload.event_date, start_time: payload.start_time, end_time: payload.end_time,
          location: payload.location?.trim() || "Forkful Pasta Bar", price: Math.max(0, Number(payload.price ?? 0)),
          price_unit: payload.price_unit ?? "entry", max_tickets: Math.max(0, Number(payload.max_tickets ?? 0)),
          status: "upcoming", image_url: payload.image_url ?? null,
        }).select("event_id,title").single();
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: "create", description: `Created event ${title}`, details: { event_id: data.event_id } });
        return json({ data }, 201);
      }
      if (payload.action === "edit_event") {
        if (!payload.event_id) throw new Error("event_id is required.");
        const existing = await assertEventManageable(payload.event_id);
        if (payload.max_tickets !== undefined && (!Number.isInteger(Number(payload.max_tickets)) || Number(payload.max_tickets) < 1)) throw new Error("Event capacity must be at least 1 ticket.");
        if (payload.title !== undefined && payload.title.trim().length < 2) throw new Error("Event title must be at least 2 characters.");
        if (payload.category !== undefined && !payload.category.trim()) throw new Error("Event category is required.");
        const actualStart = payload.start_time ?? existing.start_time;
        const actualEnd = payload.end_time ?? existing.end_time;
        if (actualStart && actualEnd && actualEnd <= actualStart) throw new Error("Enter a valid event date and time range.");
        if (payload.event_date !== undefined && payload.event_date !== existing.event_date) {
          validateNewEventDate(payload.event_date);
          await assertNoEventOnDate(payload.event_date, payload.event_id);
        }
        const changes: Record<string, unknown> = {};
        for (const key of ["title", "description", "category", "event_date", "start_time", "end_time", "location", "price", "price_unit", "max_tickets", "image_url"] as const) {
          if (payload[key] !== undefined) changes[key] = ["title", "description", "category", "location"].includes(key) ? String(payload[key]).trim() : payload[key];
        }
        const { error } = await admin.from("restauranteventsdb").update(changes).eq("event_id", payload.event_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: "edit", description: `Edited event ${payload.event_id}`, details: { event_id: payload.event_id, changed_fields: Object.keys(changes) } });
        return json({ success: true });
      }
      if (payload.action === "set_event_status") {
        if (!payload.event_id || !["upcoming", "done", "cancelled"].includes(payload.status ?? "")) throw new Error("Valid event_id and status are required.");
        if (payload.status === "cancelled") throw new Error("Use the event cancellation confirmation so registrations can be refunded and participants notified.");
        await assertEventManageable(payload.event_id);
        const { error } = await admin.from("restauranteventsdb").update({ status: payload.status }).eq("event_id", payload.event_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: payload.status === "cancelled" ? "cancel" : "status_change", description: `Set event ${payload.event_id} to ${payload.status}`, details: { event_id: payload.event_id, status: payload.status } });
        return json({ success: true });
      }
      if (payload.action === "archive_event") {
        if (!payload.event_id) throw new Error("event_id is required.");
        const event = await getEventForManagement(payload.event_id);
        if (event.is_archived) return json({ success: true, already_archived: true });
        // A cancelled event may be archived even after its scheduled date has passed.
        if (event.status !== "cancelled") await assertEventManageable(payload.event_id);
        const { count: totalRegistrations, error: totalRegistrationError } = await admin.from("eventregistrationdb")
          .select("registration_id", { count: "exact", head: true }).eq("event_id", payload.event_id);
        if (totalRegistrationError) throw totalRegistrationError;
        const { count: activeRegistrations, error: activeRegistrationError } = await admin.from("eventregistrationdb")
          .select("registration_id", { count: "exact", head: true })
          .eq("event_id", payload.event_id).neq("status", "cancelled");
        if (activeRegistrationError) throw activeRegistrationError;
        if ((totalRegistrations ?? 0) > 0 && event.status !== "cancelled") {
          throw new Error("This event has registration history. Cancel the event first so the event-cancellation refund and notification process is completed before archiving.");
        }
        if ((activeRegistrations ?? 0) > 0) {
          throw new Error("This event still has active registrations. Cancel the event first so paid tickets can be marked refunded and participants can be notified.");
        }
        const { error } = await admin.from("restauranteventsdb").update({
          is_archived: true, archived_at: new Date().toISOString(), archived_by: caller.user.id,
        }).eq("event_id", payload.event_id).eq("is_archived", false);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: "archive", description: `Archived event ${payload.event_id}`, details: { event_id: payload.event_id, title: event.title } });
        return json({ success: true, event_id: payload.event_id });
      }
      if (payload.action === "restore_archived_event") {
        if (!payload.event_id) throw new Error("event_id is required.");
        const event = await getEventForManagement(payload.event_id);
        if (!event.is_archived) throw new Error("This event is not in the archive.");
        const { data: conflictingEvent, error: conflictError } = await admin.from("restauranteventsdb")
          .select("event_id,title").eq("event_date", event.event_date).eq("is_archived", false)
          .neq("event_id", payload.event_id).limit(1).maybeSingle();
        if (conflictError) throw conflictError;
        if (conflictingEvent) throw new Error(`Cannot restore this event because “${conflictingEvent.title}” is already active on ${event.event_date}.`);
        const { error } = await admin.from("restauranteventsdb").update({
          is_archived: false, archived_at: null, archived_by: null,
        }).eq("event_id", payload.event_id).eq("is_archived", true);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: "restore", description: `Restored archived event ${payload.event_id}`, details: { event_id: payload.event_id, title: event.title } });
        return json({ success: true, event_id: payload.event_id });
      }
      if (payload.action === "permanently_delete_archived_event") {
        if (!payload.event_id) throw new Error("event_id is required.");
        const event = await getEventForManagement(payload.event_id);
        if (!event.is_archived) throw new Error("Only archived events can be permanently deleted.");
        const { count, error: countError } = await admin.from("eventregistrationdb")
          .select("registration_id", { count: "exact", head: true }).eq("event_id", payload.event_id);
        if (countError) throw countError;
        if ((count ?? 0) > 0) {
          throw new Error("This archived event has registration, issued-ticket, or refund history. It must remain archived to preserve customer and payment records.");
        }
        const { count: paymentCount, error: paymentCountError } = await admin.from("payments")
          .select("payment_id", { count: "exact", head: true })
          .eq("payment_type", "event_ticket").filter("details->>event_id", "eq", String(payload.event_id));
        if (paymentCountError) throw paymentCountError;
        if ((paymentCount ?? 0) > 0) {
          throw new Error("This archived event has event-ticket payment attempts or payment history. It must remain archived to preserve the payment audit trail.");
        }
        const { error: ticketDeleteError } = await admin.from("ticketsdb").delete().eq("event_id", payload.event_id);
        if (ticketDeleteError) throw ticketDeleteError;
        const { error } = await admin.from("restauranteventsdb").delete().eq("event_id", payload.event_id).eq("is_archived", true);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: "permanent_delete", description: `Permanently deleted archived event ${payload.event_id}`, details: { event_id: payload.event_id, title: event.title } });
        return json({ success: true, event_id: payload.event_id });
      }
      if (payload.action === "delete_event") {
        if (!payload.event_id) throw new Error("event_id is required.");
        await assertEventManageable(payload.event_id);
        const { count, error: countError } = await admin.from("eventregistrationdb").select("registration_id", { count: "exact", head: true }).eq("event_id", payload.event_id);
        if (countError) throw countError;
        if ((count ?? 0) > 0) throw new Error("This event has registrations and cannot be deleted. Cancel it instead.");
        const { error: ticketDeleteError } = await admin.from("ticketsdb").delete().eq("event_id", payload.event_id);
        if (ticketDeleteError) throw ticketDeleteError;
        const { error } = await admin.from("restauranteventsdb").delete().eq("event_id", payload.event_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "events", action: "delete", description: `Deleted event ${payload.event_id}`, details: { event_id: payload.event_id } });
        return json({ success: true });
      }
      if (payload.action === "cancel_event") {
        if (!payload.event_id) throw new Error("event_id is required.");
        const { data: cancellation, error: cancelError } = await admin.rpc("admin_cancel_event_with_refunds", {
          p_event_id: payload.event_id,
          p_actor_auth_user_id: caller.user.id,
          p_actor_role: caller.role,
        });
        if (cancelError) throw cancelError;

        const registrants = Array.isArray(cancellation?.registrations) ? cancellation.registrations : [];
        let emailsSent = 0;
        let emailFailures = 0;
        const authorization = req.headers.get("Authorization") || "";
        for (const registration of registrants) {
          try {
            const emailResponse = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
              method: "POST",
              headers: {
                "Authorization": authorization,
                "apikey": anonKey,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ type: "EVENT_CANCELLED", record_id: Number(registration.registration_id) }),
            });
            const emailResult = await emailResponse.json().catch(() => ({}));
            if (!emailResponse.ok || emailResult?.error) emailFailures++;
            else emailsSent++;
          } catch (emailError) {
            console.error("Event cancellation email failed:", emailError);
            emailFailures++;
          }
        }
        return json({
          success: true,
          event_id: payload.event_id,
          registrants_affected: Number(cancellation?.registrants_affected ?? registrants.length),
          emails_sent: emailsSent,
          email_failures: emailFailures,
        });
      }
      if (payload.action === "create_ticket_type") {
        if (!payload.event_id || !payload.ticket_type?.trim()) throw new Error("Event and ticket type name are required.");
        await assertEventManageable(payload.event_id);
        const { data, error } = await admin.from("ticketsdb").insert({ event_id: payload.event_id, ticket_type: payload.ticket_type.trim(), description: payload.description?.trim() ?? "", price: Math.max(0, Number(payload.price ?? 0)), quantity_available: Math.max(0, Math.floor(Number(payload.quantity_available ?? 0))) }).select("ticket_type_id,ticket_type").single();
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "tickets", action: "create", description: `Created ticket type ${payload.ticket_type}`, details: { ticket_type_id: data.ticket_type_id, event_id: payload.event_id } });
        return json({ data }, 201);
      }
      if (payload.action === "edit_ticket_type") {
        if (!payload.ticket_type_id) throw new Error("ticket_type_id is required.");
        const { data: ticket, error: ticketError } = await admin.from("ticketsdb").select("event_id").eq("ticket_type_id", payload.ticket_type_id).maybeSingle();
        if (ticketError || !ticket) throw new Error("Ticket type not found.");
        await assertEventManageable(ticket.event_id);
        const changes: Record<string, unknown> = {};
        if (payload.ticket_type !== undefined) changes.ticket_type = payload.ticket_type.trim();
        if (payload.description !== undefined) changes.description = payload.description.trim();
        if (payload.price !== undefined) changes.price = Math.max(0, Number(payload.price));
        if (payload.quantity_available !== undefined) changes.quantity_available = Math.max(0, Math.floor(Number(payload.quantity_available)));
        if (payload.is_active !== undefined) changes.is_active = payload.is_active;
        const { error } = await admin.from("ticketsdb").update(changes).eq("ticket_type_id", payload.ticket_type_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "tickets", action: "edit", description: `Edited ticket type ${payload.ticket_type_id}`, details: { ticket_type_id: payload.ticket_type_id, changed_fields: Object.keys(changes) } });
        return json({ success: true });
      }
      if (payload.action === "delete_ticket_type") {
        if (!payload.ticket_type_id) throw new Error("ticket_type_id is required.");
        const { data: ticket, error: ticketError } = await admin.from("ticketsdb").select("event_id").eq("ticket_type_id", payload.ticket_type_id).maybeSingle();
        if (ticketError || !ticket) throw new Error("Ticket type not found.");
        await assertEventManageable(ticket.event_id);
        const { error } = await admin.from("ticketsdb").delete().eq("ticket_type_id", payload.ticket_type_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "tickets", action: "delete", description: `Deleted ticket type ${payload.ticket_type_id}`, details: { ticket_type_id: payload.ticket_type_id } });
        return json({ success: true });
      }
      if (payload.action === "set_registration_payment") {
        if (!payload.registration_id || !["unpaid", "pending", "paid", "refunded"].includes(payload.payment_status ?? "")) throw new Error("Valid registration_id and payment_status are required.");
        const { error } = await admin.from("eventregistrationdb").update({ payment_status: payload.payment_status }).eq("registration_id", payload.registration_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "registrations", action: "payment_status", description: `Set registration ${payload.registration_id} payment to ${payload.payment_status}`, details: { registration_id: payload.registration_id, payment_status: payload.payment_status } });
        return json({ success: true });
      }
      if (payload.action === "cancel_registration") {
        if (!payload.registration_id) throw new Error("registration_id is required.");
        const { error } = await admin.from("eventregistrationdb").update({ status: "cancelled" }).eq("registration_id", payload.registration_id);
        if (error) throw error;
        await writeAudit({ ...auditActor, module: "registrations", action: "cancel", description: `Cancelled registration ${payload.registration_id}`, details: { registration_id: payload.registration_id } });
        return json({ success: true });
      }
    }

    if (!payload.employee_id || !Number.isInteger(payload.employee_id)) return json({ error: "A valid employee_id is required." }, 400);
    const { data: target, error: targetError } = await admin.from("employeedb")
      .select("employee_id, employee_code, first_name, last_name, email, phone, is_active, auth_user_id")
      .eq("employee_id", payload.employee_id).maybeSingle();
    if (targetError || !target) return json({ error: "Employee not found." }, 404);
    const { data: targetStaff, error: targetStaffError } = await admin.from("staffdb").select("role_id").eq("employee_id", target.employee_id).maybeSingle();
    if (targetStaffError || !targetStaff) return json({ error: "Employee role record not found." }, 409);
    const { data: targetRoleRow, error: targetRoleError } = await admin.from("roledb").select("role_name").eq("role_id", targetStaff.role_id).maybeSingle();
    if (targetRoleError || !targetRoleRow) return json({ error: "Employee role was not found." }, 409);
    const targetRole = targetRoleRow.role_name;
    if (caller.role !== "Superadmin" && targetRole !== "Staff") return json({ error: "Admins can manage Staff accounts only." }, 403);

    if (payload.action === "edit_employee") {
      const firstName = payload.first_name === undefined ? target.first_name : payload.first_name.trim();
      const lastName = payload.last_name === undefined ? target.last_name : payload.last_name.trim();
      const email = payload.email === undefined ? target.email : payload.email.trim();
      const phone = payload.phone === undefined ? target.phone : payload.phone.trim();
      validateEmployeeDetails(firstName, lastName, email, phone);
      const changes: Record<string, unknown> = {};
      if (payload.first_name !== undefined) changes.first_name = firstName;
      if (payload.last_name !== undefined) changes.last_name = lastName;
      if (payload.email !== undefined) changes.email = email || null;
      if (payload.phone !== undefined) changes.phone = phone || null;
      const { error } = await admin.from("employeedb").update(changes).eq("employee_id", target.employee_id);
      if (error) throw error;
      await writeAudit({ ...auditActor, module: "employees", action: "edit", description: `Updated ${target.employee_code}`,
        details: { target_employee_id: target.employee_id, changed_fields: Object.keys(changes) } });
      return json({ success: true });
    }
    if (payload.action === "set_role") {
      if (caller.role !== "Superadmin") return json({ error: "Only a Superadmin can change roles." }, 403);
      if (!payload.role_name || !allowedRoles.includes(payload.role_name)) return json({ error: "Invalid role." }, 400);
      if (target.employee_id === caller.employee.employee_id && payload.role_name !== "Superadmin") return json({ error: "You cannot remove your own Superadmin role." }, 400);
      const { data: roleRow, error: roleError } = await admin.from("roledb").select("role_id").eq("role_name", payload.role_name).single();
      if (roleError || !roleRow) throw new Error("Role not found.");
      const { error } = await admin.from("staffdb").update({ role_id: roleRow.role_id }).eq("employee_id", target.employee_id);
      if (error) throw error;
      await writeAudit({ ...auditActor, module: "employees", action: "role_change", description: `Changed ${target.employee_code} role to ${payload.role_name}`,
        details: { target_employee_id: target.employee_id, previous_role: targetRole, new_role: payload.role_name } });
      return json({ success: true });
    }
    if (payload.action === "set_active") {
      if (typeof payload.is_active !== "boolean") return json({ error: "is_active must be true or false." }, 400);
      if (target.employee_id === caller.employee.employee_id && !payload.is_active) return json({ error: "You cannot deactivate your own account." }, 400);
      if (!payload.is_active && targetRole === "Superadmin") {
        const { data: superRole } = await admin.from("roledb").select("role_id").eq("role_name", "Superadmin").single();
        const { count: activeSuperadmins } = await admin.from("staffdb").select("employee_id", { count: "exact", head: true })
          .eq("role_id", superRole?.role_id ?? -1).in("employee_id", (await admin.from("employeedb").select("employee_id").eq("is_active", true)).data?.map((x) => x.employee_id) ?? []);
        if ((activeSuperadmins ?? 0) <= 1) return json({ error: "At least one active Superadmin must remain." }, 409);
      }
      const { error } = await admin.from("employeedb").update({ is_active: payload.is_active }).eq("employee_id", target.employee_id);
      if (error) throw error;
      if (target.auth_user_id) {
        const { error: banError } = await admin.auth.admin.updateUserById(target.auth_user_id, { ban_duration: payload.is_active ? "none" : "876000h" });
        if (banError) throw banError;
      }
      await writeAudit({ ...auditActor, module: "employees", action: payload.is_active ? "reactivate" : "deactivate",
        description: `${payload.is_active ? "Reactivated" : "Deactivated"} ${target.employee_code}`,
        details: { target_employee_id: target.employee_id, is_active: payload.is_active } });
      return json({ success: true });
    }
    if (payload.action === "reset_password") {
      if (!target.auth_user_id) return json({ error: "Employee has no linked Auth account." }, 409);
      if ((payload.password ?? "").length < 8) return json({ error: "New password must be at least 8 characters." }, 400);
      const { error } = await admin.auth.admin.updateUserById(target.auth_user_id, { password: payload.password });
      if (error) throw error;
      await writeAudit({ ...auditActor, module: "employees", action: "password_reset", description: `Reset password for ${target.employee_code}`,
        details: { target_employee_id: target.employee_id } });
      return json({ success: true });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    const status = /permission|only a|cannot/i.test(message) ? 403 : 400;
    return json({ error: message }, status);
  }
});