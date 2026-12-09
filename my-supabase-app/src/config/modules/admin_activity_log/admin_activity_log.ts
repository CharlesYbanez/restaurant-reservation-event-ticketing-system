import { showTableSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { logoutAdmin, protectAdminBackForwardCache } from "../shared/adminSession.ts";
import { showResultModal, setButtonLoading, type ResultModalType } from "../shared/forkfulUI.ts";

protectAdminBackForwardCache();

type LogRow = {
  log_id: number;
  actor_employee_code: string | null;
  actor_role: string | null;
  module: string;
  action: string;
  description: string;
  details: Record<string, unknown>;
  created_at: string;
};

type LogPageResult = { total_count: number; rows: LogRow[] };
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const rows = $("#logRows") as HTMLTableSectionElement;
const pageSize = 30;
let page = 0;
let totalCount = 0;
let searchTimer: number | undefined;
let requestSequence = 0;

function esc(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}
function setMessage(value: string, type:ResultModalType="error") {
  const node=$("#pageMessage");
  if(!value){if(node)node.textContent="";return;}
  if(value.startsWith("Loading ")||value.startsWith("Preparing ")){if(node)node.textContent=value;return;}
  if(node)node.textContent="";
  showResultModal(value,type,type==="success"?"Success":"Activity log");
}

async function verifyAdmin() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) { location.href = "../staff_login/staff_login.html"; return false; }

  // This existing RPC checks employee linkage, active status, and role in one DB request.
  const { data: role, error: roleError } = await supabase.rpc("current_employee_role");
  if (roleError || !role) {
    try { await supabase.functions.invoke("employee-admin", { body: { action: "log_auth_event", auth_action: "logout" } }); } catch {}
    await supabase.auth.signOut();
    location.href = "../staff_login/staff_login.html";
    return false;
  }
  if (!["Admin", "Superadmin"].includes(String(role))) {
    location.href = "../staff_dashboard/staff_dashboard.html";
    return false;
  }
  return true;
}

function queryArgs(pageNumber: number, limit: number) {
  const search = ($("#searchInput") as HTMLInputElement).value.trim();
  const role = ($("#roleFilter") as HTMLSelectElement).value;
  const module = ($("#moduleFilter") as HTMLSelectElement).value;
  const action = ($("#actionFilter") as HTMLSelectElement).value;
  const from = ($("#fromDate") as HTMLInputElement).value;
  const to = ($("#toDate") as HTMLInputElement).value;
  return {
    p_search: search || null,
    p_role: role === "all" ? null : role,
    p_module: module === "all" ? null : module,
    p_action: action === "all" ? null : action,
    p_from: from || null,
    p_to: to || null,
    p_page: pageNumber,
    p_page_size: limit,
  };
}

async function requestPage(pageNumber: number, limit: number): Promise<LogPageResult> {
  const { data, error } = await supabase.rpc("admin_search_activity_logs", queryArgs(pageNumber, limit));
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object") throw new Error("The activity-log search returned an unexpected response.");
  const result = data as LogPageResult;
  return { total_count: Number(result.total_count ?? 0), rows: Array.isArray(result.rows) ? result.rows : [] };
}

function render(logRows: LogRow[]) {
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  page = Math.min(page, pageCount - 1);
  setLoadedText($("#resultCount"), `${totalCount} matching log record(s) · showing ${logRows.length}`);
  $("#pageNumber")!.textContent = `Page ${page + 1} of ${pageCount}`;
  ($("#prevPage") as HTMLButtonElement).disabled = page === 0;
  ($("#nextPage") as HTMLButtonElement).disabled = page >= pageCount - 1;

  if (!logRows.length) {
    rows.innerHTML = '<tr><td colspan="6" class="empty-state">No activity matches these filters.</td></tr>';
    return;
  }
  rows.innerHTML = logRows.map(row => `<tr>
    <td>${new Date(row.created_at).toLocaleString()}</td>
    <td><strong>${esc(row.actor_employee_code ?? "System / Bootstrap")}</strong></td>
    <td>${esc(row.actor_role ?? "—")}</td>
    <td>${esc(row.module)}</td>
    <td><span class="badge text-bg-light">${esc(row.action)}</span></td>
    <td>${esc(row.description)}</td>
  </tr>`).join("");
}

async function loadPage() {
  const sequence = ++requestSequence;
  setMessage("Loading activity logs…");
  showTableSkeleton(rows, 6, 5);
  let result: LogPageResult;
  try { result = await requestPage(page, pageSize); }
  catch (error) {
    finishSkeleton(rows);
    setLoadedText($("#resultCount"), "Activity logs unavailable");
    rows.innerHTML = '<tr><td colspan="6" class="empty-state">Activity logs could not be loaded.</td></tr>';
    throw error;
  }
  if (sequence !== requestSequence) return;
  totalCount = result.total_count;
  // If filters reduce the number of pages, request the last valid page rather than showing an empty page.
  const maxPage = Math.max(0, Math.ceil(totalCount / pageSize) - 1);
  if (page > maxPage) { page = maxPage; return loadPage(); }
  setMessage("");
  finishSkeleton(rows);
  render(result.rows);
}
function applyFilters() { page = 0; void loadPage().catch(error => setMessage(error instanceof Error ? error.message : "Could not load activity logs.")); }

$("#applyFilters")?.addEventListener("click", applyFilters);
$("#clearFilters")?.addEventListener("click", () => {
  for (const id of ["searchInput", "fromDate", "toDate"]) ($("#" + id) as HTMLInputElement).value = "";
  for (const id of ["roleFilter", "moduleFilter", "actionFilter"]) ($("#" + id) as HTMLSelectElement).value = "all";
  applyFilters();
});
$("#searchInput")?.addEventListener("input", () => {
  if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => { searchTimer = undefined; applyFilters(); }, 300);
});
$("#prevPage")?.addEventListener("click", () => { if (page > 0) { page--; void loadPage().catch(error => setMessage(error instanceof Error ? error.message : "Could not load activity logs.")); } });
$("#nextPage")?.addEventListener("click", () => { if ((page + 1) * pageSize < totalCount) { page++; void loadPage().catch(error => setMessage(error instanceof Error ? error.message : "Could not load activity logs.")); } });

// Export retrieves every record matching the current filters and formats it as an owner-friendly workbook.
function excelColumnName(index: number) {
  let name = "";
  while (index > 0) {
    const remainder = (index - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    index = Math.floor((index - 1) / 26);
  }
  return name;
}

function displayLabel(value: unknown) {
  return String(value ?? "").replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase());
}

function detailsSummary(details: Record<string, unknown> | null | undefined) {
  if (!details || typeof details !== "object" || !Object.keys(details).length) return "No additional details";
  return Object.entries(details).map(([key, value]) => {
    const rendered = value === null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return `${displayLabel(key)}: ${rendered}`;
  }).join(" | ");
}

function styleActivitySheet(sheet: any, title: string, subtitle: string, headers: string[], dataRows: unknown[][], widths: number[], freezeColumns = 0) {
  const lastColumn = excelColumnName(headers.length);
  sheet.mergeCells(`A1:${lastColumn}1`);
  sheet.getCell("A1").value = title;
  sheet.getCell("A1").font = { name: "Aptos Display", size: 19, bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF651B1B" } };
  sheet.getCell("A1").alignment = { vertical: "middle", horizontal: "left" };
  sheet.getRow(1).height = 34;
  sheet.mergeCells(`A2:${lastColumn}2`);
  sheet.getCell("A2").value = subtitle;
  sheet.getCell("A2").font = { name: "Aptos", size: 10, color: { argb: "FF6B5550" }, italic: true };
  sheet.getCell("A2").alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(2).height = 27;
  sheet.mergeCells(`A4:${lastColumn}4`);
  sheet.getCell("A4").value = "Tip: Use the filter arrows in the heading row to find an employee, action, module, date, or activity description.";
  sheet.getCell("A4").font = { name: "Aptos", size: 9, color: { argb: "FF755C53" } };
  sheet.getCell("A4").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF4E8" } };
  sheet.getCell("A4").alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(4).height = 25;
  sheet.getRow(5).values = headers;
  const header = sheet.getRow(5);
  header.height = 38;
  header.eachCell((cell: any) => {
    cell.font = { name: "Aptos", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF8B302B" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = { bottom: { style: "medium", color: { argb: "FFC99B59" } } };
  });
  if (dataRows.length) sheet.addRows(dataRows);
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  const lastRow = Math.max(5, 5 + dataRows.length);
  for (let rowNumber = 6; rowNumber <= lastRow; rowNumber++) {
    const row = sheet.getRow(rowNumber);
    row.height = sheet.name === "Activity Details" ? 68 : 34;
    row.eachCell((cell: any) => {
      cell.font = { name: "Aptos", size: 10, color: { argb: "FF342523" } };
      cell.alignment = { vertical: "top", wrapText: true };
      cell.border = { bottom: { style: "hair", color: { argb: "FFE9DED7" } } };
      if (rowNumber % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFAF6" } };
    });
  }
  sheet.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: headers.length } };
  sheet.views = [{ state: "frozen", ySplit: 5, xSplit: freezeColumns, topLeftCell: `${excelColumnName(freezeColumns + 1)}6` }];
  sheet.properties.tabColor = { argb: "FF8B302B" };
}

function actionColor(action: unknown) {
  const value = String(action ?? "").toLowerCase();
  if (value.includes("delete") || value.includes("reject") || value.includes("cancel") || value.includes("deactivat")) {
    return { fill: "FFFCE4E4", font: "FF9B2C2C" };
  }
  if (value.includes("create") || value.includes("approv") || value.includes("reactivat") || value.includes("success")) {
    return { fill: "FFE4F2E8", font: "FF23613B" };
  }
  if (value.includes("payment") || value.includes("refund")) {
    return { fill: "FFFFE9D9", font: "FF9A4C16" };
  }
  return { fill: "FFF1E9E3", font: "FF6B514A" };
}

async function downloadActivityExcel() {
  const button = $("#exportButton") as HTMLButtonElement | null;
  if (!button) return;
  setButtonLoading(button, true, "Preparing Excel…");
  setMessage("Preparing the complete activity-log workbook…");

  try {
    // Keep one filter snapshot for every page so the workbook matches the active table filters.
    const exportArgs = queryArgs(0, 200);
    const fetchExportPage = async (pageNumber: number): Promise<LogPageResult> => {
      const { data, error } = await supabase.rpc("admin_search_activity_logs", {
        ...exportArgs,
        p_page: pageNumber,
        p_page_size: 200,
      });
      if (error) throw new Error(error.message);
      if (!data || typeof data !== "object") throw new Error("The activity-log export returned an unexpected response.");
      const result = data as LogPageResult;
      return { total_count: Number(result.total_count ?? 0), rows: Array.isArray(result.rows) ? result.rows : [] };
    };

    const first = await fetchExportPage(0);
    const allRows = [...first.rows];
    const pageCount = Math.ceil(first.total_count / 200);
    for (let pageNumber = 1; pageNumber < pageCount; pageNumber++) {
      const next = await fetchExportPage(pageNumber);
      allRows.push(...next.rows);
    }

    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Forkful Pasta Bar";
    workbook.subject = "Employee and system activity audit log";
    workbook.title = "Forkful Activity Log Report";
    workbook.created = new Date();
    workbook.modified = new Date();

    const selectedSearch = exportArgs.p_search || "All activity";
    const selectedRole = exportArgs.p_role || "All roles";
    const selectedModule = exportArgs.p_module || "All modules";
    const selectedAction = exportArgs.p_action || "All actions";
    const selectedDates = exportArgs.p_from || exportArgs.p_to
      ? `${exportArgs.p_from || "Beginning"} to ${exportArgs.p_to || "Today"}`
      : "All dates";
    const filterDescription = `Filters: ${selectedSearch} | ${selectedRole} | ${selectedModule} | ${selectedAction} | ${selectedDates}`;
    const preparedAt = new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" });

    const historyHeaders = ["Log ID", "Date / Time", "Actor / Employee ID", "Role", "Module", "Action", "Description", "Details Summary"];
    const historyRows = allRows.map(row => [
      row.log_id,
      row.created_at ? new Date(row.created_at) : null,
      row.actor_employee_code || "System / Bootstrap",
      row.actor_role || "—",
      displayLabel(row.module),
      displayLabel(row.action),
      row.description || "",
      detailsSummary(row.details),
    ]);
    const detailHeaders = ["Log ID", "Date / Time", "Actor / Employee ID", "Role", "Module", "Action", "Description", "Complete Details (JSON)"];
    const detailRows = allRows.map(row => [
      row.log_id,
      row.created_at ? new Date(row.created_at) : null,
      row.actor_employee_code || "System / Bootstrap",
      row.actor_role || "—",
      displayLabel(row.module),
      displayLabel(row.action),
      row.description || "",
      JSON.stringify(row.details ?? {}, null, 2),
    ]);

    const overview = workbook.addWorksheet("Overview", { properties: { tabColor: { argb: "FFC99B59" } } });
    overview.columns = [
      { width: 25 }, { width: 16 }, { width: 4 }, { width: 25 }, { width: 16 }, { width: 4 },
      { width: 25 }, { width: 16 }, { width: 4 }, { width: 25 }, { width: 16 },
    ];
    overview.mergeCells("A1:K1");
    overview.getCell("A1").value = "FORKFUL PASTA BAR  |  ACTIVITY LOG REPORT";
    overview.getCell("A1").font = { name: "Aptos Display", size: 19, bold: true, color: { argb: "FFFFFFFF" } };
    overview.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF651B1B" } };
    overview.getCell("A1").alignment = { vertical: "middle" };
    overview.getRow(1).height = 36;
    overview.mergeCells("A2:K2");
    overview.getCell("A2").value = `${filterDescription}  |  Prepared ${preparedAt}`;
    overview.getCell("A2").font = { name: "Aptos", size: 9, color: { argb: "FF6B5550" }, italic: true };
    overview.getCell("A2").alignment = { vertical: "middle", wrapText: true };
    overview.getRow(2).height = 30;

    const roleCounts = new Map<string, number>();
    const moduleCounts = new Map<string, number>();
    const actionCounts = new Map<string, number>();
    for (const row of allRows) {
      const role = row.actor_role || "System / Bootstrap";
      const module = displayLabel(row.module);
      const action = displayLabel(row.action);
      roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1);
      moduleCounts.set(module, (moduleCounts.get(module) ?? 0) + 1);
      actionCounts.set(action, (actionCounts.get(action) ?? 0) + 1);
    }

    const cards = [
      { label: "TOTAL ACTIVITY RECORDS", labelRange: "A4:B4", valueRange: "A5:B6", value: allRows.length, formula: `COUNTA('Activity History'!$A$6:$A$${Math.max(6, 5 + allRows.length)})` },
      { label: "ADMIN ACTIONS", labelRange: "D4:E4", valueRange: "D5:E6", value: roleCounts.get("Admin") ?? 0, formula: `COUNTIF('Activity History'!$D$6:$D$${Math.max(6, 5 + allRows.length)},"Admin")` },
      { label: "SUPERADMIN ACTIONS", labelRange: "G4:H4", valueRange: "G5:H6", value: roleCounts.get("Superadmin") ?? 0, formula: `COUNTIF('Activity History'!$D$6:$D$${Math.max(6, 5 + allRows.length)},"Superadmin")` },
      { label: "STAFF ACTIONS", labelRange: "J4:K4", valueRange: "J5:K6", value: roleCounts.get("Staff") ?? 0, formula: `COUNTIF('Activity History'!$D$6:$D$${Math.max(6, 5 + allRows.length)},"Staff")` },
    ];
    for (const card of cards) {
      overview.mergeCells(card.labelRange);
      overview.mergeCells(card.valueRange);
      const label = overview.getCell(card.labelRange.split(":")[0]);
      label.value = card.label;
      label.font = { name: "Aptos", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
      label.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF8B302B" } };
      label.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      const value = overview.getCell(card.valueRange.split(":")[0]);
      value.value = { formula: card.formula, result: card.value };
      value.font = { name: "Aptos Display", size: 21, bold: true, color: { argb: "FF471B1B" } };
      value.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF4E8" } };
      value.alignment = { horizontal: "center", vertical: "middle" };
      value.numFmt = "#,##0";
    }
    overview.getRow(4).height = 25;
    overview.getRow(5).height = 31;
    overview.getRow(6).height = 22;

    const writeBreakdown = (title: string, startColumn: number, entries: [string, number][]) => {
      const endColumn = startColumn + 1;
      const startLetter = excelColumnName(startColumn);
      const endLetter = excelColumnName(endColumn);
      overview.mergeCells(`${startLetter}8:${endLetter}8`);
      const titleCell = overview.getCell(8, startColumn);
      titleCell.value = title.toUpperCase();
      titleCell.font = { name: "Aptos", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF651B1B" } };
      titleCell.alignment = { vertical: "middle" };
      overview.getCell(9, startColumn).value = title === "Role Breakdown" ? "Role" : title === "Module Breakdown" ? "Module" : "Action";
      overview.getCell(9, endColumn).value = "Records";
      for (const column of [startColumn, endColumn]) {
        const cell = overview.getCell(9, column);
        cell.font = { name: "Aptos", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF8B302B" } };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      }
      entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      if (!entries.length) entries.push(["No records", 0]);
      entries.forEach(([label, count], index) => {
        const rowNumber = 10 + index;
        overview.getCell(rowNumber, startColumn).value = label;
        overview.getCell(rowNumber, endColumn).value = count;
        for (const column of [startColumn, endColumn]) {
          const cell = overview.getCell(rowNumber, column);
          cell.font = { name: "Aptos", size: 10, color: { argb: "FF342523" } };
          cell.alignment = { vertical: "middle", wrapText: true };
          if (index % 2 === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFAF6" } };
        }
      });
    };
    writeBreakdown("Role Breakdown", 1, [...roleCounts.entries()]);
    writeBreakdown("Module Breakdown", 4, [...moduleCounts.entries()]);
    writeBreakdown("Action Breakdown", 7, [...actionCounts.entries()]);

    const guideStartRow = 13 + Math.max(1, roleCounts.size, moduleCounts.size, actionCounts.size);
    overview.mergeCells(`A${guideStartRow}:K${guideStartRow}`);
    overview.getCell(`A${guideStartRow}`).value = "HOW TO USE THIS WORKBOOK";
    overview.getCell(`A${guideStartRow}`).font = { name: "Aptos", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
    overview.getCell(`A${guideStartRow}`).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF651B1B" } };
    const guide = [
      ["1. Overview", "This page summarizes how many activity records were found and groups them by role, module, and action."],
      ["2. Activity History", "Use the filter arrows to find an activity by employee ID, role, module, action, date, or description."],
      ["3. Activity Details", "This page contains the complete details saved with every activity record. Match the Log ID to the Activity History sheet."],
      ["Export filters", "The workbook follows the filters selected on the Activity Log page. Clear the filters there to export all available records."],
    ];
    guide.forEach(([label, description], index) => {
      const rowNumber = guideStartRow + 1 + index;
      overview.mergeCells(`A${rowNumber}:C${rowNumber}`);
      overview.mergeCells(`D${rowNumber}:K${rowNumber}`);
      overview.getCell(`A${rowNumber}`).value = label;
      overview.getCell(`D${rowNumber}`).value = description;
      overview.getCell(`A${rowNumber}`).font = { name: "Aptos", size: 10, bold: true, color: { argb: "FF651B1B" } };
      overview.getCell(`D${rowNumber}`).font = { name: "Aptos", size: 10, color: { argb: "FF4B3935" } };
      overview.getCell(`A${rowNumber}`).alignment = { vertical: "middle", wrapText: true };
      overview.getCell(`D${rowNumber}`).alignment = { vertical: "middle", wrapText: true };
      if (index % 2 === 0) {
        overview.getCell(`A${rowNumber}`).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF4E8" } };
        overview.getCell(`D${rowNumber}`).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF4E8" } };
      }
      overview.getRow(rowNumber).height = 30;
    });
    overview.views = [{ state: "frozen", ySplit: 2 }];
    overview.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1 };

    const historySheet = workbook.addWorksheet("Activity History");
    styleActivitySheet(historySheet, "ACTIVITY HISTORY", `Easy-to-read activity list | ${allRows.length} record(s) | ${filterDescription}`, historyHeaders, historyRows, [13, 23, 23, 16, 19, 22, 48, 60], 1);
    historySheet.getColumn(2).numFmt = "dd mmm yyyy, hh:mm";
    for (let rowNumber = 6; rowNumber <= 5 + historyRows.length; rowNumber++) {
      const cell = historySheet.getCell(rowNumber, 6);
      const color = actionColor(cell.value);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color.fill } };
      cell.font = { name: "Aptos", size: 10, bold: true, color: { argb: color.font } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    }
    historySheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    historySheet.headerFooter = { oddFooter: "&BForkful Pasta Bar | Activity History&B  Page &P of &N" };

    const detailsSheet = workbook.addWorksheet("Activity Details");
    styleActivitySheet(detailsSheet, "COMPLETE ACTIVITY DETAILS", "Complete record contents saved by Forkful. Match the Log ID with the Activity History sheet.", detailHeaders, detailRows, [13, 23, 23, 16, 19, 22, 48, 90], 1);
    detailsSheet.getColumn(2).numFmt = "dd mmm yyyy, hh:mm";
    for (let rowNumber = 6; rowNumber <= 5 + detailRows.length; rowNumber++) {
      detailsSheet.getRow(rowNumber).height = 90;
      detailsSheet.getCell(rowNumber, 8).alignment = { vertical: "top", wrapText: true };
    }
    detailsSheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Forkful_Activity_Log_${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setMessage(`Downloaded an organized Excel report with ${allRows.length} activity record(s).`, "success");
  } catch (error) {
    setMessage(error instanceof Error ? `Excel export failed: ${error.message}` : "Excel export failed. Please try again.");
  } finally {
    setButtonLoading(button, false);
  }
}

$("#exportButton")?.addEventListener("click", () => { void downloadActivityExcel(); });

$("#logoutButton")?.addEventListener("click", async () => {
  try { await logoutAdmin(); }
  catch (error) { setMessage(error instanceof Error ? error.message : "Unable to sign out."); }
});

(async () => {
  try { if (await verifyAdmin()) await loadPage(); }
  catch (error) { setMessage(error instanceof Error ? error.message : "Could not load activity logs."); }
})();