import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";
import { notifyForkfulEmail } from "./emailService";

export type MockPayment = {
  payment_id: number;
  amount: number;
  reference_number?: string;
  status?: string;
};

function normalizePayment(value: unknown): MockPayment | null {
  let row: any = value;

  if (Array.isArray(row)) row = row[0];

  if (row && typeof row === "object" && "data" in row && !("payment_id" in row)) {
    row = row.data;
  }

  if (Array.isArray(row)) row = row[0];
  if (!row || typeof row !== "object") return null;

  const paymentId = Number(row.payment_id ?? row.id);

  if (!Number.isInteger(paymentId) || paymentId <= 0) return null;

  return {
    payment_id: paymentId,
    amount: Number(row.amount ?? row.total_amount ?? 0),
    reference_number: row.reference_number ?? row.reference ?? undefined,
    status: row.status,
  };
}

export async function createReservationPayment(input: {
  reservation_date: string;
  time_block: "lunch" | "dinner";
  reservation_time: string;
  guest_count: number;
  seating_area: "alfresco" | "dine_inside";
  special_requests: string;
  mobile_number: string;
  payment_method: "gcash" | "maya";
}): Promise<Result<MockPayment>> {
  try {
    const { data, error } = await supabase.rpc("create_mock_reservation_payment", {
      p_reservation_date: input.reservation_date,
      p_time_block: input.time_block,
      p_reservation_time: input.reservation_time,
      p_guest_count: input.guest_count,
      p_seating_area: input.seating_area,
      p_special_requests: input.special_requests,
      p_payment_method: input.payment_method,
      p_mobile_number: input.mobile_number,
    });

    if (error) return fail(error);

    const payment = normalizePayment(data);

    if (!payment) {
      return fail(
        new Error(
          "The payment session was created, but its payment reference was not returned. Please contact Forkful before trying again."
        )
      );
    }

    return ok(payment);
  } catch (error) {
    return fail(error);
  }
}

export async function createEventPayment(
  eventId: number,
  qty: number,
  ticketTypeId: number | null,
  paymentMethod: "gcash" | "maya",
  mobileNumber: string
): Promise<Result<MockPayment>> {
  try {
    const { data, error } = await supabase.rpc("create_mock_event_payment", {
      p_event_id: eventId,
      p_qty: qty,
      p_ticket_type_id: ticketTypeId,
      p_payment_method: paymentMethod,
      p_mobile_number: mobileNumber,
    });

    if (error) return fail(error);

    const payment = normalizePayment(data);

    if (!payment) {
      return fail(
        new Error(
          "The payment session was created, but its payment reference was not returned. Please contact Forkful before trying again."
        )
      );
    }

    return ok(payment);
  } catch (error) {
    return fail(error);
  }
}

export async function completeMockPayment(
  paymentId: number,
  otp: string
): Promise<Result<any>> {
  try {
    const { data, error } = await supabase.rpc("complete_mock_payment", {
      p_payment_id: paymentId,
      p_otp: otp,
    });

    if (error) return fail(error);

    // FORKFUL: Send the matching confirmation only after the payment row is paid.
    try {
      const { data: paymentRecord, error: paymentLookupError } = await supabase
        .from("payments")
        .select("payment_id,payment_type,status,reservation_id,event_registration_id")
        .eq("payment_id", paymentId)
        .maybeSingle();

      if (paymentLookupError) {
        console.error("[Forkful email] Could not inspect completed payment:", paymentLookupError.message);
      } else if (paymentRecord?.status === "paid") {
        if (paymentRecord.payment_type === "reservation_downpayment" && paymentRecord.reservation_id) {
          notifyForkfulEmail("RESERVATION_PENDING", Number(paymentRecord.reservation_id));
        } else if (paymentRecord.payment_type === "event_ticket" && paymentRecord.event_registration_id) {
          notifyForkfulEmail("EVENT_REGISTERED", Number(paymentRecord.event_registration_id));
        }
      }
    } catch (emailError) {
      console.error("[Forkful email] Payment email trigger failed:", emailError);
    }

    return ok(data);
  } catch (error) {
    return fail(error);
  }
}

export async function cancelMockPayment(
  paymentId: number
): Promise<Result<boolean>> {
  try {
    const { data, error } = await supabase.rpc("cancel_mock_payment", {
      p_payment_id: paymentId,
    });

    if (error) return fail(error);

    return ok(Boolean(data ?? true));
  } catch (error) {
    return fail(error);
  }
}

export async function registerForFreeEvent(
  eventId: number,
  qty: number,
  ticketTypeId: number | null
): Promise<Result<any>> {
  try {
    const { data, error } = await supabase.rpc("register_for_free_event", {
      p_event_id: eventId,
      p_qty: qty,
      p_ticket_type_id: ticketTypeId,
    });

    if (error) return fail(error);

    // FORKFUL: The free-event RPC returns the registration row in current deployments.
    // Accept common Postgres/Supabase response shapes, then fall back to the newest
    // active registration for this event if the RPC returns only a success value.
    try {
      const findRegistrationId = (value: any): number | null => {
        if (Array.isArray(value)) return value.length ? findRegistrationId(value[0]) : null;
        if (!value || typeof value !== "object") return null;
        const direct = Number(value.registration_id ?? value.id);
        if (Number.isSafeInteger(direct) && direct > 0) return direct;
        if (value.data !== undefined) return findRegistrationId(value.data);
        if (value.result !== undefined) return findRegistrationId(value.result);
        return null;
      };

      let registrationId = findRegistrationId(data);
      if (!registrationId) {
        const { data: registration, error: lookupError } = await supabase
          .from("eventregistrationdb")
          .select("registration_id")
          .eq("event_id", eventId)
          .neq("status", "cancelled")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (lookupError) {
          console.error("[Forkful email] Could not locate free event registration:", lookupError.message);
        } else if (registration?.registration_id) {
          registrationId = Number(registration.registration_id);
        }
      }

      if (registrationId) notifyForkfulEmail("EVENT_REGISTERED", registrationId);
      else console.error("[Forkful email] Free event registration succeeded but its registration ID was not returned or found.");
    } catch (emailError) {
      console.error("[Forkful email] Free event email trigger failed:", emailError);
    }

    return ok(data);
  } catch (error) {
    return fail(error);
  }
}


