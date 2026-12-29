# Dock hosted staging provisioning — consolidated candidate (not executable yet)

Tracker #2735; owner authorization is staging-only and conditional on independent protected thusico approval. This branch is deliberately draft until the executable protected configuration and schema/fixture qualification are complete.

## Target isolation
- Proposed workspace service `bw-dock-research-workspace-staging` and hostname `dock-staging.thebedesk.com` (subject to collision and zone checks). Protect with a dedicated Zero Trust Access application and explicit authorized tester policy **before** attaching the hostname. No workers.dev, previews, wildcard routes, bypass policy or public fallback.
- Reuse the existing private `bw-general-ai-staging` backend with fixed internal origin `https://ai-staging.thebedesk.com` and internal service binding `STAGING_AI`; do not expose it publicly.
- Existing `bw-general-ai-auth-staging` is empty and contains only users, sessions, memberships. It satisfies the research fixture verifier but is not a complete workspace database. Do not bind it as the full workspace DB without proof. Qualify a dedicated schema-only workspace database and compatible shared session authority; do not copy production data or secrets, or repurpose another staging module's database. Test the exact workspace login and API contract offline first. Bind both sides to the same reviewed synthetic session authority (including HMAC generation and CSRF).
- Generate run-scoped synthetic .invalid user and tenant, least privilege, bounded session lifetime, distinct staging-only session secret; no session material in CI evidence. Keep all AI, voice, registration and agent execution flags fail-closed until individually qualified.
- Store restricted staging provider secret solely on the backend Worker; separate project/limits and hard application request cap. No production key reuse. Review the provider configuration against current code before enabling research or voice.

## Protection requirements before any mutation
Verify the existing `general-ai-private-staging` environment configuration independently (required thusico reviewer, prevent self-review, main-only, no admin bypass), owner-initiated exact-SHA workflow, required CI and BF-07 governance. Do not auto-create an environment by referencing an unverified name in an executing job. A reviewed deployment workflow must check exact resource IDs, schema-only migration plan, no production bindings, staging credential scope, Access configuration, rollback and run cleanup. No resource creation, routing, migration, secret creation, deployment or live tests are performed by the accompanying offline preparation workflow. Its output is not protected approval or hosted acceptance.

## Hosted acceptance and cleanup
After approval, qualify negative origin, missing/expired/revoked session, incorrect CSRF, cross-tenant and unavailable-provider cases before any live research. Test official 2022 Botswana census prompt and require 2,359,609 plus clickable official Statistics Botswana HTTPS citation. Test mobile and desktop, voice (separate staging provider scope), persistence across refresh/login/devices and tenant isolation. Keep request budget bounded; record exact source and deployed identities, test outcomes and citation URLs without secret values or customer data. Revert run-owned flags, remove synthetic fixtures and temporary credentials, verify no bypass or public route remains. Production and unrelated staging services are out of scope.

## Outstanding before draft is ready
- Implement and validate the complete workspace schema/session authority contract and the staging resource binding profile.
- Implement the independently protected executable provisioning/acceptance workflow after environment policy verification.
- Verify existing provider credential scope, staging-specific voice configuration and cleanup.
- Independent code review plus protected staging approval, then actual hosted tests.

The offline CI workflow only prepares reproducible evidence for the review; it intentionally cannot provision resources or deploy.

## Offline fixture lifecycle candidate
The new `cloudflare/schema/dock-hosted-staging-auth-candidate.sql` supplies the shared auth/state-read subset with a synthetic-only identity constraint and an unseeded `dock_staging_identity` marker. `cloudflare/src/general-ai-dock-fixture-adapter.js` is review-only and unmounted. It checks the independently qualified dedicated database UUID and marker, inserts a run-specific synthetic tenant/user/membership/session/state in one batch with a ten-minute session, and removes only the run-owned IDs with residual checks. The production and existing minimal General AI auth DB UUIDs are explicitly rejected. The caller still must independently validate the real binding identity, obtain protected approval, generate cryptographically random raw session/CSRF tokens and HMAC the session token using the same staging-only secret on both services. Do not expose credentials or seed the marker before actual database identity qualification. Node SQLite regression tests exercise the candidate lifecycle; a mocked D1 batch is not hosted evidence. Other workspace APIs and voice/history storage still require separate schema qualification within this batch. Rebinding the existing AI backend requires proving it will not disrupt any other staging acceptance path; otherwise use an independently reviewed isolated backend instance.

## Executable protected inert provisioning candidate
The consolidated `Dock protected inert staging bootstrap` workflow now has three modes. `preflight` verifies the exact main/environment policy and performs offline qualification; `bootstrap-inert` creates only an absent route-free disabled workspace Worker; `provision-inert-resources` runs the new `scripts/dock-provision-inert-resources.mjs` behind the same independently protected `general-ai-private-staging` environment. Both mutation modes require an owner dispatch and exact SHA. Before dispatch independently verify the current environment policy, scoped credentials and BF-07/CI requirements. The protected environment must supply `DOCK_STAGING_BOOTSTRAP_CLOUDFLARE_TOKEN` (bootstrap), `DOCK_STAGING_PROVISION_CLOUDFLARE_TOKEN` (new D1, Access and exact hostname provisioning), `GENERAL_AI_STAGING_CLOUDFLARE_ACCOUNT_ID`, secret `DOCK_STAGING_TESTER_EMAILS` (one to five reviewed real tester emails), and variable `DOCK_STAGING_BOOTSTRAP_VERSION_ID` (independently verified 100% deployed version from bootstrap evidence). Never use a production token or broad credential merely to make a failed preflight pass.

The provision job checks account and zone, both Worker subdomains, exact inert bindings and version, account/zone Access apps, Worker domains and routes, DNS collisions and D1 name availability. It creates only `bw-dock-hosted-synthetic-staging`, applies the checked-in auth/state-read schema and identity marker only to the newly returned verified empty D1, creates a dedicated Access app with explicit tester policy, verifies Access before attaching only `dock-staging.thebedesk.com` to the inert Worker, and rechecks deployment identity and ingress. No session, AI provider binding, DB binding, origin flag or voice flag is activated. The Worker continues returning 404 while inert. Mocked orchestration tests are not live Cloudflare evidence. The job stops on any uncertainty, including an existing named resource, API read permission failure or partial inventory; do not blindly rerun after partial creation. Independently inventory run-owned resources, reconcile any partial state and approve a narrowly scoped recovery plan before continuing. No automatic destructive rollback of unknown resources.

Still required: qualified authenticated workspace/backend binding profiles, full conversation/voice schema and provider limits, independently verified environment credentials, protected approvals, hosted synthetic fixture and browser acceptance. This candidate does not authorize production or imply customer-ready Dock functionality.

### Bounded physical Android voice check

The existing voice-enabled private deploy mode is a timed rehearsal, not a
standing staging activation. Run it only for an exact `main` commit through
the owner-dispatched protected workflow with independent environment approval,
both current rollback pins, and a tester ready on physical Android. Verify the
existing isolated voice audit table, staging provider credential, Access
allowlist, and securely pre-provisioned one-use invitation first. This mode
does not create schema or run a research, PDF, or automated provider request.

When the redacted `dock_voice_window_open` marker appears, the tester opens the
normal private Dock admission page, uses the invitation once, types an unsent
draft, opens voice, checks that the orb responds to actual speech, and presses
**End voice** before verifying the draft is still present. Record only the
device/browser and pass or fail; never record the invitation, cookie or audio.

The deadline is five minutes from fixture setup; the workflow does not report
the window open if less than two minutes remain. New calls are blocked during
the final 90 seconds. Expiration blocks browser
requests even if the runner is interrupted. The runner revokes the synthetic
session, waits until expiry and the bounded in-flight drain, removes and verifies
absence of the scoped fixture and voice audit records through the machine-only
control, then attempts both pinned rollbacks and verifies both versions. A final receipt does not prove Android UI success
or confirm teardown of an already negotiated upstream WebRTC connection; the
tester must end voice. If the runner is force-killed or readback fails, use the
logged synthetic scope and both rollback pins for protected recovery, verify
cleanup before another run, and do not replay the prior invitation.

## Release 735 exact-seal staging asset compatibility (offline only)

Protected read-only preflight [run 51682023478](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/51682023478) passed at `bfe300a6cbd28696e2773bba7890a251a58e86ac`. It verified the existing isolated Dock resources and rollback pins; no resource write or provider call was performed.

The sealed candidate `efff98eaeaff7d517cfe2aac60ae974774663344` is not protected main. Do not deploy its older staging entrypoint or claim that a main-only hosted run qualifies the sealed release. The existing offline preparation workflow can now verify the retained seal (run 51673596120, artifact 17804197899), extract only its 303 byte-identical public files into a disposable directory and dry-run the current bounded document and voice workspace profiles with that exact asset tree. The current staging entrypoint, Access admission controls, deadline, service binding and database remain unchanged. The console receipts bind the asset tree and wrapper hashes; they are **not hosted acceptance**.

Before a real window, independently review a protected exact-asset deployment/rollback path that revalidates those pins, requires the existing staging environment and current guarded backend, and tears down after expiry. Keep the metadata credential read-only. The separate existing quotation staging database remains the proper location for quotation performance, persistence and conversion evidence; never apply quotation schema to the Dock database. Desktop/physical Android and live voice acceptance, hosted p50/p95 performance, cleanup and final independent approval remain gates. Production Release 734 and the Release 735 seal are unchanged.

### Private timed voice — exact current main (source-only)

The standard `deploy-private-dock` / `enable_private_voice` mode uses the existing machine-only native voice control, not a Cloudflare D1 management-write credential. It requires the existing Access service identity and dedicated voice invitation, a read-only recovery bookmark, exact main and both rollback pins, verified uploaded DB/service bindings and the existing independent protected environment approval. The same five-minute window, bounded voice settings, expiry, revocation, drain, cleanup and verified restoration apply. It qualifies only the reviewed current main checkout, not any historical or production seal. The `release_735_voice` option still requires the exact historical seal and asset readback. No new secrets, schema, Worker, deployment or provider call is authorized by this change.

### Release 735 private timed voice candidate (source-only)

The optional `release_735_voice` input is valid only with the existing owner-dispatched private voice mode, exact main, both rollback pins and independent staging approval. It downloads only the pinned seal and verifies/extracts/readbacks its public asset tree before upload. The current staging workspace receives a run-scoped machine control secret, existing Access service authentication, the exact synthetic fixture identity and five-minute deadline. The bound D1 fixture adapter (not the read-only Cloudflare management credential) creates, revokes and removes the fixture. Human traffic remains deadline-gated; machine cleanup is permitted for a bounded grace period. The runner revokes, waits for expiry plus the existing drain interval, verifies fixture removal, restores both pinned Worker versions and verifies restoration, reporting failure if any step is uncertain. No new Worker, database, credential, schema or production routing is required. A cancelled runner can still require independent recovery; deadline enforcement is not proof of cleanup. Any live provider call and physical Android/desktop confirmation remain unverified until the separately approved hosted staging run occurs.

Run #85 stopped at the initial native fixture absence check, before fixture creation, and completed pinned rollback verification. A diagnostic-only follow-up classifies fixed Access redirects/denials, unmarked control rejections, authenticated scope/body rejections, allowlisted fixture failures, and transport/invalid-success failures. Detailed fixed outcomes are returned only after both the exact run-scoped control secret and a verified machine Access assertion. No response body, raw error, credential or identity is logged. An unmarked 404 cannot distinguish invalid Access from an unrecognized or misrouted control endpoint. This does not change permission, deadlines, fixture lifecycle, sealed assets, or rollback; a new protected run still requires independent approval.

### Private Vendor browser rehearsal

The review profiles target the existing Dock workspace and backend. The shared profiles contain only the Dock synthetic database and leave Vendor disabled. The profile builder accepts `--vendor-deadline` for a separate timed rehearsal. Only the generated Vendor backend receives the POP staging binding. The workspace has no POP binding. The protected activation path must verify both live Worker versions, the Access policy and the database binding identities before uploading a timed profile.

Use matching synthetic owner and tenant IDs across the two stores. The Dock fixture needs a valid session and active owner membership. The POP fixture needs its own active owner membership, at least two synthetic operating locations and test stock. Capture the baseline and record the exact run-owned IDs before opening the window. Abort on an ID collision or any inability to prove that the records belong to the run.

Use the existing protected staging environment and require independent approval of the exact source and rollback pins. Apply the same deadline to both Workers with no more than ten minutes of access. Keep provider features disabled for this run. Verify the signed-in owner can open Vendor, switch locations, record a cash sale, open the receipt and see the resulting stock movement on desktop and mobile. Confirm a stale session, mismatched tenant and expired window are rejected. Invoice linking is outside the rehearsal.

Close the window, revoke the session, restore and verify both prior Worker versions, then remove only the recorded synthetic data and compare both stores with their captured baselines. An expired window is insufficient evidence of rollback or fixture cleanup. Use the existing Dock protected bootstrap workflow in `rehearse-vendor` mode with `REHEARSE_PRIVATE_VENDOR_STAGING_ONLY`, both current rollback pins and the approved main SHA. The five-minute window requires a dedicated `DOCK_STAGING_VENDOR_INVITATION` secret in the existing invitation format and the existing Access service identity for the Worker-bound Dock fixture, and authorized POP staging write access. The native session control remains reachable for scoped cleanup after the human window expires. The runner verifies cleanup before restoring the pinned Worker versions. The runner reports cleanup separately from human browser acceptance.
