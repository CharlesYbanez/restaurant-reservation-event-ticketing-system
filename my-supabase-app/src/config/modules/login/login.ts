
import { supabase } from "../../../supabase.ts";
import { showResultModal } from "../shared/forkfulUI.ts";

// Get HTML elements
const loginForm = document.querySelector<HTMLFormElement>(
    "#loginForm"
);

const emailInput = document.querySelector<HTMLInputElement>(
    "#email"
);

const passwordInput = document.querySelector<HTMLInputElement>(
    "#password"
);

const loginButton = document.querySelector<HTMLButtonElement>(
    "#loginButton"
);


const togglePassword = document.querySelector<HTMLButtonElement>(
    "#togglePassword"
);

const passwordIcon = document.querySelector<HTMLElement>(
    "#passwordIcon"
);

const forgotPassword = document.querySelector<HTMLAnchorElement>(
    "#forgotPassword"
);
const passwordRecoveryModal = document.querySelector<HTMLElement>("#passwordRecoveryModal");
const passwordRecoveryForm = document.querySelector<HTMLFormElement>("#passwordRecoveryForm");
const recoveryPasswordInput = document.querySelector<HTMLInputElement>("#recoveryPassword");
const recoveryPasswordConfirmInput = document.querySelector<HTMLInputElement>("#recoveryPasswordConfirm");
const passwordRecoveryMessage = document.querySelector<HTMLElement>("#passwordRecoveryMessage");
const saveNewPasswordButton = document.querySelector<HTMLButtonElement>("#saveNewPasswordButton");
const loginButtonText = document.querySelector<HTMLElement>("#loginButtonText");
const loginSpinner = document.querySelector<HTMLElement>("#loginSpinner");
const recoveryButtonText = document.querySelector<HTMLElement>("#recoveryButtonText");
const recoverySpinner = document.querySelector<HTMLElement>("#recoverySpinner");
let loginInProgress = false;
let recoveryInProgress = false;

// Check required elements
if (
    !loginForm ||
    !emailInput ||
    !passwordInput ||
    !loginButton
) {
    throw new Error("One or more login form elements were not found.");
}

// Preserve a selected reservation date/block if the customer chooses Sign Up first.
const requestedReturnTo = new URLSearchParams(window.location.search).get("returnTo");
if (requestedReturnTo && requestedReturnTo.startsWith("../customer_reservation/customer_reservation.html") && !requestedReturnTo.includes("://")) {
    const registrationLink = document.querySelector<HTMLAnchorElement>('a[href*="registration.html"]');
    if (registrationLink) {
        const registrationUrl = new URL(registrationLink.href);
        registrationUrl.searchParams.set("returnTo", requestedReturnTo);
        registrationLink.href = registrationUrl.toString();
    }
}

// FORKFUL: Form-level results use the shared accessible result modal.
function showMessage(message: string, isError = false): void {
    showResultModal(message, isError ? "error" : "info");
}

function updateLoginButton(): void {
    if (!loginButton || !loginForm) return;
    loginButton.disabled = loginInProgress || !loginForm.checkValidity();
}

function setLoginLoading(loading: boolean): void {
    loginInProgress = loading;
    if (loginButtonText) loginButtonText.textContent = loading ? "Logging in…" : "Log In";
    loginSpinner?.classList.toggle("d-none", !loading);
    loginButton?.setAttribute("aria-busy", String(loading));
    updateLoginButton();
}

function updateRecoveryButton(): void {
    if (!passwordRecoveryForm || !recoveryPasswordInput || !recoveryPasswordConfirmInput || !saveNewPasswordButton) return;
    const passwordsMatch = recoveryPasswordInput.value === recoveryPasswordConfirmInput.value;
    if (passwordRecoveryMessage && recoveryPasswordConfirmInput.value && !passwordsMatch) {
        passwordRecoveryMessage.textContent = "The new passwords do not match.";
        passwordRecoveryMessage.style.color = "#b42318";
    } else if (passwordRecoveryMessage) {
        passwordRecoveryMessage.textContent = "";
    }
    const valid = passwordRecoveryForm.checkValidity()
        && recoveryPasswordInput.value.length >= 8
        && passwordsMatch;
    saveNewPasswordButton.disabled = recoveryInProgress || !valid;
}

function setRecoveryLoading(loading: boolean): void {
    recoveryInProgress = loading;
    if (recoveryButtonText) recoveryButtonText.textContent = loading ? "Saving password…" : "Save new password";
    recoverySpinner?.classList.toggle("d-none", !loading);
    saveNewPasswordButton?.setAttribute("aria-busy", String(loading));
    updateRecoveryButton();
}

[emailInput, passwordInput].forEach((input) => {
    input.addEventListener("input", updateLoginButton);
    input.addEventListener("change", updateLoginButton);
});
updateLoginButton();

// FORKFUL: Phone OTP succeeded; Supabase email confirmation may still be required.
if (new URLSearchParams(window.location.search).get("registration") === "check-email") {
    showResultModal("Your phone number is verified. Please check your email for the Supabase confirmation link, then log in.", "info", "Phone verified");
}

// Toggle password visibility
togglePassword?.addEventListener("click", () => {
    const isPassword = passwordInput.type === "password";

    passwordInput.type = isPassword ? "text" : "password";

    if (passwordIcon) {
        passwordIcon.className = isPassword
            ? "bi bi-eye-slash text-secondary fs-5"
            : "bi bi-eye text-secondary fs-5";
    }

    togglePassword.setAttribute(
        "aria-label",
        isPassword ? "Hide password" : "Show password"
    );
});

// Handle login
loginForm.addEventListener("submit", async (event: SubmitEvent) => {
    event.preventDefault();

    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;

    if (!email || !password) {
        showMessage("Please enter your email and password.", true);
        return;
    }

    // Prevent multiple submissions
    if (!loginForm.checkValidity()) {
        loginForm.reportValidity();
        updateLoginButton();
        return;
    }
    setLoginLoading(true);

    try {
        // Authenticate using Supabase
        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password
        });

        if (error) {
            throw error;
        }

        if (!data.user) {
            throw new Error("Unable to log in. Please try again.");
        }

        // FORKFUL: A customer must have completed server-side phone OTP verification.
        const { data: customerProfile, error: profileError } = await supabase
            .from("customeraccountdb")
            .select("phone_verified")
            .eq("auth_user_id", data.user.id)
            .maybeSingle();

        if (profileError || !customerProfile) {
            await supabase.auth.signOut();
            throw new Error("We couldn't verify your customer account status. Please try again.");
        }

        if (customerProfile.phone_verified !== true) {
            await supabase.auth.signOut();
            showMessage("Please complete phone verification before logging in.", true);
            return;
        }

        // Continue a reservation if the customer came from the public availability calendar.
        // Only allow the known local reservation route to prevent open redirects.
        const returnTo = new URLSearchParams(window.location.search).get("returnTo");
        if (returnTo && returnTo.startsWith("../customer_reservation/customer_reservation.html") && !returnTo.includes("://")) {
            window.location.href = returnTo;
        } else {
            window.location.href = "../../modules/customer_dashboard/customer_dashboard.html";
        }

    } catch (error: unknown) {
        console.error("Login failed:", error);

        const errorMessage =
            error instanceof Error
                ? error.message
                : "An unexpected error occurred.";

        showResultModal(errorMessage, "error", "Login failed");

    } finally {
        setLoginLoading(false);
    }
});

// Forgot password
forgotPassword?.addEventListener("click", async (event: MouseEvent) => {
    event.preventDefault();

    const email = emailInput.value.trim().toLowerCase();

    if (!email) {
        showResultModal("Enter your email address first to reset your password.", "warning", "Email required");
        emailInput.focus();
        return;
    }

    forgotPassword.setAttribute("aria-disabled", "true");

    try {
        const recoveryRedirect = new URL(window.location.pathname, window.location.origin).toString();
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: recoveryRedirect
        });

        if (error) {
            throw error;
        }

        showResultModal("Password reset instructions have been requested. Check your inbox and Spam/Junk folder.", "success", "Reset email requested");

    } catch (error: unknown) {
        console.error("Password reset failed:", error);

        const message = error instanceof Error ? error.message : "Unable to request a password reset. Please try again.";
        showResultModal(message, "error", "Password reset failed");

    } finally {
        forgotPassword.removeAttribute("aria-disabled");
    }
});


// FORKFUL: Supabase redirects recovery links back to this login page and emits PASSWORD_RECOVERY.
function openPasswordRecovery(): void {
    if (!passwordRecoveryModal) return;
    passwordRecoveryModal.hidden = false;
    if (passwordRecoveryMessage) passwordRecoveryMessage.textContent = "";
    recoveryPasswordInput?.focus();
}

supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") openPasswordRecovery();
});

[recoveryPasswordInput, recoveryPasswordConfirmInput].forEach((input) => {
    input?.addEventListener("input", () => {
        if (passwordRecoveryMessage) passwordRecoveryMessage.textContent = "";
        updateRecoveryButton();
    });
});
updateRecoveryButton();

passwordRecoveryForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!recoveryPasswordInput || !recoveryPasswordConfirmInput || !saveNewPasswordButton || !passwordRecoveryMessage) return;

    const password = recoveryPasswordInput.value;
    const confirmation = recoveryPasswordConfirmInput.value;
    if (password.length < 8) {
        passwordRecoveryMessage.textContent = "Your new password must contain at least 8 characters.";
        passwordRecoveryMessage.style.color = "#b42318";
        recoveryPasswordInput.focus();
        return;
    }
    if (password !== confirmation) {
        passwordRecoveryMessage.textContent = "The new passwords do not match.";
        passwordRecoveryMessage.style.color = "#b42318";
        recoveryPasswordConfirmInput.focus();
        return;
    }

    setRecoveryLoading(true);
    passwordRecoveryMessage.textContent = "";
    try {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        await supabase.auth.signOut();
        passwordRecoveryModal!.hidden = true;
        window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
        passwordRecoveryForm.reset();
        showResultModal("Your password has been updated. Please log in with your new password.", "success", "Password updated");
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Unable to update your password. Request a new reset link and try again.";
        showResultModal(message, "error", "Password update failed");
    } finally {
        setRecoveryLoading(false);
    }
});
