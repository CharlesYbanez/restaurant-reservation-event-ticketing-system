import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";
import { initializeIdleTimeout } from "../config/modules/shared/idleTimeout.ts";
import type { CustomerAccount } from "./types";

export const LOGIN_URL = "../login/login.html";

export async function requireSession(): Promise<Result<string>> {
  try {
    // FORKFUL: getUser validates the session with Supabase instead of trusting cached session data.
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      window.location.replace(LOGIN_URL);
      return { data: null, error: error?.message ?? "Please log in to continue." };
    }
    initializeIdleTimeout(LOGIN_URL);
    return ok(data.user.id);
  } catch (error) {
    window.location.replace(LOGIN_URL);
    return fail(error);
  }
}

export async function getCurrentCustomer(): Promise<Result<CustomerAccount>> {
  try {
    const session = await requireSession();
    if (!session.data) return { data: null, error: session.error };
    const { data, error } = await supabase
      .from("customeraccountdb")
      .select("customer_id,auth_user_id,first_name,last_name,email,phone,created_at,updated_at")
      .eq("auth_user_id", session.data)
      .single();
    if (error) return fail(error);
    return ok(data as CustomerAccount);
  } catch (error) {
    return fail(error);
  }
}

export async function updateCustomerProfile(
  changes: { first_name: string; last_name: string }
): Promise<Result<CustomerAccount>> {
  try {
    const session = await requireSession();
    if (!session.data) return { data: null, error: session.error };
    // RLS still enforces ownership; this filter is an extra safe, user-derived condition.
    const { data, error } = await supabase
      .from("customeraccountdb")
      .update({
        first_name: changes.first_name.trim(),
        last_name: changes.last_name.trim(),
      })
      .eq("auth_user_id", session.data)
      .select("customer_id,auth_user_id,first_name,last_name,email,phone,created_at,updated_at")
      .single();
    if (error) return fail(error);
    return ok(data as CustomerAccount);
  } catch (error) {
    return fail(error);
  }
}

export type CustomerPhoneAction =
  | "phone_check"
  | "phone_change_start"
  | "phone_change_resend"
  | "phone_change_verify"
  | "phone_change_cancel";

export interface CustomerPhoneActionResponse {
  success: boolean;
  error?: string;
  code?: string;
  message?: string;
  phone?: string;
  sameNumber?: boolean;
  available?: boolean;
  resendAvailableInSeconds?: number;
  requirePhoneChange?: boolean;
}

// Phone changes are handled by the authenticated Edge Function. The browser
// never writes customeraccountdb.phone directly.
export async function customerPhoneAction(
  action: CustomerPhoneAction,
  payload: Record<string, unknown> = {}
): Promise<Result<CustomerPhoneActionResponse>> {
  try {
    const { data, error } = await supabase.functions.invoke("customer-registration", {
      body: { action, ...payload },
    });
    if (error) return fail(error);
    if (!data || typeof data !== "object") {
      return fail("The phone verification service returned an invalid response.");
    }
    return ok(data as CustomerPhoneActionResponse);
  } catch (error) {
    return fail(error);
  }
}

export async function changePassword(newPassword: string): Promise<Result<true>> {
  try {
    if (newPassword.length < 8) return { data: null, error: "Use at least 8 characters." };
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return fail(error);
    return ok(true);
  } catch (error) {
    return fail(error);
  }
}

export async function logout(): Promise<Result<true>> {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) return fail(error);
    window.location.replace(LOGIN_URL);
    return ok(true);
  } catch (error) {
    return fail(error);
  }
}
