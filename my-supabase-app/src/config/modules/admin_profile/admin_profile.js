import { showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import { setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { logoutAdmin, protectAdminBackForwardCache } from "../shared/adminSession.ts";

/**
 * Forkful Admin Profile Manager
 * FORKFUL: Load the signed-in employee profile from Supabase instead of demo localStorage values.
 */

function setText(id, value) {
  const element = document.getElementById(id);
  setLoadedText(element, value || "Not provided");
}

function showModal(modalId) {
  document.getElementById("modal-overlay")?.classList.remove("hidden");
  document.querySelectorAll(".modal-card").forEach((modal) => modal.classList.add("hidden"));
  document.getElementById(modalId)?.classList.remove("hidden");
}

function hideModals() {
  document.getElementById("modal-overlay")?.classList.add("hidden");
  document.querySelectorAll(".modal-card").forEach((modal) => modal.classList.add("hidden"));
}

function redirectToLogin() {
  window.location.replace("../staff_login/staff_login.html");
}

async function loadAdminProfile() {
  protectAdminBackForwardCache();

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) {
    redirectToLogin();
    return;
  }

  const { data: role, error: roleError } = await supabase.rpc("current_employee_role");
  if (roleError || !["Admin", "Superadmin"].includes(String(role))) {
    if (String(role) === "Staff") {
      window.location.replace("../staff_dashboard/staff_dashboard.html");
    } else {
      redirectToLogin();
    }
    return;
  }

  const { data: employee, error: employeeError } = await supabase
    .from("employeedb")
    .select("employee_code,first_name,last_name,email,phone,is_active")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();

  if (employeeError || !employee || !employee.is_active) {
    await supabase.auth.signOut();
    redirectToLogin();
    return;
  }

  const fullName = `${employee.first_name ?? ""} ${employee.last_name ?? ""}`.trim();
  setText("profile-display-name", fullName);
  setText("profile-display-id", employee.employee_code);
  setText("profile-info-name", fullName);
  setText("profile-info-email", employee.email ?? authData.user.email ?? "Not provided");
  setText("profile-info-phone", employee.phone ?? "Not provided");
  setText("profile-info-role", String(role));
  setText("profile-role-badge", String(role));
}

async function handleLogout() {
  const yesButton = document.getElementById("logout-yes-btn");
  if (yesButton instanceof HTMLButtonElement) {
    setButtonLoading(yesButton, true, "Signing out…");
  }

  try {
    await logoutAdmin();
  } catch (error) {
    if (yesButton instanceof HTMLButtonElement) {
      setButtonLoading(yesButton, false);
    }
    const message = error instanceof Error ? error.message : "Unable to sign out. Please try again.";
    showResultModal(message, "error", "Unable to sign out");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  void loadAdminProfile().catch((error) => {
    console.error("Unable to load admin profile:", error);
    redirectToLogin();
  });

  document.getElementById("open-logout-modal-btn")?.addEventListener("click", () => {
    showModal("modal-confirm-logout");
  });
  document.getElementById("logoutButton")?.addEventListener("click", () => {
    showModal("modal-confirm-logout");
  });
  document.getElementById("logout-no-btn")?.addEventListener("click", hideModals);
  document.getElementById("logout-yes-btn")?.addEventListener("click", () => void handleLogout());

  document.getElementById("modal-overlay")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) hideModals();
  });
});
