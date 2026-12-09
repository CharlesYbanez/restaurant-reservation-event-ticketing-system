import { supabase } from "../../../supabase.ts";

export interface OtherReservationTarget {
  reservation_id: number;
  customer_id?: number | null;
  reservation_date: string;
  time_block: string;
}

export interface OtherReservationItem {
  reservation_id: number;
  customer_id: number;
  reservation_date: string;
  reservation_time: string;
  time_block: string;
  guest_count: number;
  status: "approved" | "pending";
  available_table_id: number | null;
  available_tables?: { table_number?: string | null } | Array<{ table_number?: string | null }> | null;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

export function todayManilaDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function formatShortDate(dateValue: string): string {
  const date = new Date(`${dateValue}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return dateValue;
  return date.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function tableNumberLabel(item: OtherReservationItem): string {
  const rel = item.available_tables;
  const tableNumber = Array.isArray(rel) ? rel[0]?.table_number : rel?.table_number;
  return tableNumber ? `Table ${tableNumber}` : "No table";
}

export async function fetchOtherReservationsByCustomerIds(
  customerIds: Array<number | null | undefined>,
): Promise<Map<number, OtherReservationItem[]>> {
  const uniqueIds = Array.from(
    new Set(customerIds.filter((id): id is number => typeof id === "number" && Number.isFinite(id))),
  );
  const grouped = new Map<number, OtherReservationItem[]>();
  if (!uniqueIds.length) return grouped;

  const { data, error } = await supabase
    .from("tablereservationdb")
    .select("reservation_id,customer_id,reservation_date,reservation_time,time_block,guest_count,status,available_table_id,available_tables(table_number)")
    .in("customer_id", uniqueIds)
    .in("status", ["approved", "pending"])
    .gte("reservation_date", todayManilaDate())
    .order("reservation_date", { ascending: true })
    .order("reservation_time", { ascending: true });

  if (error || !data) return grouped;

  for (const row of data as unknown as OtherReservationItem[]) {
    const status = String(row.status ?? "").toLowerCase();
    if (status !== "approved" && status !== "pending") continue;
    const normalized: OtherReservationItem = { ...row, status };
    const existing = grouped.get(normalized.customer_id);
    if (existing) existing.push(normalized);
    else grouped.set(normalized.customer_id, [normalized]);
  }
  return grouped;
}

export function getOtherReservationsFor(
  grouped: Map<number, OtherReservationItem[]>,
  target: OtherReservationTarget | null | undefined,
): OtherReservationItem[] {
  if (!target || typeof target.customer_id !== "number") return [];
  const list = grouped.get(target.customer_id) ?? [];
  return list.filter((item) => item.reservation_id !== target.reservation_id);
}

export function formatOtherReservationsNoticeText(others: OtherReservationItem[]): string {
  const approved = others.filter((item) => item.status === "approved").length;
  const pending = others.filter((item) => item.status === "pending").length;
  const parts: string[] = [];
  if (approved > 0) parts.push(`${approved} Approved`);
  if (pending > 0) parts.push(`${pending} Pending`);
  const noun = others.length === 1 ? "reservation" : "reservations";
  return `Notice: this customer has ${others.length} other ${noun} (${parts.join(", ")}).`;
}

export function renderOtherReservationsInlineNotice(
  target: OtherReservationTarget,
  others: OtherReservationItem[],
): string {
  if (!others.length) return "";
  const hasSameDayTime = others.some(
    (item) => item.reservation_date === target.reservation_date && item.time_block === target.time_block,
  );
  const hasSameDay = others.some((item) => item.reservation_date === target.reservation_date);
  const modifier = hasSameDayTime ? " is-same-day-time" : hasSameDay ? " is-same-day" : "";
  const flagHtml = hasSameDayTime
    ? '<span class="other-res-flag is-duplicate">Same day &amp; time: possible duplicate booking</span>'
    : hasSameDay
      ? '<span class="other-res-flag is-same-day">Same day</span>'
      : "";
  return `<div class="other-res-notice${modifier}" role="note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span>${escapeHtml(formatOtherReservationsNoticeText(others))}</span>${flagHtml}</div>`;
}

export function renderOtherReservationsModalSection(
  target: OtherReservationTarget,
  others: OtherReservationItem[],
  referenceDate?: string,
): string {
  if (!others.length) return "";
  const itemsHtml = others.map((item) => {
    const isSameDay = item.reservation_date === target.reservation_date;
    const isSameDayTime = isSameDay && item.time_block === target.time_block;
    const isRefDay = Boolean(referenceDate && !isSameDay && item.reservation_date === referenceDate);
    const blockText = item.time_block === "lunch" ? "Lunch" : "Dinner";
    const guestText = `${item.guest_count} ${item.guest_count === 1 ? "guest" : "guests"}`;
    const statusText = item.status === "approved" ? "Approved" : "Pending";
    const highlightTag = isSameDayTime
      ? '<span class="other-res-flag is-duplicate">Same day &amp; time: possible duplicate booking</span>'
      : isSameDay
        ? '<span class="other-res-flag is-same-day">Same day</span>'
        : isRefDay
          ? '<span class="other-res-flag is-same-day">Today</span>'
          : "";
    const itemModifier = isSameDayTime ? " is-same-day-time" : isSameDay ? " is-same-day" : "";
    return `<li class="other-res-item${itemModifier}">
      <div class="other-res-item-main">
        <strong>${escapeHtml(formatShortDate(item.reservation_date))} · ${escapeHtml(blockText)}</strong>
        <span>${escapeHtml(tableNumberLabel(item))} · ${escapeHtml(guestText)}</span>
      </div>
      <div class="other-res-item-tags">
        ${highlightTag}
        <span class="other-res-status is-${item.status}">${escapeHtml(statusText)}</span>
      </div>
    </li>`;
  }).join("");

  return `<div class="other-res-modal-box" role="note">
    <p class="other-res-modal-summary"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span>${escapeHtml(formatOtherReservationsNoticeText(others))}</span></p>
    <ul class="other-res-list">${itemsHtml}</ul>
  </div>`;
}
