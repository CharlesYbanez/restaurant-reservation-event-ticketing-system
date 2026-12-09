import { supabase } from "../../../supabase.ts";
import { showResultModal } from "../shared/forkfulUI.ts";
import {
    classifyPhilippineMobilePrefix,
    validatePhilippineMobileNumber
} from "../../../../supabase/functions/_shared/phMobilePrefixes.ts";

// Get the HTML elements
const signupForm = document.querySelector<HTMLFormElement>("#signupForm");
const signupButton = document.querySelector<HTMLButtonElement>("#signupButton");
const emailInput = document.querySelector<HTMLInputElement>("#email");
const confirmEmailInput = document.querySelector<HTMLInputElement>("#confirmEmail");
const confirmEmailError = document.querySelector<HTMLElement>("#confirmEmailError");
const confirmPasswordInput = document.querySelector<HTMLInputElement>("#confirmPassword");
const confirmPasswordError = document.querySelector<HTMLElement>("#confirmPasswordError");
const emailError = document.querySelector<HTMLElement>("#emailError");
const phoneInput = document.querySelector<HTMLInputElement>("#phone");
const phoneError = document.querySelector<HTMLElement>("#phoneError");
const firstNameInput = document.querySelector<HTMLInputElement>("#firstName");
const lastNameInput = document.querySelector<HTMLInputElement>("#lastName");
const firstNameError = document.querySelector<HTMLElement>("#firstNameError");
const lastNameError = document.querySelector<HTMLElement>("#lastNameError");
const otpPanel = document.querySelector<HTMLElement>("#otpPanel");
const otpIntro = document.querySelector<HTMLElement>("#otpIntro");
const otpInput = document.querySelector<HTMLInputElement>("#otpInput");
const verifyOtpButton = document.querySelector<HTMLButtonElement>("#verifyOtpButton");
const resendOtpButton = document.querySelector<HTMLButtonElement>("#resendOtpButton");
const resendCountdown = document.querySelector<HTMLElement>("#resendCountdown");
const changeNumberButton = document.querySelector<HTMLButtonElement>("#changeNumberButton");
const signupButtonText = document.querySelector<HTMLElement>("#signupButtonText");
const signupSpinner = document.querySelector<HTMLElement>("#signupSpinner");
const verifyOtpButtonText = document.querySelector<HTMLElement>("#verifyOtpButtonText");
const verifyOtpSpinner = document.querySelector<HTMLElement>("#verifyOtpSpinner");
const resendOtpButtonText = document.querySelector<HTMLElement>("#resendOtpButtonText");
const resendOtpSpinner = document.querySelector<HTMLElement>("#resendOtpSpinner");
let registrationInProgress = false;
let otpVerifyInProgress = false;
let otpResendInProgress = false;

const NAME_PATTERN = /^[\p{L} '-]+$/u;
const INVALID_NAME_CHARACTERS = /[^\p{L} '-]/gu;
const INVALID_PHONE_MESSAGE = "Enter a valid Philippine mobile number: 11 digits starting with 09.";
const UNSUPPORTED_NETWORK_MESSAGE = "Smart, TNT and Sun numbers are not supported. Please use a Globe, TM, DITO or other supported number.";
const UNKNOWN_PREFIX_MESSAGE = "This mobile prefix is not recognized. Please check your number.";

type RegistrationFunctionResponse = {
    success: boolean;
    error?: string;
    code?: string;
    message?: string;
    requireRegistration?: boolean;
    resendAvailableInSeconds?: number;
    emailConfirmationRequired?: boolean;
};

// Make sure the required elements exist
if (
    !signupForm || !signupButton ||
    !otpPanel || !otpIntro || !otpInput ||
    !verifyOtpButton || !resendOtpButton || !resendCountdown ||
    !changeNumberButton
) {
    throw new Error("Registration form elements were not found.");
}

// Carry the selected reservation choice through sign-up and back to login if email confirmation is required.
const requestedReturnTo = new URLSearchParams(window.location.search).get("returnTo");
const safeReturnTo = requestedReturnTo && requestedReturnTo.startsWith("../customer_reservation/customer_reservation.html") && !requestedReturnTo.includes("://")
    ? requestedReturnTo
    : null;
const loginLink = document.querySelector<HTMLAnchorElement>('a[href*="login.html"]');
if (safeReturnTo && loginLink) {
    const loginUrl = new URL(loginLink.href);
    loginUrl.searchParams.set("returnTo", safeReturnTo);
    loginLink.href = loginUrl.toString();
}

// Get an input's value
function getInputValue(id: string): string {
    const input = document.querySelector<HTMLInputElement>(`#${id}`);

    if (!input) {
        throw new Error(`Input element #${id} was not found.`);
    }

    return input.value.trim();
}

// Display success or error messages
function showEmailError(message: string): void {
    if (emailError) {
        emailError.textContent = message;
        emailError.classList.toggle("d-none", !message);
    }
    if (emailInput) {
        emailInput.classList.toggle("is-invalid", Boolean(message));
        emailInput.setAttribute("aria-invalid", message ? "true" : "false");
    }
}

emailInput?.addEventListener("input", () => showEmailError(""));

function showNameError(input: HTMLInputElement | null, errorElement: HTMLElement | null, message: string): void {
    if (errorElement) {
        errorElement.textContent = message;
        errorElement.classList.toggle("d-none", !message);
    }
    if (input) {
        input.classList.toggle("is-invalid", Boolean(message));
        input.setAttribute("aria-invalid", message ? "true" : "false");
    }
}

function attachNameInputValidation(input: HTMLInputElement | null, errorElement: HTMLElement | null): void {
    if (!input) return;
    input.addEventListener("beforeinput", (event: InputEvent) => {
        if (event.data && INVALID_NAME_CHARACTERS.test(event.data)) {
            event.preventDefault();
            INVALID_NAME_CHARACTERS.lastIndex = 0;
        }
    });
    input.addEventListener("input", () => {
        const cleanValue = input.value.replace(INVALID_NAME_CHARACTERS, "");
        if (cleanValue !== input.value) input.value = cleanValue;
        INVALID_NAME_CHARACTERS.lastIndex = 0;
        showNameError(input, errorElement, "");
    });
}

attachNameInputValidation(firstNameInput, firstNameError);
attachNameInputValidation(lastNameInput, lastNameError);

function phoneValidationMessage(phone: string): string {
    if (!/^09\d{9}$/.test(phone)) return INVALID_PHONE_MESSAGE;
    const result = validatePhilippineMobileNumber(phone);
    if (result.reason === "unsupported_network") return UNSUPPORTED_NETWORK_MESSAGE;
    if (result.reason === "unknown_prefix") return UNKNOWN_PREFIX_MESSAGE;
    return "";
}

phoneInput?.addEventListener("input", () => {
    const digitsOnly = phoneInput.value.replace(/\D/g, "").slice(0, 11);
    if (phoneInput.value !== digitsOnly) phoneInput.value = digitsOnly;

    const phone = phoneInput.value.trim();
    if (phone.length === 11) {
        showPhoneError(phoneValidationMessage(phone));
    } else if (phone.length >= 4) {
        const prefixResult = classifyPhilippineMobilePrefix(phone.slice(0, 4));
        showPhoneError(prefixResult.reason === "unsupported_network" ? UNSUPPORTED_NETWORK_MESSAGE : "");
    } else {
        showPhoneError("");
    }
});

phoneInput?.addEventListener("blur", () => {
    const phone = phoneInput.value.trim();
    showPhoneError(phone ? phoneValidationMessage(phone) : "");
});

["termsCheck", "privacyCheck"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", updateAgreementButton);
});
updateAgreementButton();

document.getElementById("termsLink")?.addEventListener("click", (event) => {
    event.preventDefault();
    openLegalModal("termsModal");
});
document.getElementById("privacyLink")?.addEventListener("click", (event) => {
    event.preventDefault();
    openLegalModal("privacyModal");
});
document.querySelectorAll<HTMLElement>("[data-close-legal-modal]").forEach((button) => {
    button.addEventListener("click", () => {
        const modal = button.closest<HTMLElement>(".forkful-modal-overlay");
        if (modal) closeLegalModal(modal);
    });
});
document.querySelectorAll<HTMLElement>(".forkful-modal-overlay").forEach((modal) => {
    modal.addEventListener("click", (event) => {
        if (event.target === modal) closeLegalModal(modal);
    });
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        document.querySelectorAll<HTMLElement>(".forkful-modal-overlay:not([hidden])").forEach(closeLegalModal);
    }
});

function showMessage(message: string, isError = false): void {
    showResultModal(message, isError ? "error" : "info");
}

function showPhoneError(message: string): void {
    if (phoneError) {
        phoneError.textContent = message;
        phoneError.classList.toggle("d-none", !message);
    }
    if (phoneInput) {
        phoneInput.classList.toggle("is-invalid", Boolean(message));
        phoneInput.setAttribute("aria-invalid", message ? "true" : "false");
    }
}

function showOtpMessage(message: string): void {
    showResultModal(message, "warning", "OTP required");
}

function updateAgreementButton(): void {
    if (!signupForm || !signupButton) return;
    const email = emailInput?.value.trim().toLowerCase() ?? "";
    const confirmEmail = confirmEmailInput?.value.trim().toLowerCase() ?? "";
    const password = document.querySelector<HTMLInputElement>("#password")?.value ?? "";
    const confirmPassword = confirmPasswordInput?.value ?? "";
    const firstName = firstNameInput?.value.trim() ?? "";
    const lastName = lastNameInput?.value.trim() ?? "";
    const phone = phoneInput?.value.trim() ?? "";
    const agreementsAccepted = Boolean(
        document.querySelector<HTMLInputElement>("#termsCheck")?.checked &&
        document.querySelector<HTMLInputElement>("#privacyCheck")?.checked
    );
    const emailMismatch = Boolean(confirmEmail && email && email !== confirmEmail);
    const passwordMismatch = Boolean(confirmPassword && password && password !== confirmPassword);
    if (confirmEmailError) {
        confirmEmailError.textContent = emailMismatch ? "Email addresses do not match." : "";
        confirmEmailError.classList.toggle("d-none", !emailMismatch);
    }
    confirmEmailInput?.classList.toggle("is-invalid", emailMismatch);
    if (confirmPasswordError) {
        confirmPasswordError.textContent = passwordMismatch ? "Passwords do not match." : "";
        confirmPasswordError.classList.toggle("d-none", !passwordMismatch);
    }
    confirmPasswordInput?.classList.toggle("is-invalid", passwordMismatch);
    const valid = signupForm.checkValidity()
        && agreementsAccepted
        && email === confirmEmail
        && password.length >= 8
        && password === confirmPassword
        && NAME_PATTERN.test(firstName)
        && NAME_PATTERN.test(lastName)
        && !phoneValidationMessage(phone);
    signupButton.disabled = registrationInProgress || !valid;
    signupButton.classList.toggle("agreements-accepted", agreementsAccepted && valid);
}

signupForm.querySelectorAll<HTMLInputElement>("input").forEach((input) => {
    input.addEventListener("input", updateAgreementButton);
    input.addEventListener("change", updateAgreementButton);
});

function openLegalModal(id: string): void {
    const modal = document.getElementById(id);
    if (modal) {
        modal.hidden = false;
        modal.querySelector<HTMLButtonElement>(".forkful-modal-close")?.focus();
    }
}

function closeLegalModal(modal: HTMLElement): void {
    modal.hidden = true;
}

let resendTimer: number | null = null;
let resendAvailableAt = 0;

function updateResendCountdown(): void {
    const remaining = Math.max(0, Math.ceil((resendAvailableAt - Date.now()) / 1000));
    if (otpResendInProgress) {
        resendOtpButton!.disabled = true;
        resendCountdown!.textContent = "Sending a new verification code…";
    } else if (remaining > 0) {
        resendOtpButton!.disabled = true;
        resendCountdown!.textContent = `You can request a new code in ${remaining} second${remaining === 1 ? "" : "s"}.`;
    } else {
        resendOtpButton!.disabled = false;
        resendCountdown!.textContent = "Didn't receive the code? You can resend it now.";
        if (resendTimer !== null) {
            window.clearInterval(resendTimer);
            resendTimer = null;
        }
    }
}

function startResendCountdown(seconds: number): void {
    if (resendTimer !== null) window.clearInterval(resendTimer);
    resendAvailableAt = Date.now() + Math.max(0, seconds) * 1000;
    updateResendCountdown();
    if (seconds > 0) resendTimer = window.setInterval(updateResendCountdown, 1000);
}

function showRegistrationForm(message?: string): void {
    if (resendTimer !== null) {
        window.clearInterval(resendTimer);
        resendTimer = null;
    }
    otpPanel!.hidden = true;
    signupForm!.hidden = false;
    otpInput!.value = "";
    if (message) showMessage(message, true);
    phoneInput?.focus();
}

async function callRegistrationFunction(body: Record<string, unknown>): Promise<RegistrationFunctionResponse> {
    const { data, error } = await supabase.functions.invoke<RegistrationFunctionResponse>(
        "customer-registration",
        { body }
    );

    if (error || !data) {
        throw new Error("We couldn't connect to the registration service. Please try again in a moment.");
    }

    return data;
}

// Validate the form
function validateForm(): boolean {
    const email = getInputValue("email").toLowerCase();
    const confirmEmail = getInputValue("confirmEmail").toLowerCase();

    // Do not trim passwords because spaces can be part of a password
    const password = document.querySelector<HTMLInputElement>("#password")!.value;
    const confirmPassword = document.querySelector<HTMLInputElement>("#confirmPassword")!.value;

    const termsCheck = document.querySelector<HTMLInputElement>("#termsCheck")!;
    const privacyCheck = document.querySelector<HTMLInputElement>("#privacyCheck")!;
    const phone = getInputValue("phone");
    const firstName = getInputValue("firstName");
    const lastName = getInputValue("lastName");

    const firstNameInvalid = !firstName || !NAME_PATTERN.test(firstName);
    const lastNameInvalid = !lastName || !NAME_PATTERN.test(lastName);
    showNameError(firstNameInput, firstNameError, firstNameInvalid
        ? "Use letters only; spaces, hyphens, and apostrophes are allowed."
        : "");
    showNameError(lastNameInput, lastNameError, lastNameInvalid
        ? "Use letters only; spaces, hyphens, and apostrophes are allowed."
        : "");
    if (firstNameInvalid || lastNameInvalid) {
        (firstNameInvalid ? firstNameInput : lastNameInput)?.focus();
        return false;
    }

    const phoneErrorMessage = phoneValidationMessage(phone);
    if (phoneErrorMessage) {
        showPhoneError(phoneErrorMessage);
        phoneInput?.focus();
        return false;
    }
    showPhoneError("");

    if (email !== confirmEmail) {
        updateAgreementButton();
        confirmEmailInput?.focus();
        return false;
    }

    if (password.length < 8) {
        showResultModal("Your password must contain at least 8 characters.", "warning", "Password too short");
        document.querySelector<HTMLInputElement>("#password")?.focus();
        return false;
    }

    if (password !== confirmPassword) {
        updateAgreementButton();
        confirmPasswordInput?.focus();
        return false;
    }

    if (!termsCheck.checked) {
        showResultModal("Please accept the Terms and Conditions before creating your account.", "warning", "Agreement required");
        termsCheck.focus();
        return false;
    }

    if (!privacyCheck.checked) {
        showResultModal("Please agree to the Privacy Policy before creating your account.", "warning", "Agreement required");
        privacyCheck.focus();
        return false;
    }

    return true;
}

// Step 1: save pending details and request the iProg OTP. No Supabase Auth user is created here.
async function registerCustomer(): Promise<void> {
    if (registrationInProgress || !validateForm()) return;

    registrationInProgress = true;
    signupButton!.disabled = true;
    signupButton!.setAttribute("aria-busy", "true");
    if (signupButtonText) signupButtonText.textContent = "Sending OTP…";
    signupSpinner?.classList.remove("d-none");
    updateAgreementButton();
    showEmailError("");

    try {
        const result = await callRegistrationFunction({
            action: "start",
            first_name: getInputValue("firstName"),
            last_name: getInputValue("lastName"),
            email: getInputValue("email").toLowerCase(),
            phone: getInputValue("phone"),
        });

        if (!result.success) {
            if (result.code === "EMAIL_EXISTS") {
                showEmailError(result.error ?? "This email is already registered.");
                emailInput?.focus();
            } else if (result.code === "PHONE_EXISTS") {
                showPhoneError(result.error ?? "This phone number is already associated with a verified account.");
                phoneInput?.focus();
            } else {
                showMessage(result.error ?? "We couldn't send an OTP. Please try again.", true);
                if (result.resendAvailableInSeconds) {
                    startResendCountdown(result.resendAvailableInSeconds);
                }
            }
            return;
        }

        otpIntro!.textContent = `Enter the verification code sent to ${getInputValue("phone")}.`;
        otpInput!.value = "";
        signupForm!.hidden = true;
        otpPanel!.hidden = false;
        startResendCountdown(result.resendAvailableInSeconds ?? 60);
        otpInput!.focus();
        showResultModal("Your OTP request was accepted. Check your SMS messages; delivery is not guaranteed.", "info", "OTP requested");
    } catch (error: unknown) {
        const message = error instanceof Error
            ? error.message
            : "We couldn't start registration. Please try again.";
        showResultModal(message, "error", "Registration could not start");
    } finally {
        registrationInProgress = false;
        signupButton!.setAttribute("aria-busy", "false");
        if (signupButtonText) signupButtonText.textContent = "Create Account";
        signupSpinner?.classList.add("d-none");
        updateAgreementButton();
    }
}

// Step 3: verify the OTP on the server, then authenticate the newly created account.
async function verifyCustomerOtp(): Promise<void> {
    const otp = otpInput!.value.replace(/\D/g, "").slice(0, 8);
    otpInput!.value = otp;
    if (!/^\d{4,8}$/.test(otp)) {
        showOtpMessage("Enter the verification code sent to your phone.");
        otpInput!.focus();
        return;
    }

    if (otpVerifyInProgress) return;
    const password = document.querySelector<HTMLInputElement>("#password")!.value;
    otpVerifyInProgress = true;
    verifyOtpButton!.disabled = true;
    verifyOtpButton!.setAttribute("aria-busy", "true");
    if (verifyOtpButtonText) verifyOtpButtonText.textContent = "Verifying…";
    verifyOtpSpinner?.classList.remove("d-none");

    try {
        const result = await callRegistrationFunction({
            action: "verify",
            email: getInputValue("email").toLowerCase(),
            otp,
            password,
        });

        if (!result.success) {
            if (result.requireRegistration) {
                showRegistrationForm(result.error ?? "Please submit the registration form again to request a new OTP.");
                return;
            }
            showResultModal(result.error ?? "We couldn't verify your OTP. Please try again.", "error", "OTP verification failed");
            if (result.resendAvailableInSeconds) {
                startResendCountdown(result.resendAvailableInSeconds);
            }
            return;
        }

        if (resendTimer !== null) {
            window.clearInterval(resendTimer);
            resendTimer = null;
        }

        if (result.emailConfirmationRequired) {
            signupForm!.reset();
            const loginDestination = safeReturnTo
                ? `../../modules/login/login.html?returnTo=${encodeURIComponent(safeReturnTo)}&registration=check-email`
                : "../../modules/login/login.html?registration=check-email";
            window.location.assign(loginDestination);
            return;
        }

        // Sign in immediately when Supabase email confirmation is disabled.
        const { error: loginError } = await supabase.auth.signInWithPassword({
            email: getInputValue("email").toLowerCase(),
            password,
        });

        signupForm!.reset();
        if (loginError) {
            // The destination login page confirms the successful registration. Do not interrupt the redirect with a modal.
            const loginDestination = safeReturnTo
                ? `../../modules/login/login.html?returnTo=${encodeURIComponent(safeReturnTo)}`
                : "../../modules/login/login.html";
            window.location.assign(loginDestination);
            return;
        }

        // Successful registration continues directly to the requested page.
        if (safeReturnTo) {
            window.location.assign(safeReturnTo);
        } else {
            window.location.assign("../../modules/customer_dashboard/customer_dashboard.html");
        }
    } catch (error: unknown) {
        const message = error instanceof Error
            ? error.message
            : "We couldn't verify your OTP. Please try again.";
        showResultModal(message, "error", "OTP verification failed");
    } finally {
        otpVerifyInProgress = false;
        verifyOtpButton!.setAttribute("aria-busy", "false");
        if (verifyOtpButtonText) verifyOtpButtonText.textContent = "Verify OTP";
        verifyOtpSpinner?.classList.add("d-none");
        updateOtpVerifyButton();
    }
}

async function resendCustomerOtp(): Promise<void> {
    if (otpResendInProgress) return;
    otpResendInProgress = true;
    resendOtpButton!.disabled = true;
    resendOtpButton!.setAttribute("aria-busy", "true");
    if (resendOtpButtonText) resendOtpButtonText.textContent = "Sending…";
    resendOtpSpinner?.classList.remove("d-none");

    try {
        const result = await callRegistrationFunction({
            action: "resend",
            email: getInputValue("email").toLowerCase(),
        });

        if (!result.success) {
            if (result.requireRegistration) {
                showRegistrationForm(result.error ?? "Please submit the registration form again to request a new OTP.");
                return;
            }
            showResultModal(result.error ?? "We couldn't resend the OTP. Please try again.", "error", "OTP could not be resent");
            if (result.resendAvailableInSeconds) {
                startResendCountdown(result.resendAvailableInSeconds);
            }
            return;
        }

        showResultModal("A new OTP request was accepted. Check your SMS messages; delivery is not guaranteed.", "info", "New OTP requested");
        startResendCountdown(result.resendAvailableInSeconds ?? 60);
    } catch (error: unknown) {
        const message = error instanceof Error
            ? error.message
            : "We couldn't resend the OTP. Please try again.";
        showResultModal(message, "error", "OTP could not be resent");
        startResendCountdown(60);
    } finally {
        otpResendInProgress = false;
        resendOtpButton!.setAttribute("aria-busy", "false");
        if (resendOtpButtonText) resendOtpButtonText.textContent = "Resend OTP";
        resendOtpSpinner?.classList.add("d-none");
        updateResendCountdown();
    }
}

function updateOtpVerifyButton(): void {
    if (!verifyOtpButton || !otpInput) return;
    verifyOtpButton.disabled = otpVerifyInProgress || !/^\d{4,8}$/.test(otpInput.value.replace(/\D/g, ""));
}

// Handle form submission
signupForm.addEventListener("submit", async (event: SubmitEvent) => {
    event.preventDefault();
    await registerCustomer();
});

updateOtpVerifyButton();
verifyOtpButton.addEventListener("click", verifyCustomerOtp);
resendOtpButton.addEventListener("click", resendCustomerOtp);
otpInput.addEventListener("input", () => {
    const digitsOnly = otpInput!.value.replace(/\D/g, "").slice(0, 8);
    if (otpInput!.value !== digitsOnly) otpInput!.value = digitsOnly;
    updateOtpVerifyButton();
});
otpInput.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Enter") {
        event.preventDefault();
        void verifyCustomerOtp();
    }
});
changeNumberButton.addEventListener("click", () => {
    showRegistrationForm("Update your phone number, then create the registration again to receive a new OTP.");
});
