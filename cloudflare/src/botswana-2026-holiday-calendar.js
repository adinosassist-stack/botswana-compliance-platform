// Government of Botswana 2026 calendar: https://gov.bw/public-holidays
// No coverage is asserted outside the published year.
const holidays2026 = new Set([
  "2026-01-01", "2026-04-03", "2026-04-04", "2026-04-06",
  "2026-05-01", "2026-05-14", "2026-07-01", "2026-07-20",
  "2026-07-21", "2026-09-30", "2026-10-01", "2026-12-25", "2026-12-26",
]);

export function botswana2026CalendarDay(day) {
  if (!/^2026-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(day + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  return holidays2026.has(day) ? "public_holiday" : "ordinary";
}
