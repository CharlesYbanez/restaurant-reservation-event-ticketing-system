import { supabase } from "../../../supabase.ts";
import "./forkfulUI.css";

// FORKFUL: Change this one value to adjust the inactivity limit system-wide.
export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const WARNING_BEFORE_LOGOUT_MS = 60 * 1000;

let initialized = false;
let warningTimer: number | undefined;
let logoutTimer: number | undefined;
let warningOverlay: HTMLElement | null = null;
let targetLoginUrl = "../login/login.html";

function closeWarning(): void {
  warningOverlay?.remove();
  warningOverlay = null;
}

function clearTimers(): void {
  if (warningTimer !== undefined) window.clearTimeout(warningTimer);
  if (logoutTimer !== undefined) window.clearTimeout(logoutTimer);
  warningTimer = undefined;
  logoutTimer = undefined;
}

async function signOutAndRedirect(): Promise<void> {
  clearTimers();
  closeWarning();
  try {
    await supabase.auth.signOut();
  } catch (error) {
    console.warn("Forkful idle sign-out could not complete cleanly:", error);
  } finally {
    window.location.replace(targetLoginUrl);
  }
}

function showIdleWarning(): void {
  if (warningOverlay) return;
  warningOverlay = document.createElement("div");
  warningOverlay.className = "forkful-modal-overlay forkful-idle-overlay";
  warningOverlay.innerHTML = `
    <section class="forkful-modal-card" role="dialog" aria-modal="true" aria-labelledby="forkfulIdleTitle">
      <header class="forkful-modal-header"><h2 id="forkfulIdleTitle">Are you still there?</h2></header>
      <div class="forkful-modal-body">
        <p class="forkful-confirm-message">You’ve been inactive for a while. Your Forkful session will end in 1 minute to keep your account secure.</p>
      </div>
      <footer class="forkful-modal-footer">
        <button type="button" class="forkful-button forkful-button-secondary" data-idle-logout>Sign out now</button>
        <button type="button" class="forkful-button forkful-button-primary" data-idle-stay>Stay logged in</button>
      </footer>
    </section>`;
  document.body.appendChild(warningOverlay);

  warningOverlay.querySelector<HTMLButtonElement>("[data-idle-stay]")!.addEventListener("click", async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      await signOutAndRedirect();
      return;
    }
    closeWarning();
    resetIdleTimers();
  });
  warningOverlay.querySelector<HTMLButtonElement>("[data-idle-logout]")!.addEventListener("click", () => {
    void signOutAndRedirect();
  });
}

function resetIdleTimers(): void {
  clearTimers();
  closeWarning();
  warningTimer = window.setTimeout(showIdleWarning, Math.max(0, IDLE_TIMEOUT_MS - WARNING_BEFORE_LOGOUT_MS));
  logoutTimer = window.setTimeout(() => void signOutAndRedirect(), IDLE_TIMEOUT_MS);
}

export function initializeIdleTimeout(loginUrl: string): void {
  targetLoginUrl = loginUrl;
  if (initialized) return;
  initialized = true;

  // Validate the remote Auth session as soon as the protected module loads.
  void supabase.auth.getUser().then(({ data, error }) => {
    if (error || !data.user) {
      window.location.replace(targetLoginUrl);
      return;
    }
    resetIdleTimers();
  }).catch(() => window.location.replace(targetLoginUrl));

  // FORKFUL: Revalidate sessions when a protected page is restored from browser history.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    void supabase.auth.getUser().then(({ data, error }) => {
      if (error || !data.user) {
        window.location.replace(targetLoginUrl);
        return;
      }
      resetIdleTimers();
    }).catch(() => window.location.replace(targetLoginUrl));
  });

  const activityEvents: Array<keyof WindowEventMap> = [
    "mousemove", "mousedown", "click", "keydown", "scroll", "touchstart", "wheel",
  ];
  const onActivity = () => resetIdleTimers();
  activityEvents.forEach((eventName) => {
    window.addEventListener(eventName, onActivity, { passive: true });
  });
}
