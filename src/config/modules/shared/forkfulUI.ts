import "./forkfulUI.css";

export type ToastType = "success" | "error" | "info";

let toastContainer: HTMLElement | null = null;
let activeConfirmation: (() => void) | null = null;

function getToastContainer(): HTMLElement {
  if (toastContainer?.isConnected) return toastContainer;
  toastContainer = document.createElement("div");
  toastContainer.className = "forkful-toast-container";
  toastContainer.setAttribute("aria-live", "polite");
  toastContainer.setAttribute("aria-atomic", "false");
  document.body.appendChild(toastContainer);
  return toastContainer;
}

export function showToast(message: string, type: ToastType = "success"): void {
  const container = getToastContainer();
  const toast = document.createElement("div");
  toast.className = `forkful-toast forkful-toast-${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");

  const icon = document.createElement("span");
  icon.className = "forkful-toast-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = type === "success" ? "✓" : type === "error" ? "!" : "i";

  const text = document.createElement("span");
  text.className = "forkful-toast-text";
  text.textContent = message;
  toast.append(icon, text);
  container.appendChild(toast);

  window.setTimeout(() => {
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 220);
  }, 4200);
}

export type ConfirmModalOptions = {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
};

export function confirmModal(options: ConfirmModalOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "forkful-modal-overlay";
    overlay.innerHTML = `
      <section class="forkful-modal-card forkful-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="forkfulConfirmTitle">
        <header class="forkful-modal-header">
          <h2 id="forkfulConfirmTitle"></h2>
          <button type="button" class="forkful-modal-close" aria-label="Close">&times;</button>
        </header>
        <div class="forkful-modal-body"><p class="forkful-confirm-message"></p></div>
        <footer class="forkful-modal-footer">
          <button type="button" class="forkful-button forkful-button-secondary" data-choice="cancel"></button>
          <button type="button" class="forkful-button" data-choice="confirm"></button>
        </footer>
      </section>`;
    const title = overlay.querySelector<HTMLElement>("#forkfulConfirmTitle")!;
    const message = overlay.querySelector<HTMLElement>(".forkful-confirm-message")!;
    const confirmButton = overlay.querySelector<HTMLButtonElement>('[data-choice="confirm"]')!;
    const cancelButton = overlay.querySelector<HTMLButtonElement>('[data-choice="cancel"]')!;
    title.textContent = options.title;
    message.textContent = options.message;
    confirmButton.textContent = options.confirmText ?? "Confirm";
    cancelButton.textContent = options.cancelText ?? "Cancel";
    confirmButton.classList.add(options.danger ? "forkful-button-danger" : "forkful-button-primary");

    let finished = false;
    const finish = (confirmed: boolean) => {
      if (finished) return;
      finished = true;
      activeConfirmation = null;
      overlay.remove();
      document.removeEventListener("keydown", onKeydown);
      resolve(confirmed);
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
    };
    activeConfirmation = () => finish(false);
    confirmButton.addEventListener("click", () => finish(true));
    cancelButton.addEventListener("click", () => finish(false));
    overlay.querySelector<HTMLButtonElement>(".forkful-modal-close")!.addEventListener("click", () => finish(false));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) finish(false);
    });
    document.addEventListener("keydown", onKeydown);
    document.body.appendChild(overlay);
    confirmButton.focus();
  });
}

export function closeActiveConfirmation(): void {
  activeConfirmation?.();
}
