import { supabase } from "../../../supabase.ts";
import { initializeIdleTimeout } from "./idleTimeout.ts";
import "./activeNav.ts";

// FORKFUL: Admin-only session protection for pages restored from browser history.
async function isActiveAdminSession(): Promise<boolean> {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) return false;

  const { data: role, error: roleError } = await supabase.rpc("current_employee_role");
  if (roleError || !role) return false;
  return ["Admin", "Superadmin"].includes(String(role));
}

export function protectAdminBackForwardCache(): void {
  initializeIdleTimeout("../staff_login/staff_login.html");
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;

    // Hide a restored admin page until Supabase confirms the current session.
    document.documentElement.style.visibility = "hidden";
    void isActiveAdminSession().then((valid) => {
      if (!valid) {
        window.location.replace("../staff_login/staff_login.html");
        return;
      }
      document.documentElement.style.visibility = "";
    }).catch(() => {
      window.location.replace("../staff_login/staff_login.html");
    });
  });
}

export async function logoutAdmin(): Promise<void> {
  // FORKFUL: Keep the existing employee-admin audit event, but never block sign-out if logging fails.
  const { error: logError } = await supabase.functions.invoke("employee-admin", {
    body: { action: "log_auth_event", auth_action: "logout" },
  });
  if (logError) console.warn("Admin logout audit event could not be recorded:", logError.message);

  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(`Unable to sign out: ${error.message}`);

  try {
    sessionStorage.clear();

    const keysToRemove = Object.keys(localStorage).filter((key) => {
      const normalized = key.toLowerCase();
      return normalized.startsWith("forkful_admin_") ||
        normalized.startsWith("forkful_employee_") ||
        normalized === "forkful_staff_session" ||
        normalized === "admin_session" ||
        normalized === "employee_session" ||
        normalized === "staff_session";
    });
    keysToRemove.forEach((key) => localStorage.removeItem(key));
  } catch (storageError) {
    console.warn("Some local session data could not be cleared:", storageError);
  }

  window.location.replace("../staff_login/staff_login.html");
}
