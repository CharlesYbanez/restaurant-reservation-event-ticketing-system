import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";
import { notifyForkfulEmail } from "./emailService";

export type ReservationTimeBlock = "lunch" | "dinner";
export type SeatingArea = "alfresco" | "dine_inside";

// FORKFUL: seating update - rows returned by get_available_tables RPC.
export interface AvailableTable {
  table_id: number;
  table_number: string;
  capacity: number;
  seating_area: SeatingArea;
  description: string;
}

export type ReservationRequestStatus = "pending" | "approved" | "rejected" | "cancelled" | "done" | "no_show";

export interface ReservationSlotAvailability {
  reservation_time: string;
  is_available: boolean;
  available_table_count: number;
}

export interface BlockAvailability {
  time_block: ReservationTimeBlock;
  total_suitable_tables: number;
  available_table_count: number;
  availability_status: "available" | "limited" | "fully_booked";
}

export interface ReservationRequest {
  reservation_id: number;
  customer_id: number;
  reservation_date: string;
  reservation_time: string;
  time_block: ReservationTimeBlock;
  seating_area: SeatingArea;
  guest_count: number;
  special_requests: string;
  status: ReservationRequestStatus;
  rejection_reason: string | null;
  available_table_id: number | null;
  confirmation_code: string | null;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : "";
  const lower = message.toLowerCase();
  if (lower.includes("customer profile was not found")) {
    return "Your customer profile was not found. Please sign in again.";
  }
  if (lower.includes("no matching table") || lower.includes("no suitable tables")) {
    return "That option is no longer available. Please refresh availability and choose another option.";
  }
  if (lower.includes("staff permission required")) {
    return "Your account does not have staff permission to review reservations.";
  }
  return message || "Something went wrong. Please try again.";
}

// FORKFUL: seating update - retrieve available tables for both areas or one selected area.
export async function getAvailableTables(
  date: string,
  reservationTime: string,
  guestCount: number,
  seatingArea: SeatingArea | null = null,
): Promise<Result<AvailableTable[]>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(new Error("Choose a valid date."));
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(reservationTime)) return fail(new Error("Choose an exact reservation time."));
  if (!Number.isInteger(guestCount) || guestCount < 1) return fail(new Error("Choose at least one guest."));

  try {
    const { data, error } = await supabase.rpc("get_available_tables", {
      p_date: date,
      p_reservation_time: reservationTime,
      p_party_size: guestCount,
      p_seating_area: seatingArea,
    });
    if (error) return fail(new Error(errorMessage(error)));
    return ok((data ?? []) as AvailableTable[]);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function getReservationTimeSlots(
  date: string,
  timeBlock: ReservationTimeBlock,
  guestCount: number,
  seatingArea: SeatingArea,
): Promise<Result<ReservationSlotAvailability[]>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(new Error("Choose a valid date."));
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 20) {
    return fail(new Error("Reservation guest count must be between 1 and 20."));
  }

  try {
    const { data, error } = await supabase.rpc("get_reservation_time_slots", {
      p_reservation_date: date,
      p_time_block: timeBlock,
      p_guest_count: guestCount,
      p_seating_area: seatingArea,
    });
    if (error) return fail(new Error(errorMessage(error)));
    return ok((data ?? []) as ReservationSlotAvailability[]);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function getBlockAvailability(
  date: string,
  guestCount: number,
  seatingArea: SeatingArea,
): Promise<Result<BlockAvailability[]>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(new Error("Choose a valid date."));
  if (!Number.isInteger(guestCount) || guestCount < 1) return fail(new Error("Choose at least one guest."));

  try {
    const { data, error } = await supabase.rpc("get_reservation_block_availability", {
      p_reservation_date: date,
      p_guest_count: guestCount,
      p_seating_area: seatingArea,
    });
    if (error) return fail(new Error(errorMessage(error)));
    return ok((data ?? []) as BlockAvailability[]);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function getMyReservationRequests(): Promise<Result<ReservationRequest[]>> {
  try {
    const { data, error } = await supabase
      .from("tablereservationdb")
      .select("*")
      .order("reservation_date", { ascending: true })
      .order("reservation_time", { ascending: true });
    if (error) return fail(new Error(errorMessage(error)));
    return ok((data ?? []) as ReservationRequest[]);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function cancelPendingReservationRequest(id: number): Promise<Result<ReservationRequest>> {
  try {
    const { data, error } = await supabase.rpc("cancel_pending_reservation_request", {
      p_reservation_id: id,
    });
    if (error) return fail(new Error(errorMessage(error)));
    return ok(data as ReservationRequest);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function getStaffReservationRequests(
  statusFilter: "all" | ReservationRequestStatus = "all",
): Promise<Result<ReservationRequest[]>> {
  try {
    let query = supabase
      .from("tablereservationdb")
      .select("*, customeraccountdb(first_name,last_name,email), available_tables(table_number,capacity,seating_area,description), payments(reference_number,amount,payment_method,status,paid_at,refund_status,refund_amount,refunded_at)")
      .order("reservation_date", { ascending: true })
      .order("reservation_time", { ascending: true });
    if (statusFilter !== "all") query = query.eq("status", statusFilter);
    const { data, error } = await query;
    if (error) return fail(new Error(errorMessage(error)));
    return ok((data ?? []) as unknown as ReservationRequest[]);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function getPendingReservationRequests(): Promise<Result<ReservationRequest[]>> {
  try {
    const { data, error } = await supabase
      .from("tablereservationdb")
      .select("*, customeraccountdb(first_name,last_name,email), available_tables(table_number,capacity,seating_area,description), payments(reference_number,amount,payment_method,status,paid_at,refund_status,refund_amount,refunded_at)")
      .eq("status", "pending")
      .order("reservation_date", { ascending: true })
      .order("reservation_time", { ascending: true });
    if (error) return fail(new Error(errorMessage(error)));
    return ok((data ?? []) as unknown as ReservationRequest[]);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}



export interface AdminReservationApprovalRequest extends ReservationRequest {
  payment_status?: string | null;
  customeraccountdb?: { first_name?: string | null; last_name?: string | null; email?: string | null; phone?: string | null } | null;
  available_tables?: { table_number?: string | null; capacity?: number | null; seating_area?: string | null; description?: string | null } | null;
  payments?: Array<{
    payment_id?: number;
    reference_number?: string | null;
    amount?: number | string | null;
    payment_method?: string | null;
    status?: string | null;
    paid_at?: string | null;
    refund_status?: string | null;
    refund_amount?: number | string | null;
    refunded_at?: string | null;
  }> | null;
  reservation_orders?: {
    reservation_order_id?: number;
    order_total?: number | string;
    reservation_fee?: number | string;
    balance_due?: number | string;
    reservation_order_items?: Array<{
      reservation_order_item_id?: number;
      item_name?: string;
      unit_price?: number | string;
      quantity?: number;
      line_total?: number | string;
    }> | null;
  } | Array<{
    reservation_order_id?: number;
    order_total?: number | string;
    reservation_fee?: number | string;
    balance_due?: number | string;
    reservation_order_items?: Array<{
      reservation_order_item_id?: number;
      item_name?: string;
      unit_price?: number | string;
      quantity?: number;
      line_total?: number | string;
    }> | null;
  }> | null;
}

export interface AdminReservationApprovalFilters {
  view: "pending" | "history";
  date?: string;
  historyStatus?: "all" | "approved" | "rejected";
  guestMin?: number;
  guestMax?: number;
}

/**
 * Admin approval panel data query. The review itself still goes through
 * reviewReservationRequest() and the existing review_reservation_request RPC.
 */
export async function getAdminReservationApprovalRequests(
  filters: AdminReservationApprovalFilters,
): Promise<Result<AdminReservationApprovalRequest[]>> {
  try {
    const rows: AdminReservationApprovalRequest[] = [];
    for (let offset = 0; ; offset += 1000) {
      let query = supabase
        .from("tablereservationdb")
        .select("reservation_id,customer_id,reservation_date,reservation_time,time_block,seating_area,guest_count,special_requests,status,rejection_reason,available_table_id,confirmation_code,created_at,reviewed_at,reviewed_by,payment_status,customeraccountdb(first_name,last_name,email,phone),available_tables(table_number,capacity,seating_area,description),payments(payment_id,reference_number,amount,payment_method,status,paid_at,refund_status,refund_amount,refunded_at),reservation_orders(reservation_order_id,order_total,reservation_fee,balance_due,reservation_order_items(reservation_order_item_id,item_name,unit_price,quantity,line_total))")
        .order("reservation_date", { ascending: filters.view === "pending" })
        .order("reservation_time", { ascending: true });

      if (filters.view === "pending") {
        query = query.eq("status", "pending");
      } else if (filters.historyStatus === "approved" || filters.historyStatus === "rejected") {
        query = query.eq("status", filters.historyStatus);
      } else {
        query = query.in("status", ["approved", "rejected"]);
      }
      if (filters.date) query = query.eq("reservation_date", filters.date);
      if (Number.isFinite(filters.guestMin)) query = query.gte("guest_count", filters.guestMin!);
      if (Number.isFinite(filters.guestMax)) query = query.lte("guest_count", filters.guestMax!);

      const { data, error } = await query.range(offset, offset + 999);
      if (error) return fail(new Error(errorMessage(error)));
      rows.push(...((data ?? []) as unknown as AdminReservationApprovalRequest[]));
      if (!data || data.length < 1000) break;
    }
    return ok(rows);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}

export async function reviewReservationRequest(
  id: number,
  decision: "approved" | "rejected",
  rejectionReason = "",
): Promise<Result<ReservationRequest>> {
  if (decision === "rejected" && !rejectionReason.trim()) {
    return fail(new Error("Enter a reason before rejecting the request."));
  }
  try {
    const { data, error } = await supabase.rpc("review_reservation_request", {
      p_reservation_id: id,
      p_decision: decision,
      p_rejection_reason: rejectionReason.trim() || null,
    });
    if (error) return fail(new Error(errorMessage(error)));

    // FORKFUL: Notify the customer after the staff decision has committed.
    notifyForkfulEmail(
      decision === "approved" ? "RESERVATION_APPROVED" : "RESERVATION_REJECTED",
      id,
    );
    return ok(data as ReservationRequest);
  } catch (error) {
    return fail(new Error(errorMessage(error)));
  }
}


