import { showCardSkeleton, finishSkeleton } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { initializeReviewManager } from "./reviews.ts";
import {
  logoutAdmin,
  protectAdminBackForwardCache
} from "../shared/adminSession.ts";

protectAdminBackForwardCache();

// ==========================================
// TYPES
// ==========================================

type Category = {
  category_id: number;
  name: string;
  sort_order: number;
  is_active: boolean;
};

type Dish = {
  menu_item_id: number;
  name: string;
  description: string;
  price: number;
  image_url: string;
  category_id: number;
  is_available: boolean;
  sort_order: number;
};

type LandingContent = {
  hero_title: string | null;
  hero_script: string | null;
  about_heading: string | null;
  about_paragraph_1: string | null;
  about_paragraph_2: string | null;
  about_card_1: string | null;
  about_card_2: string | null;
  about_card_1_image?: string | null;
  about_card_2_image?: string | null;
};

type HeroMedia = {
  hero_media_id: number;
  media_type: "image" | "video";
  url: string;
  is_active: boolean;
  updated_at: string;
};

// ==========================================
// DOM HELPERS AND STATE
// ==========================================

const $ = <T extends HTMLElement>(selector: string): T | null =>
  document.querySelector<T>(selector);

let categories: Category[] = [];
let dishes: Dish[] = [];
// [CHANGE] Tracks the category currently being renamed in the manager list.
let editingCategoryId: number | null = null;
let aboutCardImageUrls = { card1: "", card2: "" };
let confirmResolver: ((confirmed: boolean) => void) | null = null;

function msg(value: string, success = false): void {
  const element = $("#pageMessage");
  if (!element) return;
  element.textContent = value;
  element.classList.toggle("message-success", success);
  element.classList.toggle("message-error", !success);
}

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]!);
}

function showDialog(selector: string): void {
  const dialog = $(selector) as HTMLDialogElement | null;
  if (dialog && !dialog.open) dialog.showModal();
}

function closeDialog(selector: string): void {
  const dialog = $(selector) as HTMLDialogElement | null;
  if (dialog?.open) dialog.close();
}

// ==========================================
// CONFIRMATION AND NOTIFICATION MODALS
// ==========================================

function confirmAction(
  title: string,
  message: string,
  confirmLabel = "Confirm"
): Promise<boolean> {
  const dialog = $("#confirmModal") as HTMLDialogElement | null;
  const titleElement = $("#confirmTitle");
  const messageElement = $("#confirmMessage");
  const proceedButton = $("#confirmProceed") as HTMLButtonElement | null;

  if (!dialog || !titleElement || !messageElement || !proceedButton) {
    return Promise.resolve(false);
  }

  titleElement.textContent = title;
  messageElement.textContent = message;
  proceedButton.textContent = confirmLabel;

  return new Promise(resolve => {
    confirmResolver = resolve;
    dialog.showModal();
  });
}

function finishConfirmation(confirmed: boolean): void {
  const dialog = $("#confirmModal") as HTMLDialogElement | null;
  if (dialog?.open) dialog.close();

  const resolve = confirmResolver;
  confirmResolver = null;
  resolve?.(confirmed);
}

function notify(
  title: string,
  message: string,
  success = true
): void {
  msg(message, success);

  const dialog = $("#noticeModal") as HTMLDialogElement | null;
  const titleElement = $("#noticeTitle");
  const messageElement = $("#noticeMessage");
  const icon = $("#noticeIcon");

  if (!dialog || !titleElement || !messageElement || !icon) return;

  titleElement.textContent = title;
  messageElement.textContent = message;
  dialog.classList.toggle("is-error", !success);
  icon.innerHTML = success
    ? '<i class="fa-solid fa-circle-check"></i>'
    : '<i class="fa-solid fa-circle-exclamation"></i>';

  if (!dialog.open) dialog.showModal();
}

$("#confirmProceed")?.addEventListener("click", () => {
  finishConfirmation(true);
});

$("#confirmCancel")?.addEventListener("click", () => {
  finishConfirmation(false);
});

$("#confirmClose")?.addEventListener("click", () => {
  finishConfirmation(false);
});

$("#confirmModal")?.addEventListener("cancel", event => {
  event.preventDefault();
  finishConfirmation(false);
});

$("#noticeClose")?.addEventListener("click", () => {
  closeDialog("#noticeModal");
});

$("#noticeModal")?.addEventListener("click", event => {
  if (event.target === event.currentTarget) {
    closeDialog("#noticeModal");
  }
});

document.querySelectorAll<HTMLButtonElement>("[data-close]").forEach(button => {
  button.addEventListener("click", () => {
    const dialogId = button.dataset.close;
    if (dialogId) closeDialog(`#${dialogId}`);
  });
});

// ==========================================
// ADMIN ACCESS
// ==========================================

async function verify(): Promise<boolean> {
  const { data } = await supabase.auth.getUser();

  if (!data.user) {
    location.href = "../staff_login/staff_login.html";
    return false;
  }

  const { data: role, error } = await supabase.rpc("current_employee_role");
  if (error) throw error;

  if (!["Admin", "Superadmin"].includes(String(role))) {
    location.href = "../staff_dashboard/staff_dashboard.html";
    return false;
  }

  const roleElement = $("#currentRole");
  if (roleElement) roleElement.textContent = String(role);

  return true;
}

// ==========================================
// FILE VALIDATION AND STORAGE
// ==========================================

function uploadFile(file: File, maxSize: number, allowedTypes: string[]): File {
  if (!allowedTypes.includes(file.type)) {
    throw new Error("Unsupported file type.");
  }

  if (file.size > maxSize) {
    throw new Error(
      `File is too large. Maximum size is ${Math.round(maxSize / 1024 / 1024)} MB.`
    );
  }

  return file;
}

async function upload(file: File, bucket: string): Promise<string> {
  const extension = file.name.split(".").pop()?.toLowerCase() || "bin";
  const path = `${Date.now()}-${crypto.randomUUID()}.${extension}`;

  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, file, {
      upsert: false,
      contentType: file.type
    });

  if (error) throw error;

  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

// ==========================================
// MENU DISPLAY
// ==========================================

function renderDishes(): void {
  const filterElement = $("#menuCategoryFilter") as HTMLSelectElement | null;
  const grid = $("#menuManagerGrid");
  if (!filterElement || !grid) return;

  const filter = filterElement.value;
  const visible = filter === "all"
    ? dishes
    : dishes.filter(dish => String(dish.category_id) === filter);

  grid.innerHTML = visible.map((dish: Dish) => {
    const categoryName = categories.find(category => Number(category.category_id) === Number(dish.category_id))?.name ?? "Uncategorized";

    return `
      <article class="manager-card">
        <img src="${esc(dish.image_url || "https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?auto=format&fit=crop&w=1200&q=85")}" alt="${esc(dish.name)} pasta dish at Forkful Pasta Bar" onerror="this.onerror=null;this.src='/forkful-image-fallback.svg'" />
        <p class="manager-category">${esc(categoryName)}</p>
        <h3>${esc(dish.name)}</h3>
        <p class="manager-price">₱${Number(dish.price).toFixed(2)}</p>
        <p>${esc(dish.description)}</p>
        <span class="pill ${dish.is_available ? "" : "off"}">
          ${dish.is_available ? "Available" : "Not available"}
        </span>
        <div class="manager-actions">
          <button class="btn btn-sm btn-outline-secondary" data-edit="${dish.menu_item_id}" type="button">
            <i class="fa-solid fa-pen"></i> Edit
          </button>
          <button class="btn btn-sm btn-outline-warning" data-toggle="${dish.menu_item_id}" type="button">
            ${dish.is_available ? "Mark unavailable" : "Mark available"}
          </button>
          <button class="btn btn-sm btn-outline-danger" data-delete="${dish.menu_item_id}" type="button" aria-label="Delete ${esc(dish.name)}">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </article>
    `;
  }).join("") || '<div class="empty-menu"><i class="fa-solid fa-utensils"></i><p>No menu items found in this category.</p></div>';
}

// [CHANGE] Category names accept letters and spaces only; Unicode letters are supported.
function cleanCategoryNameInput(value: string): string {
  return value.replace(/[^\p{L} ]/gu, "").replace(/ {2,}/g, " ");
}

function handleCategoryNameInput(event: Event): void {
  const input = event.target as HTMLInputElement | null;
  if (!input || input.tagName !== "INPUT") return;

  const caret = input.selectionStart ?? input.value.length;
  const cleanedBeforeCaret = cleanCategoryNameInput(input.value.slice(0, caret));
  const cleanedValue = cleanCategoryNameInput(input.value);
  if (cleanedValue !== input.value) {
    input.value = cleanedValue;
    input.setSelectionRange(cleanedBeforeCaret.length, cleanedBeforeCaret.length);
  }
}

function isValidCategoryName(name: string): boolean {
  return /^\p{L}+(?: +\p{L}+)*$/u.test(name);
}

// [CHANGE] Show all categories in the manager, including archived ones.
function renderCategoryManagement(): void {
  const list = $("#categoryList");
  if (!list) return;

  list.innerHTML = categories.map(category => {
    const itemCount = dishes.filter(dish => Number(dish.category_id) === Number(category.category_id)).length;
    const active = category.is_active !== false;

    return `
      <article class="category-management-row">
        <div class="category-management-info">
          <strong>${esc(category.name)}</strong>
          <small>${itemCount} menu item${itemCount === 1 ? "" : "s"}</small>
          <span class="category-management-status ${active ? "" : "archived"}">${active ? "Active" : "Archived"}</span>
        </div>
        <div class="category-management-actions">
          ${editingCategoryId === Number(category.category_id)
            ? `<form class="category-inline-edit-form" data-edit-category-form="${category.category_id}">
                <input class="form-control" type="text" name="categoryName" maxlength="60" value="${esc(category.name)}" aria-label="Edit category name" required />
                <button class="btn btn-sm btn-burgundy" type="submit"><i class="fa-solid fa-check"></i> Save</button>
                <button class="btn btn-sm btn-outline-secondary" type="button" data-cancel-edit-category><i class="fa-solid fa-xmark"></i> Cancel</button>
              </form>`
            : `<button class="btn btn-sm btn-outline-secondary" type="button" data-edit-category="${category.category_id}"><i class="fa-solid fa-pen"></i> Edit</button>
              ${active
                ? `<button class="btn btn-sm btn-outline-warning" type="button" data-archive-category="${category.category_id}"><i class="fa-solid fa-box-archive"></i> Archive</button>`
                : `<button class="btn btn-sm btn-outline-success" type="button" data-restore-category="${category.category_id}"><i class="fa-solid fa-rotate-left"></i> Restore</button>`}`}
        </div>
      </article>
    `;
  }).join("") || '<p class="category-management-empty">No categories have been created yet.</p>';
}

// ==========================================
// LOAD CATEGORIES, DISHES AND HERO MEDIA
// ==========================================

async function load(): Promise<void> {
  ["heroList", "menuManagerGrid"].forEach(id => { const area = document.getElementById(id); if (area) showCardSkeleton(area, 3); });
  const [categoryResult, dishResult, heroResult, landingContentResult] = await Promise.all([
    supabase
      .from("menu_categories")
      .select("category_id,name,sort_order,is_active")
      .order("sort_order"),
    supabase
      .from("menu_items")
      .select("menu_item_id,name,description,price,image_url,category_id,is_available,sort_order")
      .order("sort_order"),
    supabase
      .from("hero_media")
      .select("hero_media_id,media_type,url,is_active,updated_at")
      .is("content_id", null)
      .order("updated_at", { ascending: false }),
    supabase
      .from("hero_media")
      .select("content_data")
      .eq("content_id", 1)
      .maybeSingle()
  ]);

  if (categoryResult.error) throw categoryResult.error;
  if (dishResult.error) throw dishResult.error;
  if (heroResult.error) throw heroResult.error;
  if (landingContentResult.error) throw landingContentResult.error;

  const landingContent = landingContentResult.data?.content_data as LandingContent | null;
  aboutCardImageUrls = {
    card1: landingContent?.about_card_1_image ?? "",
    card2: landingContent?.about_card_2_image ?? ""
  };
  renderAboutImagePreview("aboutCard1ImagePreview", aboutCardImageUrls.card1);
  renderAboutImagePreview("aboutCard2ImagePreview", aboutCardImageUrls.card2);
  const contentFields: Record<string, string> = {
    heroTitle: landingContent?.hero_title ?? "FORKFUL",
    heroScript: landingContent?.hero_script ?? "The Poetry of Pasta",
    aboutHeading: landingContent?.about_heading ?? "Forkful Pasta Bar",
    aboutParagraph1: landingContent?.about_paragraph_1 ?? 'At Forkful Pasta Bar, we believe that a great meal doesn\'t need to be complicated, it just needs to be made with care. We are dedicated to the art of the perfect bowl of pasta, serving up generous "forkfuls" of comfort in a casual, welcoming setting.',
    aboutParagraph2: landingContent?.about_paragraph_2 ?? "From the spicy kick of our Vodka Sauce to the creamy richness of our Truffle Mac & Cheese, every dish is prepared fresh to order. Whether you are grabbing a quick lunch or enjoying a dinner with friends, we invite you to pull up a chair and twirl your fork with us.",
    aboutCard1: landingContent?.about_card_1 ?? `Our\nSignatures`,
    aboutCard2: landingContent?.about_card_2 ?? `Simply\nGreat Pasta`
  };
  Object.entries(contentFields).forEach(([id, value]) => {
    const field = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (field) field.value = value;
  });

  categories = (categoryResult.data ?? []) as Category[];
  dishes = (dishResult.data ?? []) as unknown as Dish[];
  const activeCategories = categories.filter(category => category.is_active !== false);

  const dishCategory = $("#dishCategory") as HTMLSelectElement | null;
  const categoryFilter = $("#menuCategoryFilter") as HTMLSelectElement | null;

  if (dishCategory) {
    const previousCategory = dishCategory.value;
    dishCategory.innerHTML = activeCategories.map(category => `
      <option value="${category.category_id}">${esc(category.name)}</option>
    `).join("");
    if (activeCategories.some(category => String(category.category_id) === previousCategory)) {
      dishCategory.value = previousCategory;
    } else if (activeCategories.length) {
      dishCategory.value = String(activeCategories[0].category_id);
    }
  }

  if (categoryFilter) {
    const previousFilter = categoryFilter.value || "all";
    categoryFilter.innerHTML = '<option value="all">All categories</option>' +
      activeCategories.map(category => `
        <option value="${category.category_id}">${esc(category.name)}</option>
      `).join("");
    categoryFilter.value = previousFilter === "all" ||
      activeCategories.some(category => String(category.category_id) === previousFilter)
      ? previousFilter
      : "all";
  }

  renderCategoryManagement();
  renderDishes();
  finishSkeleton(document.getElementById("menuManagerGrid"));

  const heroRows = (heroResult.data ?? []) as HeroMedia[];
  const heroList = $("#heroList");
  if (!heroList) return;

  heroList.innerHTML = heroRows.map((hero: HeroMedia) => `
    <article class="hero-item">
      ${hero.media_type === "video"
        ? `<video src="${esc(hero.url)}" muted controls></video>`
        : `<img src="${esc(hero.url)}" alt="Forkful Pasta Bar featured food or dining" onerror="this.onerror=null;this.src='/forkful-image-fallback.svg'" />`}
      <p>${esc(hero.media_type)} · ${hero.is_active ? "Active" : "Inactive"}</p>
      <button
        class="btn ${hero.is_active ? "btn-outline-success" : "btn-outline-secondary"}"
        data-hero="${hero.hero_media_id}"
        type="button"
        ${hero.is_active ? "disabled" : ""}
      >${hero.is_active ? "Currently active" : "Set active"}</button>
    </article>
  `).join("") || '<div class="empty-menu">No hero media uploaded. The built-in hero remains visible.</div>';
  finishSkeleton(heroList);
}

// ==========================================
// LANDING PAGE TEXT CONTENT
// ==========================================

$("#landingContentForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const value = (id: string) => ($("#" + id) as HTMLInputElement | HTMLTextAreaElement).value.trim();
  try {
    const form = event.currentTarget as HTMLFormElement;
    const submitButton = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitButton?.disabled) return;
    if (submitButton) submitButton.disabled = true;

    try {
      const imageFile1 = (document.getElementById("aboutCard1Image") as HTMLInputElement | null)?.files?.[0];
      const imageFile2 = (document.getElementById("aboutCard2Image") as HTMLInputElement | null)?.files?.[0];
      let card1ImageUrl = aboutCardImageUrls.card1;
      let card2ImageUrl = aboutCardImageUrls.card2;

      if (imageFile1) {
        uploadFile(imageFile1, 8 * 1024 * 1024, ["image/jpeg", "image/png", "image/webp"]);
        card1ImageUrl = await upload(imageFile1, "menu-images");
      }
      if (imageFile2) {
        uploadFile(imageFile2, 8 * 1024 * 1024, ["image/jpeg", "image/png", "image/webp"]);
        card2ImageUrl = await upload(imageFile2, "menu-images");
      }

      const { data: userData } = await supabase.auth.getUser();
      const { error } = await supabase.from("hero_media").upsert({
        content_id: 1,
        media_type: "image",
        url: "",
        is_active: false,
        content_data: {
          hero_title: value("heroTitle"),
          hero_script: value("heroScript"),
          about_heading: value("aboutHeading"),
          about_paragraph_1: value("aboutParagraph1"),
          about_paragraph_2: value("aboutParagraph2"),
          about_card_1: value("aboutCard1"),
          about_card_2: value("aboutCard2"),
          about_card_1_image: card1ImageUrl || null,
          about_card_2_image: card2ImageUrl || null
        },
        updated_by: userData.user?.id ?? null
      }, { onConflict: "content_id" });
      if (error) throw error;

      aboutCardImageUrls = { card1: card1ImageUrl, card2: card2ImageUrl };
      const input1 = document.getElementById("aboutCard1Image") as HTMLInputElement | null;
      const input2 = document.getElementById("aboutCard2Image") as HTMLInputElement | null;
      if (input1) input1.value = "";
      if (input2) input2.value = "";
      renderAboutImagePreview("aboutCard1ImagePreview", card1ImageUrl);
      renderAboutImagePreview("aboutCard2ImagePreview", card2ImageUrl);
      notify("Landing page content saved", "Your Hero and About text and images have been updated.", true);
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  } catch (error) {
    notify("Could not save landing page content", error instanceof Error ? error.message : "Please try again.", false);
  }
});

// ==========================================
// ABOUT CARD IMAGE PREVIEWS
// ==========================================

function renderAboutImagePreview(previewId: string, imageUrl: string): void {
  const preview = document.getElementById(previewId);
  if (!preview) return;
  preview.replaceChildren();
  const image = document.createElement("img");
  image.src = imageUrl || "/forkful-image-fallback.svg";
  image.alt = imageUrl ? "Current Forkful restaurant photo" : "Default Forkful food image preview";
  image.addEventListener("error", () => {
    image.onerror = null;
    image.src = "/forkful-image-fallback.svg";
  }, { once: true });
  preview.append(image);
}

for (const [inputId, previewId] of [
  ["aboutCard1Image", "aboutCard1ImagePreview"],
  ["aboutCard2Image", "aboutCard2ImagePreview"]
] as const) {
  document.getElementById(inputId)?.addEventListener("change", () => {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    const preview = document.getElementById(previewId);
    const file = input?.files?.[0];
    if (!preview) return;
    if (!file) {
      renderAboutImagePreview(previewId, inputId === "aboutCard1Image" ? aboutCardImageUrls.card1 : aboutCardImageUrls.card2);
      return;
    }
    preview.replaceChildren();
    const image = document.createElement("img");
    image.src = URL.createObjectURL(file);
    image.alt = "Selected About card image preview";
    image.addEventListener("error", () => {
      image.onerror = null;
      image.src = "/forkful-image-fallback.svg";
    }, { once: true });
    preview.append(image);
  });
}

// ==========================================
// HERO MEDIA PREVIEW AND UPLOAD
// ==========================================

$("#heroFile")?.addEventListener("change", () => {
  const file = ($("#heroFile") as HTMLInputElement).files?.[0];
  const preview = $("#heroPreview");
  if (!preview) return;

  preview.replaceChildren();
  if (!file) {
    preview.innerHTML = '<i class="fa-regular fa-image"></i><span>Choose a file to preview it.</span>';
    return;
  }

  const objectUrl = URL.createObjectURL(file);
  const element = file.type.startsWith("video/")
    ? document.createElement("video")
    : document.createElement("img");
  element.src = objectUrl;
  element.addEventListener("error", () => {
    if (element instanceof HTMLImageElement) {
      element.onerror = null;
      element.src = "/forkful-image-fallback.svg";
    } else {
      preview.innerHTML = '<img src="/forkful-image-fallback.svg" alt="Default Forkful hero image preview">';
    }
  }, { once: true });

  if (element instanceof HTMLVideoElement) {
    element.controls = true;
    element.muted = true;
  }

  preview.append(element);
});

$("#heroForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  const file = ($("#heroFile") as HTMLInputElement).files?.[0];
  if (!file) {
    notify("Choose a file", "Please choose a hero image, GIF, or video.", false);
    return;
  }

  const confirmed = await confirmAction(
    "Upload hero media?",
    "This will upload the selected file and make it the active landing page hero media. The currently active hero media will be deactivated.",
    "Upload and activate"
  );
  if (!confirmed) return;

  const progress = $("#heroProgress") as HTMLProgressElement;

  try {
    uploadFile(
      file,
      file.type.startsWith("video/") ? 50 * 1024 * 1024 : 10 * 1024 * 1024,
      ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm"]
    );

    progress.value = 15;
    const url = await upload(file, "hero-media");
    progress.value = 70;

    const { data: userData } = await supabase.auth.getUser();

    const deactivate = await supabase
      .from("hero_media")
      .update({ is_active: false, updated_by: userData.user?.id ?? null })
      .eq("is_active", true);
    if (deactivate.error) throw deactivate.error;

    const { error } = await supabase.from("hero_media").insert({
      media_type: file.type.startsWith("video/") ? "video" : "image",
      url,
      is_active: true,
      updated_by: userData.user?.id ?? null
    });
    if (error) throw error;

    progress.value = 100;
    ($("#heroForm") as HTMLFormElement).reset();
    const preview = $("#heroPreview");
    if (preview) preview.innerHTML = '<i class="fa-regular fa-image"></i><span>Choose a file to preview it.</span>';
    await load();
    notify("Hero media updated", "The new hero media was uploaded and activated successfully.", true);
  } catch (error) {
    progress.value = 0;
    notify("Hero upload failed", error instanceof Error ? error.message : "Could not upload hero media.", false);
  }
});

// Activate previously uploaded hero media.
$("#heroList")?.addEventListener("click", async event => {
  const target = event.target as HTMLElement;
  const button = target.closest<HTMLButtonElement>("[data-hero]");
  if (!button) return;

  const heroId = Number(button.dataset.hero);
  const confirmed = await confirmAction(
    "Change active hero media?",
    "The selected media will replace the currently active landing page hero media.",
    "Set as active"
  );
  if (!confirmed) return;

  try {
    const { data: userData } = await supabase.auth.getUser();
    const deactivate = await supabase
      .from("hero_media")
      .update({ is_active: false, updated_by: userData.user?.id ?? null })
      .eq("is_active", true);
    if (deactivate.error) throw deactivate.error;

    const activate = await supabase
      .from("hero_media")
      .update({ is_active: true, updated_by: userData.user?.id ?? null })
      .eq("hero_media_id", heroId);
    if (activate.error) throw activate.error;

    await load();
    notify("Hero media activated", "The selected hero media is now active.", true);
  } catch (error) {
    notify("Could not activate hero media", error instanceof Error ? error.message : "Please try again.", false);
  }
});

// ==========================================
// OPEN CATEGORY AND DISH MODALS
// ==========================================

$("#openAddCategory")?.addEventListener("click", () => {
  editingCategoryId = null;
  renderCategoryManagement();
  ($("#categoryForm") as HTMLFormElement).reset();
  showDialog("#categoryModal");
});

$("#openAddDish")?.addEventListener("click", () => {
  if (!categories.some(category => category.is_active !== false)) {
    notify("Add a category first", "You need to create an active menu category before adding a menu item.", false);
    return;
  }

  resetDish();
  const title = $("#dishModalTitle");
  const saveButton = $("#saveDishButton");
  if (title) title.textContent = "Add menu item";
  if (saveButton) saveButton.innerHTML = '<i class="fa-solid fa-plus"></i> Add menu item';
  showDialog("#dishModal");
});

// ==========================================
// ADD CATEGORY
// ==========================================

// [CHANGE] Remove numbers and non-letter characters as the admin types or pastes.
$("#categoryName")?.addEventListener("input", handleCategoryNameInput);
$("#categoryList")?.addEventListener("input", event => {
  const input = (event.target as HTMLElement).closest<HTMLInputElement>("input[name='categoryName']");
  if (input) handleCategoryNameInput(event);
});

$("#categoryForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  const name = ($("#categoryName") as HTMLInputElement).value.trim();
  if (!name) {
    notify("Category name required", "Please enter a category name.", false);
    return;
  }

  // [CHANGE] Enforce letters and spaces only even if input validation is bypassed.
  if (!isValidCategoryName(name)) {
    notify("Invalid category name", "Category names may contain letters and spaces only. Numbers and special characters are not allowed.", false);
    return;
  }

  // [CHANGE] Reject case-insensitive duplicates, including archived names.
  if (categories.some(category => category.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
    notify("Category already exists", `A category named “${name}” already exists. Restore it from the list if it is archived.`, false);
    return;
  }

  const confirmed = await confirmAction(
    "Add this category?",
    `Are you sure you want to add the menu category “${name}”?`,
    "Add category"
  );
  if (!confirmed) return;

  try {
    const { error } = await supabase.from("menu_categories").insert({
      name,
      sort_order: categories.length,
      is_active: true
    });
    if (error) throw error;

    ($("#categoryForm") as HTMLFormElement).reset();
    await load();
    notify("Category added successfully", `The “${name}” category has been added.`, true);
  } catch (error) {
    notify("Could not add category", error instanceof Error ? error.message : "Please try again.", false);
  }
});

// [CHANGE] Edit, archive and restore categories without deleting their referenced rows.
$("#categoryList")?.addEventListener("click", async event => {
  const target = event.target as HTMLElement;
  const editButton = target.closest<HTMLButtonElement>("[data-edit-category]");
  const cancelEditButton = target.closest<HTMLButtonElement>("[data-cancel-edit-category]");

  if (editButton) {
    editingCategoryId = Number(editButton.dataset.editCategory);
    renderCategoryManagement();
    const editInput = $("#categoryList input[name='categoryName']") as HTMLInputElement | null;
    editInput?.focus();
    editInput?.select();
    return;
  }

  if (cancelEditButton) {
    editingCategoryId = null;
    renderCategoryManagement();
    return;
  }

  const archiveButton = target.closest<HTMLButtonElement>("[data-archive-category]");
  const restoreButton = target.closest<HTMLButtonElement>("[data-restore-category]");
  const categoryId = Number(archiveButton?.dataset.archiveCategory ?? restoreButton?.dataset.restoreCategory);
  const category = categories.find(item => Number(item.category_id) === categoryId);
  if (!category || !categoryId) return;

  const shouldArchive = Boolean(archiveButton);
  const itemCount = dishes.filter(dish => Number(dish.category_id) === categoryId).length;
  const confirmed = await confirmAction(
    shouldArchive ? "Archive this category?" : "Restore this category?",
    shouldArchive
      ? `“${category.name}” will disappear from category dropdowns and customer filters. Its ${itemCount} existing menu item${itemCount === 1 ? "" : "s"} will be kept.`
      : `“${category.name}” will become available in menu category dropdowns and customer filters again.`,
    shouldArchive ? "Archive category" : "Restore category"
  );
  if (!confirmed) return;

  try {
    const { error } = await supabase.from("menu_categories")
      .update({ is_active: !shouldArchive })
      .eq("category_id", categoryId);
    if (error) throw error;

    await load();
    notify(
      shouldArchive ? "Category archived" : "Category restored",
      shouldArchive
        ? `“${category.name}” is archived. Existing menu items remain saved.`
        : `“${category.name}” is active again.`,
      true
    );
  } catch (error) {
    notify("Could not update category", error instanceof Error ? error.message : "Please try again.", false);
  }
});

// [CHANGE] Rename an existing category while preserving its category_id and menu-item links.
$("#categoryList")?.addEventListener("submit", async event => {
  const target = event.target as HTMLElement;
  const form = target.closest<HTMLFormElement>("[data-edit-category-form]");
  if (!form) return;

  event.preventDefault();
  const categoryId = Number(form.dataset.editCategoryForm);
  const category = categories.find(item => Number(item.category_id) === categoryId);
  const input = form.querySelector<HTMLInputElement>("input[name='categoryName']");
  const name = input?.value.trim() ?? "";

  if (!category || !categoryId || !name) {
    notify("Category name required", "Please enter a category name.", false);
    input?.focus();
    return;
  }

  // [CHANGE] Enforce letters and spaces only even if input validation is bypassed.
  if (!isValidCategoryName(name)) {
    notify("Invalid category name", "Category names may contain letters and spaces only. Numbers and special characters are not allowed.", false);
    input?.focus();
    return;
  }

  // [CHANGE] Category names must remain unique, ignoring case and surrounding spaces.
  const duplicate = categories.find(item =>
    Number(item.category_id) !== categoryId &&
    item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase()
  );
  if (duplicate) {
    notify("Category already exists", `A category named “${name}” already exists.`, false);
    input?.focus();
    return;
  }

  if (name === category.name) {
    editingCategoryId = null;
    renderCategoryManagement();
    return;
  }

  const confirmed = await confirmAction(
    "Save category changes?",
    `Rename “${category.name}” to “${name}”? Existing menu items will keep their category association.`,
    "Save changes"
  );
  if (!confirmed) return;

  try {
    const { error } = await supabase.from("menu_categories")
      .update({ name })
      .eq("category_id", categoryId);
    if (error) throw error;

    editingCategoryId = null;
    await load();
    notify("Category updated", `The category is now named “${name}”. Existing menu items have been preserved.`, true);
  } catch (error) {
    notify("Could not update category", error instanceof Error ? error.message : "Please try again.", false);
  }
});

// ==========================================
// DISH FORM RESET AND IMAGE PREVIEW
// ==========================================

function resetDish(): void {
  const form = $("#menuForm") as HTMLFormElement | null;
  // [CHANGE] Remove any temporary archived-category option added for editing an existing item.
  const categorySelect = $("#dishCategory") as HTMLSelectElement | null;
  if (categorySelect) {
    categorySelect.innerHTML = categories.filter(category => category.is_active !== false).map(category => `
      <option value="${category.category_id}">${esc(category.name)}</option>
    `).join("");
  }
  form?.reset();

  const itemId = $("#menuItemId") as HTMLInputElement | null;
  if (itemId) itemId.value = "";

  const preview = $("#dishPreview");
  if (preview) {
    preview.innerHTML = '<img src="/forkful-image-fallback.svg" alt="Default pasta dish image preview">';
  }
}

$("#resetDish")?.addEventListener("click", resetDish);

$("#dishImage")?.addEventListener("change", () => {
  const file = ($("#dishImage") as HTMLInputElement).files?.[0];
  const preview = $("#dishPreview");
  if (!preview) return;

  if (!file) {
    preview.innerHTML = '<img src="/forkful-image-fallback.svg" alt="Default pasta dish image preview">';
    return;
  }

  const image = document.createElement("img");
  image.src = URL.createObjectURL(file);
  preview.replaceChildren(image);
});

// ==========================================
// ADD OR EDIT MENU ITEM
// ==========================================

$("#menuForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  const itemId = ($("#menuItemId") as HTMLInputElement).value;
  const file = ($("#dishImage") as HTMLInputElement).files?.[0];
  const existing = dishes.find(dish => dish.menu_item_id === Number(itemId));

  const name = ($("#dishName") as HTMLInputElement).value.trim();
  const description = ($("#dishDescription") as HTMLTextAreaElement).value.trim();
  const price = Number(($("#dishPrice") as HTMLInputElement).value);
  const categoryId = Number(($("#dishCategory") as HTMLSelectElement).value);
  const sortOrder = Number(( $("#dishSort") as HTMLInputElement).value) || 0;

  if (!name) {
    notify("Dish name required", "Please enter the menu item name.", false);
    return;
  }

  if (!Number.isFinite(price) || price < 0) {
    notify("Invalid price", "Please enter a valid menu item price.", false);
    return;
  }

  if (!categoryId) {
    notify("Category required", "Please select a menu category.", false);
    return;
  }

  if (!existing && !file) {
    notify("Dish image required", "Please upload an image for this new menu item.", false);
    return;
  }

  const isEditing = Boolean(itemId);
  const confirmed = await confirmAction(
    isEditing ? "Save menu changes?" : "Add this menu item?",
    isEditing
      ? `Are you sure you want to save the changes to “${name}”?`
      : `Are you sure you want to add “${name}” to the customer menu?`,
    isEditing ? "Save changes" : "Add menu item"
  );
  if (!confirmed) return;

  const saveButton = $("#saveDishButton") as HTMLButtonElement | null;
  if (saveButton) {
    saveButton.disabled = true;
    saveButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…';
  }

  try {
    let imageUrl = existing?.image_url || "";

    if (file) {
      uploadFile(file, 8 * 1024 * 1024, ["image/jpeg", "image/png", "image/webp"]);
      imageUrl = await upload(file, "menu-images");
    }

    if (!imageUrl) {
      throw new Error("Please upload a dish image.");
    }

    const payload = {
      name,
      description,
      price,
      category_id: categoryId,
      sort_order: sortOrder,
      image_url: imageUrl
    };

    const result = isEditing
      ? await supabase.from("menu_items").update(payload).eq("menu_item_id", Number(itemId))
      : await supabase.from("menu_items").insert(payload);

    if (result.error) throw result.error;

    closeDialog("#dishModal");
    resetDish();
    await load();

    notify(
      isEditing ? "Menu item updated successfully" : "Menu item added successfully",
      isEditing
        ? `The changes to “${name}” have been saved.`
        : `“${name}” has been added to the customer menu.`,
      true
    );
  } catch (error) {
    notify("Could not save menu item", error instanceof Error ? error.message : "Please try again.", false);
  } finally {
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save menu item';
    }
  }
});

// ==========================================
// FILTER MENU ITEMS
// ==========================================

$("#menuCategoryFilter")?.addEventListener("change", renderDishes);

// ==========================================
// EDIT, TOGGLE AVAILABILITY, DELETE MENU ITEM
// ==========================================

$("#menuManagerGrid")?.addEventListener("click", async event => {
  const target = event.target as HTMLElement;
  const editButton = target.closest<HTMLButtonElement>("[data-edit]");
  const toggleButton = target.closest<HTMLButtonElement>("[data-toggle]");
  const deleteButton = target.closest<HTMLButtonElement>("[data-delete]");

  try {
    if (editButton) {
      const dish = dishes.find(item => item.menu_item_id === Number(editButton.dataset.edit));
      if (!dish) return;

      ($("#menuItemId") as HTMLInputElement).value = String(dish.menu_item_id);
      ($("#dishName") as HTMLInputElement).value = dish.name;
      ($("#dishDescription") as HTMLTextAreaElement).value = dish.description;
      ($("#dishPrice") as HTMLInputElement).value = String(dish.price);
      const dishCategory = $("#dishCategory") as HTMLSelectElement;
      const existingCategory = categories.find(category => Number(category.category_id) === Number(dish.category_id));
      if (existingCategory && existingCategory.is_active === false && !Array.from(dishCategory.options).some(option => option.value === String(dish.category_id))) {
        const archivedOption = document.createElement("option");
        archivedOption.value = String(existingCategory.category_id);
        archivedOption.textContent = `${existingCategory.name} (archived)`;
        dishCategory.append(archivedOption);
      }
      dishCategory.value = String(dish.category_id);
      ($("#dishSort") as HTMLInputElement).value = String(dish.sort_order);

      const preview = $("#dishPreview");
      if (preview) {
        const image = document.createElement("img");
        image.src = dish.image_url || "/forkful-image-fallback.svg";
        image.alt = `${dish.name} pasta dish at Forkful Pasta Bar`;
        image.addEventListener("error", () => {
          image.onerror = null;
          image.src = "/forkful-image-fallback.svg";
        }, { once: true });
        preview.replaceChildren(image);
      }

      const title = $("#dishModalTitle");
      const saveButton = $("#saveDishButton");
      if (title) title.textContent = "Edit menu item";
      if (saveButton) saveButton.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save changes';

      showDialog("#dishModal");
      return;
    }

    if (toggleButton) {
      const dish = dishes.find(item => item.menu_item_id === Number(toggleButton.dataset.toggle));
      if (!dish) return;

      const nextAvailability = !dish.is_available;
      const confirmed = await confirmAction(
        nextAvailability ? "Make this dish available?" : "Mark this dish unavailable?",
        nextAvailability
          ? `“${dish.name}” will become available to customers.`
          : `“${dish.name}” will be marked unavailable to customers.`,
        "Confirm"
      );
      if (!confirmed) return;

      const { error } = await supabase
        .from("menu_items")
        .update({ is_available: nextAvailability })
        .eq("menu_item_id", dish.menu_item_id);
      if (error) throw error;

      await load();
      notify("Availability updated", `“${dish.name}” is now ${nextAvailability ? "available" : "unavailable"}.`, true);
      return;
    }

    if (deleteButton) {
      const dish = dishes.find(item => item.menu_item_id === Number(deleteButton.dataset.delete));
      if (!dish) return;

      const confirmed = await confirmAction(
        "Delete this menu item?",
        `Are you sure you want to permanently delete “${dish.name}”? This action cannot be undone.`,
        "Delete menu item"
      );
      if (!confirmed) return;

      const { error } = await supabase
        .from("menu_items")
        .delete()
        .eq("menu_item_id", dish.menu_item_id);
      if (error) throw error;

      await load();
      notify("Menu item deleted", `“${dish.name}” has been removed from the menu.`, true);
    }
  } catch (error) {
    notify("Menu action failed", error instanceof Error ? error.message : "Please try again.", false);
  }
});

// ==========================================
// LOGOUT AND INITIALIZE
// ==========================================

$("#logoutButton")?.addEventListener("click", () => {
  void logoutAdmin();
});

(async () => {
  try {
    if (await verify()) {
      await load();
      await initializeReviewManager({ notify, confirmAction, esc });
    }
  } catch (error) {
    ["heroList", "menuManagerGrid", "customerReviewsList", "landingReviewsList"].forEach(id => {
      const area = document.getElementById(id);
      finishSkeleton(area);
      if (area && area.querySelector(".skeleton")) area.textContent = "Content could not be loaded.";
    });
    notify(
      "Could not load content manager",
      error instanceof Error ? error.message : "Please refresh the page and try again.",
      false
    );
  }
})();