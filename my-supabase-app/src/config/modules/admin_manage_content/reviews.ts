import { setButtonLoading } from "../shared/forkfulUI.ts";
import { supabase } from "../../../supabase.ts";

type CustomerReview = {
  review_id: number;
  reviewer_name: string;
  rating: number;
  comment: string;
  created_at: string;
};

type LandingReview = {
  landing_review_id: number;
  review_id: number | null;
  reviewer_name: string;
  rating: number;
  comment: string;
  display_order: number;
  created_at: string;
};

type ReviewManagerActions = {
  notify: (title: string, message: string, success?: boolean) => void;
  confirmAction: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
  esc: (value: unknown) => string;
};

const MAX_LANDING_REVIEWS = 6;
const MAX_COMMENT_LENGTH = 1000;

export async function initializeReviewManager(actions: ReviewManagerActions): Promise<void> {
  const $ = <T extends HTMLElement>(selector: string): T | null =>
    document.querySelector<T>(selector);

  const customerReviewsList = $("#customerReviewsList");
  const landingReviewsList = $("#landingReviewsList");
  const counter = $("#landingReviewCounter");
  const modal = $("#landingReviewModal") as HTMLDialogElement | null;
  const form = $("#landingReviewForm") as HTMLFormElement | null;
  const modalTitle = $("#landingReviewModalTitle");
  const cardIdInput = $("#landingReviewCardId") as HTMLInputElement | null;
  const nameInput = $("#landingReviewerName") as HTMLInputElement | null;
  const ratingInput = $("#landingReviewerRating") as HTMLSelectElement | null;
  const commentInput = $("#landingReviewerComment") as HTMLTextAreaElement | null;
  const saveButton = $("#saveLandingReviewButton") as HTMLButtonElement | null;

  if (!customerReviewsList || !landingReviewsList || !counter || !modal || !form ||
      !modalTitle || !cardIdInput || !nameInput || !ratingInput || !commentInput || !saveButton) {
    return;
  }

  let customerReviews: CustomerReview[] = [];
  let landingReviews: LandingReview[] = [];

  const getErrorMessage = (error: unknown): string => {
    if (error instanceof Error) return error.message;
    if (error && typeof error === "object" && "message" in error) {
      return String((error as { message: unknown }).message);
    }
    return String(error || "Please try again.");
  };

  const isMaximumError = (error: unknown): boolean =>
    /maximum of 6|maximum.*six|six.*review card/i.test(getErrorMessage(error));

  function showMaximumNotice(): void {
    actions.notify(
      "Maximum review cards reached",
      "A maximum of 6 review cards is allowed on the landing page. Delete a card first before adding another.",
      false
    );
  }

  async function getLandingReviewCount(): Promise<number> {
    const { count, error } = await supabase
      .from("landing_reviews")
      .select("landing_review_id", { count: "exact", head: true });
    if (error) throw error;
    return count ?? 0;
  }

  async function hasRoomForCard(): Promise<boolean> {
    try {
      const count = await getLandingReviewCount();
      if (count >= MAX_LANDING_REVIEWS) {
        showMaximumNotice();
        return false;
      }
      return true;
    } catch (error) {
      actions.notify("Could not check review cards", getErrorMessage(error), false);
      return false;
    }
  }

  function formatDate(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "Date unavailable"
      : date.toLocaleString("en-PH", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function starText(value: number): string {
    const rating = Math.max(1, Math.min(5, Number(value) || 1));
    return "★".repeat(rating) + "☆".repeat(5 - rating);
  }

  function renderCustomerReviews(): void {
    const assigned = new Set(
      landingReviews.map(review => review.review_id).filter((id): id is number => id !== null)
    );

    customerReviewsList!.innerHTML = customerReviews.map(review => {
      const alreadyAssigned = assigned.has(review.review_id);
      return `
        <article class="review-manager-card">
          <div class="review-manager-card-head">
            <h4>${actions.esc(review.reviewer_name)}</h4>
            <span class="review-manager-date">${actions.esc(formatDate(review.created_at))}</span>
          </div>
          <div class="review-manager-stars" role="img" aria-label="${review.rating} out of 5 stars">${starText(review.rating)}</div>
          <p class="review-manager-comment">${actions.esc(review.comment)}</p>
          <div class="review-manager-actions">
            <button class="btn btn-sm ${alreadyAssigned ? "btn-outline-secondary" : "btn-outline-burgundy"}"
              data-add-review="${review.review_id}" type="button" ${alreadyAssigned ? "disabled" : ""}>
              ${alreadyAssigned ? '<i class="fa-solid fa-check"></i> On landing page' : '<i class="fa-solid fa-plus"></i> Add to Landing Page'}
            </button>
            <button class="btn btn-sm btn-outline-danger" data-delete-review="${review.review_id}" type="button">
              <i class="fa-solid fa-trash"></i> Delete
            </button>
          </div>
        </article>`;
    }).join("") || '<div class="empty-menu">No customer reviews have been submitted yet.</div>';
  }

  function renderLandingReviews(): void {
    counter!.textContent = `${landingReviews.length} / ${MAX_LANDING_REVIEWS} cards`;
    landingReviewsList!.innerHTML = landingReviews.map((review, index) => `
      <article class="review-manager-card landing-review-manager-card">
        <div class="review-manager-card-head">
          <span class="review-order-label">Card ${index + 1}</span>
          <span class="review-manager-date">${review.rating} / 5 stars</span>
        </div>
        <h4>${actions.esc(review.reviewer_name)}</h4>
        <div class="review-manager-stars" role="img" aria-label="${review.rating} out of 5 stars">${starText(review.rating)}</div>
        <p class="review-manager-comment">${actions.esc(review.comment)}</p>
        <div class="review-manager-actions">
          <button class="btn btn-sm btn-outline-secondary" data-edit-landing-review="${review.landing_review_id}" type="button">
            <i class="fa-solid fa-pen"></i> Edit
          </button>
          <button class="btn btn-sm btn-outline-secondary" data-move-review="up" data-review-id="${review.landing_review_id}" type="button" aria-label="Move card up" ${index === 0 ? "disabled" : ""}>
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button class="btn btn-sm btn-outline-secondary" data-move-review="down" data-review-id="${review.landing_review_id}" type="button" aria-label="Move card down" ${index === landingReviews.length - 1 ? "disabled" : ""}>
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button class="btn btn-sm btn-outline-danger" data-delete-landing-review="${review.landing_review_id}" type="button">
            <i class="fa-solid fa-trash"></i> Delete
          </button>
        </div>
      </article>`).join("") || '<div class="empty-menu">No landing-page review cards yet. Add a submitted review or create one manually.</div>';
  }

  function render(): void {
    renderCustomerReviews();
    renderLandingReviews();
  }

  async function load(): Promise<void> {
    const [customerResult, landingResult] = await Promise.all([
      supabase
        .from("customer_reviews")
        .select("review_id,reviewer_name,rating,comment,created_at")
        .order("created_at", { ascending: false }),
      supabase
        .from("landing_reviews")
        .select("landing_review_id,review_id,reviewer_name,rating,comment,display_order,created_at")
        .order("display_order", { ascending: true })
        .order("created_at", { ascending: true })
    ]);

    if (customerResult.error) throw customerResult.error;
    if (landingResult.error) throw landingResult.error;
    customerReviews = (customerResult.data ?? []) as CustomerReview[];
    landingReviews = (landingResult.data ?? []) as LandingReview[];
    render();
  }

  function openAddModal(): void {
    form!.reset();
    cardIdInput!.value = "";
    modalTitle!.textContent = "Add review card";
    saveButton!.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Add review card';
    modal!.showModal();
  }

  function openEditModal(review: LandingReview): void {
    cardIdInput!.value = String(review.landing_review_id);
    nameInput!.value = review.reviewer_name;
    ratingInput!.value = String(review.rating);
    commentInput!.value = review.comment;
    modalTitle!.textContent = "Edit review card";
    saveButton!.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save changes';
    modal!.showModal();
  }

  async function insertLandingReview(payload: {
    review_id?: number;
    reviewer_name: string;
    rating: number;
    comment: string;
    display_order: number;
  }): Promise<boolean> {
    if (!(await hasRoomForCard())) return false;
    const { error } = await supabase.from("landing_reviews").insert(payload);
    if (error) {
      if (isMaximumError(error)) showMaximumNotice();
      else actions.notify("Could not add review card", getErrorMessage(error), false);
      return false;
    }
    return true;
  }

  $("#openAddLandingReview")?.addEventListener("click", async () => {
    if (await hasRoomForCard()) openAddModal();
  });

  customerReviewsList.addEventListener("click", async event => {
    const target = event.target as HTMLElement;
    const addButton = target.closest<HTMLButtonElement>("[data-add-review]");
    const deleteButton = target.closest<HTMLButtonElement>("[data-delete-review]");
    const processingButton = addButton ?? deleteButton;
    if (processingButton) setButtonLoading(processingButton, true, addButton ? "Adding…" : "Deleting…");

    try {
      if (addButton) {
        const review = customerReviews.find(item => item.review_id === Number(addButton.dataset.addReview));
        if (!review || landingReviews.some(item => item.review_id === review.review_id)) return;

        const nextOrder = landingReviews.reduce((highest, item) => Math.max(highest, item.display_order), 0) + 1;
        const added = await insertLandingReview({
          review_id: review.review_id,
          reviewer_name: review.reviewer_name,
          rating: review.rating,
          comment: review.comment,
          display_order: nextOrder
        });
        if (added) {
          await load();
          actions.notify("Review added to landing page", `${review.reviewer_name}'s review is now shown on the public landing page.`, true);
        }
        return;
      }

      if (deleteButton) {
        const review = customerReviews.find(item => item.review_id === Number(deleteButton.dataset.deleteReview));
        if (!review) return;
        const confirmed = await actions.confirmAction(
          "Delete customer review?",
          `Delete the review submitted by ${review.reviewer_name}? Any landing-page card will remain as an independent copy.`,
          "Delete review"
        );
        if (!confirmed) return;

        const { error } = await supabase.from("customer_reviews").delete().eq("review_id", review.review_id);
        if (error) throw error;
        await load();
        actions.notify("Customer review deleted", "The submitted review was deleted. Any landing-page copy was kept.", true);
      }
    } catch (error) {
      actions.notify("Review action failed", getErrorMessage(error), false);
    } finally {
      if (processingButton) setButtonLoading(processingButton, false);
    }
  });

  landingReviewsList.addEventListener("click", async event => {
    const target = event.target as HTMLElement;
    const editButton = target.closest<HTMLButtonElement>("[data-edit-landing-review]");
    const moveButton = target.closest<HTMLButtonElement>("[data-move-review]");
    const deleteButton = target.closest<HTMLButtonElement>("[data-delete-landing-review]");
    const processingButton = moveButton ?? deleteButton;
    if (processingButton) setButtonLoading(processingButton, true, moveButton ? "Updating order…" : "Deleting…");

    try {
      if (editButton) {
        const review = landingReviews.find(item => item.landing_review_id === Number(editButton.dataset.editLandingReview));
        if (review) openEditModal(review);
        return;
      }

      if (moveButton) {
        const reviewId = Number(moveButton.dataset.reviewId);
        const direction = moveButton.dataset.moveReview;
        const ordered = [...landingReviews];
        const currentIndex = ordered.findIndex(item => item.landing_review_id === reviewId);
        const nextIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
        if (currentIndex < 0 || nextIndex < 0 || nextIndex >= ordered.length) return;
        [ordered[currentIndex], ordered[nextIndex]] = [ordered[nextIndex], ordered[currentIndex]];

        for (let index = 0; index < ordered.length; index += 1) {
          const { error } = await supabase
            .from("landing_reviews")
            .update({ display_order: index + 1 })
            .eq("landing_review_id", ordered[index].landing_review_id);
          if (error) throw error;
        }
        await load();
        actions.notify("Review order updated", "The landing-page review cards have been reordered.", true);
        return;
      }

      if (deleteButton) {
        const review = landingReviews.find(item => item.landing_review_id === Number(deleteButton.dataset.deleteLandingReview));
        if (!review) return;
        const confirmed = await actions.confirmAction(
          "Delete landing-page card?",
          `Remove the review card by ${review.reviewer_name} from the public landing page?`,
          "Delete card"
        );
        if (!confirmed) return;

        const { error } = await supabase
          .from("landing_reviews")
          .delete()
          .eq("landing_review_id", review.landing_review_id);
        if (error) throw error;
        await load();
        actions.notify("Landing-page card deleted", "The review card has been removed from the landing page.", true);
      }
    } catch (error) {
      actions.notify("Landing-page review action failed", getErrorMessage(error), false);
    } finally {
      if (processingButton) setButtonLoading(processingButton, false);
    }
  });

  const refreshReviewSubmitState = (): void => {
    if (!saveButton || saveButton.dataset.forkfulLoading === "true") return;
    saveButton.disabled = !form.checkValidity();
  };
  form.addEventListener("input", refreshReviewSubmitState);
  form.addEventListener("change", refreshReviewSubmitState);
  form.addEventListener("reset", () => window.setTimeout(refreshReviewSubmitState, 0));
  refreshReviewSubmitState();

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const reviewerName = nameInput!.value.trim();
    const rating = Number(ratingInput!.value);
    const comment = commentInput!.value.trim();
    const cardId = cardIdInput!.value;

    if (!reviewerName || reviewerName.length > 100 || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
        !comment || comment.length > MAX_COMMENT_LENGTH) {
      actions.notify("Check the review details", "Enter a reviewer name, choose a 1–5 star rating, and write a comment up to 1,000 characters.", false);
      return;
    }

    const isEditing = Boolean(cardId);
    setButtonLoading(saveButton!, true, isEditing ? "Saving review card…" : "Adding review card…");
    try {
      if (isEditing) {
        const { error } = await supabase
          .from("landing_reviews")
          .update({ reviewer_name: reviewerName, rating, comment })
          .eq("landing_review_id", Number(cardId));
        if (error) throw error;
      } else {
        const nextOrder = landingReviews.reduce((highest, item) => Math.max(highest, item.display_order), 0) + 1;
        const added = await insertLandingReview({
          reviewer_name: reviewerName,
          rating,
          comment,
          display_order: nextOrder
        });
        if (!added) return;
      }

      modal!.close();
      form!.reset();
      await load();
      actions.notify(
        isEditing ? "Landing-page card updated" : "Landing-page card added",
        isEditing ? "The landing-page review card was updated." : "The new review card is now shown on the public landing page.",
        true
      );
    } catch (error) {
      if (isMaximumError(error)) showMaximumNotice();
      else actions.notify("Could not save review card", getErrorMessage(error), false);
    } finally {
      setButtonLoading(saveButton!, false);
      refreshReviewSubmitState();
    }
  });

  try {
    await load();
  } catch (error) {
    customerReviewsList.textContent = "Customer reviews could not be loaded.";
    landingReviewsList.textContent = "Landing-page review cards could not be loaded.";
    actions.notify("Could not load customer reviews", getErrorMessage(error), false);
  }
}
