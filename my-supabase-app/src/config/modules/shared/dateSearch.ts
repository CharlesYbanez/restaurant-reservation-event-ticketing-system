/**
 * Shared date-aware search for Forkful customer, staff, and admin lists.
 * Supports date-only values, ISO timestamps, and common Philippine/English
 * date text such as "Nov 4", "November 4, 2026", or "4 Nov 2026".
 */

type DateParts = { year: number; month: number; day: number };
type DateQuery = { candidates: Array<{ month: number; day: number; year?: number }>; remainingText: string };

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function datePartsFromValue(value: unknown): DateParts | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(value);
    const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? NaN);
    const result = { year: get("year"), month: get("month"), day: get("day") };
    return Object.values(result).every(Number.isFinite) ? result : null;
  }

  const raw = String(value ?? "").trim();
  if (!raw || raw === "—" || raw === "-" || raw.toLowerCase() === "null") return null;

  // PostgreSQL DATE values must be treated as calendar dates, not UTC instants.
  const dateOnly = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|\s)/);
  if (dateOnly && !/[T ]\d{2}:\d{2}/.test(raw)) {
    const result = { year: Number(dateOnly[1]), month: Number(dateOnly[2]), day: Number(dateOnly[3]) };
    return validDateParts(result) ? result : null;
  }

  // Timestamp values are compared by their Manila-local date, avoiding UTC day drift.
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return null;
    return datePartsFromValue(date);
  }

  // Handles human-readable values such as "Nov 4, 2026" and "4 Nov 2026".
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    year: parsed.getFullYear(),
    month: parsed.getMonth() + 1,
    day: parsed.getDate(),
  };
}

function validDateParts(value: DateParts): boolean {
  if (!Number.isInteger(value.year) || !Number.isInteger(value.month) || !Number.isInteger(value.day)) return false;
  if (value.year < 1 || value.month < 1 || value.month > 12 || value.day < 1 || value.day > 31) return false;
  const date = new Date(value.year, value.month - 1, value.day);
  return date.getFullYear() === value.year && date.getMonth() === value.month - 1 && date.getDate() === value.day;
}

function extractDateQuery(query: string): DateQuery | null {
  const monthNames = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
  const monthFirst = new RegExp(`\\b(${monthNames})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b`, "i");
  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})\\.?(?:\\s*,?\\s*(\\d{4}))?\\b`, "i");
  const iso = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/;
  const numericYearLast = /\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\b/;
  const numericShort = /\b(\d{1,2})[/.\-](\d{1,2})\b/;

  let match = query.match(iso);
  if (match) {
    const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
    if (validDateParts(date)) return { candidates: [{ month: date.month, day: date.day, year: date.year }], remainingText: removeMatch(query, match[0]) };
  }

  match = query.match(monthFirst);
  if (match) {
    const month = MONTHS[match[1].toLowerCase()];
    const day = Number(match[2]);
    const year = match[3] ? Number(match[3]) : undefined;
    if (month && day >= 1 && day <= 31) return { candidates: [{ month, day, year }], remainingText: removeMatch(query, match[0]) };
  }

  match = query.match(dayFirst);
  if (match) {
    const day = Number(match[1]);
    const month = MONTHS[match[2].toLowerCase()];
    const year = match[3] ? Number(match[3]) : undefined;
    if (month && day >= 1 && day <= 31) return { candidates: [{ month, day, year }], remainingText: removeMatch(query, match[0]) };
  }

  match = query.match(numericYearLast);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    const candidates = [
      { month: first, day: second, year },
      { month: second, day: first, year },
    ].filter(candidate => candidate.month >= 1 && candidate.month <= 12 && validDateParts({ ...candidate, year }));
    if (candidates.length) return { candidates, remainingText: removeMatch(query, match[0]) };
  }

  match = query.match(numericShort);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const candidates = [
      { month: first, day: second },
      { month: second, day: first },
    ].filter(candidate => candidate.month >= 1 && candidate.month <= 12 && candidate.day >= 1 && candidate.day <= 31);
    if (candidates.length) return { candidates, remainingText: removeMatch(query, match[0]) };
  }

  return null;
}

function removeMatch(source: string, match: string): string {
  return source.replace(match, " ").replace(/[\s,]+/g, " ").trim();
}

function normalizeText(value: unknown): string {
  return String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function dateMatchesQuery(value: unknown, candidates: DateQuery["candidates"]): boolean {
  const date = datePartsFromValue(value);
  if (!date) return false;
  return candidates.some(candidate => date.month === candidate.month && date.day === candidate.day && (candidate.year === undefined || date.year === candidate.year));
}

/** Checks normal text fields and date fields separately so natural date text matches ISO records. */
export function matchesTextAndDateSearch(query: string, textValues: unknown[], dateValues: unknown[] = []): boolean {
  const rawQuery = String(query ?? "").trim();
  if (!rawQuery) return true;

  const normalizedQuery = normalizeText(rawQuery);
  const text = normalizeText(textValues.join(" "));
  if (normalizedQuery && text.includes(normalizedQuery)) return true;

  const dateQuery = extractDateQuery(rawQuery);
  if (!dateQuery || !dateValues.some(value => dateMatchesQuery(value, dateQuery.candidates))) return false;

  const remaining = normalizeText(dateQuery.remainingText);
  return !remaining || text.includes(remaining);
}

/** Used by generic table search to detect natural-language dates inside displayed cells. */
export function matchesDateSearch(query: string, dateValues: unknown[]): boolean {
  const rawQuery = String(query ?? "").trim();
  if (!rawQuery) return true;
  const dateQuery = extractDateQuery(rawQuery);
  return Boolean(dateQuery && dateValues.some(value => dateMatchesQuery(value, dateQuery.candidates)));
}

/** Converts a timestamp to the correct YYYY-MM-DD key in Asia/Manila. */
export function manilaDateKey(value: string | Date | null | undefined): string {
  if (!value) return "";
  const raw = value instanceof Date ? value : String(value);
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = value instanceof Date ? value : new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
