import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPayeRemittance } from '../scripts/paye-2026-remittance-preview.mjs';

const ordinary = 'ordinary';
const holiday = 'public_holiday';
const october = {
  '2026-11-14': ordinary,
  '2026-11-15': ordinary,
  '2026-11-16': ordinary,
};
const preview = (paymentMonth, verifiedDays, transitionReview = false) =>
  previewPayeRemittance({ paymentMonth, verifiedDays, transitionReview });

test('uses the employer-confirmed month and preserves the base deadline', () => {
  assert.deepEqual(preview('2026-07', { '2026-08-14': ordinary }), {
    status: 'preview', paymentMonth: '2026-07', baseDueDate: '2026-08-14', dueDate: '2026-08-14',
  });
  assert.equal(preview('2026-12', { '2027-01-14': ordinary }).dueDate, '2027-01-14');
});

test('advances across weekends and verified holidays', () => {
  assert.equal(preview('2026-10', october).dueDate, '2026-11-16');
  assert.equal(preview('2026-10', {
    ...october, '2026-11-16': holiday, '2026-11-17': ordinary,
  }).dueDate, '2026-11-17');
});

test('holds missing months, uncertain transitions, and gaps in holiday coverage', () => {
  assert.equal(preview('2026-13', {}).reason, 'confirmed_payment_month_required');
  assert.equal(preview('2026-06', {}).reason, 'transition_scope_review_required');
  assert.equal(preview('2026-07', {}, true).reason, 'transition_scope_review_required');
  assert.equal(preview('2026-12', {}).reason, 'verified_calendar_coverage_required');
  assert.equal(preview('2026-10', {
    '2026-11-14': ordinary, '2026-11-16': ordinary,
  }).reason, 'verified_calendar_coverage_required');
});

test('uses the published 2026 calendar and holds dates outside its coverage', () => {
  assert.equal(preview('2026-10').dueDate, '2026-11-16');
  assert.equal(preview('2026-12').reason, 'verified_calendar_coverage_required');
});
