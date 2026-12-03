import { supabase } from "../supabase.ts";

export type ForkfulEmailType =
  | "RESERVATION_PENDING"
  | "RESERVATION_APPROVED"
  | "RESERVATION_REJECTED"
  | "EVENT_REGISTERED"
  | "EVENT_CANCELLED";

/**
 * FORKFUL: Fire-and-forget transactional email.
 * Database actions have already committed before this is called.
 * Failure is logged by the Edge Function and never changes the main action result.
 */
export function notifyForkfulEmail(type: ForkfulEmailType, recordId: number): void {
  void supabase.functions.invoke("send-email", {
    body: { type, record_id: recordId },
  }).then(({ error, data }) => {
    if (error) console.error(`[Forkful email] ${type} invocation failed:`, error.message);
    else if (data?.error) console.error(`[Forkful email] ${type} failed:`, data.error);
  }).catch((error) => {
    console.error(`[Forkful email] ${type} invocation failed:`, error);
  });
}


