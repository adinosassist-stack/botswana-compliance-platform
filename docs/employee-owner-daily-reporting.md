# Employee reporting with Owner review — Phase 0

Manager activation remains deferred. This extends Employee self-service and the Employee cash panel; the new review routes accept the owner role only. The implementation is source-qualified, not deployed or launch-accepted.

## Daily report

Employees submit one report per employee and date, with assigned branch (where assigned), work completed, funds received, expenses, cash handovers, closing cash on hand and notes. All amounts use integer thebe (BWP). Bank and mobile receipts are separate from physical cash. Expenses paid personally are reimbursement claims and do not reduce company cash held by the employee.

Expected closing balance = opening balance + company cash advances + cash receipts − company cash expenses − cash handovers. Previously recorded cash expenses are included once. An approved physical count is the opening anchor; intervening unapproved movements or a missing immediately preceding approved count mark the opening balance provisional. Approval of a provisional opening, duplicate warning, missing reference or cash variance requires an owner explanation. Personal reimbursement receipts are not company cash advances.

References include customer/invoice/job and receipt/payment references. Possible repeated references and matching same-day transaction amounts/sources are flagged for review, including across employees in the same tenant; staff never receive another employee's details. Submission alone never writes `finance_transactions`, allocates an invoice payment or transfers funds. The owner must reconcile the report to Money before recording any unmatched payment there. Automated invoice matching/posting is not part of this change.

The existing work-report history remains readable/correctable. The new Daily reporting entry replaces new work-only form submissions in the Employee UI while enabled; it preserves historical canonical work-report records. Work summaries on the new daily money report are stored with that report, rather than copied into a second work-report row.

## Review, corrections and reimbursements

Statuses are **Not submitted**, **Submitted**, **Returned for correction**, **Approved**. The owner queue includes active employees missing a report and retained inactive-employee reports. Filters cover date, employee/search, branch, status and exceptions. Totals explicitly describe the currently shown reports. Additional employees are paged in groups of 25. Daily/monthly CSV export covers at most 31 days per request and paginates all matching reports. CSV cells escape spreadsheet formulas.

A report number and revision confirm a successful submission. A stable request key supports retry after a lost response; changed figures under a consumed key are rejected. Stale corrections or competing review decisions cannot replace a newer revision. Every submission, correction and owner decision has an atomic history snapshot. Approved cash periods are locked. Original reported transactions and owner reasons remain in history.

An owner can record a full reimbursement already paid outside Thebe Desk for an approved personal expense, with payment method, reference and payment date. Each expense is reimbursed at most once; no payment or Finance posting is initiated. Employee details and exports show recorded reimbursements and outstanding claims. Partial reimbursement is not supported in this batch.

Draft entries stay on the open page after a failure; they are not saved unencrypted to browser storage. Leaving with unsaved entries prompts the employee. Closing the page can lose an unsubmitted draft. Offline durable recovery and new receipt-photo upload/storage are not introduced by this change; receipt references and existing historical attachment flows remain available.

## Delivery boundaries

- Existing flags `THEBE_STAFF_PORTAL_ENABLED` (per existing policy) and `THEBE_EMPLOYEE_CASH_ENABLED` continue to gate Employee self-service/cash access.
- New `THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED` must equal `true` to mount the new forms and enable their routes. It defaults off and is not set in production configuration by this patch.
- Review/apply `cloudflare/migrations/20261209_employee_daily_cash_reports.sql` only through separately approved existing database/recovery procedures. It depends on existing employees, operating locations, reporting access and Employee cash tables.
- Migration adds reports, append-only API history, reimbursement records, tenant revision counters and tenant/race guards. It does not rewrite the existing cash tables or Finance data.
- Tenant revision guards prevent owner approval/submission from a stale reconciliation. All existing staff session, branch assignment, CSRF, origin/rate limits, disabled/suspended account checks and the authenticated owner API boundary remain in force.
- Rollback: turn the new daily-report flag off using the approved release process. Preserve new data/history; keep the additive tables for recovery/review. Existing forms remain the off-flag fallback. Do not drop financial history as a rollback shortcut.
- This patch does not resume Manager staging, enable Manager routes, publish regulatory rules or authorize production migration/deployment.

## Validation

Focused API/SQLite tests cover tenant/employee/branch isolation, owner-only review, staff and owner CSRF, amounts and dates, electronic receipts, personal expenses, opening carry-forward, cash advances, handovers, prior cash expenses, duplicate warnings, missing reports, revision conflicts, competing decisions, stale reconciliation, lost-response replay, reimbursement uniqueness, atomic audit rollback, schema reapplication and account deletion. The existing Employee session/task/report/navigation suites are included.

Real Chromium tests exercise the new forms against a local synthetic API/SQLite fixture: employee submission after a lost response, owner return, correction, approval, history and CSV download; 320/375/768/1280px layout; and the real Employee HTML/bootstrap mounting the new Daily reporting entry without Manager activation. These are not live signed-in production or physical Android acceptance.

Required next gates: independent thusico source/schema review and mandatory CI; separately authorized staging migration/flag setup; live signed-in owner/Employee desktop and physical Android acceptance; recovery verification; separately authorized production release. Reuse existing Employee infrastructure.

Local verification: 65 focused API/SQLite/Employee regression tests and 6 Chromium tests passed. Production lint, frontend syntax, route-security audit, bundle budget and a standalone bundled Worker build passed. An additional historical consolidated test (`tests/consolidated-mobile-quote-manager-cash-640.test.mjs`) fails its quotation-actions ordering assertion against untouched quotation source; its six other checks passed. That unrelated quotation assertion is not repaired by this Employee reporting batch.

## Proactive owner suggestions

The owner attention panel now offers opt-in, evidence-backed suggestions alongside Employee reporting. Manager and regulatory activation remain deferred.

| Topic | Source and meaning |
| --- | --- |
| Cash variance | Submitted/returned daily cash reports: physical cash counted less expected closing cash. Approval or a corrected matching count resolves the review issue. |
| Missing employee report | Active employees with active portal accounts, checked against owner-confirmed trading days and reporting deadline, starting at opt-in. The recent seven calendar dates are filtered to trading days; older open issues need an exact recorded submission before resolution. |
| Overdue customer balances | Canonical issued Finance invoices minus recorded allocations, assessed by due date. This is a receivable, not cash received. |
| Quotation follow-up | Issued quotations older than the chosen threshold with no recorded invoice conversion. Thebe does not infer that the customer has ignored a message. |
| Closing reminder | Owner-confirmed trading schedule. Completing the reminder acknowledges an owner review, without claiming financial records were reconciled. |

Preferences are saved with history in existing owner-confirmed business memory, scoped to the business and owner. Concurrent saves require the current settings ID. Owners choose topics, trading days, closing/reporting times, quiet hours and quotation age. All times use Africa/Gaborone. In-app suggestions remain available during quiet hours; this batch creates no interruptions or external deliveries.

Existing `notification_outbox` records retain one issue per key, supporting snooze, dismissal, evidence changes, resolution and bounded history. Dismissal persists until material facts change. Source failures or incomplete scans cannot establish resolution. Record links open existing People, Money and Quotations screens. The existing cron checks at 15-minute scheduled intervals, up to 25 opted-in owners per sweep with a persisted rotation cursor; failures are isolated per owner. No new scheduler, notification tables or delivery service is added. Larger cohorts can take multiple intervals.

“Discuss with Thebe” uses the existing advisor. Its server context independently reads current, authorized source facts, supplies citation references and preserves unknown-source and omission information during compaction. It does not trust alert amounts supplied by the browser. AI explanation runs only on request; cron does not invoke an AI model. This initial context includes at most ten signals, prioritizing representation of every available topic. Sources and omission counts stay explicit. Model output and hosted responses still require signed-in acceptance.

`THEBE_PROACTIVE_ALERTS_ENABLED` must equal `true`; it defaults off and is not added to production configuration. Each owner must then opt in. Daily report topics also require existing Employee cash and daily-report flags; quotation follow-ups require the existing commercial quotation flag. Missing storage yields unavailable information, never a zero balance. Turning the proactive flag off hides its API/UI and stops sweeps while preserving preferences and history. Review existing business-memory/outbox schemas plus the daily-report migration before staging activation.

Validation added: 12 API/SQLite/AI-context tests, including competing settings saves, and 7 Chromium tests for opt-in, evidence, discussion/navigation, persisted dismissal, failed sources, changed business scope, duplicate prevention and responsive controls. The 60 focused Employee regression tests and 8 existing context/operator/attention/release regression suites pass. Both browser suites together contain 13 tests. Production lint, route-security audit, frontend syntax, bundle budget and a standalone bundled Worker build pass. These checks use synthetic local data; no hosted/physical Android acceptance or production activation is claimed.

External push/WhatsApp/email delivery, automatic collection messages, financial postings, payments, stock predictions and profit estimates are outside this batch. Suggested actions require the owner to review the underlying records. Independent thusico review, required CI, authorized staging setup and live acceptance remain the next gates.

## Private staging coverage prepared for independent review

The existing `employee-cash-private-staging-deploy.yml` now has an opt-in `include_owner_daily` mode. It reuses the same private application Worker, acceptance runner, isolated Employee D1, protected environment, credentials and concurrency group. It creates owner and Employee sessions; it does not create Manager sessions. Legacy acceptance remains the default and retains its existing behavior. All new runtime flags remain false in the checked-in private configuration.

The owner mode qualifies schema and guards with read-only queries before deployment or fixture creation. Both new schema source digests must match explicit workflow inputs. Existing exact-main, owner actor, first-attempt, independent environment, private exposure and rollback/version checks remain intact. The workflow does not apply SQL. Current private authentication was created with Manager-only constraints, so merely dispatching the old workflow cannot verify owner access.

| Reviewed source | SHA-256 | Purpose |
| --- | --- | --- |
| `cloudflare/migrations/20261209_employee_daily_cash_reports.sql` | `56b05488da73b0731fa35759d10fc5dcd980182bc5980811267fe211af087729` | Add daily reports, history, reimbursements and concurrency guards. |
| `cloudflare/staging/employee-owner-authentication-CANDIDATE.sql` | `8a35372df0981bdbbe9d1608988b72f1d93d9daf55b034bd1e19185de9949f9b` | Candidate for the existing empty isolated staging authentication tables; owner-only workspace roles. |

The authentication candidate is a **staging-only table replacement**, separate from the additive production daily-report migration. It checks the exact staging identity and requires both authentication tables to be empty before either is replaced. It must be independently reviewed with the actual foreign-key graph, a fresh recovery bookmark, an approved atomic D1 execution method and a recovery rehearsal. SQLite tests demonstrate rejection and transaction rollback for nonempty or wrong targets; remote D1 execution/recovery is unverified. Never run this candidate against production or a populated staging target. Do not treat a source digest as proof that the remote schema has already been applied.

The shared read-only schema check requires the daily-report tables, business-memory tables, existing outbox/deduplication support, owner-capable authentication, required columns and 23 tenant/concurrency/immutability guards or indexes. Missing dependencies fail before fixture writes. Existing business-memory and outbox schema must be reviewed and present through the established isolated migration process; this mode does not create replacement infrastructure or apply unrelated migrations.

After independent source/schema review and merge, use the **then-current main SHA**, not this PR's historical head. Verify current private Worker/rollback pins, target D1 identity, recovery evidence and schema readiness before a separately approved private deployment. Supply `include_owner_daily=true`, the two digests above, and the existing private redeployment authorization only through the protected workflow. Any pin mismatch requires reconciliation under review; do not weaken the guard. Production activation remains a separate decision.

| Owner-mode acceptance | Evidence required |
| --- | --- |
| Real authentication | Owner and Employee sign-in; Manager/non-synthetic rejection; membership revocation. |
| Daily reporting | Funds received, cash/company/personal expense separation, expected cash and physical count, safe retry, persistence after login. |
| Corrections and review | Return, two competing corrections with one winner, stale-review denial, approval, full history and export. |
| In-app suggestions | Missing report, cash variance and closing reminder; source facts, one continuing issue, persistent snooze, source-backed resolution and tenant isolation. |
| Cleanup | Success or failure removes only the run's synthetic identities, sessions, reports, memory and outbox records; PASS requires checked zero counts. |

This private mode covers three suggestion topics. Overdue invoices and quotation follow-ups retain their local canonical-source tests and still need hosted coverage. It invokes no AI provider and sends no external notifications. It does not substitute for live advisor explanations, the background cron, signed-in desktop UI or a physical Android device. These remain explicit acceptance gates.

Nine new local staging tests exercise the real Worker authentication and existing service-binding entrypoint against SQLite, including legacy compatibility, guarded routes, tenant isolation, concurrent corrections, schema refusal, staging-auth rollback, failure cleanup and revocation. No remote staging or production execution is claimed.
