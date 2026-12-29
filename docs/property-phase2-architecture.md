# Thebe Property Phase 2 — Tenant-scoped project workflow architecture

**Status:** design proposal only; not an implementation or deployment authorization.  
**Date:** 26 December 2026  
**Related:** Property UI PR #3362; integration issue #3364.  
**Review:** independent `thusico` review required.

## 1. Executive decision

Build a tenant-scoped property project/work-order workflow that connects the existing Property, Employee Reporting, Finance, audit and notification domains. Do not create parallel asset, employee, invoice, payment, audit or notification systems.

The Property module serves homeowners, landlords, property managers, developers and contractors. Its workflow is: measure → estimate → issue immutable proposal revision → record client decision → create project from the exact approved revision → plan milestones and assignments → record costs through existing People/Finance flows → monitor budget, progress and close-out.

The current PR #3362 is a client-side workflow prototype. It is not yet a durable customer record system. Phase 2 must not imply that browser-session proposal/approval/project data is permanent.

## 2. Source-backed existing system map

| Domain | Canonical source | Reuse contract |
|---|---|---|
| Property register and valuation | `cloudflare/src/property-portfolio.js`; `property_assets`, valuation/evidence and operating snapshot tables | Extend the existing Property handler/domain where appropriate. Do not treat the Corporate Assets register as a construction project database. |
| Corporate asset register | `cloudflare/schema/corporate-assets.sql`; `docs/corporate-assets-workspace.md` | Separate capability, guarded by explicit feature flags and protected staging/schema gates. Not a project/work-order store. |
| Employee Reporting | `cloudflare/src/employee-daily-cash.js`; `cloudflare/src/employee-self-service-portal.js`; `docs/employee-owner-daily-reporting.md` | Reuse existing reports, expenses, approval history, employee identities and branch controls. Employee submission does not post Finance transactions. Daily Reports feature flag/migration remains separately gated. |
| Finance invoices and collections | `cloudflare/src/finance-receivables.js`; canonical `finance_invoices`, `finance_invoice_allocations`, Finance Core transactions | Use invoice IDs and net allocations as the sole authority for invoiced, paid and outstanding balances. Existing quote-to-invoice flow is idempotent. |
| Quotation workflow | `docs/quotation-invoice-banking-batch.md` and existing quotation APIs | Reuse quotation issuance and conversion; deposits/instalments are commitments, not receipts. |
| Audit | Existing tenant-scoped sealed audit chain and mutation guards | Append business events through existing audit services; fail closed if audit cannot be committed. No new audit table/chain. |
| Notifications | Existing `notification_outbox`, notification centre and scheduled processing | Reuse dedupe, acknowledgement and delivery semantics. No new scheduler or provider pipeline. |

Repository-wide targeted searches found no explicit general construction project/work-order aggregate or contractor/milestone project schema in the inspected source results. The generic `workflow_jobs` table in `cloudflare/schema.sql` is a background workflow queue (`job_type`, `status`, `due_at`, `payload_json`, attempts/error timestamps), not a customer project/work-order domain; do not repurpose it. Existing `quotation_commercial_documents` and `cloudflare/src/quotation-commercial-workflow.js` provide tenant-scoped quotation/invoice document lifecycle and revision handling, so proposal issuance/conversion must reuse or link to that domain rather than creating a parallel quotation engine. `property_assets`/valuation remain a separate property register. This is a bounded repository search, not proof that no project-like domain exists anywhere; `thusico` must verify full repository history/routes and confirm before any new aggregate is designed.

## 3. Domain boundaries

### 3.1 Estimate and proposal
- Estimate is an editable working document with optimistic revision number.
- Every material change creates a new revision; never mutate an issued snapshot.
- Lines retain description, quantity, unit, rate, line total, tax treatment and currency.
- Store monetary amounts as integer minor units. Define quantity/rate precision and rounding centrally; reject floating-point monetary writes.
- Takeoffs are measured inputs linked to the estimate revision, with source dimensions, unit, count, waste factor and calculated quantity. Editing a takeoff after issue creates a new revision and never changes an issued proposal.
- Proposal PDF/document rendering must use the exact immutable revision, including scope, exclusions, assumptions, validity and terms.

### 3.2 Client decision
- Decision is attached to the exact proposal revision and its content digest.
- Persist authenticated actor (where authenticated), actor type, decision, timestamp, tenant, proposal revision and audit reference.
- If client does not have a Thebe account, record the explicitly verified channel and evidence metadata; do not represent a typed name as a verified electronic signature.
- Approval of an older revision cannot approve a newer revision.
- Decline, expiry, withdrawal and supersession are explicit states.

### 3.3 Project/work order
- Project conversion is allowed only from an approved, current, immutable proposal revision.
- Conversion is idempotent: repeated request with the same idempotency key and proposal revision returns the same project.
- Project snapshot preserves the approved scope, amount, assumptions and exclusions.
- Project lifecycle: draft → planned → active → on hold → practical completion → closed; cancellation/termination is separately reasoned and audited.
- Milestones track planned dates, dependencies, completion evidence and approved commercial value; they are not proof of payment.

### 3.4 Assignment and external participants
- Internal employee assignment references existing employee and operating-location identities and preserves branch/role scope.
- Contractor assignment must use a tenant-owned contractor/contact record if one exists; do not accept a foreign tenant ID or invent a parallel customer directory.
- External client/contractor access is a separate capability and security review. Do not expose internal project financials through public identifiers.

### 3.5 Cost, invoice and payment request
- Project expense references an existing Employee Reporting expense/report record by exact tenant-scoped source identity. Preserve reported, returned, approved, reimbursed and posted as distinct statuses.
- Do not create Finance transactions automatically from Employee reports. Owner/authorized Finance reconciliation remains the existing process.
- Project invoice references canonical Finance invoice ID; paid/outstanding values are calculated from canonical allocation net, never from a project-side editable amount.
- Contractor milestone payment request is a workflow record only. It requires approval and reconciliation but does not initiate EFT, mobile-money or bank payment.
- Prevent duplicate source links with unique tenant-scoped source keys and idempotency.
- Dashboard shows approved budget, committed amount, approved expenses, canonical invoiced amount, canonical collected amount, outstanding amount and forecast-at-completion. Unknown source data remains unknown, never silently zero.

## 4. Proposed data model for review (not approved DDL)

Names below are conceptual and must be reconciled with repository conventions before migration:

- `property_projects`: tenant, project number, name, type, site/location, client reference, status, owner, current revision, dates, currency, approved proposal revision reference.
- `property_estimates`: tenant, project or prospect reference, status, current revision, created/updated actor and timestamps.
- `property_estimate_revisions`: immutable revision number, content digest, currency, totals in minor units, tax/discount policy, scope, exclusions, assumptions, validity and creator.
- `property_estimate_lines`: revision ID, line order, description, quantity decimal representation, unit, unit rate minor units, total minor units and tax code.
- `property_takeoffs`: estimate revision, measurement type, dimensions, unit, count, waste factor, computed quantity and provenance.
- `property_proposal_decisions`: exact revision ID/digest, decision, actor identity/type, channel/evidence reference, timestamp and reason.
- `property_project_members`: tenant/project, existing employee or approved contractor identity, role, assignment dates and status.
- `property_project_milestones`: tenant/project, name, order, dates, dependency, completion status, value commitment and completion evidence reference.
- `property_project_source_links`: typed reference to existing employee report/expense or Finance invoice/allocation; source tenant, source ID, link type, idempotency key and audit provenance.
- `property_contractor_payment_requests`: milestone, requested amount, evidence, review status, approver and reconciliation reference; explicitly no payment execution.
- `property_project_status_history`: only if existing audit event model cannot adequately query domain history; default is to use existing sealed audit chain and add a read projection only if justified.

Use foreign keys and composite tenant keys where supported. Every child row must prove that its parent belongs to the same tenant. Never rely on unguessable IDs as authorization.

## 5. Proposed API contract (route names are illustrative, not existing routes)

All routes must be added through the existing authenticated Worker routing and authorization patterns. Tenant ID is derived from authenticated session/membership, never trusted from request JSON or query string.

| Method | Illustrative route | Permission | Main control |
|---|---|---|---|
| GET | `/api/property/projects` | owner/manager; employee only assigned scope | tenant scope, pagination |
| POST | `/api/property/projects` | owner/manager | idempotency, CSRF, audit |
| GET | `/api/property/projects/:id` | role + assigned scope | tenant ownership on every join |
| PATCH | `/api/property/projects/:id` | owner/manager | optimistic revision, allowlisted fields |
| POST | `/api/property/estimates` | owner/manager | tenant scope, validation |
| POST | `/api/property/estimates/:id/revisions` | owner/manager | immutable prior revisions |
| POST | `/api/property/proposals/:revision/issue` | owner/manager | exact revision freeze, content digest |
| POST | `/api/property/proposals/:revision/decision` | permitted client/owner actor | exact revision, decision evidence |
| POST | `/api/property/proposals/:revision/convert` | owner/manager | approved exact revision, idempotent conversion |
| POST | `/api/property/projects/:id/assignments` | owner/manager | employee/contractor tenant identity |
| POST | `/api/property/projects/:id/milestones` | owner/manager | optimistic version, audit |
| POST | `/api/property/projects/:id/source-links` | owner/manager | source ownership, unique source ID |
| GET | `/api/property/projects/:id/financial-summary` | owner/manager | read-only canonical Finance projection |

Do not implement client-facing public routes in this phase without a separate identity, consent, rate-limit and threat-model review.

## 6. Role/permission matrix (initial proposal)

| Capability | Owner | Manager | Assigned employee | Contractor | Client |
|---|---:|---:|---:|---:|---:|
| View all tenant projects | Yes | Yes, policy-scoped | No | No | No |
| View assigned project tasks | Yes | Yes | Yes | Scoped only after separate access design | No |
| Create/edit estimate | Yes | Yes | No | No | No |
| Issue proposal | Yes | Policy-scoped | No | No | No |
| Record client decision | Yes, with evidence | No unless explicitly delegated | No | No | Only through separately qualified client identity |
| Convert approved proposal | Yes | Policy-scoped | No | No | No |
| Assign employees/contractors | Yes | Policy-scoped | No | No | No |
| Submit work/expense | Yes | Yes | Existing Employee Reporting permissions | Separate access design | No |
| Approve employee report/expense | Existing owner authority | Existing policy only | No | No | No |
| View canonical invoice/collections | Yes | Existing Finance policy | No | No | No |
| Request contractor milestone payment | Yes | Policy-scoped | No | Scoped submission only after design | No |
| Approve payment request | Existing owner authority | Existing finance policy | No | No | No |
| Execute bank/mobile-money payment | Not in this feature | Not in this feature | No | No | No |

The matrix must be reconciled with existing role helpers and finance mutation policy; this document does not grant new permissions.

## 7. Threat model and required controls

1. **Cross-tenant IDOR:** composite tenant ownership checks on every read, update, join and source-link; negative tests with two tenants and guessed IDs.
2. **Role escalation:** use existing role resolution on server; never accept actor, tenant or role from payload.
3. **Stale approval:** proposal decision binds to immutable revision and digest; project conversion rejects stale/superseded versions.
4. **Duplicate writes/retries:** idempotency keys, unique source references, atomic transaction and replay-safe response.
5. **Financial double counting:** no project-side ledger; canonical Finance allocations sole payment authority; employee reports do not post.
6. **Audit failure:** all sensitive mutations and audit-chain append in one transaction; deny mutation if audit cannot be sealed.
7. **CSRF/origin/session:** reuse existing Worker middleware, session expiry, CSRF and origin checks.
8. **Contractor/client overexposure:** no public project IDs; separate external identity/access design and data minimisation.
9. **PDF tampering:** immutable issued snapshot and digest; render exact server snapshot; do not trust browser preview for approval.
10. **Injection/export:** validate text, dates, numeric ranges and enum values; CSV formula escaping; parameterized SQL.
11. **Payment fraud:** no payment execution, no account credential collection, no manually typed “paid” status overriding Finance.
12. **Data retention/deletion:** preserve financial/audit retention rules; define project evidence retention, export and account deletion behavior before migration.

## 8. Migration dependency and deployment sequence

No migration is included or authorized by this design note.

1. Repository-wide schema/route discovery and owner confirmation of no reusable project/work-order aggregate.
2. Independent review of conceptual model, role matrix, threat model and API contract.
3. Build local synthetic SQLite/D1-compatible tests; prove idempotent migrations, foreign keys, tenant isolation and rollback behavior.
4. Review dependency on canonical auth, tenant, membership, employee, location, Finance, quotation, audit and notification schemas.
5. Prepare additive staging migration only after exact target D1 identity, data provenance, backup/recovery, source SHA and isolated staging access are independently verified.
6. Obtain separate owner approval pinned to exact source SHA and separate independent `thusico` protected-environment approval before any remote staging write.
7. Apply only to isolated staging; keep feature flags off until schema and authenticated routes pass.
8. Run authenticated owner, manager, employee, contractor/client boundary tests using synthetic tenants only.
9. Verify rollback by feature-flag off while preserving audit and financial history; no destructive table drop.
10. Production requires a separate release, current-source qualification, independent reviewer approval, owner deployment authorization and rollback readiness.

## 9. Acceptance test matrix

- **Tenant isolation:** tenant A cannot list/read/update/approve/convert tenant B estimates, projects, milestones, expenses, invoice links or decisions.
- **Roles:** every action tested for owner, manager, employee, contractor and unauthenticated client; forbidden actions return safe denial.
- **Proposal immutability:** issued revision is unchanged; editing creates a new revision; digest mismatch fails.
- **Approval:** stale/superseded revision cannot convert; typed name is never labelled verified e-signature.
- **Conversion:** duplicate retries produce one project; transaction rollback leaves no partial project or audit event.
- **Assignments:** only active, tenant-owned employee/contractor identities can be assigned; branch scope is respected.
- **Employee Reporting:** only approved source records link; employee submission alone does not create Finance entries; duplicate links rejected.
- **Finance:** invoice and allocations are read from canonical Finance; reversal/part-payment/void/draft lifecycle reconciles correctly.
- **Contractor requests:** approval history is auditable; no funds are transferred or bank details collected.
- **Budget:** sums reconcile against source records, no double counting, unknown values are shown as unavailable.
- **Audit:** every mutation has one sealed event; audit failure aborts mutation.
- **Notifications:** dedupe and explicit delivery semantics reuse existing outbox; no duplicate scheduler.
- **Mobile/accessibility:** 320, 375, 414, 768 and desktop widths; keyboard and screen-reader labels; no overflow.
- **Recovery:** backup/restore rehearsal on synthetic isolated database; feature-flag rollback preserves financial/audit history.
- **Performance:** paginated list, bounded joins, query plans and per-tenant caps; no unbounded scans.

## 10. Open decisions requiring owner/reviewer confirmation

- Whether contractor records already exist in Customer Relationships or another canonical contact domain and can be reused safely.
- Whether external client approvals should require a Thebe account, one-time secure link, or an existing verified messaging workflow. No choice is implemented here.
- Which existing project/job records may already exist outside the current indexed search results.
- Whether project budgets are tax-inclusive or tax-exclusive by default; preserve explicit per-proposal choice and Botswana tax treatment review.
- Whether milestone value is a contractual commitment, a payment request cap, or both; these must remain separate fields.
- Whether client delivery is manual owner-triggered WhatsApp/email through existing provider flows; no automated send is proposed.

## 11. Explicit non-goals

No production change, no D1/Worker creation, no schema application, no flag activation, no live customer messages, no payment execution, no external client portal, no electronic signature claim, no 3D planning and no supplier marketplace.

**Review outcome requested:** confirm source-domain reuse, identify any overlooked project/work-order aggregate, approve or amend the role/tenant controls, and return a migration dependency review.

## 12. Houzz Pro benchmark — functional completion scope

The goal is comparable day-to-day workflow coverage for small property, renovation and construction businesses, not a visual clone. Deliver in the following order, reusing existing Thebe services.

### A. Project hub and schedule — launch-critical
- Project overview with client, property/site, scope, owner, status, start/target dates and approved budget.
- Task list and calendar/Gantt-style schedule with dependencies, assigned employee/contractor, due date, progress and blocker.
- Change-order workflow: client-requested scope change → revised estimate/proposal → approval of exact revision → updated project baseline. Preserve prior approved baseline and show variance.
- Project activity feed assembled from existing audit and source events; no duplicate event store.
- Project close-out checklist, practical completion, defects/snags, handover evidence and warranty/maintenance handoff.

### B. Client collaboration — launch-critical
- Client-facing project summary and document delivery using existing authenticated identity and approved notification paths.
- Proposal, change-order and selection approvals tied to immutable document revisions.
- Conversation history and decision trail linked to project; use existing messaging/email/WhatsApp integrations, explicit user action and delivery consent.
- Shareable progress updates with owner-selected photos and notes; no public-by-default property or financial details.
- Client portal is a separately gated feature. No anonymous bearer links or public project access in the first release.

### C. Site diary and field operations — launch-critical
- Daily site report: work completed, workers present, weather/site conditions where entered, delays/blockers, safety observations and next-day plan.
- Photo/document evidence with timestamp, uploader, project/task link and retention policy.
- Inspection and snag/defect list with severity, responsible party, due date, before/after evidence and sign-off.
- Materials received/used and delivery notes, linked to project cost records but not silently posted to Finance.
- Mobile-first capture, offline-safe draft behavior only if supported by existing sync/retry architecture; otherwise show unsent status clearly.

### D. Design selections and room finish schedules — high priority
- Room-by-room selection board for tile, paint, flooring, fixtures, cabinetry, lighting and finishes.
- Product/finish reference, supplier-entered details, quantity, allowance/budget, client decision, selected alternative and approval date.
- Mood-board images and documents with rights-aware upload/storage and explicit client sharing.
- Selection changes create a cost/time impact proposal; do not silently change the approved project baseline.
- This is 2D selection and specification management only. 3D planning remains excluded.

### E. Maintenance and property care — high priority
- Property maintenance register: asset/system, location, installation date, warranty, service history and condition.
- Recurring maintenance plan, inspection checklist, issue report, work order, assigned provider, SLA/due date and completion evidence.
- Tenant/occupant requests must enter a permissioned triage queue; do not expose owner financials or other tenant data.
- Link maintenance work orders to projects, estimates and canonical Finance invoices where appropriate; avoid a second asset register.

### F. Materials and procurement control — high priority
- Project bill of quantities, material takeoff, allowance and approved substitutions.
- Purchase request → manager/owner approval → purchase order record → delivery/receipt → variance.
- Supplier/contact references must reuse an existing tenant-scoped contact domain if available.
- No supplier marketplace, automated supplier price claims, or automatic purchase/payment in the initial release.
- Procurement commitments must be distinguished from invoices, cash paid and materials physically received.

### G. Project financial control — launch-critical
- Approved estimate baseline, change-order adjustments, committed procurement, approved expenses, contractor payment requests and canonical invoice/allocation summaries.
- Forecast-at-completion and margin based on explicit, reconciled inputs; show missing values as unavailable.
- Separate contract value, invoice value, cash collected, committed cost, approved expense, reimbursed amount and actual paid cost.
- Drill-through to source People and Money records; no manually editable paid/outstanding totals.

### H. Customer and business onboarding
- Templates for homeowner renovation, landlord maintenance, interior design, contractor job and commercial fit-out.
- Guided project setup with required fields, default task templates and Botswana-relevant configurable tax/terms.
- Sample/demo workspace must be clearly labelled and isolated from customer data.
- Help text and Thebe AI assistance should explain estimates, change orders, selections, reports and project health without inventing prices or legal requirements.

### Release tiers
1. **Launch-critical:** A, B (without external portal), C, G, and durable estimate/proposal/project records.
2. **Next:** D, E and F with approval controls and tenant-safe integrations.
3. **Later, separately qualified:** secure external client portal, offline sync if architecture supports it, advanced resource planning and deeper contractor access.

### Additional acceptance gates
- Schedule dependency and overdue-task calculations; timezone and daylight-saving-safe date handling.
- Change-order revision preserves approved baseline and computes delta accurately.
- Site photos and documents have tenant ACL, retention and deletion/export behavior.
- Snags can be assigned, evidenced, reopened and closed with audit events.
- Client progress sharing is explicit, scoped and revocable.
- Selections track allowance vs selected cost and approval; change triggers a cost/time impact proposal.
- Maintenance recurrence handles missed/paused schedules without duplicate work orders.
- Procurement requested/approved/ordered/received/invoiced/paid states remain distinct.
- Financial dashboard reconciles to canonical People and Money source records and never double counts.
- Templates are configurable per tenant; no Botswana-specific legal/tax assumption is hard-coded without approved source.
