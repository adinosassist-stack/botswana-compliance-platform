// Statutory baseline for Botswana 2026-2027.
// 2026 dates are cross-checked against the Government of Botswana public-holidays page.
// 2027 dates are derived from the recurring Schedule and observance rules in the Public Holidays Act, Cap. 03:07.
// Add any later one-off presidential Gazette declarations before extending verified coverage.
// The Act does not move a Saturday Labour Day to Monday; 2027-05-03 is ordinary absent a Gazette notice.
const holidays2026 = new Set([
  "2026-01-01", "2026-01-02", "2026-04-03", "2026-04-04", "2026-04-06",
  "2026-05-01", "2026-05-14", "2026-07-01", "2026-07-20",
  "2026-07-21", "2026-09-30", "2026-10-01", "2026-12-25", "2026-12-26",
]);

const holidays2027 = new Set([
  "2027-01-01", "2027-01-02", "2027-03-26", "2027-03-27", "2027-03-29",
  "2027-05-01", "2027-05-06", "2027-07-01", "2027-07-19", "2027-07-20",
  "2027-09-30", "2027-10-01", "2027-12-25", "2027-12-26", "2027-12-27",
]);

export function botswanaStatutoryCalendarDay(day) {
  if (typeof day !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(day)) return null;
  const date = new Date(day + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  const holidays = day.startsWith("2026-") ? holidays2026 : day.startsWith("2027-") ? holidays2027 : null;
  if (!holidays) return null;
  return holidays.has(day) ? "public_holiday" : "ordinary";
}

// Backward-compatible 2026-only lookup for callers that require that year explicitly.
export function botswana2026CalendarDay(day) {
  if (typeof day !== "string" || !day.startsWith("2026-")) return null;
  return botswanaStatutoryCalendarDay(day);
}
