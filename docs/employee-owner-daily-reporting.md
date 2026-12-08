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
