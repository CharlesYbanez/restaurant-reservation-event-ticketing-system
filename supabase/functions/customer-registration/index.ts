// FORKFUL: Customer registration is finalized only after iProg verifies the OTP.
// The browser never receives/stores the provider token or the OTP returned by send_otp.
// Password is sent again with the verify request; it is never written to the pending table.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { validatePhilippineMobileNumber } from "../_shared/phMobilePrefixes.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // Restrict to the deployed Forkful origin before production.
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const ok = (body: Record<string, unknown> = {}) => json({ success: true, ...body });
const fail = (
  error: string,
  code: string,
  extra: Record<string, unknown> = {},
) => json({ success: false, error, code, ...extra });

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PENDING_TABLE = "customer_registration_pending";
const PHONE_CHANGE_PENDING_TABLE = "customer_phone_change_pending";
const IPROG_SEND_URL = "https://www.iprogsms.com/api/v1/otp/send_otp";
const IPROG_VERIFY_URL = "https://www.iprogsms.com/api/v1/otp/verify_otp";
const PENDING_LIFETIME_MS = 15 * 60 * 1000;
const OTP_LIFETIME_MINUTES = 5;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_WRONG_ATTEMPTS = 5;
const MAX_RESENDS = 3;

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const namePattern = /^[\p{L} '-]+$/u;

type PendingRegistration = {
  pending_id: string;
  email: string;
  phone: string;
  first_name: string;
  last_name: string;
  attempts: number;
  resend_count: number;
  last_sent_at: string | null;
  expires_at: string;
};

type IprogResult = {
  ok: boolean;
  invalidCode?: boolean;
  message?: string;
};

type IprogHttpResult = {
  responseOk: boolean;
  httpStatus: number;
  payload: Record<string, unknown>;
};

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeEmail(value: unknown): string {
  return cleanString(value).toLowerCase();
}

function addMinutes(date: Date, minutes: number): string {
  return new Date(date.getTime() + minutes * 60 * 1000).toISOString();
}

async function deleteExpiredPending(): Promise<void> {
  const { error } = await admin.from(PENDING_TABLE)
    .delete()
    .lte("expires_at", new Date().toISOString());
  if (error) throw new Error("pending-cleanup");
}

async function deleteExpiredPhoneChangePending(): Promise<void> {
  const { error } = await admin.from(PHONE_CHANGE_PENDING_TABLE)
    .delete()
    .lte("expires_at", new Date().toISOString());
  if (error) throw new Error("phone-change-pending-cleanup");
}

async function deletePending(pendingId: string): Promise<void> {
  await admin.from(PENDING_TABLE).delete().eq("pending_id", pendingId);
}

async function emailAlreadyRegistered(email: string): Promise<boolean> {
  const { data, error } = await admin.rpc("is_customer_email_registered", {
    p_email: email,
  });
  if (error) throw new Error("email-check");
  return data === true;
}

async function phoneAlreadyVerified(phone: string, excludeCustomerId?: number): Promise<boolean> {
  let query = admin.from("customeraccountdb")
    .select("customer_id")
    .eq("phone", phone)
    .eq("phone_verified", true);
  if (excludeCustomerId !== undefined) query = query.neq("customer_id", excludeCustomerId);
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw new Error("phone-check");
  return Boolean(data);
}

function validatePhone(phone: string): { valid: true } | { valid: false; error: string; code: string } {
  const result = validatePhilippineMobileNumber(phone);
  if (result.valid) return { valid: true };

  if (result.reason === "unsupported_network") {
    return {
      valid: false,
      code: "UNSUPPORTED_NETWORK",
      error: "Smart, TNT and Sun numbers are not supported. Please use a Globe, TM, DITO or other supported number.",
    };
  }
  if (result.reason === "unknown_prefix") {
    return {
      valid: false,
      code: "UNKNOWN_PREFIX",
      error: "This mobile prefix is not recognized. Please check your number.",
    };
  }
  return {
    valid: false,
    code: "INVALID_PHONE",
    error: "Enter a valid Philippine mobile number: 11 digits starting with 09.",
  };
}

async function callIprog(
  endpoint: string,
  body: Record<string, unknown>,
): Promise<IprogHttpResult> {
  const token = Deno.env.get("IPROG_API_TOKEN");
  if (!token) throw new Error("iprog-not-configured");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_token: token, ...body }),
  });

  // Read the body once. Parsing is server-side only; provider text is never logged
  // or returned to the browser, and only a small amount is retained for classification.
  const responseText = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(responseText);
    if (parsed && typeof parsed === "object") payload = parsed as Record<string, unknown>;
  } catch {
    if (responseText) payload.message = responseText.slice(0, 1000);
  }

  return { responseOk: response.ok, httpStatus: response.status, payload };
}

async function sendOtp(phone: string): Promise<IprogResult> {
  try {
    const result = await callIprog(IPROG_SEND_URL, {
      phone_number: phone,
      expires_in_minutes: OTP_LIFETIME_MINUTES,
      message: "Your Forkful verification code is :otp. It is valid for 5 minutes. Do not share this code with anyone.",
    });

    if (result.responseOk && result.payload.status === "success") {
      // Do not persist, log, or return payload.data.otp_code.
      return { ok: true };
    }

    const providerMessage = cleanString(result.payload.message).toLowerCase();
    if (providerMessage.includes("credit") || providerMessage.includes("balance")) {
      return {
        ok: false,
        message: "The SMS service is temporarily out of credits. Please try again later.",
      };
    }
    return {
      ok: false,
      message: "We couldn't send an OTP right now. Please try again in a moment.",
    };
  } catch (error) {
    if (error instanceof Error && error.message === "iprog-not-configured") {
      return {
        ok: false,
        message: "SMS verification is not configured. Please contact the site administrator.",
      };
    }
    return {
      ok: false,
      message: "We couldn't reach the SMS service. Please try again in a moment.",
    };
  }
}

function collectProviderText(value: unknown, depth = 0): string[] {
  if (depth > 3 || value === null || value === undefined) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => collectProviderText(item, depth + 1));
  if (typeof value !== "object") return [];

  const record = value as Record<string, unknown>;
  const relevantKeys = new Set([
    "status", "message", "error", "code", "error_code", "description", "reason",
    "details", "data", "errors",
  ]);
  return Object.entries(record)
    .filter(([key]) => relevantKeys.has(key.toLowerCase()))
    .flatMap(([, nested]) => collectProviderText(nested, depth + 1));
}

function isExplicitInvalidOtpResponse(result: IprogHttpResult): boolean {
  const providerText = collectProviderText(result.payload)
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  // iProg's docs specify the success response but do not define the invalid-code
  // HTTP status. Accept explicit invalid-code language in either 2xx or non-2xx
  // JSON responses, including nested error/data objects. A generic error is never
  // counted as a wrong code.
  const mentionsCode = /\b(?:otp|one time (?:password|code)|verification|code)\b/i.test(providerText);
  const saysCodeIsInvalid = /\b(?:invalid|incorrect|wrong|expired|mismatch|does not match|doesn't match|not match|not correct|not valid|not verified|already used|not found|does not exist|doesn't exist|unrecognized|unknown)\b/i.test(providerText);
  const explicitVerificationFailure = /\b(?:failed|failure|unsuccessful|rejected)\b/i.test(providerText) && mentionsCode;

  return mentionsCode && (saysCodeIsInvalid || explicitVerificationFailure);
}

function classifyProviderFailure(result: IprogHttpResult): string {
  const providerText = collectProviderText(result.payload).join(" ").toLowerCase();
  if (isExplicitInvalidOtpResponse(result)) return "explicit_invalid_otp";
  if (/\b(credit|credits|balance|insufficient funds)\b/i.test(providerText)) return "provider_credits";
  if (/\b(token|unauthorized|authentication|api key|credential)\b/i.test(providerText)) return "provider_authentication";
  if (/\b(timeout|timed out|unavailable|temporarily)\b/i.test(providerText)) return "provider_unavailable";
  if (!result.responseOk) return "provider_http_error";
  return "unrecognized_response_body";
}

function safeProviderField(value: unknown): string | number | boolean | null {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string" && /^[a-z0-9_.-]{1,40}$/i.test(value)) return value;
  return value === undefined || value === null ? null : "present_unparsed";
}

async function verifyOtp(phone: string, otp: string): Promise<IprogResult> {
  try {
    const result = await callIprog(IPROG_VERIFY_URL, {
      phone_number: phone,
      otp,
    });

    if (result.responseOk && cleanString(result.payload.status).toLowerCase() === "success") {
      return { ok: true };
    }

    if (isExplicitInvalidOtpResponse(result)) {
      return { ok: false, invalidCode: true };
    }

    // Log only safe response metadata. Never log the phone, submitted OTP, API token,
    // raw response message, request body, or send_otp response (which can contain an OTP).
    console.warn("[customer-registration] iProg verify response was not recognized", {
      httpStatus: result.httpStatus,
      responseOk: result.responseOk,
      providerStatus: safeProviderField(result.payload.status),
      providerCode: safeProviderField(result.payload.code ?? result.payload.error_code),
      topLevelKeys: Object.keys(result.payload).slice(0, 12),
      failureClass: classifyProviderFailure(result),
      messageFieldPresent: typeof result.payload.message === "string",
    });

    return {
      ok: false,
      message: "The SMS verification service is temporarily unavailable. Please try again. Your OTP attempt will not be counted.",
    };
  } catch (error) {
    const configured = error instanceof Error && error.message === "iprog-not-configured";
    // Error name only; the exception message may contain request or URL details.
    console.warn("[customer-registration] iProg verify request failed", {
      errorType: error instanceof Error ? error.name : "UnknownError",
      configurationMissing: configured,
    });
    if (configured) {
      return {
        ok: false,
        message: "SMS verification is not configured. Please contact the site administrator. Your OTP attempt will not be counted.",
      };
    }
    return {
      ok: false,
      message: "We couldn't reach the SMS verification service. Please try again. Your OTP attempt will not be counted.",
    };
  }
}

async function releaseOtpAttempt(
  pendingId: string,
  claimedAttempts: number,
  previousAttempts: number,
  pendingTable = PENDING_TABLE,
): Promise<boolean> {
  const { data, error } = await admin.from(pendingTable)
    .update({ attempts: previousAttempts })
    .eq("pending_id", pendingId)
    .eq("attempts", claimedAttempts)
    .select("pending_id")
    .maybeSingle();

  return !error && Boolean(data);
}


type AuthenticatedCustomer = {
  userId: string;
  customerId: number;
  phone: string | null;
};

type PendingPhoneChange = {
  pending_id: string;
  auth_user_id: string;
  customer_id: number;
  phone: string;
  attempts: number;
  resend_count: number;
  last_sent_at: string | null;
  expires_at: string;
};

async function getAuthenticatedCustomer(req: Request): Promise<AuthenticatedCustomer | null> {
  const authorization = req.headers.get("Authorization") ?? "";
  const jwt = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!jwt) return null;

  const { data: authData, error: authError } = await authClient.auth.getUser(jwt);
  if (authError || !authData.user) return null;

  const { data: customer, error: customerError } = await admin.from("customeraccountdb")
    .select("customer_id,phone,phone_verified")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();
  if (customerError) throw new Error("phone-change-customer-read");
  if (!customer || customer.phone_verified !== true) return null;

  return {
    userId: authData.user.id,
    customerId: Number(customer.customer_id),
    phone: typeof customer.phone === "string" ? customer.phone : null,
  };
}

async function checkCustomerPhone(req: Request, payload: Record<string, unknown>) {
  const customer = await getAuthenticatedCustomer(req);
  if (!customer) return fail("Please sign in with a verified customer account.", "CUSTOMER_AUTH_REQUIRED");

  const phone = cleanString(payload.phone);
  const phoneValidation = validatePhone(phone);
  if (phoneValidation.valid === false) return fail(phoneValidation.error, phoneValidation.code);

  if (await phoneAlreadyVerified(phone, customer.customerId)) {
    return fail("This phone number is already registered to another Forkful customer. Please use a different number.", "PHONE_EXISTS");
  }
  if (phone === customer.phone) {
    return ok({ available: false, sameNumber: true, message: "This is already your current phone number." });
  }
  return ok({ available: true });
}

async function startPhoneChange(req: Request, payload: Record<string, unknown>) {
  const customer = await getAuthenticatedCustomer(req);
  if (!customer) return fail("Please sign in with a verified customer account.", "CUSTOMER_AUTH_REQUIRED");

  const phone = cleanString(payload.phone);
  const phoneValidation = validatePhone(phone);
  if (phoneValidation.valid === false) return fail(phoneValidation.error, phoneValidation.code);
  if (phone === customer.phone) {
    return fail("This is already your current phone number. No verification is needed.", "SAME_PHONE");
  }
  if (await phoneAlreadyVerified(phone, customer.customerId)) {
    return fail("This phone number is already registered to another Forkful customer. Please use a different number.", "PHONE_EXISTS");
  }

  const now = new Date();
  const { data: pending, error } = await admin.from(PHONE_CHANGE_PENDING_TABLE)
    .upsert({
      auth_user_id: customer.userId,
      customer_id: customer.customerId,
      phone,
      attempts: 0,
      resend_count: 0,
      last_sent_at: now.toISOString(),
      expires_at: addMinutes(now, 15),
    }, { onConflict: "auth_user_id" })
    .select("pending_id")
    .maybeSingle();

  if (error || !pending) throw new Error("phone-change-pending-write");

  const sent = await sendOtp(phone);
  if (!sent.ok) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail(sent.message ?? "We couldn't send an OTP right now. Please try again.", "OTP_SEND_FAILED");
  }

  return ok({
    message: "OTP request accepted. Delivery can take a short time; you can resend after the countdown.",
    resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS,
  });
}

async function resendPhoneChangeOtp(req: Request) {
  const customer = await getAuthenticatedCustomer(req);
  if (!customer) return fail("Please sign in with a verified customer account.", "CUSTOMER_AUTH_REQUIRED");

  const { data: pending, error } = await admin.from(PHONE_CHANGE_PENDING_TABLE)
    .select("pending_id,auth_user_id,customer_id,phone,attempts,resend_count,last_sent_at,expires_at")
    .eq("auth_user_id", customer.userId)
    .maybeSingle();
  if (error) throw new Error("phone-change-pending-read");
  if (!pending) return fail("Your phone change request was not found. Please submit the new number again.", "PHONE_CHANGE_NOT_FOUND", { requirePhoneChange: true });

  const row = pending as PendingPhoneChange;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("Your phone verification request has expired. Please submit the new number again.", "PHONE_CHANGE_EXPIRED", { requirePhoneChange: true });
  }
  if (row.attempts >= MAX_WRONG_ATTEMPTS) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("You have used all 5 attempts. Please submit the new number again to request a new OTP.", "OTP_ATTEMPTS_EXCEEDED", { requirePhoneChange: true });
  }

  const phoneValidation = validatePhone(row.phone);
  if (phoneValidation.valid === false) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail(phoneValidation.error, phoneValidation.code, { requirePhoneChange: true });
  }
  if (await phoneAlreadyVerified(row.phone, customer.customerId)) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("This phone number is already registered to another Forkful customer. Please use a different number.", "PHONE_EXISTS", { requirePhoneChange: true });
  }

  const secondsSinceSend = row.last_sent_at
    ? Math.floor((Date.now() - new Date(row.last_sent_at).getTime()) / 1000)
    : RESEND_COOLDOWN_SECONDS;
  if (secondsSinceSend < RESEND_COOLDOWN_SECONDS) {
    return fail(`Please wait ${RESEND_COOLDOWN_SECONDS - secondsSinceSend} seconds before resending.`, "RESEND_COOLDOWN", {
      resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS - secondsSinceSend,
    });
  }
  if (row.resend_count >= MAX_RESENDS) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("You have reached the resend limit. Please submit the new number again to request a new OTP.", "RESEND_LIMIT", { requirePhoneChange: true });
  }

  const { data: claimed, error: claimError } = await admin.from(PHONE_CHANGE_PENDING_TABLE)
    .update({ resend_count: row.resend_count + 1, attempts: 0, last_sent_at: new Date().toISOString() })
    .eq("auth_user_id", customer.userId)
    .eq("resend_count", row.resend_count)
    .select("pending_id")
    .maybeSingle();
  if (claimError) throw new Error("phone-change-resend-update");
  if (!claimed) return fail("A resend was just requested. Please wait for the countdown and try again.", "RESEND_COOLDOWN", { resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS });

  const sent = await sendOtp(row.phone);
  if (!sent.ok) {
    return fail(sent.message ?? "We couldn't resend the OTP. Please try again.", "OTP_SEND_FAILED", { resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS });
  }
  return ok({ message: "A new OTP request was accepted. Delivery is not guaranteed; resend remains available.", resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS });
}

async function verifyPhoneChangeOtp(req: Request, payload: Record<string, unknown>) {
  const customer = await getAuthenticatedCustomer(req);
  if (!customer) return fail("Please sign in with a verified customer account.", "CUSTOMER_AUTH_REQUIRED");

  const otp = cleanString(payload.otp);
  if (!/^\d{4,8}$/.test(otp)) return fail("Enter the verification code sent to your new phone number.", "INVALID_OTP_FORMAT");

  const { data: pending, error } = await admin.from(PHONE_CHANGE_PENDING_TABLE)
    .select("pending_id,auth_user_id,customer_id,phone,attempts,resend_count,last_sent_at,expires_at")
    .eq("auth_user_id", customer.userId)
    .maybeSingle();
  if (error) throw new Error("phone-change-pending-read");
  if (!pending) return fail("Your phone verification request was not found. Please submit the new number again.", "PHONE_CHANGE_NOT_FOUND", { requirePhoneChange: true });

  const row = pending as PendingPhoneChange;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("Your phone verification request has expired. Please submit the new number again.", "PHONE_CHANGE_EXPIRED", { requirePhoneChange: true });
  }
  if (row.attempts >= MAX_WRONG_ATTEMPTS) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("You have used all 5 attempts. Please submit the new number again to request a new OTP.", "OTP_ATTEMPTS_EXCEEDED", { requirePhoneChange: true });
  }

  const phoneValidation = validatePhone(row.phone);
  if (phoneValidation.valid === false) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail(phoneValidation.error, phoneValidation.code, { requirePhoneChange: true });
  }
  if (await phoneAlreadyVerified(row.phone, customer.customerId)) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("This phone number is already registered to another Forkful customer. Please use a different number.", "PHONE_EXISTS", { requirePhoneChange: true });
  }

  const { data: attempt, error: attemptError } = await admin.from(PHONE_CHANGE_PENDING_TABLE)
    .update({ attempts: row.attempts + 1 })
    .eq("pending_id", row.pending_id)
    .eq("attempts", row.attempts)
    .select("attempts")
    .maybeSingle();
  if (attemptError) throw new Error("phone-change-attempt-update");
  if (!attempt) return fail("A verification attempt is already being processed. Please try again.", "VERIFY_IN_PROGRESS");

  const verified = await verifyOtp(row.phone, otp);
  if (!verified.ok) {
    if (verified.invalidCode) {
      const attemptsUsed = Number(attempt.attempts);
      if (attemptsUsed >= MAX_WRONG_ATTEMPTS) {
        await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
        return fail("The code was incorrect or expired. You have used all 5 attempts. Please submit the new number again to request another OTP.", "OTP_ATTEMPTS_EXCEEDED", { requirePhoneChange: true });
      }
      return fail(`The verification code is incorrect or expired. You have ${MAX_WRONG_ATTEMPTS - attemptsUsed} attempt(s) remaining.`, "INVALID_OTP");
    }

    await releaseOtpAttempt(row.pending_id, Number(attempt.attempts), row.attempts, PHONE_CHANGE_PENDING_TABLE);
    return fail(verified.message ?? "The SMS verification service is temporarily unavailable. Your OTP attempt was not counted.", "OTP_VERIFY_UNAVAILABLE");
  }

  const { data: updated, error: updateError } = await admin.rpc("complete_customer_phone_change", {
    p_auth_user_id: customer.userId,
    p_phone: row.phone,
  });
  if (updateError) throw new Error("phone-change-finalize");
  if (updated !== true) {
    await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
    return fail("This phone number is already registered to another Forkful customer. Please use a different number.", "PHONE_EXISTS", { requirePhoneChange: true });
  }

  await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
  return ok({ message: "Your new phone number has been verified and saved.", phone: row.phone });
}

async function cancelPhoneChange(req: Request) {
  const customer = await getAuthenticatedCustomer(req);
  if (!customer) return fail("Please sign in with a verified customer account.", "CUSTOMER_AUTH_REQUIRED");
  const { error } = await admin.from(PHONE_CHANGE_PENDING_TABLE).delete().eq("auth_user_id", customer.userId);
  if (error) throw new Error("phone-change-cancel");
  return ok({ message: "Phone change request cancelled." });
}

async function startRegistration(payload: Record<string, unknown>) {
  const email = safeEmail(payload.email);
  const firstName = cleanString(payload.first_name);
  const lastName = cleanString(payload.last_name);
  const phone = cleanString(payload.phone);

  if (!emailPattern.test(email) || email.length > 254) {
    return fail("Enter a valid email address.", "INVALID_EMAIL");
  }
  if (!firstName || !namePattern.test(firstName) || !lastName || !namePattern.test(lastName)) {
    return fail("First and last names may contain letters, spaces, hyphens, and apostrophes only.", "INVALID_NAME");
  }

  const phoneValidation = validatePhone(phone);
  if (phoneValidation.valid === false) return fail(phoneValidation.error, phoneValidation.code);

  if (await emailAlreadyRegistered(email)) {
    await admin.from(PENDING_TABLE).delete().eq("email", email);
    return fail("This email is already registered.", "EMAIL_EXISTS");
  }
  if (await phoneAlreadyVerified(phone)) {
    await admin.from(PENDING_TABLE).delete().eq("email", email);
    return fail("This phone number is already associated with a verified account.", "PHONE_EXISTS");
  }

  // A fresh form submission overwrites the same email's pending row and starts
  // a new OTP cycle, as requested. The 60-second cooldown applies to the Resend button.
  const now = new Date();
  const { data: pending, error: upsertError } = await admin.from(PENDING_TABLE)
    .upsert({
      email,
      phone,
      first_name: firstName,
      last_name: lastName,
      attempts: 0,
      resend_count: 0,
      otp_verified: false,
      last_sent_at: now.toISOString(),
      expires_at: addMinutes(now, 15),
    }, { onConflict: "email" })
    .select("pending_id")
    .single();

  if (upsertError || !pending) throw new Error("pending-write");

  const sent = await sendOtp(phone);
  if (!sent.ok) {
    await deletePending(pending.pending_id);
    return fail(sent.message ?? "We couldn't send an OTP right now. Please try again.", "OTP_SEND_FAILED");
  }

  return ok({
    message: "OTP request accepted. Delivery can take a short time; you can resend after the countdown.",
    resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS,
  });
}

async function resendRegistrationOtp(payload: Record<string, unknown>) {
  const email = safeEmail(payload.email);
  if (!emailPattern.test(email)) return fail("Registration could not be found. Please submit the form again.", "PENDING_NOT_FOUND", { requireRegistration: true });

  await deleteExpiredPending();

  const { data: pending, error } = await admin.from(PENDING_TABLE)
    .select("pending_id,email,phone,first_name,last_name,attempts,resend_count,last_sent_at,expires_at")
    .eq("email", email)
    .maybeSingle();

  if (error) throw new Error("pending-read");
  if (!pending) {
    return fail("Your registration has expired. Please submit the form again to request a new code.", "PENDING_EXPIRED", { requireRegistration: true });
  }

  const row = pending as PendingRegistration;
  const phoneValidation = validatePhone(row.phone);
  if (phoneValidation.valid === false) {
    await deletePending(row.pending_id);
    return fail(phoneValidation.error, phoneValidation.code, { requireRegistration: true });
  }
  if (await emailAlreadyRegistered(email)) {
    await deletePending(row.pending_id);
    return fail("This email is already registered.", "EMAIL_EXISTS", { requireRegistration: true });
  }
  if (await phoneAlreadyVerified(row.phone)) {
    await deletePending(row.pending_id);
    return fail("This phone number is already associated with a verified account.", "PHONE_EXISTS", { requireRegistration: true });
  }

  const secondsSinceSend = row.last_sent_at
    ? Math.floor((Date.now() - new Date(row.last_sent_at).getTime()) / 1000)
    : RESEND_COOLDOWN_SECONDS;

  if (secondsSinceSend < RESEND_COOLDOWN_SECONDS) {
    return fail(
      `Please wait ${RESEND_COOLDOWN_SECONDS - secondsSinceSend} seconds before resending.`,
      "RESEND_COOLDOWN",
      { resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS - secondsSinceSend },
    );
  }

  if (row.resend_count >= MAX_RESENDS) {
    await deletePending(row.pending_id);
    return fail(
      "You have reached the resend limit. Please submit the registration form again to request a new OTP.",
      "RESEND_LIMIT",
      { requireRegistration: true },
    );
  }

  const now = new Date();
  const { data: claimed, error: claimError } = await admin.from(PENDING_TABLE)
    .update({
      resend_count: row.resend_count + 1,
      attempts: 0,
      otp_verified: false,
      last_sent_at: now.toISOString(),
    })
    .eq("pending_id", row.pending_id)
    .eq("resend_count", row.resend_count)
    .select("pending_id")
    .maybeSingle();

  if (claimError) throw new Error("pending-update");
  if (!claimed) {
    return fail("A resend was just requested. Please wait for the countdown and try again.", "RESEND_COOLDOWN", {
      resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS,
    });
  }

  const sent = await sendOtp(row.phone);
  if (!sent.ok) {
    return fail(sent.message ?? "We couldn't send an OTP right now. Please try again.", "OTP_SEND_FAILED", {
      resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS,
    });
  }

  return ok({
    message: "A new OTP request was accepted. Delivery is not guaranteed; resend remains available.",
    resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS,
  });
}

async function verifyRegistrationOtp(payload: Record<string, unknown>) {
  const email = safeEmail(payload.email);
  const otp = cleanString(payload.otp);
  const password = typeof payload.password === "string" ? payload.password : "";

  if (!emailPattern.test(email)) {
    return fail("Registration could not be found. Please submit the form again.", "PENDING_NOT_FOUND", { requireRegistration: true });
  }
  if (!/^\d{4,8}$/.test(otp)) {
    return fail("Enter the verification code sent to your phone.", "INVALID_OTP_FORMAT");
  }
  if (password.length < 8 || password.length > 128) {
    return fail("Your password must contain at least 8 characters.", "INVALID_PASSWORD");
  }

  await deleteExpiredPending();

  const { data: pending, error } = await admin.from(PENDING_TABLE)
    .select("pending_id,email,phone,first_name,last_name,attempts,resend_count,last_sent_at,expires_at")
    .eq("email", email)
    .maybeSingle();

  if (error) throw new Error("pending-read");
  if (!pending) {
    return fail("Your registration has expired. Please submit the form again to request a new code.", "PENDING_EXPIRED", { requireRegistration: true });
  }

  const row = pending as PendingRegistration;
  if (row.attempts >= MAX_WRONG_ATTEMPTS) {
    await deletePending(row.pending_id);
    return fail("You have used all 5 attempts. Please submit the registration form again to request a new OTP.", "OTP_ATTEMPTS_EXCEEDED", {
      requireRegistration: true,
    });
  }

  const phoneValidation = validatePhone(row.phone);
  if (phoneValidation.valid === false) {
    await deletePending(row.pending_id);
    return fail(phoneValidation.error, phoneValidation.code, { requireRegistration: true });
  }

  if (await emailAlreadyRegistered(email)) {
    await deletePending(row.pending_id);
    return fail("This email is already registered.", "EMAIL_EXISTS", { requireRegistration: true });
  }
  if (await phoneAlreadyVerified(row.phone)) {
    await deletePending(row.pending_id);
    return fail("This phone number is already associated with a verified account.", "PHONE_EXISTS", { requireRegistration: true });
  }

  // Atomically claim one attempt before calling iProg, including when iProg is unavailable.
  const { data: attempt, error: attemptError } = await admin.from(PENDING_TABLE)
    .update({ attempts: row.attempts + 1 })
    .eq("pending_id", row.pending_id)
    .eq("attempts", row.attempts)
    .select("attempts")
    .maybeSingle();

  if (attemptError) throw new Error("attempt-update");
  if (!attempt) {
    return fail("A verification attempt is already being processed. Please try again.", "VERIFY_IN_PROGRESS");
  }

  const verified = await verifyOtp(row.phone, otp);
  if (!verified.ok) {
    if (verified.invalidCode) {
      if (Number(attempt.attempts) >= MAX_WRONG_ATTEMPTS) {
        await deletePending(row.pending_id);
        return fail("The code was incorrect or expired. You have used all 5 attempts. Please submit the registration form again to request a new OTP.", "OTP_ATTEMPTS_EXCEEDED", {
          requireRegistration: true,
        });
      }
      const remainingAttempts = MAX_WRONG_ATTEMPTS - Number(attempt.attempts);
      return fail(
        `The verification code is incorrect or expired. You have ${remainingAttempts} attempt(s) remaining.`,
        "INVALID_OTP",
      );
    }

    // The attempt is reserved before calling verify_otp as required. If iProg
    // cannot make a decision (network/provider/configuration error), release that
    // reservation so temporary SMS-provider issues do not consume the user's tries.
    const attemptReleased = await releaseOtpAttempt(
      row.pending_id,
      Number(attempt.attempts),
      row.attempts,
    );
    return fail(
      attemptReleased
        ? verified.message ?? "The SMS verification service is temporarily unavailable. Please try again. Your OTP attempt was not counted."
        : "The SMS verification service is temporarily unavailable. Please try again.",
      "OTP_VERIFY_UNAVAILABLE",
    );
  }

  // Store only a server-side verification state (never the OTP itself). The Auth
  // trigger reads this flag so the customer profile is created as verified atomically.
  const { data: verifiedPending, error: pendingVerifyError } = await admin.from(PENDING_TABLE)
    .update({ otp_verified: true })
    .eq("pending_id", row.pending_id)
    .eq("attempts", attempt.attempts)
    .select("pending_id")
    .maybeSingle();

  if (pendingVerifyError || !verifiedPending) {
    await deletePending(row.pending_id);
    return fail("Your phone was verified, but registration could not be completed. Please submit the form again.", "REGISTRATION_FINALIZE_FAILED", {
      requireRegistration: true,
    });
  }

  // Phone OTP is checked first. Only now does the server call Supabase signUp.
  // This preserves the project's existing Auth email-confirmation setting/flow.
  // The password is used in this request and is never stored in customer_registration_pending.
  const { data: created, error: createError } = await authClient.auth.signUp({
    email,
    password,
    options: {
      data: {
        first_name: row.first_name,
        last_name: row.last_name,
        phone: row.phone,
      },
    },
  });

  if (createError || !created.user) {
    await deletePending(row.pending_id);
    const lowerMessage = cleanString(createError?.message).toLowerCase();
    if (lowerMessage.includes("already") || lowerMessage.includes("duplicate") || lowerMessage.includes("exists")) {
      return fail("This email is already registered.", "EMAIL_EXISTS", { requireRegistration: true });
    }
    return fail("Your phone was verified, but we couldn't finish creating the account. Please submit the form again to request a new OTP.", "ACCOUNT_CREATE_FAILED", {
      requireRegistration: true,
    });
  }

  // Supabase may return an empty identities array for an existing unconfirmed email,
  // to prevent account enumeration. Do not treat that as a newly-created account.
  if (Array.isArray(created.user.identities) && created.user.identities.length === 0) {
    await deletePending(row.pending_id);
    return fail("This email is already registered or awaiting confirmation. Please log in or use another email.", "EMAIL_EXISTS", {
      requireRegistration: true,
    });
  }

  // The existing Auth trigger has created customeraccountdb. Mark it verified only
  // after this function has received successful iProg verification.
  const { data: profile, error: profileError } = await admin.from("customeraccountdb")
    .update({ phone_verified: true })
    .eq("auth_user_id", created.user.id)
    .select("customer_id")
    .maybeSingle();

  if (profileError || !profile) {
    await admin.from("customeraccountdb").delete().eq("auth_user_id", created.user.id);
    await admin.auth.admin.deleteUser(created.user.id);
    await deletePending(row.pending_id);
    return fail("Your phone was verified, but we couldn't save the customer profile. Please submit the form again to request a new OTP.", "PROFILE_CREATE_FAILED", {
      requireRegistration: true,
    });
  }

  await deletePending(row.pending_id);
  return ok({
    message: "Phone verified and customer account created.",
    emailConfirmationRequired: !created.session,
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "POST only." }, 405);

  try {
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return fail("Customer registration is not configured. Please contact the site administrator.", "SERVER_NOT_CONFIGURED", {},);
    }

    const payload = await req.json() as Record<string, unknown>;
    const action = cleanString(payload.action);

    await deleteExpiredPending();
    await deleteExpiredPhoneChangePending();

    if (action === "phone_check") return await checkCustomerPhone(req, payload);
    if (action === "phone_change_start") return await startPhoneChange(req, payload);
    if (action === "phone_change_resend") return await resendPhoneChangeOtp(req);
    if (action === "phone_change_verify") return await verifyPhoneChangeOtp(req, payload);
    if (action === "phone_change_cancel") return await cancelPhoneChange(req);

    if (action === "start") return await startRegistration(payload);
    if (action === "resend") return await resendRegistrationOtp(payload);
    if (action === "verify") return await verifyRegistrationOtp(payload);

    return fail("Invalid registration request.", "INVALID_ACTION");
  } catch {
    // Do not return database details, provider payloads, tokens, or OTP values.
    return json({
      success: false,
      error: "We couldn't process registration right now. Please try again in a moment.",
      code: "REGISTRATION_SERVICE_ERROR",
    }, 500);
  }
});
