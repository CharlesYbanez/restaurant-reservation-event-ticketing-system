import { getMenu, getMenuCategories } from "../../../services/menuService";
import type { MenuItem } from "../../../services/types";

const CURRENCY = "₱"; // use "P" to match the Figma glyph exactly
const FALLBACK_DISH_IMAGE = "/forkful-image-fallback.svg";
const categoryLabel = (value: string) => ["Red Sauce", "White Sauce", "Oil-Based"].includes(value) ? "Main Course (Pasta)" : value;
const categoryOrder = ["Appetizers", "Main Course (Pasta)", "Desserts", "Drinks"];
const categoryRank = (value: string) => { const rank = categoryOrder.indexOf(categoryLabel(value)); return rank < 0 ? categoryOrder.length : rank; };

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createCard(item: MenuItem): HTMLElement {
  const card = el("article", "pasta-card");

  const img = el("img", "pasta-card__img");
  img.src = item.image || FALLBACK_DISH_IMAGE;
  img.alt = item.alt || `${item.name} pasta dish at Forkful Pasta Bar`;
  img.loading = "lazy";
  img.addEventListener("error", () => {
    img.onerror = null;
    img.src = "/forkful-image-fallback.svg";
  }, { once: true });

  const price = el("p", "pasta-card__price");
  price.append(
    el("strong", "", "Price:"),
    el("span", "", item.price === null ? "—" : `${CURRENCY} ${item.price}`)
  );

  if (item.is_available === false) {
    card.classList.add("is-unavailable");
    const badge = el("span", "pasta-card__availability", "Unavailable");
    card.append(badge);
  }
  card.append(
    img,
    el("h2", "pasta-card__name", item.name),
    el("p", "pasta-card__desc", item.description),
    price
  );
  return card;
}

async function init() {
  const grid = byId<HTMLElement>("pasta-grid");
  const select = byId<HTMLSelectElement>("sauce-filter");
  if (!grid || !select) return;

  let items: MenuItem[] = [];

  const render = () => {
    const visible = (select.value === "all" ? items : items.filter(i => categoryLabel(i.category) === select.value))
      .slice().sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || a.name.localeCompare(b.name));
    grid.replaceChildren();
    if (visible.length === 0) {
      grid.append(el("p", "menu__empty", "No menu items available in this category."));
      return;
    }
    visible.forEach(i => grid.append(createCard(i)));
  };

  select.addEventListener("change", () => {
    select.classList.toggle("is-selected", select.value !== "all");
    render();
  });

  grid.append(el("p", "menu__empty", "Loading menu…"));
  const [menu, categoryResult] = await Promise.all([getMenu(), getMenuCategories()]);
  if (menu.error || !menu.data) {
    console.error("Could not load menu:", menu.error);
    grid.replaceChildren(el("p", "menu__empty", "Sorry, the menu could not be loaded."));
    return;
  }
  items = menu.data;
  // [CHANGE] Use only active categories from menu_categories; deriving filters
  // from menu items would make archived categories reappear when the list is empty.
  const categories = categoryResult.data ?? [];
  select.innerHTML = '<option value="all">All categories</option>' +
    [...new Set(categories.map(categoryLabel))].sort((a, b) => categoryRank(a) - categoryRank(b)).map(category => `<option value="${category.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">${category}</option>`).join("");
  render();
}

void init();