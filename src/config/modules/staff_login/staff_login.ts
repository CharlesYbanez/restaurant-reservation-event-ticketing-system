import "../shared/forkfulUI.ts";
import { supabase } from "../../../supabase.ts";

const form = document.querySelector<HTMLFormElement>("#staffLoginForm");
const employeeCodeInput = document.querySelector<HTMLInputElement>("#employeeCode");
const passwordInput = document.querySelector<HTMLInputElement>("#password");
const showPasswordButton = document.querySelector<HTMLButtonElement>("#showPassword");
const message = document.querySelector<HTMLElement>("#formMessage");
const loginButton = document.querySelector<HTMLButtonElement>("#loginButton");
const buttonText = document.querySelector<HTMLElement>("#buttonText");
const spinner = document.querySelector<HTMLElement>("#buttonSpinner");

showPasswordButton?.addEventListener("click", () => {
  if (!passwordInput) return;
  const showing = passwordInput.type === "text";
  passwordInput.type = showing ? "password" : "text";
  showPasswordButton.setAttribute("aria-label", showing ? "Show password" : "Hide password");
  showPasswordButton.setAttribute("title", showing ? "Show password" : "Hide password");
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!employeeCodeInput || !passwordInput || !message || !loginButton || !buttonText || !spinner) return;
  const employeeCode = employeeCodeInput.value.trim().toUpperCase();
  const password = passwordInput.value;
  message.textContent = "";
  if (!/^EMP-\d{4,}$/.test(employeeCode) || !password) {
    message.textContent = "Enter a valid Employee ID and password.";
    return;
  }
  loginButton.disabled = true;
  buttonText.textContent = "Signing in…";
  spinner.classList.remove("d-none");
  try {
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: `${employeeCode.toLowerCase()}@forkful.internal`, password,
    });
    if (authError || !authData.user) throw new Error("Invalid Employee ID or password.");
    const { data: employee, error: employeeError } = await supabase.from("employeedb")
      .select("employee_id, employee_code, is_active").eq("auth_user_id", authData.user.id).maybeSingle();
    if (employeeError || !employee || !employee.is_active || employee.employee_code !== employeeCode) {
      await supabase.auth.signOut();
      throw new Error("This employee account is inactive or not configured. Contact your administrator.");
    }
    const { data: staff, error: staffError } = await supabase.from("staffdb")
      .select("role_id").eq("employee_id", employee.employee_id).maybeSingle();
    if (staffError || !staff) {
      await supabase.auth.signOut();
      throw new Error("No role is assigned to this employee. Contact your administrator.");
    }
    const { data: role, error: roleError } = await supabase.from("roledb")
      .select("role_name").eq("role_id", staff.role_id).single();
    if (roleError || !role) {
      await supabase.auth.signOut();
      throw new Error("Could not verify your employee role.");
    }
    // Audit logging is best-effort; it must not block a valid sign-in.
    await supabase.functions.invoke("employee-admin", { body: { action: "log_auth_event", auth_action: "login" } });
    if (role.role_name === "Staff") window.location.href = "../staff_dashboard/staff_dashboard.html";
    else if (role.role_name === "Admin" || role.role_name === "Superadmin") window.location.href = "../admin_dashboard/admin_dashboard.html";
    else {
      await supabase.auth.signOut();
      throw new Error("Your account has an unsupported role.");
    }
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "Unable to sign in. Try again.";
    loginButton.disabled = false;
    buttonText.textContent = "Sign in";
    spinner.classList.add("d-none");
  }
});
