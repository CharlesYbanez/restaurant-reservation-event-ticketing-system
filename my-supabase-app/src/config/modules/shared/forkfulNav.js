/* FORKFUL: shared accessible mobile navigation for customer, staff and admin pages. */
(() => {
  const header = document.querySelector("header");
  if (!header) return;
  const nav = header.querySelector("nav.nav-icons, nav.nav-menu");
  if (!nav) return;

  // FORKFUL: provide mobile text labels for staff/admin icon-only navigation.
  nav.querySelectorAll("a.nav-btn").forEach(link => {
    if (link.querySelector(".forkful-nav-label")) return;
    const label = link.getAttribute("aria-label") || link.getAttribute("title");
    if (!label) return;
    const labelElement = document.createElement("span");
    labelElement.className = "forkful-nav-label";
    labelElement.textContent = label;
    labelElement.setAttribute("aria-hidden", "true");
    const icon = link.querySelector("i");
    if (icon) icon.insertAdjacentElement("afterend", labelElement);
    else link.appendChild(labelElement);
  });

  if (header.querySelector(".site-nav") || header.querySelector(".nav-toggle")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "forkful-nav-toggle";
  button.setAttribute("aria-label", "Open navigation menu");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", "forkfulMobileNavigation");
  button.innerHTML = '<span></span><span></span><span></span>';
  nav.id ||= "forkfulMobileNavigation";
  nav.insertAdjacentElement("beforebegin", button);
  const close = () => {
    nav.classList.remove("forkful-nav-open");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "Open navigation menu");
  };
  button.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") !== "true";
    nav.classList.toggle("forkful-nav-open", open);
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  });
  nav.addEventListener("click", event => {
    if (event.target instanceof Element && event.target.closest("a")) close();
  });
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
  document.addEventListener("click", event => {
    if (event.target instanceof Node && !header.contains(event.target)) close();
  });
  window.addEventListener("resize", () => { if (window.innerWidth > 760) close(); }, { passive: true });
})();
