/**
 * Shared client-side search for Forkful data tables.
 * Tables with an existing page-specific search control opt out through
 * data-forkful-table-search="external" to avoid duplicate search bars.
 */
import { matchesDateSearch } from "./dateSearch.ts";

(() => {
  const TABLE_SELECTOR = "table";
  const READY_ATTRIBUTE = "data-forkful-table-search-ready";
  const EXTERNAL_SEARCH_SELECTOR = '[data-forkful-table-search="external"]';
  const HIDDEN_CLASS = "forkful-search-hidden";
  const tableInputs = new WeakMap();

  function filterRows(table, searchInput) {
    const query = searchInput.value.trim().toLocaleLowerCase();
    table.querySelectorAll("tbody tr").forEach((row) => {
      const cells = Array.from(row.cells);
      const rowText = (row.textContent || "")
        .replace(/\s+/g, " ")
        .trim()
        .toLocaleLowerCase();
      const dateMatch = matchesDateSearch(query, cells.map(cell => cell.textContent || ""));
      row.classList.toggle(HIDDEN_CLASS, Boolean(query) && !rowText.includes(query) && !dateMatch);
    });
  }

  function hasExternalSearch(table) {
    return Boolean(table.closest(EXTERNAL_SEARCH_SELECTOR));
  }

  function getScrollContainer(table) {
    let scrollContainer = table.closest(".table-scroll");

    if (!scrollContainer) {
      scrollContainer = document.createElement("div");
      scrollContainer.className = "table-scroll";
      table.parentNode?.insertBefore(scrollContainer, table);
      scrollContainer.appendChild(table);
    }

    return scrollContainer;
  }

  function addTableSearch(table) {
    if (!(table instanceof HTMLTableElement) || table.hasAttribute(READY_ATTRIBUTE)) return;

    const scrollContainer = getScrollContainer(table);

    // Existing page-specific search controls should remain the only search UI.
    if (hasExternalSearch(table)) {
      const previous = scrollContainer.previousElementSibling;
      if (previous?.classList.contains("forkful-table-filter")) previous.remove();
      table.setAttribute(READY_ATTRIBUTE, "external");
      return;
    }

    // Protect against the same table being scanned more than once.
    const previous = scrollContainer.previousElementSibling;
    if (previous?.classList.contains("forkful-table-filter")) {
      table.setAttribute(READY_ATTRIBUTE, "true");
      const existingInput = previous.querySelector("input");
      if (existingInput) tableInputs.set(table, existingInput);
      return;
    }

    const toolbar = document.createElement("div");
    toolbar.className = "forkful-table-filter";
    toolbar.setAttribute("data-forkful-generated", "true");

    const label = document.createElement("label");
    label.className = "forkful-table-filter-label";
    label.textContent = "Search";

    const input = document.createElement("input");
    input.type = "search";
    input.className = "forkful-table-filter-input";
    input.placeholder = "Search this table...";
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Search rows in this table");

    label.appendChild(input);
    toolbar.appendChild(label);
    scrollContainer.parentNode?.insertBefore(toolbar, scrollContainer);

    table.setAttribute(READY_ATTRIBUTE, "true");
    tableInputs.set(table, input);
    input.addEventListener("input", () => filterRows(table, input));
  }

  function scanForTables(root) {
    if (!(root instanceof Element || root instanceof Document)) return;
    if (root instanceof HTMLTableElement) addTableSearch(root);
    root.querySelectorAll?.(TABLE_SELECTOR).forEach(addTableSearch);
  }

  function start() {
    scanForTables(document);

    // Keep search attached to the same table when rows are refreshed dynamically.
    const pageObserver = new MutationObserver((records) => {
      records.forEach((record) => {
        const target = record.target;
        const containingTable = target instanceof HTMLTableElement
          ? target
          : target instanceof Element
            ? target.closest("table")
            : null;

        if (containingTable) {
          const input = tableInputs.get(containingTable);
          if (input) filterRows(containingTable, input);
        }

        record.addedNodes.forEach((node) => {
          if (node instanceof Element) scanForTables(node);
        });
      });
    });

    pageObserver.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
