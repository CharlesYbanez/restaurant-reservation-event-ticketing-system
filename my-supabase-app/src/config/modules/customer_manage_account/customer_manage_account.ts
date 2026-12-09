import { setLoadedText } from "../shared/skeleton.ts";
import { showResultModal, setButtonLoading } from "../shared/forkfulUI.ts";

import {
  requireSession,
  getCurrentCustomer,
  updateCustomerProfile,
  changePassword,
  logout,
  customerPhoneAction,
} from "../../../services/customerService";
import { validatePhilippineMobileNumber } from "../../../../supabase/functions/_shared/phMobilePrefixes.ts";

const el = <T extends HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;

const form = el<HTMLFormElement>("accountForm");

function notice(message: string, bad = false): void {
  const node = el<HTMLElement>("accountNotice");
  if (node) node.textContent = "";
  showResultModal(message, bad ? "error" : "success", bad ? "Account update" : "Success");
}

function setupLogout(): void {
  const overlay = el<HTMLElement>("modal-overlay");
  const modal = el<HTMLElement>("modal-confirm-logout");
  const openButton = el<HTMLButtonElement>("open-logout-modal-btn");
  const cancelButton = el<HTMLButtonElement>("logout-no-btn");
  const confirmButton = el<HTMLButtonElement>("logout-yes-btn");

  if (!overlay || !modal || !openButton || !cancelButton || !confirmButton) {
    console.error("Logout setup failed: one or more modal elements are missing.");
    return;
  }

  const closeModal = (): void => {
    overlay.classList.add("hidden");
    modal.classList.add("hidden");
    openButton.focus();
  };

  // Open confirmation modal.
  openButton.addEventListener("click", () => {
    overlay.classList.remove("hidden");
    modal.classList.remove("hidden");
  });

  // Cancel logout.
  cancelButton.addEventListener("click", closeModal);

  // Close if the user clicks the overlay outside the modal.
  overlay.addEventListener("click", (event: MouseEvent) => {
    if (event.target === overlay) {
      closeModal();
    }
  });

  // Close modal with Escape.
  document.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) {
      closeModal();
    }
  });

  // Confirm logout.
  confirmButton.addEventListener("click", async () => {
    setButtonLoading(confirmButton, true, "Signing out…");
    cancelButton.disabled = true;

    try {
      const result = await logout();

      // customerService.logout() redirects to the login page on success.
      if (result.error) {
        notice(
          typeof result.error === "string"
            ? result.error
            : "Unable to log out. Please try again.",
          true
        );
        closeModal();
      }
    } catch (error) {
      console.error("Logout failed:", error);

      notice(
        error instanceof Error
          ? error.message
          : "Unable to log out. Please try again.",
        true
      );

      closeModal();
    } finally {
      setButtonLoading(confirmButton, false);
      cancelButton.disabled = false;
    }
  });
}

let phoneOtpCountdownTimer: number | null = null;
let pendingPhoneForOtp = "";

function showAccountMessage(title: string, message: string): void {
  showResultModal(message, "error", title);
}

function setPhoneOtpNotice(message: string, bad = false): void {
  const node = el<HTMLElement>("phone-otp-notice");
  if (!node) return;
  node.textContent = message;
  node.style.color = bad ? "#b42318" : "#18794e";
}

function stopPhoneOtpCountdown(): void {
  if (phoneOtpCountdownTimer !== null) {
    window.clearInterval(phoneOtpCountdownTimer);
    phoneOtpCountdownTimer = null;
  }
}

function startPhoneOtpCountdown(seconds: number): void {
  stopPhoneOtpCountdown();
  const resendButton = el<HTMLButtonElement>("phone-otp-resend");
  const countdown = el<HTMLElement>("phone-otp-countdown");
  if (!resendButton || !countdown) return;
  let remaining = Math.max(0, Math.floor(seconds));
  const render = () => {
    resendButton.disabled = remaining > 0;
    countdown.textContent = remaining > 0
      ? `You can request another code in ${remaining} second(s).`
      : "Didn't receive the code? You can resend it now.";
  };
  render();
  if (remaining === 0) return;
  phoneOtpCountdownTimer = window.setInterval(() => {
    remaining = Math.max(0, remaining - 1);
    render();
    if (remaining === 0) stopPhoneOtpCountdown();
  }, 1000);
}

function openPhoneOtpModal(phone: string, seconds = 60): void {
  pendingPhoneForOtp = phone;
  const overlay = el<HTMLElement>("phone-otp-overlay");
  const target = el<HTMLElement>("phone-otp-target");
  const input = el<HTMLInputElement>("phone-otp-input");
  if (!overlay || !target || !input) {
    notice("The phone verification window could not be opened. Please reload and try again.", true);
    return;
  }
  target.textContent = `Enter the verification code sent to ${phone}.`;
  input.value = "";
  setPhoneOtpNotice("The SMS may take a short time to arrive. You can resend after the countdown.");
  overlay.classList.remove("hidden");
  startPhoneOtpCountdown(seconds);
  input.focus();
}

function closePhoneOtpModal(): void {
  stopPhoneOtpCountdown();
  el<HTMLElement>("phone-otp-overlay")?.classList.add("hidden");
  pendingPhoneForOtp = "";
}

async function init(): Promise<void> {
  // Attach logout handlers before loading profile data.
  setupLogout();

  const session = await requireSession();
  if (!session.data) return;

  const result = await getCurrentCustomer();

  if (result.error || !result.data) {
    setLoadedText(el<HTMLElement>("profile-display-name"), "Profile unavailable");
    setLoadedText(el<HTMLElement>("profile-display-id"), "");
    notice(
      result.error
        ? typeof result.error === "string"
          ? result.error
          : "Could not load your profile."
        : "Could not load your profile.",
      true
    );
    return;
  }

  const customer = result.data;
  const heading = el<HTMLElement>("profile-display-name");

  const fullName =
    `${customer.first_name ?? ""} ${customer.last_name ?? ""}`.trim();

  setLoadedText(heading, fullName || "Your Account");

  // Populate the profile ID area with the logged-in customer's email.
  const profileId = el<HTMLElement>("profile-display-id");
  setLoadedText(profileId, customer.email ?? "Customer Account");

  // These fields are placeholders only; the database does not store
  // a username or a readable password. Remove them instead of showing
  // misleading hardcoded credentials.
  el("usernameInput")?.closest(".input-group")?.remove();
  el("passwordInput")?.closest(".input-group")?.remove();

  // Create profile fields using the existing form and CSS classes.
  const fields = document.createElement("div");

  fields.innerHTML = `
    <div class="input-group">
      <label for="firstNameInput">First name</label>
      <div class="input-wrapper">
        <input
          type="text"
          id="firstNameInput"
          class="form-control"
          autocomplete="given-name"
          required
          aria-describedby="firstNameError"
        >
      </div>
      <small class="field-error" id="firstNameError" role="alert" hidden></small>
    </div>

    <div class="input-group">
      <label for="lastNameInput">Last name</label>
      <div class="input-wrapper">
        <input
          type="text"
          id="lastNameInput"
          class="form-control"
          autocomplete="family-name"
          required
          aria-describedby="lastNameError"
        >
      </div>
      <small class="field-error" id="lastNameError" role="alert" hidden></small>
    </div>

    <div class="input-group">
      <label for="emailReadOnly">Email</label>
      <div class="input-wrapper">
        <input
          type="email"
          id="emailReadOnly"
          class="form-control"
          autocomplete="email"
          disabled
        >
      </div>
    </div>

    <div class="input-group">
      <label for="phoneInput">Phone</label>
      <div class="input-wrapper">
        <input
          type="tel"
          id="phoneInput"
          class="form-control"
          autocomplete="tel"
          inputmode="numeric"
          maxlength="11"
          required
          aria-describedby="phoneError"
        >
      </div>
      <small class="field-error" id="phoneError" role="alert" hidden></small>
      <small class="phone-network-note" id="phoneNetworkNotice">Only Globe, TM, DITO and other supported SIM networks are accepted. Smart, TNT and Sun are not supported.</small>
    </div>

    <hr>

    <div class="input-group">
      <label for="newPasswordInput">New password</label>
      <div class="input-wrapper">
        <input
          type="password"
          id="newPasswordInput"
          class="form-control"
          autocomplete="new-password"
          minlength="8"
          placeholder="Leave blank to keep current password"
        >
      </div>
    </div>
  `;

  form?.prepend(fields);

  const firstNameInput = el<HTMLInputElement>("firstNameInput");
  const lastNameInput = el<HTMLInputElement>("lastNameInput");
  const emailInput = el<HTMLInputElement>("emailReadOnly");
  const phoneInput = el<HTMLInputElement>("phoneInput");
  const passwordInput = el<HTMLInputElement>("newPasswordInput");

  if (
    !form ||
    !firstNameInput ||
    !lastNameInput ||
    !emailInput ||
    !phoneInput ||
    !passwordInput
  ) {
    notice("Unable to initialize the profile form.", true);
    return;
  }

  firstNameInput.value = customer.first_name ?? "";
  lastNameInput.value = customer.last_name ?? "";
  emailInput.value = customer.email ?? "";
  phoneInput.value = customer.phone ?? "";
  phoneInput.maxLength = 11;
  phoneInput.required = true;

  const firstNameError = el<HTMLElement>("firstNameError");
  const lastNameError = el<HTMLElement>("lastNameError");
  const phoneError = el<HTMLElement>("phoneError");
  const validName = (value: string) => /^[\p{L}]+(?:[ '\-][\p{L}]+)*$/u.test(value.trim());
  const showFieldError = (node: HTMLElement | null, message: string) => {
    if (!node) return;
    node.textContent = message;
    node.hidden = !message;
  };

  const sanitizeName = (input: HTMLInputElement, errorNode: HTMLElement | null, label: string) => {
    input.value = input.value.replace(/[^\p{L}\s'\-]/gu, "");
    showFieldError(errorNode, !input.value.trim() || validName(input.value) ? "" : `Enter a valid ${label.toLowerCase()}.`);
  };
  firstNameInput.addEventListener("input", () => sanitizeName(firstNameInput, firstNameError, "first name"));
  lastNameInput.addEventListener("input", () => sanitizeName(lastNameInput, lastNameError, "last name"));
  const phoneValidationMessage = (phone: string): string => {
    if (!phone) return "";
    const result = validatePhilippineMobileNumber(phone);
    if (result.valid) return "";
    if (result.reason === "unsupported_network") {
      return "Smart, TNT and Sun numbers are not supported. Please use a Globe, TM, DITO or other supported number.";
    }
    if (result.reason === "unknown_prefix") {
      return "This mobile prefix is not recognized. Please check your number.";
    }
    return "Enter an 11-digit Philippine mobile number starting with 09.";
  };

  let phoneCheckInProgress = false;
  phoneInput.addEventListener("input", () => {
    phoneInput.value = phoneInput.value.replace(/\D/g, "").slice(0, 11);
    showFieldError(phoneError, phoneValidationMessage(phoneInput.value));
  });

  // Server-side duplicate check when the customer leaves the phone field.
  phoneInput.addEventListener("blur", async () => {
    const phone = phoneInput.value.trim();
    if (!phone || phone === customer.phone || phoneValidationMessage(phone)) return;
    if (phoneCheckInProgress) return;
    phoneCheckInProgress = true;
    try {
      const check = await customerPhoneAction("phone_check", { phone });
      if (check.error) {
        showFieldError(phoneError, "We couldn't check this phone number right now. Please try again.");
        return;
      }
      if (check.data?.success === false) {
        const message = check.data.error || "This phone number cannot be used.";
        showFieldError(phoneError, message);
        if (check.data.code === "PHONE_EXISTS") {
          showAccountMessage("Phone number already in use", message);
        }
      } else {
        showFieldError(phoneError, "");
      }
    } finally {
      phoneCheckInProgress = false;
    }
  });

  const editButton = el<HTMLButtonElement>("editBtn");

  const refreshAccountSaveState = (): void => {
    if (!editButton || editButton.dataset.forkfulLoading === "true") return;
    const namesValid = validName(firstNameInput.value) && validName(lastNameInput.value);
    const phoneValid = !phoneValidationMessage(phoneInput.value);
    const passwordValid = !passwordInput.value || passwordInput.value.length >= 8;
    editButton.disabled = !(namesValid && phoneValid && passwordValid);
  };
  [firstNameInput, lastNameInput, phoneInput, passwordInput].forEach(input => {
    input.addEventListener("input", refreshAccountSaveState);
    input.addEventListener("change", refreshAccountSaveState);
  });
  refreshAccountSaveState();

  if (editButton) {
    editButton.type = "button";
    editButton.innerHTML =
      '<i class="fa-solid fa-floppy-disk"></i>' +
      '<span id="editBtnText">Save Changes</span>';

    editButton.addEventListener("click", async () => {
      const firstName = firstNameInput.value.trim();
      const lastName = lastNameInput.value.trim();
      const phone = phoneInput.value.trim();
      const phoneChanged = phone !== (customer.phone ?? "");
      const newPassword = passwordInput.value;
      let valid = true;

      if (!validName(firstName)) {
        showFieldError(firstNameError, "First name may contain letters, spaces, hyphens, and apostrophes only.");
        valid = false;
      } else showFieldError(firstNameError, "");

      if (!validName(lastName)) {
        showFieldError(lastNameError, "Last name may contain letters, spaces, hyphens, and apostrophes only.");
        valid = false;
      } else showFieldError(lastNameError, "");

      const phoneErrorMessage = phoneValidationMessage(phone);
      if (phoneErrorMessage) {
        showFieldError(phoneError, phoneErrorMessage);
        valid = false;
      } else showFieldError(phoneError, "");

      if (!valid) {
        (firstNameError && !firstNameError.hidden ? firstNameInput : lastNameError && !lastNameError.hidden ? lastNameInput : phoneInput).focus();
        return;
      }

      if (newPassword && newPassword.length < 8) {
        notice("Your new password must contain at least 8 characters.", true);
        return;
      }

      setButtonLoading(editButton, true, "Saving changes…");

      try {
        // Duplicate ownership is checked by the server before changing profile data.
        if (phoneChanged) {
          const check = await customerPhoneAction("phone_check", { phone });
          if (check.error) {
            notice("We couldn't check this phone number right now. Please try again.", true);
            return;
          }
          if (check.data?.success === false) {
            const message = check.data.error || "This phone number cannot be used.";
            showFieldError(phoneError, message);
            if (check.data.code === "PHONE_EXISTS") {
              showAccountMessage("Phone number already in use", message);
            } else {
              notice(message, true);
            }
            return;
          }
        }

        // Save names only. The phone column is intentionally not writable from the browser.
        const save = await updateCustomerProfile({
          first_name: firstName,
          last_name: lastName,
        });

        if (save.error || !save.data) {
          notice(
            typeof save.error === "string"
              ? save.error
              : "Could not save your profile.",
            true
          );
          return;
        }

        // Update the password only when the user entered a new one.
        if (newPassword) {
          const changed = await changePassword(newPassword);
          if (changed.error) {
            notice(
              typeof changed.error === "string"
                ? changed.error
                : "Profile saved, but the password could not be changed.",
              true
            );
            return;
          }
          passwordInput.value = "";
        }

        const savedName =
          `${save.data.first_name ?? ""} ${save.data.last_name ?? ""}`.trim();
        if (heading) heading.textContent = savedName || "Your Account";
        if (profileId) profileId.textContent = save.data.email ?? customer.email ?? "Customer Account";

        if (phoneChanged) {
          const started = await customerPhoneAction("phone_change_start", { phone });
          if (started.error) {
            notice("Your other account details were saved, but phone verification could not start. Your current number is unchanged.", true);
            return;
          }
          if (started.data?.success === false) {
            const message = started.data.error || "We couldn't send a verification code. Your current number is unchanged.";
            if (started.data.code === "PHONE_EXISTS") {
              showAccountMessage("Phone number already in use", message);
            } else {
              notice(message, true);
            }
            return;
          }
          notice("Your other account details were saved. Verify your new phone number to finish changing it.");
          openPhoneOtpModal(phone, started.data?.resendAvailableInSeconds ?? 60);
        } else {
          notice("Account details saved successfully.");
        }
      } catch (error) {
        console.error("Profile update failed:", error);
        notice("An unexpected error occurred while saving your profile.", true);
      } finally {
        setButtonLoading(editButton, false);
        refreshAccountSaveState();
      }
    });
  }

  // OTP modal actions are connected to the same authenticated Edge Function as registration.
  el<HTMLButtonElement>("account-message-ok")?.addEventListener("click", () => {
    el<HTMLElement>("account-message-overlay")?.classList.add("hidden");
  });
  el<HTMLElement>("account-message-overlay")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) {
      el<HTMLElement>("account-message-overlay")?.classList.add("hidden");
    }
  });

  const otpInput = el<HTMLInputElement>("phone-otp-input");
  const otpVerifyButton = el<HTMLButtonElement>("phone-otp-verify");
  const refreshOtpVerifyState = (): void => {
    if (!otpVerifyButton || otpVerifyButton.dataset.forkfulLoading === "true") return;
    otpVerifyButton.disabled = !/^\d{4,8}$/.test(otpInput?.value.trim() ?? "");
  };
  otpInput?.addEventListener("input", refreshOtpVerifyState);
  refreshOtpVerifyState();

  otpVerifyButton?.addEventListener("click", async () => {
    const input = otpInput;
    const button = otpVerifyButton;
    const otp = input?.value.trim() ?? "";
    if (!/^\d{4,8}$/.test(otp)) {
      setPhoneOtpNotice("Enter the verification code sent to your new phone number.", true);
      input?.focus();
      return;
    }
    if (button) setButtonLoading(button, true, "Verifying…");
    try {
      const verified = await customerPhoneAction("phone_change_verify", { otp });
      if (verified.error) {
        setPhoneOtpNotice("We couldn't verify the code right now. Please try again.", true);
        return;
      }
      if (verified.data?.success === false) {
        setPhoneOtpNotice(verified.data.error || "The verification code could not be confirmed.", true);
        return;
      }
      customer.phone = verified.data?.phone || pendingPhoneForOtp;
      phoneInput.value = customer.phone;
      showFieldError(phoneError, "");
      closePhoneOtpModal();
      notice("Your new phone number has been verified and saved successfully.");
    } catch {
      setPhoneOtpNotice("We couldn't verify the code right now. Please try again.", true);
    } finally {
      if (button) setButtonLoading(button, false);
      refreshOtpVerifyState();
    }
  });

  el<HTMLButtonElement>("phone-otp-resend")?.addEventListener("click", async () => {
    const button = el<HTMLButtonElement>("phone-otp-resend");
    if (button) button.disabled = true;
    try {
      const resent = await customerPhoneAction("phone_change_resend");
      if (resent.error) {
        setPhoneOtpNotice("We couldn't request another code. Please try again.", true);
        startPhoneOtpCountdown(10);
        return;
      }
      if (resent.data?.success === false) {
        setPhoneOtpNotice(resent.data.error || "We couldn't resend the code.", true);
        startPhoneOtpCountdown(resent.data.resendAvailableInSeconds ?? 10);
        return;
      }
      setPhoneOtpNotice(resent.data?.message || "A new OTP request was accepted. SMS delivery is not guaranteed.");
      startPhoneOtpCountdown(resent.data?.resendAvailableInSeconds ?? 60);
    } finally {
      // startPhoneOtpCountdown controls the disabled state from the countdown.
    }
  });

  el<HTMLButtonElement>("phone-otp-change")?.addEventListener("click", async () => {
    const button = el<HTMLButtonElement>("phone-otp-change");
    if (button) setButtonLoading(button, true, "Cancelling…");
    try {
      const cancelled = await customerPhoneAction("phone_change_cancel");
      if (cancelled.error || cancelled.data?.success === false) {
        setPhoneOtpNotice(cancelled.error || cancelled.data?.error || "We couldn't cancel this verification request. Please try again.", true);
        return;
      }
      closePhoneOtpModal();
      notice("Phone verification cancelled. Your current phone number has not changed.");
      phoneInput.focus();
    } finally {
      if (button) setButtonLoading(button, false);
    }
  });

  // Notification preferences are not connected to database fields yet.
  document
    .querySelectorAll<HTMLInputElement>(
      ".notification-list input[type='checkbox']"
    )
    .forEach((input) => {
      input.disabled = true;
    });

  const notificationList = document.querySelector(".notification-list");

  if (notificationList && !el("notificationNotice")) {
    const message = document.createElement("p");
    message.id = "notificationNotice";
    message.textContent =
      "Notification preferences are not saved yet.";
    notificationList.append(message);
  }
}

void init();
