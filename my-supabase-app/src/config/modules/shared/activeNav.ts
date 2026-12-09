// FORKFUL: Highlight the navigation link that matches the current page filename.
const currentFile = decodeURIComponent(window.location.pathname.split("/").pop() || "").toLowerCase();

document.querySelectorAll<HTMLAnchorElement>("nav.nav-icons a.nav-btn[href]").forEach((link) => {
  const href = link.getAttribute("href");
  if (!href) return;

  const targetFile = decodeURIComponent(new URL(href, window.location.href).pathname.split("/").pop() || "").toLowerCase();
  const isActive = targetFile === currentFile;

  link.classList.toggle("active", isActive);
  if (isActive) link.setAttribute("aria-current", "page");
  else if (link.getAttribute("aria-current") === "page") link.removeAttribute("aria-current");
});
