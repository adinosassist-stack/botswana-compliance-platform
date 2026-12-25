# Private quotation/invoice/banking staging qualification

The feature batch is merged in #2886. This consolidated operational source package closes the schema/runtime composition gaps discovered by the subsequent read-only activation preflight in #2735. It does not apply SQL, deploy Workers, expose a hostname, create an Access application or issue synthetic sessions.

## Reuse and isolation

| Resource | Proposed use | Boundary |
| --- | --- | --- |
| bw-quotation-staging / aec227e9-b0f2-4b00-8de0-105465c4e2d6 | Commercial staging records and canonical Finance foundations | Preserve existing draft/logo tables; no real customer data |
| bw-quotation-auth-synthetic-staging / d7ad8e99-2ee4-446c-9358-0e186031571d | Existing synthetic session store | Staging-only HMAC secret, active owner membership, maximum 15-minute remaining session lifetime |
| bw-quotation-auth-private-staging | Proposed reuse as protected gateway | Still inert; no route or Access audience configured by this package |
| bw-quotation-commercial-private-staging | Proposed internal application service | Default HTTP returns 404; only named service-binding entrypoint |
| bw-quotation-commercial-pdf-private-staging | Proposed internal PDF service | Default HTTP returns 404; only named service-binding entrypoint; no DB or R2 |
| Existing invoice sandbox | Preserve unchanged | Its customer schema is incompatible with canonical Finance; do not modify it |

All review manifests have workers.dev and preview URLs disabled, no routes, no secrets, and activation flags false. The application assets binding runs the Worker first; its ordinary HTTP entrypoint always returns 404, so static assets cannot bypass the private session boundary.

## Exact proposed schema sequence

Execute only after separate exact-resource/schema/operator/recovery approval against the quotation database above:

1. `docs/sql/quotation-commercial-staging-foundation-CANDIDATE.sql` — SHA-256 `3bd2e10649e3d0020045c65d5d697faba48f2379f96e8d202058f4fdea6dfb82`.
2. Existing `cloudflare/migrations/049_v108_finance_receivables.sql` — SHA-256 `5a3f858bf6439483f04d74ec908c5593172182450bb5c79410f4385d41b1ad4c`.
3. Merged `docs/sql/quotation-commercial-workflow-CANDIDATE.sql` — SHA-256 `df0bc67a27ea5c4efe2b6974941eff845287da3743f6f8cd2db4f69f7c3ffa24`.

The foundation adds only tenants/users/finance_transactions; canonical migration 049 adds the actual Finance customer/invoice/allocation schema and guards. The merged four-table commercial schema is unchanged. No synthetic business, user, customer, bank or session records are seeded automatically. Schema replay and unexpectedly existing foundation tables fail closed. Tests preserve a pre-existing quotation draft and check foreign keys.

## Protected runtime composition

The Access gateway verifies the actual RS256 signature against the configured team's public JWKs, exact issuer and audience, expiry and not-before/issued-at claims. Merely supplying an Access header never grants access. Public keys alone are cached briefly; untrusted key URLs and oversized tokens/key responses are denied. See the [Cloudflare validation guidance](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

The internal application independently verifies its synthetic HMAC cookie, expiry, generation, tenant and current active owner membership. It does not accept caller-supplied actor or tenant IDs. Its browser session capability returns only that verified session's CSRF token; the original verifier methods retain their previous return shape. Mutation requests require the configured origin and fresh CSRF verification. Only four quotation JavaScript assets, the customer-ready document, own auth/me, active customer lookup and the merged commercial endpoints are mounted. There is no transaction, allocation or customer creation endpoint.

The internal renderer reuses the existing pinned @cloudflare/playwright package and merged two-page renderer. It closes the browser on every result and exposes no default HTTP actions. Both internal services and the gateway remain disabled without their separately approved staging configuration. No production Worker, database, credential or financial record is used.

## Evidence and remaining operational gates

Local tests exercise the actual Miniflare D1 schema sequence, preserved old drafts, complete bank/quote/invoice flow, HMAC sessions, revoked generations/memberships, foreign tenants, CSRF, overlong/expired sessions, actual RSA JWT signatures/tampering, wrong issuer/audience/time and JWK outages. Existing private verifier/host regressions pass. All three Workers build with the pinned Wrangler in dry-run mode. The PR workflow reruns those checks and the existing real Chromium mobile/PDF/file-share journey.

These are offline/source checks, not hosted acceptance. Before any operation: fresh exact SHA and checksums; effective backup retention and restore-capable operator; current bookmarks and a tested rollback plan; independent thusico approval; separate owner authorization naming the exact resources and scope. Then stage-only schema/fixture installation, private service upload/bindings, protected hostname/Access policy verification, authenticated hosted acceptance and physical Android WhatsApp/native zoom testing. Any public route, production change or production deployment needs separate authorization. No operational approval is implied by this document or a checked flag.

## Certificate fetch runtime regression

The first protected hosted request exposed a gateway rejection before the internal application was called. The certificate fetch used `redirect: 'error'`, which workerd rejects before sending a request. A new native Miniflare fetch integration test reproduces the original 404 with a valid RSA-signed Access token; the earlier injected-fetch tests did not exercise this runtime boundary.

The gateway now uses `redirect: 'manual'` and retains its non-OK response rejection. The runtime test proves a valid pinned-origin certificate response forwards the request, while 301/302/303/307/308 responses never fetch their untrusted destination or invoke the application. It uses the repository's pinned workerd-supported test compatibility date; deployment manifests and all authentication, issuer, audience, signature and tenant checks remain unchanged.

## One-use synthetic browser admission

The protected test host also needs a browser session handoff. After fresh source and staging-operation approval, the operator may create a pending row in the existing synthetic auth `sessions` table for an active owner of the pinned synthetic tenant. Generate 32 random bytes and prefix the base64url ticket with `quotation-test-`; store only its existing session-HMAC hash, a fresh CSRF token, the current generation and an expiry no more than 15 minutes ahead. Do not put the raw ticket in URLs, logs or source control.

Behind the unchanged Access gateway, `GET /private/quotation-test-session` presents the test invitation form. A same-origin, bounded form POST exchanges the ticket through one guarded `UPDATE ... RETURNING`: the tenant, active owner membership, generation and original expiry must still match. Rekeying makes concurrent or repeated redemption fail. Pending tickets cannot authenticate as browser cookies, and issued browser cookies cannot be exchanged as pending tickets. The successful response sets a distinct `__Host-bw_session` cookie with Secure, HttpOnly, SameSite=Strict and an unchanged short expiry, then redirects to the customer-ready test page. Missing or unsafe inputs never grant a session. No schema changes or migration replay are needed.

The expanded source correction requires fresh independent review and exact-SHA staging deployment authorization, explicitly including this private admission route and synthetic ticket exchange. The sole-tester Access policy, production authentication and default-off manifests are unchanged. It does not change the currently deployed approved SHA or establish authenticated hosted banking, invoice, PDF or physical-device acceptance.

## Release 735 performance evidence — issue #3327

The current private quotation staging gateway, application and PDF Worker
versions were read-only verified on 2026-12-25 UTC: respectively
`6913c902-d4c5-4adf-892b-8b72c6b22010`,
`3fbf4e20-eedc-477b-b6f6-25bd495f665b`,
`46e49238-054c-4be2-9b65-c523466134ef`. The supported Access application
has one explicit tester and fifteen-minute sessions. The deployed app
annotation points at asset source `3a18dfffa81a8360955b7d9c67e9e4a07574c9fe`,
not the sealed candidate `efff98eaeaff7d517cfe2aac60ae974774663344`.
Source comparison is not authenticated HTTP byte readback.

The paired **offline** benchmark loads the four quotation module files from
those exact Git objects in a loopback-only Chromium fixture. It compares
the same synthetic GET-only API responses and artificial delays across
fresh and repeated navigations, both desktop and throttled mobile.
Alternating A/B order reduces order bias. The shell, populated saved
selector and editable first row are DOM-ready milestones, and opening a
synthetic saved quote is measured from click to content plus status.
Percentiles are nearest rank, group counts are checked, and missing or
invalid timings fail the report. Five pairs are a CI smoke test, not a
statistically robust hosted p95. Private assets are no-store; warm means
a second navigation in the same context, not a claimed cache hit.

The hosted acceptance has a separate protected operational boundary:

1. Independently review the exact existing versions, four served asset
   hashes, sealed artifact digest, database identity and existing
   rollback/version readiness. Preserve the sole-tester Access policy;
   no new service token, Worker, database, route or schema.
2. Obtain separately authorized one-use invitation for the existing
   synthetic owner and validate via the existing human Access flow.
   Never export cookies, passwords, tickets, raw response bodies or
   HAR files. Baseline measurements must occur before temporary asset
   activation; verify actual module byte hashes through authorized
   authenticated readback. No real data or issuance.
3. Temporarily qualify only the existing commercial app's exact sealed
   four-module asset overlay against its current reviewed server, using
   independently approved version upload and rollback in private staging.
   The existing gateway, PDF Worker, isolated D1 bindings and secret
   scope remain unchanged. A staged bundle must prove this compatibility
   before any version activation; stop on unexpected drift.
4. Record equivalent desktop/4G cold and warm timings using the same
   synthetic fixture, at least 20 repetitions per comparable metric
   (split into separately approved short sessions if required).
   Compare shell, recent list, editor, existing document and navigation
   switch against issue #3327 thresholds. Report failed or unavailable
   measurements as such. The older standalone UI does not have the
   current document-tab affordance; mark non-comparable metrics rather
   than substituting unrelated timings. Any draft write requires
   separate approval and exact cleanup; avoid issuance or external shares.
5. Revoke the invitation/session, confirm synthetic rows unchanged or
   safely cleaned, restore the pinned app version and verify all three
   versions and access policy. Record independently reviewed receipts.
   Do not mark hosted acceptance from the offline fixture or a source
   hash. No production change, schema application or seal change.

No remote operation or live hosted benchmark is authorized by this source
preparation. The existing protected quotation environment must be used
for further work, not the Dock D1 database.
