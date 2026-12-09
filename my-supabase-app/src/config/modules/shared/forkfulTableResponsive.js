/* FORKFUL: shared responsive behavior for static and JavaScript-rendered tables. */
(() => {
  const TABLE_SELECTOR = "table";
  function columnType(label) {
    const text = String(label || "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
    if (/\b(date|time)\b/.test(text)) return "compact";
    if (/\b(actions?|details?|view|edit|delete|manage|approve|reject|review)\b/.test(text)) return "actions";
    if (/\b(id|code|status|price|amount|qty|quantity|guest|guests|tickets?|block|role|payment|total|refund|created|registered|paid|reference|table|capacity|sold)\b/.test(text)) return "compact";
    return "content";
  }

  function ensureScrollWrapper(table) {
    let wrapper = table.closest(".table-scroll") || table.closest(".table-responsive");
    if (!wrapper) {
      wrapper = document.createElement("div");
      const parent = table.parentNode;
      if (!parent) return null;
      parent.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    }
    wrapper.classList.add("table-responsive", "table-scroll");
    return wrapper;
  }

  function annotateColumns(table) {
    const headRows = Array.from(table.querySelectorAll("thead tr"));
    if (!headRows.length) return;
    const headRow = headRows.reduce((best, row) => row.cells.length > best.cells.length ? row : best, headRows[0]);
    const headers = Array.from(headRow.cells);
    if (!headers.length || headers.some(cell => cell.colSpan > 1)) return;

    const types = headers.map(cell => {
      const type = columnType(cell.textContent);
      cell.dataset.forkfulColumnType = type;
      return type;
    });

    Array.from(table.tBodies).forEach(body => {
      Array.from(body.rows).forEach(row => {
        if (row.cells.length !== types.length || Array.from(row.cells).some(cell => cell.colSpan > 1)) return;
        Array.from(row.cells).forEach((cell, index) => {
          cell.dataset.forkfulColumnType = types[index];
        });
      });
    });
  }

  function prepareTable(table) {
    if (!(table instanceof HTMLTableElement)) return;
    ensureScrollWrapper(table);
    annotateColumns(table);
  }

  function scan(root) {
    if (!(root instanceof Element || root instanceof Document)) return;
    if (root instanceof HTMLTableElement) prepareTable(root);
    else if (root instanceof Element) {
      const parentTable = root.closest(TABLE_SELECTOR);
      if (parentTable) prepareTable(parentTable);
    }
    root.querySelectorAll?.(TABLE_SELECTOR).forEach(prepareTable);
  }

  function start() {
    scan(document);
    const observer = new MutationObserver(records => {
      records.forEach(record => {
        const target = record.target;
        const table = target instanceof Element ? target.closest(TABLE_SELECTOR) : null;
        if (table) prepareTable(table);
        record.addedNodes.forEach(node => {
          if (node instanceof Element) scan(node);
        });
      });
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
