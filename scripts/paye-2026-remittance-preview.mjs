import { pathToFileURL } from 'node:url';

const isoDate = value => value.toISOString().slice(0, 10);
const review = reason => ({ status: 'review', reason });

// Review-only calculator. The caller supplies approved calendar coverage one day at a time.
export function previewPayeRemittance({ paymentMonth, transitionReview, verifiedDays }) {
  if (typeof paymentMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(paymentMonth)) {
    return review('confirmed_payment_month_required');
  }
  if (transitionReview !== false || paymentMonth < '2026-07') {
    return review('transition_scope_review_required');
  }

  const date = new Date(paymentMonth + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1, 14);
  const baseDueDate = isoDate(date);
  for (let offset = 0; offset < 31; offset++) {
    const day = isoDate(date);
    const calendarStatus = verifiedDays?.[day];
    if (calendarStatus !== 'ordinary' && calendarStatus !== 'public_holiday') {
      return review('verified_calendar_coverage_required');
    }
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && calendarStatus === 'ordinary') {
      return { status: 'preview', paymentMonth, baseDueDate, dueDate: day };
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return review('no_business_day_in_review_window');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(process.argv[2] ?? '{}');
  console.log(JSON.stringify(previewPayeRemittance(input)));
}
