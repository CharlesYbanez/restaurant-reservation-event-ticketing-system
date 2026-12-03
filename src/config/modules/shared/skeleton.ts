// FORKFUL: Shared skeleton helpers for database-backed page areas.
export function showTableSkeleton(container: HTMLElement, columns = 5, rows = 4): void {
  container.setAttribute("aria-busy", "true");
  container.innerHTML = Array.from({ length: rows }, () =>
    `<tr class="skeleton-row">${Array.from({ length: columns }, (_, index) =>
      `<td><span class="skeleton skeleton-line ${index === 0 ? "medium" : "short"}"></span></td>`
    ).join("")}</tr>`
  ).join("");
}

export function showCardSkeleton(container: HTMLElement, count = 3): void {
  container.setAttribute("aria-busy", "true");
  container.innerHTML = Array.from({ length: count }, () =>
    '<article class="skeleton-card"><span class="skeleton skeleton-line medium"></span><span class="skeleton skeleton-line"></span><span class="skeleton skeleton-line short"></span></article>'
  ).join("");
}

export function setLoadedText(element: HTMLElement | null, value: string): void {
  if (!element) return;
  element.classList.remove("skeleton", "skeleton-text");
  element.textContent = value;
}

export function finishSkeleton(container: HTMLElement | null): void {
  container?.removeAttribute("aria-busy");
}

export function showGridSkeleton(container: HTMLElement, count = 35): void {
  container.setAttribute("aria-busy", "true");
  container.innerHTML = Array.from({ length: count }, () => '<span class="skeleton skeleton-calendar-cell"></span>').join("");
}
