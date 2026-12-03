import { getMenu, getMenuCategories } from "../../../services/menuService";
import type { MenuItem } from "../../../services/types";

const CURRENCY = "₱"; // use "P" to match the Figma glyph exactly
const FALLBACK_DISH_IMAGE = "https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?auto=format&fit=crop&w=1200&q=85";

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
    const visible = select.value === "all" ? items : items.filter(i => i.category === select.value);
    grid.replaceChildren();
    if (visible.length === 0) {
      grid.append(el("p", "menu__empty", "No pasta available in this category."));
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
    categories.map(category => `<option value="${category.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">${category}</option>`).join("");
  render();
}

void init();