import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";
import { notifyForkfulEmail } from "./emailService";
import type { EventRegistration, RestaurantEvent } from "./types";
import { matchesTextAndDateSearch } from "../config/modules/shared/dateSearch.ts";

export type EventFilter = "all" | "today" | "this-week";
export type EventTicketType = { ticket_type_id: number; event_id: number; ticket_type: string; description: string; price: number; quantity_available: number; quantity_sold: number; is_active: boolean };

export async function getEventTicketTypes(eventId: number): Promise<Result<EventTicketType[]>> {
  try {
    const { data, error } = await supabase.from("ticketsdb")
      .select("ticket_type_id,event_id,ticket_type,description,price,quantity_available,quantity_sold,is_active")
      .eq("event_id", eventId).eq("is_active", true).order("price", { ascending: true });
    if (error) return fail(error);
    return ok((data ?? []) as EventTicketType[]);
  } catch (error) { return fail(error); }
}

function localDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export async function getEvents(
  filter: EventFilter = "all", search = ""
): Promise<Result<RestaurantEvent[]>> {
  try {
    const today = new Date();
    let query = supabase.from("restauranteventsdb").select("*")
      .neq("status", "cancelled").eq("is_archived", false).gte("event_date", localDate(today))
      .order("event_date", { ascending: true }).order("start_time", { ascending: true });

    if (filter === "today") query = query.eq("event_date", localDate(today));
    if (filter === "this-week") {
      const end = new Date(today);
      end.setDate(today.getDate() + (7 - (today.getDay() || 7)));
      query = query.lte("event_date", localDate(end));
    }
    const { data, error } = await query;
    if (error) return fail(error);
    const rows = (data ?? []) as RestaurantEvent[];
    const filtered = search.trim()
      ? rows.filter(event => matchesTextAndDateSearch(search,
          [event.title, event.description, event.category, event.location], [event.event_date]))
      : rows;
    return ok(filtered);
  } catch (error) {
    return fail(error);
  }
}

export async function registerForEvent(eventId: number, qty: number, ticketTypeId: number | null): Promise<Result<EventRegistration>> {
  try {
    const { data, error } = await supabase.rpc("register_for_event", {
      p_event_id: eventId, p_qty: qty, p_ticket_type_id: ticketTypeId,
    });
    if (error) {
  console.error("FULL SUPABASE ERROR:", error);

  return {
    data: null,
    error: [
      error.message,
      error.details,
      error.hint,
      error.code
    ]
      .filter(Boolean)
      .join(" | ")
  };
   }
    return ok(data as EventRegistration);
  } catch (error) {
    return fail(error);
  }
}

export async function getMyRegistrations(): Promise<Result<EventRegistration[]>> {
  try {
    const { data, error } = await supabase.from("eventregistrationdb")
      .select("*, event:restauranteventsdb(*), ticket:ticketsdb(ticket_type)")
      .order("created_at", { ascending: false });
    if (error) return fail(error);
    return ok((data ?? []) as EventRegistration[]);
  } catch (error) {
    return fail(error);
  }
}

export async function updateRegistration(
  registrationId: number, ticketQty: number
): Promise<Result<EventRegistration>> {
  try {
    if (!Number.isInteger(ticketQty) || ticketQty < 1) {
      return { data: null, error: "Ticket quantity must be a positive whole number." };
    }
    // Trigger locks the event row and validates the capacity delta atomically.
    const { data, error } = await supabase.from("eventregistrationdb")
      .update({ ticket_qty: ticketQty })
      .eq("registration_id", registrationId).eq("status", "upcoming")
      .select("*, event:restauranteventsdb(*), ticket:ticketsdb(ticket_type)").single();
    if (error) return fail(error);
    return ok(data as EventRegistration);
  } catch (error) {
    return fail(error);
  }
}

export async function cancelRegistration(registrationId: number): Promise<Result<EventRegistration>> {
  try {
    const { data, error } = await supabase.rpc("cancel_event_registration", {
      p_registration_id: registrationId,
    });
    if (error) return fail(error);

    // FORKFUL: Notify the customer after the cancellation RPC succeeds.
    notifyForkfulEmail("EVENT_CANCELLED", registrationId);
    return ok(data as EventRegistration);
  } catch (error) {
    return fail(error);
  }
}


