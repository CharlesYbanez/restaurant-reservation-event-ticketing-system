import { supabase } from "../../../supabase.ts";
import { initializeIdleTimeout } from "./idleTimeout.ts";
import "./activeNav.ts";

export interface StaffContext {
  employee_id: number;
  employee_code: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  role_name: string;
  created_at: string;
  is_active: boolean;
}

let cachedStaff: StaffContext | null = null;

export function protectBackForwardCache(): void {
  initializeIdleTimeout("../staff_login/staff_login.html");
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      void supabase.auth.getUser().then(({ data, error }) => {
        if (error || !data.user) location.replace("../staff_login/staff_login.html");
      });
    }
  });
  window.addEventListener("pagehide", () => {
    // The pageshow check protects a restored page from the back-forward cache.
  });
}

export async function requireStaff(): Promise<StaffContext | null> {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) {
    location.replace("../staff_login/staff_login.html");
    return null;
  }

  const { data: employee, error } = await supabase
    .from("employeedb")
    .select("employee_id,employee_code,first_name,last_name,email,phone,created_at,is_active")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();

  if (error || !employee || !employee.is_active) {
    await supabase.auth.signOut();
    location.replace("../staff_login/staff_login.html");
    return null;
  }

  const { data: staffRow, error: staffError } = await supabase
    .from("staffdb")
    .select("roledb(role_name)")
    .eq("employee_id", employee.employee_id)
    .maybeSingle();

  const roleData = staffRow?.roledb as unknown as { role_name: string } | null;
  if (staffError || !roleData?.role_name) {
    location.replace("../staff_login/staff_login.html");
    return null;
  }

  cachedStaff = { ...employee, role_name: roleData.role_name } as StaffContext;
  return cachedStaff;
}

export async function logoutStaff(_staff: StaffContext): Promise<void>{
  // Existing Edge Function records the logout using the verified Auth session.
  const { error: logError } = await supabase.functions.invoke("employee-admin", {
    body: { action: "log_auth_event", auth_action: "logout" },
  });
  if (logError) throw new Error(`Could not record logout: ${logError.message}`);

  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(`Could not sign out: ${error.message}`);

  cachedStaff = null;
  try {
    sessionStorage.clear();
    localStorage.removeItem("forkful_staff_session");
  } catch {
    // Supabase handles its own persisted auth state.
  }
  location.replace("../staff_login/staff_login.html");
}
