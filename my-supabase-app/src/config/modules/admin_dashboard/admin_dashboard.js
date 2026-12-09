import { showCardSkeleton, finishSkeleton, setLoadedText } from "../shared/skeleton.ts";
import { supabase } from "../../../supabase.ts";
import { protectAdminBackForwardCache } from "../shared/adminSession.ts";
import { matchesTextAndDateSearch } from "../shared/dateSearch.ts";

protectAdminBackForwardCache();

const modal = document.getElementById("dataModal");
const modalTitle = document.getElementById("modalTitle");
const modalBody = document.getElementById("modalBody");
const modalSearch = document.getElementById("modalSearchInput");
const loadMessage = document.getElementById("dashboardLoadMessage");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const peso = (value) => `₱${Number(value ?? 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const chartInstances = new Map();
let modalRows = [];
let currentModalType = "";

function todayPH() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((item) => item.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function shiftDate(dateValue, amount) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + amount));
  return value.toISOString().slice(0, 10);
}
function metricRange() {
  const today = todayPH();
  const period = document.getElementById("metricPeriodFilter")?.value ?? "7days";
  if (period === "custom") {
    const first = document.getElementById("metricStartDate")?.value || today;
    const last = document.getElementById("metricEndDate")?.value || today;
    return { start: first <= last ? first : last, end: first <= last ? last : first };
  }
  if (period === "today") return { start: today, end: today };
  if (period === "30days") return { start: shiftDate(today, -29), end: today };
  if (period === "month") return { start: `${today.slice(0, 7)}-01`, end: today };
  if (period === "year") return { start: `${today.slice(0, 4)}-01-01`, end: today };
  return { start: shiftDate(today, -6), end: today };
}
function dateTimeBoundary(date, endOfDay = false) {
  return `${date}T${endOfDay ? "23:59:59.999" : "00:00:00"}+08:00`;
}
function currentGranularity() {
  return document.getElementById("metricGranularityFilter")?.value ?? "daily";
}
function formatBucketLabel(value, granularity) {
  const date = new Date(`${value}T12:00:00+08:00`);
  const options = granularity === "monthly"
    ? { month: "short", year: "numeric", timeZone: "Asia/Manila" }
    : { month: "short", day: "numeric", timeZone: "Asia/Manila" };
  const label = date.toLocaleDateString("en-PH", options);
  return granularity === "weekly" ? `Week of ${label}` : label;
}
function setChartLoading(stateIds, message = "Loading…") {
  for (const id of stateIds) {
    const state = document.getElementById(id);
    const canvas = document.getElementById(id.replace("State", "Chart"));
    if (state) { state.textContent = message; state.hidden = false; }
    if (canvas) canvas.hidden = true;
  }
}
function renderLineChart(canvasId, stateId, labels, datasets, { currency = false } = {}) {
  const canvas = document.getElementById(canvasId);
  const state = document.getElementById(stateId);
  if (!canvas || !state) return;
  const values = datasets.flatMap((dataset) => dataset.data);
  const hasData = values.some((value) => Number(value) > 0);
  const previous = chartInstances.get(canvasId);
  if (previous) { previous.destroy(); chartInstances.delete(canvasId); }
  if (!hasData) {
    canvas.hidden = true;
    state.hidden = false;
    state.textContent = "No data for this range";
    return;
  }
  const ChartConstructor = window.Chart;
  if (!ChartConstructor) {
    canvas.hidden = true;
    state.hidden = false;
    state.textContent = "Chart library could not be loaded.";
    return;
  }
  canvas.hidden = false;
  state.hidden = true;
  const instance = new ChartConstructor(canvas, {
    type: "line",
    data: { labels, datasets: datasets.map((dataset) => ({
      ...dataset,
      tension: 0.34,
      borderWidth: 2.5,
      pointRadius: 2.5,
      pointHoverRadius: 5,
      fill: false,
    })) },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      hover: { mode: "index", intersect: false },
      plugins: {
        legend: { display: true, position: "bottom", labels: { usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 16 } },
        tooltip: {
          enabled: true,
          callbacks: currency ? { label: (context) => `${context.dataset.label}: ${peso(context.parsed.y)}` } : {},
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: "#736B63", maxRotation: 0, autoSkip: true, maxTicksLimit: 9 } },
        y: {
          beginAtZero: true,
          grid: { color: "#E2DACD" },
          ticks: {
            color: "#736B63",
            precision: currency ? undefined : 0,
            callback: currency ? (value) => `₱${Number(value).toLocaleString("en-PH")}` : undefined,
          },
        },
      },
    },
  });
  chartInstances.set(canvasId, instance);
}
function renderDecisionChart(canvasId, stateId, type, labels, datasets, { currency = false, legend = false, legendPosition = "bottom" } = {}) {
  const canvas = document.getElementById(canvasId);
  const state = document.getElementById(stateId);
  if (!canvas || !state) return;
  chartInstances.get(canvasId)?.destroy();
  chartInstances.delete(canvasId);
  const values = datasets.flatMap(dataset => dataset.data.map(Number));
  if (!values.some(value => value > 0)) { canvas.hidden = true; state.hidden = false; state.textContent = "No data for this range"; return; }
  if (!window.Chart) { canvas.hidden = true; state.hidden = false; state.textContent = "Chart library could not be loaded."; return; }
  canvas.hidden = false; state.hidden = true;
  const isDonut = type === "doughnut";
  const chart = new window.Chart(canvas, {
    type, data: { labels, datasets: datasets.map(dataset => ({
      ...dataset, borderWidth: isDonut ? 2 : 1.5, borderRadius: type === "bar" ? 7 : 0,
      tension: .32, pointRadius: 2.5, pointHoverRadius: 5, fill: false,
    })) },
    options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: legend, position: legendPosition, align: "center", labels: { usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 16 } },
        tooltip: { enabled: true, callbacks: currency ? { label: context => `${context.dataset.label}: ${peso(context.parsed.y ?? context.parsed)}` } : {} },
      },
      scales: isDonut ? {} : {
        x: { grid: { display: false }, ticks: { color: "#736B63", maxRotation: 0, autoSkip: true, maxTicksLimit: 9 } },
        y: { beginAtZero: true, grid: { color: "rgba(120, 101, 88, .12)" }, ticks: { color: "#736B63", precision: currency ? 2 : 0, callback: currency ? value => `₱${Number(value).toLocaleString("en-PH")}` : undefined } },
      },
    },
  });
  chartInstances.set(canvasId, chart);
}
function renderTrendCharts(data) {
  const series = data?.series ?? {};
  const granularity = currentGranularity();
  const reservations = series.reservations ?? [];
  const revenue = series.revenue ?? [];
  const labelsFor = rows => rows.map(row => formatBucketLabel(row.bucket_date, granularity));
  const revenueValues = revenue.map(row => Number(row.amount ?? 0));
  const revenueTotal = revenueValues.reduce((sum, value) => sum + value, 0);
  const firstHalf = revenueValues.slice(0, Math.ceil(revenueValues.length / 2)).reduce((sum, value) => sum + value, 0);
  const secondHalf = revenueValues.slice(Math.ceil(revenueValues.length / 2)).reduce((sum, value) => sum + value, 0);
  const revenueTrend = firstHalf > 0 ? ((secondHalf - firstHalf) / firstHalf) * 100 : null;
  const revenueSummary = document.getElementById("revenueTrendSummary");
  if (revenueSummary) revenueSummary.textContent = `Total collected: ${peso(revenueTotal)}${revenueTrend === null ? "" : ` · ${revenueTrend >= 0 ? "↑" : "↓"} ${Math.abs(revenueTrend).toFixed(1)}% in the later half`}`;
  renderDecisionChart("revenueTrendChart", "revenueTrendState", "line", labelsFor(revenue), [
    { label: "Payments collected", data: revenueValues, borderColor: "#C5A059", backgroundColor: "rgba(197,160,89,.14)" },
  ], { currency: true });
  const busiest = reservations.map(row => ({ label: formatBucketLabel(row.bucket_date, granularity), total: Number(row.total ?? 0) }));
  const peak = busiest.reduce((best, row) => row.total > best.total ? row : best, { label: "—", total: 0 });
  const busiestSummary = document.getElementById("busiestDaysSummary");
  if (busiestSummary) busiestSummary.textContent = peak.total ? `Peak: ${peak.label} · ${peak.total} reservations` : "No reservations in this period";
  renderDecisionChart("busiestDaysChart", "busiestDaysState", "bar", busiest.map(row => row.label), [
    { label: "Reservations", data: busiest.map(row => row.total), backgroundColor: "#7A1C1C" },
  ]);
  const statusRows = [
    { label: "Approved", value: reservations.reduce((sum, row) => sum + Number(row.approved ?? 0), 0), color: "#2E7D50" },
    { label: "Pending", value: reservations.reduce((sum, row) => sum + Number(row.pending ?? 0), 0), color: "#C58A2B" },
    { label: "Rejected / cancelled", value: reservations.reduce((sum, row) => sum + Number(row.rejected_cancelled ?? 0), 0), color: "#B94A48" },
    { label: "Done / no-show", value: reservations.reduce((sum, row) => sum + Number(row.completed_no_show ?? 0), 0), color: "#8B817A" },
  ].filter(row => row.value > 0);
  const statusTotal = statusRows.reduce((sum, row) => sum + row.value, 0);
  const statusSummary = document.getElementById("reservationStatusMixSummary");
  const dominant = statusRows.slice().sort((a, b) => b.value - a.value)[0];
  if (statusSummary) statusSummary.textContent = statusTotal ? `${statusTotal} requests · Most common: ${dominant.label} (${dominant.value})` : "No reservation requests in this period";
  renderDecisionChart("reservationStatusMixChart", "reservationStatusMixState", "doughnut", statusRows.map(row => row.label), [
    { label: "Reservations", data: statusRows.map(row => row.value), backgroundColor: statusRows.map(row => row.color), borderColor: "#fffdfa" },
  ], { legend: true, legendPosition: "right" });
}

async function loadMetrics() {
  const range = metricRange();
  const states = ["revenueTrendState", "busiestDaysState", "reservationStatusMixState"];
  setChartLoading(states);
  const { data, error } = await supabase.rpc("admin_dashboard_analytics", {
    p_start_date: range.start,
    p_end_date: range.end,
    p_granularity: currentGranularity(),
    p_reservation_status: document.getElementById("reservationStatusFilter")?.value ?? "all",
    p_registration_status: document.getElementById("registrationStatusFilter")?.value ?? "all",
    p_registration_payment_status: document.getElementById("registrationPaymentStatusFilter")?.value ?? "all",
  });
  if (error) throw error;
  setLoadedText(document.getElementById("totalReservationsValue"), String(data?.kpis?.reservation_count ?? 0));
  setLoadedText(document.getElementById("eventRegistrationsValue"), String(data?.kpis?.registration_count ?? 0));
  setLoadedText(document.getElementById("totalPaymentsCollected"), peso(data?.kpis?.payments_collected ?? 0));
  const rangeLabel = document.getElementById("trendsRangeLabel");
  if (rangeLabel) rangeLabel.textContent = `${range.start} – ${range.end}`;
  renderTrendCharts(data);
  if (loadMessage) loadMessage.textContent = `Live database metrics · ${range.start} to ${range.end} · ${currentGranularity()} view.`;
}

async function loadDashboard() {
  const list = document.querySelector(".activity-list");
  if (list) showCardSkeleton(list, 3);

  // Load the existing Activity Feed independently so an analytics RPC issue
  // cannot blank the feed while the KPI/trend widgets report their own error.
  const [activityResult, metricsResult] = await Promise.allSettled([
    supabase.from("activitylogdb")
      .select("log_id,actor_employee_code,actor_role,module,action,description,created_at")
      .order("created_at", { ascending: false }).limit(3),
    loadMetrics(),
  ]);

  if (list) {
    if (activityResult.status === "fulfilled" && !activityResult.value.error) {
      list.innerHTML = (activityResult.value.data ?? []).map((item, index) => `<div class="activity-item ${index ? "compact" : ""}"><div class="activity-icon"><i class="fa-solid ${index ? "fa-clock" : "fa-list-check"}"></i></div><div class="activity-content"><div class="activity-header"><strong>${escapeHtml(item.actor_employee_code ?? "System")}: ${escapeHtml(item.action)}</strong><span class="activity-time">${new Date(item.created_at).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit" })}</span></div><p class="activity-sub">${escapeHtml(item.description)}</p><div class="activity-date">${new Date(item.created_at).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" })}</div></div></div>`).join("") || "<p>No activity recorded yet.</p>";
    } else {
      list.textContent = "Activity could not be loaded.";
    }
    finishSkeleton(list);
  }

  if (metricsResult.status === "rejected") throw metricsResult.reason;
}

async function fetchPagedRows(buildQuery) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await buildQuery().range(offset, offset + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}
function toModalRows(dataType, rows) {
  if (dataType === "total_reservations") return rows.map((row) => ({
    "Reservation ID": row.reservation_id,
    "Reservation Code": row.confirmation_code || "—",
    "Customer": `${row.customeraccountdb?.first_name ?? ""} ${row.customeraccountdb?.last_name ?? ""}`.trim(),
    "Phone": row.customeraccountdb?.phone || "—",
    "Email": row.customeraccountdb?.email || "—",
    "Reservation Date": row.reservation_date,
    "Exact Time": row.reservation_time || "—",
    "Time Block": row.time_block,
    "Guests": row.guest_count,
    "Seating Area": row.seating_area,
    "Table": row.available_tables?.table_number || "Not assigned",
    "Capacity": row.available_tables?.capacity ?? "—",
    "Status": row.status,
    "Payment Status": row.payment_status || "—",
    "Created At": row.created_at,
    "Reviewed At": row.reviewed_at || "—",
    "Special Requests": row.special_requests || "None",
  }));
  if (dataType === "event_registrations") return rows.map((row) => ({
    "Registration ID": row.registration_id,
    "Confirmation Code": row.confirmation_code || "—",
    "Event": row.restauranteventsdb?.title || `Event #${row.event_id}`,
    "Event Date": row.restauranteventsdb?.event_date || "—",
    "Customer": `${row.customeraccountdb?.first_name ?? ""} ${row.customeraccountdb?.last_name ?? ""}`.trim(),
    "Phone": row.customeraccountdb?.phone || "—",
    "Email": row.customeraccountdb?.email || "—",
    "Ticket Quantity": row.ticket_qty,
    "Total Price": peso(row.total_price),
    "Payment Status": row.payment_status,
    "Registration Status": row.status,
    "Created At": row.created_at,
  }));
  return rows.map((row) => ({
    "Payment ID": row.payment_id,
    "Reference Number": row.reference_number || "—",
    "Payment Type": row.payment_type || "—",
    "Payment Method": row.payment_method || "—",
    "Amount": peso(row.amount),
    "Status": row.status,
    "Reservation ID": row.reservation_id ?? "—",
    "Event Registration ID": row.event_registration_id ?? "—",
    "Paid At": row.paid_at || "—",
    "Created At": row.created_at,
    "Refund Status": row.refund_status || "—",
    "Refund Amount": row.refund_amount == null ? "—" : peso(row.refund_amount),
    "Refunded At": row.refunded_at || "—",
  }));
}
function renderModalTable() {
  const query = (modalSearch?.value ?? "").trim();
  const rows = modalRows.filter((row) => matchesTextAndDateSearch(query, Object.values(row), Object.values(row)));
  if (!rows.length) { modalBody.innerHTML = '<p class="modal-empty-state">No records match the current filters.</p>'; return; }
  const columns = Object.keys(rows[0]);
  modalBody.innerHTML = `<div class="table-responsive table-scroll"><table class="data-table table-sticky"><thead><tr>${columns.map((key) => `<th>${escapeHtml(key)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${columns.map((key) => `<td>${escapeHtml(row[key])}</td>`).join("")}</tr>`).join("")}</tbody></table></div><p class="modal-record-count">Showing ${rows.length} record(s) for ${metricRange().start} to ${metricRange().end}.</p>`;
}
async function fetchModalDataFromDatabase(dataType) {
  modalBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> Loading filtered records…</div>';
  const range = metricRange();
  const startIso = dateTimeBoundary(range.start);
  const endIso = dateTimeBoundary(range.end, true);
  let rows;
  if (dataType === "total_reservations") {
    rows = await fetchPagedRows(() => {
      let query = supabase.from("tablereservationdb")
        .select("reservation_id,confirmation_code,customer_id,reservation_date,reservation_time,time_block,seating_area,guest_count,status,payment_status,available_table_id,special_requests,created_at,reviewed_at,customeraccountdb(first_name,last_name,email,phone),available_tables(table_number,capacity,seating_area)")
        .gte("reservation_date", range.start).lte("reservation_date", range.end).order("reservation_date", { ascending: false });
      const status = document.getElementById("reservationStatusFilter")?.value ?? "all";
      if (status !== "all") query = query.eq("status", status);
      return query;
    });
  } else if (dataType === "event_registrations") {
    rows = await fetchPagedRows(() => {
      let query = supabase.from("eventregistrationdb")
        .select("registration_id,event_id,customer_id,ticket_qty,total_price,payment_status,status,created_at,confirmation_code,restauranteventsdb(title,event_date),customeraccountdb(first_name,last_name,email,phone)")
        .gte("created_at", startIso).lte("created_at", endIso).order("created_at", { ascending: false });
      const status = document.getElementById("registrationStatusFilter")?.value ?? "all";
      const payment = document.getElementById("registrationPaymentStatusFilter")?.value ?? "all";
      if (status !== "all") query = query.eq("status", status);
      if (payment !== "all") query = query.eq("payment_status", payment);
      return query;
    });
  } else {
    rows = await fetchPagedRows(() => supabase.from("payments")
      .select("payment_id,reference_number,payment_type,payment_method,amount,status,refund_status,refund_amount,refunded_at,paid_at,created_at,reservation_id,event_registration_id")
      .eq("status", "paid").gte("paid_at", startIso).lte("paid_at", endIso).order("paid_at", { ascending: false }));
  }
  modalRows = toModalRows(dataType, rows);
  if (modalSearch) modalSearch.value = "";
  renderModalTable();
}
window.openModal = async (dataType) => {
  currentModalType = dataType;
  modal.classList.add("active");
  const titles = { total_reservations: "Total Reservations", event_registrations: "Event Registrations", payment_history: "Total Payments Collected · Paid Payments" };
  modalTitle.textContent = `${titles[dataType] ?? "Details"} (${metricRange().start} to ${metricRange().end})`;
  try { await fetchModalDataFromDatabase(dataType); }
  catch (error) { modalBody.innerHTML = `<p class="modal-error-state">${escapeHtml(error instanceof Error ? error.message : "Could not load records.")}</p>`; }
};
window.closeModal = () => modal.classList.remove("active");
window.addEventListener("click", (event) => { if (event.target === modal) window.closeModal(); });
modalSearch?.addEventListener("input", renderModalTable);

async function refreshMetricsAndOpenModal() {
  await loadMetrics();
  if (modal.classList.contains("active") && currentModalType) {
    modalTitle.textContent = `${({ total_reservations: "Total Reservations", event_registrations: "Event Registrations", payment_history: "Total Payments Collected · Paid Payments" })[currentModalType] ?? "Details"} (${metricRange().start} to ${metricRange().end})`;
    await fetchModalDataFromDatabase(currentModalType);
  }
}

document.getElementById("metricPeriodFilter")?.addEventListener("change", async () => {
  const custom = document.getElementById("metricCustomDates");
  if (custom) custom.hidden = document.getElementById("metricPeriodFilter").value !== "custom";
  try { await refreshMetricsAndOpenModal(); }
  catch (error) { if (loadMessage) loadMessage.textContent = error instanceof Error ? error.message : "Metrics could not be refreshed."; }
});
for (const id of ["metricStartDate", "metricEndDate", "metricGranularityFilter", "reservationStatusFilter", "registrationStatusFilter", "registrationPaymentStatusFilter"]) {
  document.getElementById(id)?.addEventListener("change", async () => {
    if ((id === "metricStartDate" || id === "metricEndDate") && document.getElementById("metricPeriodFilter")?.value !== "custom") return;
    try { await refreshMetricsAndOpenModal(); }
    catch (error) { if (loadMessage) loadMessage.textContent = error instanceof Error ? error.message : "Metrics could not be refreshed."; }
  });
}

async function verifyAdmin() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) { location.href = "../staff_login/staff_login.html"; return false; }
  const { data: role, error: roleError } = await supabase.rpc("current_employee_role");
  if (roleError || !role) {
    try { await supabase.functions.invoke("employee-admin", { body: { action: "log_auth_event", auth_action: "logout" } }); } catch {}
    await supabase.auth.signOut();
    location.href = "../staff_login/staff_login.html";
    return false;
  }
  if (!["Admin", "Superadmin"].includes(String(role))) { location.href = "../staff_dashboard/staff_dashboard.html"; return false; }
  return true;
}
(async () => {
  try {
    if (!(await verifyAdmin())) return;
    await loadDashboard();
  } catch (error) {
    ["totalReservationsValue", "eventRegistrationsValue", "totalPaymentsCollected"].forEach((id) => setLoadedText(document.getElementById(id), "Unavailable"));
    for (const id of ["reservationsTrendState", "revenueTrendState", "registrationsTrendState", "coversTrendState", "customersTrendState"]) {
      const state = document.getElementById(id);
      if (state) { state.textContent = "Unable to load data for this range."; state.hidden = false; }
    }
    if (loadMessage) loadMessage.textContent = error instanceof Error ? error.message : "Could not load live dashboard data.";
  }
})();
window.addEventListener("focus", async () => {
  try { if (await verifyAdmin()) await loadDashboard(); }
  catch (error) { if (loadMessage) loadMessage.textContent = error instanceof Error ? error.message : "Could not refresh live data."; }
});
