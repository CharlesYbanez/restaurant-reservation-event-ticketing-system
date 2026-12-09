import "./forkfulUI.css";

export type ToastType = "success" | "error" | "info";

export type ResultModalType = "success" | "error" | "warning" | "info";

/** FORKFUL: Add a spinner and prevent repeat submissions while an action is running. */
export function setButtonLoading(
  button: HTMLButtonElement,
  loading: boolean,
  loadingText = "Processing...",
): void {
  if (loading) {
    if (button.dataset.forkfulLoading === "true") return;
    button.dataset.forkfulLoading = "true";
    button.dataset.forkfulOriginalHtml = button.innerHTML;
    button.dataset.forkfulWasDisabled = String(button.disabled);
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.innerHTML = `<span class="forkful-button-spinner" aria-hidden="true"></span><span>${loadingText.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!) )}</span>`;
    return;
  }

  if (button.dataset.forkfulLoading !== "true") return;
  button.innerHTML = button.dataset.forkfulOriginalHtml ?? button.innerHTML;
  button.disabled = button.dataset.forkfulWasDisabled === "true";
  button.removeAttribute("aria-busy");
  delete button.dataset.forkfulLoading;
  delete button.dataset.forkfulOriginalHtml;
  delete button.dataset.forkfulWasDisabled;
}

let activeResultModal: HTMLElement | null = null;

/** FORKFUL: Reusable form-level result dialog for success, error, warning, and info states. */
export function showResultModal(
  message: string,
  type: ResultModalType = "info",
  title?: string,
): void {
  activeResultModal?.querySelector<HTMLButtonElement>("[data-result-close]")?.click();
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const titles: Record<ResultModalType, string> = {
    success: "Success",
    error: "Something went wrong",
    warning: "Please check",
    info: "Information",
  };
  const icons: Record<ResultModalType, string> = { success: "✓", error: "!", warning: "⚠", info: "i" };

  const overlay = document.createElement("div");
  overlay.className = "forkful-modal-overlay forkful-result-overlay";
  overlay.innerHTML = `
    <section class="forkful-modal-card forkful-result-modal forkful-result-${type}" role="dialog" aria-modal="true" aria-labelledby="forkfulResultTitle">
      <header class="forkful-modal-header forkful-result-header">
        <span class="forkful-result-icon" aria-hidden="true"></span>
        <h2 id="forkfulResultTitle"></h2>
        <button type="button" class="forkful-modal-close" aria-label="Close notification">&times;</button>
      </header>
      <div class="forkful-modal-body"><p class="forkful-confirm-message"></p></div>
      <footer class="forkful-modal-footer"><button type="button" class="forkful-button forkful-button-primary" data-result-close>OK</button></footer>
    </section>`;

  overlay.querySelector<HTMLElement>(".forkful-result-icon")!.textContent = icons[type];
  overlay.querySelector<HTMLElement>("#forkfulResultTitle")!.textContent = title || titles[type];
  overlay.querySelector<HTMLElement>(".forkful-confirm-message")!.textContent = message;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    document.removeEventListener("keydown", onKeydown);
    overlay.remove();
    if (activeResultModal === overlay) activeResultModal = null;
    if (previousFocus?.isConnected) previousFocus.focus();
  };
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") finish();
  };
  overlay.querySelector<HTMLButtonElement>(".forkful-modal-close")!.addEventListener("click", finish);
  overlay.querySelector<HTMLButtonElement>("[data-result-close]")!.addEventListener("click", finish);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) finish(); });
  document.addEventListener("keydown", onKeydown);
  document.body.appendChild(overlay);
  activeResultModal = overlay;
  overlay.querySelector<HTMLButtonElement>("[data-result-close]")!.focus();
}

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
