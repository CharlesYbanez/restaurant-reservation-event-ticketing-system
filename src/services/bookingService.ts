import { fail, ok, type Result } from "./result";
import { supabase } from "../supabase.ts";
import type { DashboardStats, EventRegistration, MyBookingRow, TableReservation } from "./types";
import { getMyReservations } from "./reservationService";
import { getMyRegistrations } from "./eventService";

function isFuture(date: string, time: string): boolean {
  return new Date(`${date}T${String(time).slice(0, 8)}`).getTime() > Date.now();
}
function effectiveStatus(status: string, date: string, time: string): "pending" | "approved" | "rejected" | "upcoming" | "done" | "cancelled" | "no_show" {
  if (["pending", "approved", "rejected", "cancelled", "done", "no_show"].includes(status)) {
    return status as "pending" | "approved" | "rejected" | "done" | "cancelled" | "no_show";
  }
  return isFuture(date, time) ? "upcoming" : "done";
}
function dateLabel(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-PH", {
    month: "short", day: "numeric", year: "numeric",
  });
}
function timeLabel(time: string): string {
  return new Date(`2000-01-01T${String(time).slice(0, 8)}`).toLocaleTimeString("en-PH", {
    hour: "numeric", minute: "2-digit",
  });
}
function reservationEndTime(start: string): string {
  const value = new Date(`2000-01-01T${String(start).slice(0, 8)}`);
  value.setMinutes(value.getMinutes() + 90);
  return value.toTimeString().slice(0, 8);
}

export async function getDashboardStats(): Promise<Result<DashboardStats>> {
  try {
    const [reservations, registrations] = await Promise.all([getMyReservations(), getMyRegistrations()]);
    if (reservations.error) return { data: null, error: reservations.error };
    if (registrations.error) return { data: null, error: registrations.error };

    const futureReservations = (reservations.data ?? []).filter(r =>
      r.status !== "cancelled" && isFuture(r.reservation_date, r.reservation_time)
    ).sort((a, b) => `${a.reservation_date} ${a.reservation_time}`.localeCompare(`${b.reservation_date} ${b.reservation_time}`));

    const futureEvents = (registrations.data ?? []).filter(r =>
      r.status !== "cancelled" && r.event && isFuture(r.event.event_date, r.event.start_time)
    ).sort((a, b) => `${a.event!.event_date} ${a.event!.start_time}`.localeCompare(`${b.event!.event_date} ${b.event!.start_time}`));

    return ok({
      upcomingReservationsCount: futureReservations.length,
      nextReservation: futureReservations[0] ?? null,
      registeredEventsCount: futureEvents.length,
      nextEvent: futureEvents[0] ?? null,
    });
  } catch (error) { return fail(error); }
}

export type BookingFilter = "all" | "upcoming" | "done" | "rejected" | "cancelled" | "no_show";

export async function getMyBookings(
  filter: BookingFilter = "all", search = ""
): Promise<Result<{ rows: MyBookingRow[]; counts: Record<BookingFilter, number> }>> {
  try {
    const [reservationResult, registrationResult] = await Promise.all([getMyReservations(), getMyRegistrations()]);
    if (reservationResult.error) return { data: null, error: reservationResult.error };
    if (registrationResult.error) return { data: null, error: registrationResult.error };

    // Resolve each reservation's foreign-key table ID to the customer-facing table number.
    const tableIds = [...new Set(
      (reservationResult.data ?? [])
        .map((reservation: TableReservation) => reservation.available_table_id)
        .filter((id): id is number => id !== null && id !== undefined)
    )];
    const tableNumberById = new Map<number, string>();

    if (tableIds.length > 0) {
      const { data: tables, error: tablesError } = await supabase
        .from("available_tables")
        .select("table_id, table_number")
        .in("table_id", tableIds);

      if (tablesError) {
        console.warn("Could not load assigned table numbers:", tablesError.message);
      } else {
        for (const table of tables ?? []) {
          tableNumberById.set(Number(table.table_id), String(table.table_number));
        }
      }
    }

    const nowRows: MyBookingRow[] = (reservationResult.data ?? []).map((r: TableReservation) => {
      const tableNumber = r.available_table_id === null
        ? null
        : tableNumberById.get(r.available_table_id) ?? null;
      return ({
      id: r.reservation_id, sourceId: r.reservation_id, source: "reservation",
      name: "Table Reservation",
      subLabel: `${r.guest_count} ${r.guest_count === 1 ? "Guest" : "Guests"} • ${r.time_block === "lunch" ? "Lunch" : "Dinner"} • ${r.seating_area === "alfresco" ? "Alfresco" : "Dine Inside"} • ${timeLabel(r.reservation_time)}–${timeLabel(reservationEndTime(r.reservation_time))} • ${tableNumber ? `Table ${tableNumber}` : r.available_table_id === null ? "Table not assigned" : "Table details unavailable"}`,
      date: r.reservation_date, time: r.reservation_time,
      status: r.status === "approved" && !isFuture(r.reservation_date, reservationEndTime(r.reservation_time))
        ? "done" : effectiveStatus(r.status, r.reservation_date, r.reservation_time),
      type: "Reservation", guestOrTicketCount: r.guest_count, notes: r.special_requests,
      confirmationCode: r.confirmation_code, rejectionReason: r.rejection_reason ?? null, tableNumber,
    });
    });

    const eventRows: MyBookingRow[] = (registrationResult.data ?? []).filter((r: EventRegistration) => !!r.event).map(r => ({
      id: r.registration_id, sourceId: r.registration_id, source: "registration",
      name: r.event!.title, subLabel: `${r.ticket_qty} ${r.ticket_qty === 1 ? "Ticket" : "Tickets"}${r.ticket?.ticket_type ? ` • ${r.ticket.ticket_type}` : ""} • ${r.event!.category}`,
      date: r.event!.event_date, time: r.event!.start_time,
      status: r.status === "done" || r.event!.status === "done" ||
        (r.payment_status === "paid" && !isFuture(r.event!.event_date, r.event!.end_time ?? r.event!.start_time))
        ? "done" : effectiveStatus(r.status, r.event!.event_date, r.event!.start_time),
      type: "Event", guestOrTicketCount: r.ticket_qty, category: r.event!.category,
      location: r.event!.location, totalPrice: r.total_price, paymentStatus: r.payment_status, eventId: r.event_id,
      confirmationCode: r.confirmation_code,
    }));

    const allRows = [...nowRows, ...eventRows].sort((a, b) =>
      `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)
    );
    const counts: Record<BookingFilter, number> = {
      all: allRows.length,
      upcoming: allRows.filter(r => ["pending", "approved", "upcoming"].includes(r.status)).length,
      done: allRows.filter(r => r.status === "done").length,
      rejected: allRows.filter(r => r.status === "rejected").length,
      cancelled: allRows.filter(r => r.status === "cancelled").length,
      no_show: allRows.filter(r => r.status === "no_show").length,
    };
    const normalized = search.trim().toLowerCase();
    const rows = allRows.filter(r =>
      (filter === "all" || (filter === "upcoming" && ["pending", "approved", "upcoming"].includes(r.status)) || r.status === filter) &&
      (!normalized || `${r.name} ${r.subLabel} ${r.type} ${r.status}`.toLowerCase().includes(normalized))
    );
    return ok({ rows, counts });
  } catch (error) { return fail(error); }
}

// Keep this helper available to pages that want consistent labels.
export { dateLabel, timeLabel };
