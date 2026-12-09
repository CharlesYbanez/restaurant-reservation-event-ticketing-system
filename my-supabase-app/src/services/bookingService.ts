import { fail, ok, type Result } from "./result";
import { supabase } from "../supabase.ts";
import type { DashboardStats, EventRegistration, MyBookingRow, TableReservation } from "./types";
import { matchesTextAndDateSearch } from "../config/modules/shared/dateSearch.ts";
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

    // Load the signed-in customer's saved pre-orders for the reservation details modal.
    // RLS on reservation_orders and reservation_order_items restricts these rows to
    // reservations owned by the current customer (or authorized staff accounts).
    type ReservationOrderWithItems = {
      reservation_id: number | string;
      order_total: number | string;
      reservation_fee: number | string;
      balance_due: number | string;
      reservation_order_items: Array<{
        item_name: string;
        unit_price: number | string;
        quantity: number | string;
        line_total: number | string;
      }> | null;
    };
    type SavedPreorder = {
      items: Array<{ itemName: string; quantity: number; unitPrice: number; lineTotal: number }>;
      orderTotal: number;
      reservationFee: number;
      balanceDue: number;
    };
    const preorderByReservation = new Map<number, SavedPreorder>();
    const reservationIds = (reservationResult.data ?? []).map((reservation: TableReservation) => reservation.reservation_id);
    let preorderLoadFailed = false;

    if (reservationIds.length > 0) {
      const { data: orderRows, error: preorderError } = await supabase
        .from("reservation_orders")
        .select("reservation_id, order_total, reservation_fee, balance_due, reservation_order_items(item_name, unit_price, quantity, line_total)")
        .in("reservation_id", reservationIds);

      if (preorderError) {
        // Keep the booking list usable if only the optional pre-order lookup fails.
        preorderLoadFailed = true;
        console.warn("Could not load customer pre-orders:", preorderError.message);
      } else {
        for (const order of (orderRows ?? []) as unknown as ReservationOrderWithItems[]) {
          const reservationId = Number(order.reservation_id);
          const items = (order.reservation_order_items ?? [])
            .map((item) => ({
              itemName: String(item.item_name ?? ""),
              quantity: Number(item.quantity ?? 0),
              unitPrice: Number(item.unit_price ?? 0),
              lineTotal: Number(item.line_total ?? 0),
            }))
            .filter((item) => item.itemName.length > 0
              && Number.isFinite(item.quantity) && item.quantity > 0
              && Number.isFinite(item.unitPrice) && item.unitPrice >= 0
              && Number.isFinite(item.lineTotal) && item.lineTotal >= 0);
          preorderByReservation.set(reservationId, {
            items,
            orderTotal: Number(order.order_total),
            reservationFee: Number(order.reservation_fee),
            balanceDue: Number(order.balance_due),
          });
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
      confirmationCode: r.confirmation_code, rejectionReason: r.rejection_reason ?? null, tableNumber, timeBlock: r.time_block, seatingArea: r.seating_area,
      orderItems: preorderLoadFailed ? undefined : preorderByReservation.get(r.reservation_id)?.items ?? [],
      orderTotal: preorderByReservation.get(r.reservation_id)?.orderTotal,
      reservationFee: preorderByReservation.get(r.reservation_id)?.reservationFee,
      balanceDue: preorderByReservation.get(r.reservation_id)?.balanceDue,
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
    const rows = allRows.filter(r =>
      (filter === "all" || (filter === "upcoming" && ["pending", "approved", "upcoming"].includes(r.status)) || r.status === filter) &&
      matchesTextAndDateSearch(search, [r.name, r.subLabel, r.type, r.status, r.confirmationCode], [r.date])
    );
    return ok({ rows, counts });
  } catch (error) { return fail(error); }
}

// Keep this helper available to pages that want consistent labels.
export { dateLabel, timeLabel };
