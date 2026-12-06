// Storage contract for employer-confirmed PAYE payment months.
// Only invoke from an authenticated, authorized tenant context.
// Deliberately not wired to production routes or statutory generation yet.
export function validatePayePaymentMonth(value) {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= "2026-07" && value <= "9998-12";
}

export function payeConfirmationKey(tenantId, paymentMonth) {
  if (typeof tenantId !== "string" || !tenantId.trim() || !validatePayePaymentMonth(paymentMonth)) {
    throw new Error("invalid_paye_confirmation_scope");
  }
  return [tenantId, paymentMonth];
}

// Candidate schema: requires migration numbering, retention and staging review
// before inclusion in the deployed migration chain.
export const PAYE_CONFIRMATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS paye_payment_month_confirmations (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_month TEXT NOT NULL CHECK(length(payment_month)=7 AND payment_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(payment_month,6,2) BETWEEN '01' AND '12' AND payment_month BETWEEN '2026-07' AND '9998-12'),
  confirmed_by TEXT NOT NULL REFERENCES users(id),
  confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(tenant_id,payment_month)
);
`;
