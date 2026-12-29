# Kiki | private Gmail customer follow-up pilot

## Scope
A source-only provider read boundary for Lovely Tombstones. It is not mounted in an application route, has no OAuth credentials, and has no sender. The host must supply server-authenticated owner identity, tenant-specific consent lookup, revision-bound token vault and an explicit fetch capability.

Start with one isolated pilot Gmail mailbox and one user-created Kiki Pilot label. The reader uses only the Gmail metadata grant, verifies the authorized mailbox and label, and inspects at most ten unread inbox threads per explicit scan. Metadata triage does not read message bodies, access attachments, change labels, mark mail as read, store history, call a model, send or generate replies. A separately consented, unmounted selected-body method accepts only a server-owned, short-lived owner selection bound to the current connection revision and exact message. It requires the separate restricted Gmail read-only grant and checks the latest inbound thread before and after the message read. It returns only bounded plain UTF-8 text as untrusted review material; HTML-only, attachment-only and ambiguous multipart messages are held. No attachment download or external send is implemented. Metadata in each returned review candidate is untrusted; From does not establish customer ownership. Newer native replies, missing label, old messages, autoresponses and ambiguous ordering are held. Every result is review-only.

## Customer quote-reply review (both channels)

The unmounted review service resolves host-owned selection, verified contact/consent, provider account and latest inbound evidence, owner-selected issued quotation and private PDF through injected trusted server adapters. It checks the actual PDF bytes against recorded SHA-256 and length before preview. Exact sender, recipient, subject/body, quote/PDF revisions, content digest, connection, thread, contact consent revision and expiry are bound into a review digest. Only an independently persisted, expiring owner-UI approval matching the digest can recheck; any change, native manual reply, revoked consent, wrong tenant, stale attachment or expired selection invalidates it. WhatsApp is restricted to a separate test-only account, verified signed inbound event and open freeform window; templates/outside-window sending remain held. Even a valid approval returns `sendAuthorized:false`: actual external dispatch requires a separately qualified durable atomic claim, provider adapters and explicit authorization.

The existing customer relationship tables already store consent and unsent owner-approved follow-ups; do not reinterpret that historical approval as authority to send a new exact quotation or use the existing queued/sent fields without a reviewed durable claim contract.

## One-time send claim (private test proposal only)

The existing customer-consent migration is exercised in local SQLite with a candidate schema housed in `docs/kiki-private-send-claims-candidate.sql`, not in the migration directory. The unmounted D1-compatible claim ledger revalidates exact owner approval and review binding, then performs one atomic INSERT SELECT against the current approval, provider account, tenant/customer and contact consent. Unique stable provider-account/inbound-message and approval identifiers defeat retries even after reconnect, repeated approval, crash or unknown provider outcome. Consent/customer revocation is irreversible for that approval. Only a separately verified host transport receipt can settle one claim; provider acceptance is never represented as delivery. All returned states retain `sendAuthorized:false`.

No remote D1 schema application, live credentials or provider calls have occurred. A separately reviewed durable authorization writer and revocation strategy, tenant erasure/retention-compatible tombstones, final provider/native reply recheck immediately before submission, and actual private D1 qualification are required before enabling any adapter. A crash after a claim or ambiguous response requires manual reconciliation; no automatic retry.

## Private transport adapters (unmounted, disabled by default)

The source adapter uses server-injected credential, exact approved envelope, claim ledger, media-receipt storage, and network capabilities. No real network default is provided. The second atomic dispatch-start CAS checks current persisted scope, approval and consent immediately before the single attempt. It cannot be reused after a claim enters dispatch_started. The service re-resolves the approved source and credential immediately before submission; an expired approval, changed quote/recipient/PDF or staff reply blocks transport.

Gmail builds a MIME PDF attachment with one verified To address, exact thread ID, safe Subject, In-Reply-To and References, and a separate gmail.send-only grant. WhatsApp uses only the isolated test-account path with a separately scoped messaging credential: private PDF media upload, durable uploaded-media receipt, revalidation of the native reply/window/approval, and a single document message with the exact reviewed caption and filename. No public URL, group sends, template fallback or automatic retry. A successful provider response is only acceptance, never delivery. A timeout, unknown response or failed settlement requires manual reconciliation, never a fresh claim. Media cleanup and retention, real D1 and provider account binding still need independent qualification before any mounting or connection.

## Next acceptance gates
1. Separately approve a private OAuth test mailbox, exact label and limited test session. Confirm restricted-scope Google OAuth verification and data-handling requirements before connecting any real mailbox.
2. Bind the server's authenticated owner, revocable consent record and credential vault to the reader, then run a synthetic inbound message and native-reply suppression rehearsal. No historical import.
3. Qualify the source-only selected-body reader with a separately approved Gmail read grant, restricted-scope compliance, a server-owned expiring selection record, and no implicit broader grant. Validate customer address against trusted records; owner chooses the issued quotation and confirms exact recipient, PDF version and draft.
4. Add a separate sending grant and durable atomic approval/claim mechanism; no automatic sends. Test one synthetic Gmail delivery and one isolated WhatsApp Business number, signed webhook verification, native-reply suppression, approved templates when required, delivery evidence and unknown-outcome reconciliation. Shared Lovely number stays untouched.

Independent review before any mounted route, OAuth client, secret, schema, provider connection, sending or deployment. Release 735 and existing production remain out of scope.

## Provider references
- [Gmail scopes and verification](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Gmail profile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile)
- [Gmail labels.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/get)
- [Gmail threads.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/list)
- [Gmail threads.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/get)
- [Gmail send and MIME](https://developers.google.com/workspace/gmail/api/guides/sending)
- [WhatsApp media upload](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)
- [WhatsApp message API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api)
- [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)

Run `node --test tests/kiki-gmail-inbox-reader.test.mjs tests/kiki-customer-reply-review.test.mjs tests/kiki-reply-claim-ledger.test.mjs tests/kiki-private-provider-transport.test.mjs`. 16 Gmail tests, 10 review tests, 11 claim-ledger tests and six transport tests use fake transport and synthetic records, with the real existing consent migration tested locally on SQLite. They do not verify Google sign-in, live provider payloads, a signed-in application, OAuth verification, or delivery.


## Morning brief and review-only host candidate

The source-only queue reuses existing owner-attention evidence for overdue invoices and aged issued quotations, and recent Gmail metadata candidates. It suppresses stale, resolved, paused, ambiguous, conflicting, cross-tenant, and paid records. It does not infer customer acceptance, guess recipients, expose untrusted inbox headers to an action, or authorize dispatch. Bounded source coverage is explicit.

The morning brief gives a concise source-backed reason and a typed review intent, signed using a host-held HMAC key, for an exact current record. Intent expires after two minutes and the resolver rechecks current evidence, owner/tenant, and revision. The result grants no external execution, body access or send authority. The existing private review service must independently verify all exact customer, recipient, document, approval and dispatch bindings.

The unmounted private host requires existing owner-attention flag, separate pilot flag and authenticated active owner membership, checked before and after reads. Independent private Gmail consent must be confirmed; no background mailbox access or auto-send. Explicit inbox review or recheck is required. This is not a mounted app or live provider test. The actual production host, secure key, route authorization, real D1 and provider acceptance require further independent qualification.

Additional test command: node --test tests/kiki-daily-queue.test.mjs tests/kiki-morning-brief.test.mjs tests/kiki-brief-host.test.mjs


## Follow-through and unified communications batch (source only)

The read-only outcome tracker uses exact tenant-scoped invoice references with the existing canonical net allocation projection and exact quotation links, differentiates paid, part-paid, void, reversed payment, draft invoice and issued invoice, and proposes only changed milestones after host acknowledgment. Missing evidence stays unknown. Quiet hours suppress attention, not recorded changes. No runtime persistence, notification or financial mutations.

Private WhatsApp candidate accepts bounded HMAC-SHA256 verified events only for exact isolated WABA and phone account; same-tenant and owner current opted-in customer, accepted claim and recipient hash binding are atomically required for immutable delivery observations. Separate sent/delivered/read/failed/conflicting states; read does not prove PDF opened. No automatic retry. Recent signed inbound metadata stored only for a unique eligible customer and current connection, no body, media, historical import or inference of native staff replies. SQL proposals remain under docs only. The owner-scoped review reader shows latest unambiguous inbound per contact and directs previous claims to reconciliation. Unified queue requires explicit independent Gmail/WhatsApp review; no matching identities based on untrusted Gmail headers. Source coverage is not exhaustive.

Grounded English and code-switched Setswana owner-selected quotation drafts pass through existing exact recipient/current-thread/PDF validation; native-reply evidence required. Payment-only reminders use current canonical net outstanding amount and consent, require explicit review, and do not share quote transport. No generated banking details, promises or automatic sends. Human language acceptance remains required.

No mounted route, live account, provider request, credential, remote schema, public deployment, external message or production change. Private host/authorization writer, key management, realtime native reply suppression, explicit pilot approval, source rechecks, retention/erasure and actual provider delivery remain acceptance gates.

Primary Meta references: https://developers.facebook.com/docs/graph-api/webhooks/getting-started/ and https://www.postman.com/meta/whatsapp-business-platform/request/rgtfq23/message-status-update-notifications and https://www.postman.com/meta/whatsapp-business-platform/request/cy6hnq7/received-text-message

Additional verification: node --test tests/kiki-outcome-tracker.test.mjs tests/kiki-whatsapp-receipts.test.mjs tests/kiki-unified-inbox.test.mjs tests/kiki-grounded-drafts.test.mjs


## Private quotation preparation candidate

Typed or existing voice-transcript input produces bounded editable suggestions, never customer identity or price authority. The owner confirms customer/location/quantities, current tenant catalogue price revisions or explicitly approved item pricing, approved tenant company template, tax/discount and terms. Unknown prices trigger questions; no sample brand or banking defaults leak into another tenant. Reuses the exact existing quotation calculation model and, only after a separate explicit owner UI approval binds the exact current proposed draft, the existing revision-zero quotation draft creation route. Deterministic draft ID and current evidence recheck handle retry/uncertain response without duplicate or overwrite. Existing draft remains editable; no issue, conversion, PDF issuance, send or production change. Local tests exercise actual quotation workflow with SQLite fixture. No voice transcription/model call or real catalogue host binding has been implemented. Additional tests: node --test tests/kiki-quotation-preparer.test.mjs tests/kiki-quotation-intake.test.mjs.


## End-to-end quotation-to-WhatsApp private source workflow

Prepare the editable quotation from confirmed inputs and save a revision-zero draft. A separate explicit, exact owner review binds the existing draft, selected customer, revision, terms, banking and total before issuing it using the existing quote-only route. Verify the issued receipt, assigned number and unchanged content; uncertainty is reconciled, not blindly reissued. The issued quotation PDF, current inbound thread, exact recipient and caption are then reviewed separately before an owner-approved one-time WhatsApp claim and irreversible dispatch-start CAS. Current provider window, consent, exact PDF bytes and native-reply recheck remain mandatory. API acceptance is not delivery; signed receipt checks confirm delivery. Unknown outcomes cannot automatically retry.

Ten additional end-to-end synthetic tests cover quote intake/save, actual existing issuance source and private PDF route (synthetic renderer), exact review, real SQLite claim, fake Meta media/send transport, signed receipt, separate approvals, stale edit/PDF, staff reply, opt-out, unknown response and duplicate-send prevention. No real provider account, credential, webhook route, remote schema, issue of a real quotation or actual message, and no production changes. All 200 local tests pass together. `node --test tests/kiki-quote-whatsapp-flow.test.mjs`.


## Botswana SME intelligence and delivery quote candidate

FinScope Botswana MSME 2024 identifies financial fragility, record-keeping, market and funding barriers (https://finmark.org.za/knowledge-hub/publications/2026-05-11-2024-finscope-botswana-msme-survey-report/). Cash-flow and margin view reuses actual canonical receivables/payables, owner-confirmed available cash and non-overlapping upcoming commitments, 7/14/30 day scenarios (conservative and conditional due-receipt collection), overdue amounts separately, and existing quote costing. Unknown opening cash, costs or sources held, no live bank access or financial action. Quotation net revenue versus explicit item/direct costs and approved target margin; minimum net price is a review suggestion, not an automatic quote change or company profit.

CEDA services starter subset HS/FRM/24 rev 06 effective 1 April 2026 (https://www.ceda.co.bw/application-centre) with project-specific applicability/coverage/validity, metadata only. Tender checklist uses exact owner-verified notice requirements. No eligibility, tax compliance or qualification certification; no application, tender submission or sensitive document transfer.

Private distance pricing: owner-confirmed branch and destination pin, explicit road lookup or owner-confirmed measured road distance, versioned branch-specific tariff, actual outbound/return road legs, included distance, base/minimum/waiver, rounding and trip count. No default actual rate or crow-flies approximation. Exact owner-reviewed price can be added once or replaced in the selected quotation without duplicate charge. Branch comparison ranks only current owner-confirmed fulfilment-ready eligible branches by selected lowest customer fee, shortest road or earliest ready date. Unavailable routes/branches are disclosed and never presented as absolute closest or cheapest. The selected branch can reuse a fresh exact host-owned comparison proof bound to destination, branch coordinates, tariff digest, quote selection and trip count, avoiding a repeated route lookup; stale or altered proof held. No stock reservation, provider billing or actual route call. Google Routes reference adapters disabled by default, fixed endpoint, scoped credentials and budget reservations, bounded response and no automatic network retry; host key/terms/locations/actual provider acceptance require separate approval. Provider docs: https://developers.google.com/maps/documentation/routes/compute_route_directions and https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRouteMatrix.

64 additional local synthetic tests (31 business intelligence/readiness, 33 delivery pricing/branch recommendation); real existing Finance calculations, quote model and local SQLite existing migrations exercised. Full current source candidate passed all combined tests. No remote schema, account, credential, live route, production, protected operation or merge.

## Existing Employee Reporting receipt and attachment review

Source-only, disabled by default, unmounted. Reuse existing daily cash report
receipt/expense/handover lines, not a separate capture flow. Owner-selected exact
Finance ledger candidates require matching tenant, date, exact reference and signed
amount, active account and completed import. Duplicate, variance, unapproved,
prior allocation, personal expense and split cases are explicitly held for review.
No payment confirmation, allocation, posting, or external message is authorized.
The daily owner queue is bounded and read-only.

Reuse existing work-report attachment manifests, with explicit owner selection
of the work and cash report pair, line and attachment. Require matching tenant,
employee, location, date, current report revisions, active owner and no pending
tenant deletion; validate bounded manifest metadata and object HEAD existence,
hash metadata and version before/after. No new uploads or storage, no document
body read, no OCR, no raw object key in output. File content analysis is not
qualified: independent exact-file scan/safe analysis and explicit processing
approval are required before any such future work. Attachment presence is not
evidence of settled funds. Existing schema and file-download path remain unchanged.

## Existing job readiness review

Disabled, unmounted, read-only. The current issued quotation is read using
the existing commercial document record and canonical model. Owner confirmation
must bind customer acceptance to that exact quotation revision; issuance alone
is not acceptance. Reuse existing daily Employee Reporting delivery/installation
schedule via the ownerScheduledJobs reader: check near-term recorded crew,
readiness, time conflicts, unknown time windows and travel buffer review.
Use exact quoted product quantities only with matching units; for BOM/BOQ
require explicit owner-confirmed source reference, revision and per-line
quantity. Fixed-point quantity aggregation avoids duplicate material counting,
and client/company supply remains separate. Owner-confirmed availability is
bound to the exact job, quote revision, branch and date; it is not live stock.
Missing requirements, shortages and site/transport checks prevent a ready
preview. No new job/property/inventory system or persisted schedule, no property
draft schema, no dispatch, stock reservation, purchase, external message,
weather refresh, payment, schema application or deployment. Host selection
adapter and independently approved private live acceptance remain outstanding.

## Selected enquiry conversion and job funding review (local candidate)

The disabled, unmounted sales conversion reviewer uses an explicitly confirmed
owner-selected cohort (maximum 50 enquiries, 90 days), exact quote revision and
customer link, existing invoice lifecycle, net ledger allocations and latest
owner-mapped completion reports. No inference of acceptance from issuance, no
company-wide conversion rate, no new CRM, no external reads or sends.

The job funding reviewer uses one accepted quotation linked to an owner-confirmed
job and existing sales review. An owner must confirm current available job cash
(excluding commitments elsewhere), dated remaining job costs, and distinct scope.
A whole related supplier bill is explicitly mapped; its remainder and due date
are read from canonical payables and net allocations. Paid amounts are not
counted again. Future unbilled costs must be explicitly confirmed absent from
payables. Unavailable or contradictory sources require review. The 30-day
timeline shows overdue costs due now, costs outside the horizon separately, and
peak shortfall without future receipts. A separate alternative uses only the
owner-confirmed date and amount of an outstanding linked invoice deposit;
unknown or stale deposit evidence cannot create projected cash. Same-day
outflows precede uncertain receipts. Existing invoice allocations are never
added to owner-confirmed cash. A modeled gap (or absence of one) does not
establish company-wide liquidity or dispatch readiness. No money movement,
payment promise, order, messaging, schema or production change. Host selection
and independent private acceptance remain outstanding.

## Supplier pricing request draft (local candidate)

Disabled, unmounted, read-only. Reuse current job readiness and the canonical
active Finance supplier identity. Exact job acceptance and materials coverage,
fresh owner-confirmed availability, exact company-responsible shortages in the
existing units, and explicit confirmation that pending purchases were accounted
for are required. Unknown company availability or mismatched quantities cannot
produce a draft. A specifically owner-confirmed supplier-facing specification,
delivery locality (if delivery) and required date are used. Preserve fractional
sqm; do not guess packaging. Any unselected company shortages and client-supplied
shortages remain separate internal review items. Ask for availability, lead time,
pack sizes, unit pricing, VAT, total, validity and separately priced delivery.
Internal job/quote references, customer data, prices, margin, private SKU, staff
and banking details are omitted from the supplier-facing draft. No supplier
contact resolution, live supplier price or stock check, purchase order,
reservation, automatic send, payment, schema change or deployment. A draft is
not purchase or dispatch readiness; host selection and private live acceptance
remain outstanding.
