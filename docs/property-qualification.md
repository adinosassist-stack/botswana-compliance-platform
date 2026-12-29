# Property qualification

Run all dedicated test files with `node --test tests/property-*.test.mjs` in bash from the repository root. Record exact head and test output. Do not infer success from unrelated CI.

Before approval: synchronize with main (including Vendor browser test and merged architecture), verify no lost changes, implement canonical tenant-scoped storage and authenticated routes, wire workspace and Naledi, and qualify cross-tenant denial, revision binding, concurrency/idempotency, audit atomicity and rollback. Run full CI without skips. Independent thusico review of final head required. No remote schema or deployment without separate authorization.

## Source-only project vertical slice
`docs/sql/property-projects-CANDIDATE.sql` is a non-applied candidate. The repository uses the canonical issued quotation and existing sealed audit writer for owner-attested acceptance and unique project conversion. Evidence references are owner attestations, not verified customer signatures or a qualified evidence-store lookup. Project conversion consumes the decision through the unique project link. `property-project-route.js` is a default-off owner-only, pilot-tenant API adapter; it is not mounted in the production edge yet. SQLite tests exercise the canonical quotation candidate, both tenant identities, real SQL uniqueness and transaction rollback using a D1-shaped local adapter. Real D1/workerd, evidence retention, route mounting, browser workspace, main synchronization and independent review remain release gates.
