import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";
import type { TableReservation } from "./types";

/** Data accepted by the reservation form. */
export interface ReservationInput {
  reservation_date: string;
  reservation_time: string;
  guest_count: number;
  special_requests?: string;
}

type ReservationChanges = Partial<
  Pick<
    ReservationInput,
    "reservation_date" | "reservation_time" | "guest_count" | "special_requests"
  >
>;

/**
 * Convert Supabase/PostgreSQL errors into useful messages for the page layer.
 * The database remains the authority for table availability and booking rules.
 */
function reservationError(error: unknown): Error {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : "";

  const message = rawMessage.toLowerCase();

  if (
    message.includes("no suitable table") ||
    message.includes("table is already reserved") ||
    message.includes("selected table is unavailable")
  ) {
    return new Error(
      "No suitable table is available for that time. Please choose another time or guest count."
    );
  }

  if (message.includes("reservation date and time must be in the future")) {
    return new Error("Please choose a future reservation date and time.");
  }

  if (message.includes("guest count must be at least 1")) {
    return new Error("Please select at least one guest.");
  }

  if (message.includes("customer profile was not found")) {
    return new Error(
      "We couldn't find your customer profile. Please sign in again or contact staff."
    );
  }

  if (message.includes("row-level security") || message.includes("permission denied")) {
    return new Error(
      "You don't have permission to perform this action. Please sign in again and try once more."
    );
  }

  if (rawMessage.trim()) return new Error(rawMessage);
  return new Error("Something went wrong while processing your reservation. Please try again.");
}

/** Basic input checks for quick feedback; the database still validates every booking. */
function validateReservationInput(input: ReservationInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.reservation_date)) {
    return "Please choose a valid reservation date.";
  }

  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(input.reservation_time)) {
    return "Please choose a valid reservation time.";
  }

  if (!Number.isInteger(input.guest_count) || input.guest_count < 1) {
    return "Please select at least one guest.";
  }

  return null;
}

/**
 * Create a reservation through the database RPC.
 * The database trigger assigns the smallest suitable available table, generates
 * the confirmation code, and rejects conflicting or invalid reservations.
 */
export async function createReservation(
  input: ReservationInput
): Promise<Result<TableReservation>> {
  const validationMessage = validateReservationInput(input);
  if (validationMessage) return fail(new Error(validationMessage));

  try {
    const { data, error } = await supabase.rpc("create_reservation", {
      p_reservation_date: input.reservation_date,
      p_reservation_time: input.reservation_time,
      p_guest_count: input.guest_count,
      p_special_requests: input.special_requests?.trim() ?? "",
    });

    if (error) return fail(reservationError(error));
    if (!data) {
      return fail(
        new Error("Your reservation could not be confirmed. Please try again.")
      );
    }

    return ok(data as TableReservation);
  } catch (error) {
    return fail(reservationError(error));
  }
}

/** Retrieve reservations visible to the signed-in customer under Supabase RLS. */
export async function getMyReservations(): Promise<Result<TableReservation[]>> {
  try {
    const { data, error } = await supabase
      .from("tablereservationdb")
      .select("*")
      .order("reservation_date", { ascending: true })
      .order("reservation_time", { ascending: true });

    if (error) return fail(reservationError(error));
    return ok((data ?? []) as TableReservation[]);
  } catch (error) {
    return fail(reservationError(error));
  }
}

/** Retrieve one reservation by ID, subject to the active RLS policies. */
export async function getReservationById(
  id: number
): Promise<Result<TableReservation>> {
  if (!Number.isInteger(id) || id < 1) {
    return fail(new Error("Invalid reservation ID."));
  }

  try {
    const { data, error } = await supabase
      .from("tablereservationdb")
      .select("*")
      .eq("reservation_id", id)
      .single();

    if (error) return fail(reservationError(error));
    if (!data) return fail(new Error("Reservation not found."));
    return ok(data as TableReservation);
  } catch (error) {
    return fail(reservationError(error));
  }
}

/**
 * Update an upcoming reservation.
 * When date, time, or guest count changes, clear the previous table assignment
 * so the database trigger can assign a suitable table for the new details.
 * The update and table assignment happen in the same database transaction.
 */
export async function updateReservation(
  id: number,
  changes: ReservationChanges
): Promise<Result<TableReservation>> {
  if (!Number.isInteger(id) || id < 1) {
    return fail(new Error("Invalid reservation ID."));
  }

  if (Object.keys(changes).length === 0) {
    return fail(new Error("There are no reservation changes to save."));
  }

  if (
    changes.reservation_date !== undefined &&
    !/^\d{4}-\d{2}-\d{2}$/.test(changes.reservation_date)
  ) {
    return fail(new Error("Please choose a valid reservation date."));
  }

  if (
    changes.reservation_time !== undefined &&
    !/^\d{2}:\d{2}(:\d{2})?$/.test(changes.reservation_time)
  ) {
    return fail(new Error("Please choose a valid reservation time."));
  }

  if (
    changes.guest_count !== undefined &&
    (!Number.isInteger(changes.guest_count) || changes.guest_count < 1)
  ) {
    return fail(new Error("Please select at least one guest."));
  }

  const needsNewTable =
    changes.reservation_date !== undefined ||
    changes.reservation_time !== undefined ||
    changes.guest_count !== undefined;

  try {
    const updateValues = {
      ...changes,
      ...(needsNewTable ? { available_table_id: null } : {}),
    };

    const { data, error } = await supabase
      .from("tablereservationdb")
      .update(updateValues)
      .eq("reservation_id", id)
      .eq("status", "upcoming")
      .select("*")
      .single();

    if (error) return fail(reservationError(error));
    if (!data) {
      return fail(
        new Error("This reservation could not be updated. It may no longer be upcoming.")
      );
    }

    return ok(data as TableReservation);
  } catch (error) {
    return fail(reservationError(error));
  }
}

/** Cancel an upcoming reservation. Cancelled reservations no longer block a table. */
export async function cancelReservation(
  id: number
): Promise<Result<TableReservation>> {
  if (!Number.isInteger(id) || id < 1) {
    return fail(new Error("Invalid reservation ID."));
  }

  try {
    const { data, error } = await supabase
      .from("tablereservationdb")
      .update({ status: "cancelled" })
      .eq("reservation_id", id)
      .eq("status", "upcoming")
      .select("*")
      .single();

    if (error) return fail(reservationError(error));
    if (!data) {
      return fail(
        new Error("This reservation could not be cancelled. It may already be completed or cancelled.")
      );
    }

    return ok(data as TableReservation);
  } catch (error) {
    return fail(reservationError(error));
  }
}

/**
 * Returns the time slots that cannot fit the selected party size on the selected
 * date. The RPC returns only availability, not other customers' reservation data.
 * The database trigger remains the final authority when a reservation is submitted.
 */
export async function getFullReservationSlots(
  date: string,
  guestCount: number
): Promise<Result<string[]>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return fail(new Error("Please choose a valid reservation date."));
  }

  if (!Number.isInteger(guestCount) || guestCount < 1) {
    return fail(new Error("Please select at least one guest."));
  }

  try {
    const { data, error } = await supabase.rpc("get_reservation_slot_availability", {
      p_reservation_date: date,
      p_guest_count: guestCount,
    });

    if (error) return fail(reservationError(error));

    const rows = (data ?? []) as Array<{
      reservation_time: string;
      is_available: boolean;
      available_table_count: number;
    }>;

    const fullSlots = rows
      .filter((slot) => !slot.is_available)
      .map((slot) => String(slot.reservation_time).slice(0, 8));

    return ok(fullSlots);
  } catch (error) {
    return fail(reservationError(error));
  }
}
