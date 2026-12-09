import { setLoadedText } from "../shared/skeleton.ts";
import { showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";
import { requireStaff, logoutStaff, protectBackForwardCache, type StaffContext } from "../shared/staffSession.ts";

let staff: StaffContext | null = null;
function set(id: string, value: string): void {
  const element = document.getElementById(id);
  setLoadedText(element, value);
}

async function init(): Promise<void> {
  protectBackForwardCache();
  const loading = document.getElementById("profile-loading");
  const err = document.getElementById("profile-error");

  try {
    staff = await requireStaff();
    if (!staff) return;

    const full = `${staff.first_name} ${staff.last_name}`.trim();
    set("profile-display-name", full);
    set("profile-display-id", staff.employee_code);
    set("profile-info-name", full);
    set("profile-info-id", staff.employee_code);
    set("profile-info-email", staff.email ?? "Not provided");
    set("profile-info-phone", staff.phone ?? "Not provided");
    set("profile-info-role", staff.role_name);
    set("profile-info-created", new Date(staff.created_at).toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      dateStyle: "long"
    }));
    set("profile-info-status", staff.is_active ? "Active" : "Inactive");
    set("profile-role-badge", staff.role_name);
  } catch (error) {
    ["profile-display-name", "profile-display-id", "profile-info-name", "profile-info-id", "profile-info-email", "profile-info-phone", "profile-info-role", "profile-info-created", "profile-info-status", "profile-role-badge"].forEach(id => set(id, "Unavailable"));
    const message = error instanceof Error ? error.message : "Unknown error";
    if (err) err.textContent = "";
    showResultModal(message, "error", "Unable to load profile");
  } finally {
    loading?.classList.add("hidden");
  }
}

const overlay = document.getElementById("modal-overlay");
const modal = document.getElementById("modal-confirm-logout");
const confirmButton = document.getElementById("logout-yes-btn") as HTMLButtonElement | null;
const cancelButton = document.getElementById("logout-no-btn") as HTMLButtonElement | null;
const modalBody = modal?.querySelector<HTMLElement>(".modal-body");

function closeLogoutModal(): void {
  overlay?.classList.add("hidden");
  modal?.classList.add("hidden");
}

document.getElementById("open-logout-modal-btn")?.addEventListener("click", () => {
  overlay?.classList.remove("hidden");
  modal?.classList.remove("hidden");
});

cancelButton?.addEventListener("click", closeLogoutModal);

overlay?.addEventListener("click", (event: MouseEvent) => {
  if (event.target === overlay && !confirmButton?.disabled) closeLogoutModal();
});

// FORKFUL: Show the same signing-out feedback used by the admin logout flow.
confirmButton?.addEventListener("click", async () => {
  if (!staff || !confirmButton) return;

  setButtonLoading(confirmButton, true, "Signing out…");
  if (cancelButton) cancelButton.disabled = true;
  if (modalBody) modalBody.textContent = "Please wait while we securely end your session.";

  try {
    await logoutStaff(staff);
  } catch (error) {
    console.error("Staff logout failed:", error);
    setButtonLoading(confirmButton, false);
    if (cancelButton) cancelButton.disabled = false;
    if (modalBody) modalBody.textContent = "Are you sure you want to end your session and log out?";
    showResultModal(error instanceof Error ? error.message : "Please try again.", "error", "Unable to log out");
  }
});

void init();
