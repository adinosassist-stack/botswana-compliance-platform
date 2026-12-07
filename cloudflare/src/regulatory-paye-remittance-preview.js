import { botswanaStatutoryCalendarDay } from "./botswana-statutory-holiday-calendar.js";

const isoDate = value => value.toISOString().slice(0, 10);
const review = reason => ({ status: 'review', reason });

// The caller confirms the payment month and whether transition review is required.
export function previewPayeRemittance({ paymentMonth, transitionReview, verifiedDays }) {
  if (typeof paymentMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(paymentMonth)) {
    return review('confirmed_payment_month_required');
  }
  if (transitionReview !== false || paymentMonth < '2026-07') {
    return review('transition_scope_review_required');
  }

  const date = new Date(paymentMonth + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1, 14);
  if (date.getUTCFullYear() > 9999) return review('confirmed_payment_month_required');
  const baseDueDate = isoDate(date);
  for (let offset = 0; offset < 31; offset++) {
    const day = isoDate(date);
    const calendarStatus = verifiedDays === undefined ? botswanaStatutoryCalendarDay(day) : verifiedDays?.[day];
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

