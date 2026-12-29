# Property qualification

Run all seven dedicated test files with `node --test tests/property-{estimate-calculation,schedule-validation,site-validation,financial-calculation,selection-validation,handover-validation,domain}.test.mjs` in bash from the repository root. Record exact head and test output. Do not infer success from unrelated CI.

Before approval: synchronize with main (including Vendor browser test and merged architecture), verify no lost changes, implement canonical tenant-scoped storage and authenticated routes, wire workspace and Naledi, and qualify cross-tenant denial, revision binding, concurrency/idempotency, audit atomicity and rollback. Run full CI without skips. Independent thusico review of final head required. No remote schema or deployment without separate authorization.
