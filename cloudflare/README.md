# Cloudflare Free-Tier Deployment

This profile is intentionally designed for **P0/month hosting** while usage remains inside Cloudflare Free allowances.

## Architecture

- Cloudflare Pages / Worker Static Assets: frontend
- Cloudflare Worker: API
- D1: relational application data
- R2 Standard: evidence/document storage
- Dedicated `thebe-evidence-scanner` Worker on `evidence-scanner.thebedesk.com` for signed malware-scan requests
- Cloudflare secrets: OAuth/session/email/scanner credentials
- Cron Triggers: two bounded jobs in `wrangler.toml` (06:15 and 16:15 UTC); Workers Free currently permits up to five triggers per account

## Do not deploy on the free profile

- always-on Node/Express server
- Docker container
- managed PostgreSQL
- Durable Objects unless a feature genuinely requires them
- Workers AI as a mandatory request path
- large server-side PDF parsing
- OCR
- continuous background polling
- large audit/event fan-out

Those can move the product outside the P0 target or exceed the 10 ms Worker CPU budget.

## Cost controls

1. Static files never invoke the Worker unless `/api/*` is called.
2. Dashboard loads should be aggregated and cached client-side.
3. D1 queries must use tenant/time/status indexes.
4. Avoid N+1 queries.
5. Evidence bytes live in R2, never D1.
6. Default upload cap: 3.5 MB (3,500,000 bytes) for Cloudmersive free-tier scanner compatibility.
7. Do not upload duplicate files if a content hash already exists.
8. Audit reads default to latest 100–500 rows.
9. Retention cleans stale/failed files.
10. External AI calls are opt-in and usage-capped separately; they are not part of the P0 hosting promise.

## Active evidence uploads

Recovery R1 ships with `EVIDENCE_UPLOADS_ENABLED="true"`. Evidence upload readiness is fail-closed: the application requires a credential-free HTTPS `EVIDENCE_SCAN_API_URL` and a strong `EVIDENCE_SCAN_SECRET`, and the dedicated scanner Worker requires the same signing secret plus `CLOUDMERSIVE_API_KEY`. Files enter the R2 quarantine namespace, are SHA-256 and magic-byte checked, then are sent to the scanner through a signed request envelope. A signed `clean` verdict is required before an owner/manager/reviewer can approve evidence, and only scan-clean + approved evidence can be downloaded or used by downstream proof controls.

Successful uploads and manual scan retries kick a scan immediately with `waitUntil()`; the bounded scheduled scan sweep remains the durable fallback. Owner, manager and reviewer roles may upload/retry/review evidence. Auditor access is read-only and can download only already approved, scan-clean evidence. The production Worker retains `EVIDENCE_UPLOADS_ENABLED=false` as an emergency incident-response kill switch, but production preflight requires uploads to be enabled for this release.

The scanner adapter is in `cloudflare/scanner/`. Deploy it before the main Worker, configure its two secrets, confirm `/health`, then configure the main Worker with the same `EVIDENCE_SCAN_SECRET` and `https://evidence-scanner.thebedesk.com/scan`.

## Important

P0/month is a usage target, not an unlimited guarantee. Free-tier quotas are finite. As of 1 September 2026, the relevant launch ceilings include 100,000 Worker requests/day, 5 million D1 rows read/day and 100,000 D1 rows written/day. D1 now enforces its daily read/write limits: once exceeded, D1 queries fail until the limit resets at midnight UTC. Monitor D1 Row Metrics, keep tenant/time/status indexes effective, and move to Workers Paid before sustained traffic threatens the ceiling.

The Worker converts a detected D1 free-daily-limit error into a bounded `503 database_daily_limit_reached` JSON response with `Retry-After`; it never exposes the provider error string. This is a last-resort failure boundary, not a substitute for capacity monitoring.

## Business Protection Copilot (v78)

`POST /api/ai/advisor` is an authenticated, CSRF-protected, tenant-scoped and read-only management endpoint. It supports `ask`, `next_actions`, `explain_risk`, `management_brief` and `tender_readiness` modes. Tendering remains an active product workflow.

The endpoint sends only a bounded whitelist of workspace facts to the configured Workers AI binding. It does not send evidence bytes, employee names, HR case narratives, secrets or raw audit content, and it gives the model no tools. The response must match a JSON schema, reference only supplied workspace labels, and is rendered with DOM text nodes in the UI. The application stores run metadata and an output hash, never the question or answer.

The default model remains `@cf/zai-org/glm-4.7-flash` and can be changed with `AI_ADVISOR_MODEL`. A Workers AI run costs six application credits, respects the existing monthly hard stops, is limited to ten completed/fallback tenant runs per minute, and refunds the correct wallet or partner pool on provider/output failure. If no AI binding is configured, the endpoint returns a clearly labelled deterministic workspace fallback without charging credits.

The current Cloudflare profile requires the finance, governed-agentic, delegated-authority, persistent-task and Finance Watch schema chain. For a brand-new D1 database, load the current `schema.sql`, which represents the consolidated schema through migration 046, then apply migrations 047 through 072 in order. For an existing database, back up first and apply only pending numbered migrations in order through `072_paye_payment_month_confirmations.sql`. Do not replay migration 001 against a fresh database; the migration chain starts from an older baseline. Migration 047 remains governance/telemetry only; migration 048 adds a separate internal task-execution persistence layer but does **not** activate execution by itself. Migration 056 adds the canonical Thebe identity/containment registry; migration 057 adds owner-confirmed business memory; migration 058 adds canonical supplier/payable records and append-only settlement allocations; migration 059 adds the canonical property register and immutable recorded professional valuation history; migration 060 adds governed valuation-report evidence links, controlled property archive metadata and immutable operating-history snapshots. Migrations 056–060 add no payment, valuation-certification or business-action authority and remain subordinate to the existing Runtime Guard, delegation, approval and release gates. Migration `063_v179_property_valuer_credential_binding.sql` anchors valuation-service assignment and issuance to credential metadata recorded on the verified professional profile; Thebe records that metadata but does not independently certify professional credentials. Migration `064_v217_jit_execution_permits.sql` adds five-minute, single-use, same-owner JIT permits for the already-bounded internal `task.create` execution path; migration `065_v243_business_goal_observer.sql` adds the dedicated non-execution business-goal observer and duplicate-goal guards; migration `066_v285_agent_responsibilities.sql` adds governed persistent responsibility definitions and lifecycle evidence without granting execution authority; migration `067_v286_customer_relationships.sql` adds tenant-scoped customer contacts, explicit consent state, and immutable human-approved follow-up drafts without enabling external dispatch. None of these adds external-side-effect authority. See `../docs/LAUNCH.md` and `../V81_AGENTIC_BUSINESS_OS.md`.

## V81 delegated authority — shadow only

The V81 authority layer lets an owner define tenant-scoped, action-specific limits for future bounded agent work and lets the system record whether a proposed action would pass those limits. The D1 schema hard-locks these grants and action intents to shadow mode.

The authority API does not contain an external-action execution route. Payments, government/statutory filings, signatures, employment termination, financing acceptance and journal posting remain human-only. Strong-auth integration for delegated external side effects is not live yet, so those evaluations fail closed instead of trusting a browser/client header. A future real-execution release requires a new migration, explicit release flag, compensating-action design, end-to-end provider validation and fresh adversarial review.

## WhatsApp utility notifications (v76)

The Worker includes a direct Meta WhatsApp Cloud API adapter. It is disabled unless the business number, access token, app secret, webhook verification token and all six approved utility templates are configured. The callback is `/api/webhooks/whatsapp` and must be subscribed to WhatsApp `messages` webhooks so signed delivery statuses are received.

Users must give explicit consent in Notification settings. The launch formatter accepts Botswana mobile numbers beginning with `7` and stores them in `+267XXXXXXXX` form. The UI/API expose only a masked number. Revocation disables the channel and cancels queued reminders for that user.

Provider acceptance is not displayed as delivery. Signed status events advance through accepted, sent, delivered, read or failed, and failed events enter the existing dead-letter workflow. Monthly reservations are server-capped by plan to protect unit economics.

See `../V76_WHATSAPP_SETUP.md` for the exact template parameter order and production activation gate.

## CIPA / OBRS registry reconciliation (v77)

v77 does not hard-code or claim a live CIPA API connection. An owner or manager stages normalized registry particulars from an approved, scan-clean Corporate evidence record observed within the last 31 days. The Worker stores a content-hashed snapshot and field-level comparisons against the selected company profile.

Only an owner can resolve a difference. Applying the CIPA value checks both the workspace version and the exact internal value captured at staging; concurrent edits return a conflict and require a fresh snapshot. Retaining the workspace value requires a factual reason. All staging and resolution actions write authoritative audit events.

Do not add screen scraping, browser credentials, or guessed endpoints. A future live adapter must use CIPA-authorized endpoint, authentication, scope and schema documentation and must pass provider/live reconciliation tests before the UI can display live-sync status. See `../V77_CIPA_REGISTRY_RUNBOOK.md`.

## Social OAuth (v37)
Cloudflare Worker social sign-in now supports Google and Facebook directly. Configure these Worker secrets/variables before enabling the buttons in production:

- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REDIRECT_URI` (must end at `/api/auth/oauth/google/callback` on the deployed origin)
- `FACEBOOK_APP_ID`
- `FACEBOOK_APP_SECRET`
- `FACEBOOK_OAUTH_REDIRECT_URI` (must end at `/api/auth/oauth/facebook/callback`)
- optional `FACEBOOK_GRAPH_VERSION`

Google may link an existing local account only when Google reports a verified email. Facebook never links to an existing account by email alone; the user must sign in first and explicitly link it under Sign-in & Accounts.

### Current upgrade delta
The current upgrade delta `migrations/072_paye_payment_month_confirmations.sql` follows `071_payment_pop_runtime_compat.sql` and all earlier reviewed migrations. Migration 071 only adds pending POP metadata compatibility and reservation state; it does not authorize uploads or payment activation. For a brand-new D1 database, load the current `schema.sql`, then apply migrations 047, 048, 049, 050, 051, 052, 053, 054, 055, 056, 057, 058, 059, 060, 061, 062, 063, 064, 065, 066, 067, 068, 069, 070, 071 and 072 in order. Migration 047 remains shadow-only; migration 048 does not activate execution unless the separately reviewed runtime and explicit bounded-task execution switch are enabled.

## V102 bounded internal task execution

The first executable agent surface is limited to internal `task.create`. It requires a separate tenant/action execution grant, exact owner approval binding, the Agent Runtime Guard, a five-minute single-use JIT permit bound to that same owner, idempotent receipts and D1 outcome verification. The global execution switch defaults off, and no external-side-effect or human-only action is enabled by migration 048.

Migration `068_agent_cost_accounting.sql` adds disabled-by-default tenant budget accounting with immutable journals and governed tenant purge. Installing it grants no provider execution authority. Existing or partial accounting objects must pass the pinned read-only schema preflight before migration.

Migration 072 adds tenant-scoped PAYE payment-month confirmations. Applying it does not enable PAYE confirmation or scheduler execution, publish a rule, or authorize a production rollout.


### Owner proactive intelligence

The existing owner attention sweep uses Botswana business dates and owner-confirmed
preferences. Owners can enable the daily briefing, installation weather, readiness
and conflict topics in Suggestion settings. Existing selections are preserved.
The first available sweep after 06:00 and outside quiet hours records the day's
briefing. Suggestions and customer draft approvals are in-app only. Approval
enables manual copying of the approved text. The owner chooses where to send it.

For installation forecasts, configure the existing Worker secret
`THEBE_VISUAL_CROSSING_API_KEY` with a Visual Crossing registered free account
via the approved staging or release process. No fallback location is used.
Only the actual job-site coordinates rounded to three decimal places and forecast
dates are sent to the provider. Owner cards distinguish forecasts from recorded
facts and unavailable information and display provider attribution.
Forecasts are checked from day −4 through installation day, with the existing
tenant-scoped three-hour outbox cache. Up to three sites rotate per refresh.
Before every outbound request the database atomically reserves a slot against
a rolling 24-hour aggregate cap (20 staging, 100 production per database).
Each request retrieves at most five daily forecast records. Keep the account
on a hard free plan without paid overage; the limit is shared by the application,
not per tenant. Missing data, exhausted quota or provider failure yields
unavailable weather, never a fabricated safe forecast.
Precipitation probability of at least 60%, gusts of at least 45 km/h, or
thunderstorms prompt a timing review.
The advisory leaves the schedule decision to the owner.


For protected browser acceptance, use the existing Employee Cash browser
application and fixture runner. The browser package mounts the Owner suggestion
panel after synthetic Owner sign-in. Its synthetic installation and delivery
are scheduled four Botswana calendar days ahead and overlap for the same
employee. The installation is recorded as blocked. In Suggestion settings,
select the daily briefing, weather, readiness and scheduling topics. Confirm
the job appears as blocked, the overlap is described from recorded times, and
the weather card labels the Visual Crossing forecast or marks it unavailable. Repeat
the sign-in and check on desktop and physical Android, sign out, and verify the
existing fixture teardown. Set the required `THEBE_VISUAL_CROSSING_API_KEY` secret
in the protected GitHub environment before the forecast acceptance run.
The isolated page qualifies suggestions and employee reporting. Workspace
deep links and quote and invoice draft acceptance require the full workspace.
