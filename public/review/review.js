import { createClient } from "https://esm.sh/@supabase/supabase-js@2.118.0?bundle";

// Public project settings copied from this Forkful project's .env.local.
// This is the Supabase publishable key; database permissions are enforced by RLS.
const SUPABASE_URL = "https://zzuxvpfsvskjnmotwmea.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_ZhNNA7Hkm3aHzGLJlY_Mig_9gk0v5SO";
const MAX_COMMENT_LENGTH = 1000;

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

const form = document.querySelector("#reviewForm");
const nameInput = document.querySelector("#reviewerName");
const commentInput = document.querySelector("#reviewComment");
const submitButton = document.querySelector("#submitReviewButton");
const statusMessage = document.querySelector("#reviewStatus");
const thankYou = document.querySelector("#reviewThankYou");
const commentCount = document.querySelector("#commentCount");
const honeypot = form?.querySelector('input[name="website"]');

function showStatus(message, isError = false) {
  if (!statusMessage) return;
  statusMessage.textContent = message;
  statusMessage.classList.add("is-visible");
  statusMessage.classList.toggle("is-error", isError);
  statusMessage.classList.toggle("is-success", !isError);
}

function updateStars() {
  const selected = Number(form?.querySelector('input[name="rating"]:checked')?.value || 0);
  form?.querySelectorAll(".review-star-choice").forEach((label, index) => {
    label.classList.toggle("is-active", index < selected);
  });
}

form?.querySelectorAll('input[name="rating"]').forEach(input => {
  input.addEventListener("change", updateStars);
});

commentInput?.addEventListener("input", () => {
  if (commentCount) commentCount.textContent = String(commentInput.value.length);
});

form?.addEventListener("submit", async event => {
  event.preventDefault();
  if (!form || !nameInput || !commentInput || !submitButton) return;
  statusMessage?.classList.remove("is-visible", "is-error", "is-success");

  const reviewerName = nameInput.value.trim();
  const comment = commentInput.value.trim();
  const rating = Number(form.querySelector('input[name="rating"]:checked')?.value || 0);

  if (honeypot?.value) return;
  if (!reviewerName || reviewerName.length > 100) {
    showStatus("Please enter your name (maximum 100 characters).", true);
    nameInput.focus();
    return;
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    showStatus("Please choose a star rating from 1 to 5.", true);
    return;
  }
  if (!comment || comment.length > MAX_COMMENT_LENGTH) {
    showStatus("Please enter a comment between 1 and 1,000 characters.", true);
    commentInput.focus();
    return;
  }

  submitButton.disabled = true;
  submitButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Submitting…</span>';

  try {
    const { error } = await supabase.from("customer_reviews").insert({
      reviewer_name: reviewerName,
      rating,
      comment
    });
    if (error) throw error;

    form.hidden = true;
    if (thankYou) thankYou.hidden = false;
  } catch (error) {
    console.error("Could not submit Forkful review:", error);
    showStatus("We couldn't submit your review right now. Please try again.", true);
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = '<i class="fa-solid fa-paper-plane"></i><span>Submit Review</span>';
  }
});
