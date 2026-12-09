import { showResultModal } from "../shared/forkfulUI.ts";

const roleForm = document.getElementById("userForm") as HTMLFormElement | null;
const submitButton = document.getElementById("submitUserBtn") as HTMLButtonElement | null;

function refreshRoleFormState(): void {
  if (!roleForm || !submitButton) return;
  submitButton.disabled = !roleForm.checkValidity();
}

if (roleForm) {
  roleForm.addEventListener("input", refreshRoleFormState);
  roleForm.addEventListener("change", refreshRoleFormState);
  roleForm.addEventListener("reset", () => window.setTimeout(refreshRoleFormState, 0));
  window.addEventListener("forkful-role-form-refresh", refreshRoleFormState);
  refreshRoleFormState();
}

(window as Window & { forkfulRoleResult?: (title: string, message: string, type: "success" | "error" | "warning" | "info") => void }).forkfulRoleResult =
  (title, message, type) => showResultModal(message, type, title);
