# Vendor and reliability consolidated activation

Status: source qualification in progress; **not launch approval**. Production remains Release 746. Reuse PR #3449 and the existing release, staging and promotion infrastructure.

## Source scope

Build on deployed candidate `f7744a0d7f95c0f25ff03cd698e29a6b4e8c020f` (tree `6fb76e23e2fe0468ae2ae78ff59a4de86b402062`). Import only Vendor modules and tests from reviewed main `6e34e67b6ac1126444e17de2d82a0c7550e81899`. Integrate Vendor routes inside the existing authentication/CSRF boundary, inject assets behind the existing default-off flag, and connect Naledi's unsaved cash-sale preview. A voice preview must never execute a sale.

Retain the owner-suggestions capability repair. Disabled suggestions make no transport probes and do not raise a global workspace outage. Preserve Release 746 General AI/research, logos, quotation layout, dependency lock, SBOM, provider model, budget and tenant authorization.

Include the existing consolidated-base subscription-period draft from PR #3457: current trial/paid-period checks for plan-derived grants and monthly allowances, preserving explicit valid overrides. The owner billing display now reports expired for inactive active/trialing periods while retaining the recorded status. Historical payments and period dates are not altered. This remains subject to the draft's operation/read-access policy review and independent release approval; existing sign-in/read availability is not proof of paid entitlement.

Vendor erasure joins the existing legal-hold and deletion-claim coordinator's atomic batch: lines, events, then products. Absent schema keeps the previous deletion path usable; a partial schema blocks deletion completion. Qualify the exact SQL with foreign keys enabled and preserve another tenant's rows.

## Production schema prerequisite

Read-only inspection found no `vendor_retail_%` objects on the production DB binding. The Vendor flag is absent. **Do not enable it or deploy a purported functional Vendor release before schema qualification.**

- Account: `ddd23cab31928a4bb3d4998df9b26d1d`.
- Worker: `bw-compliance-os`; production DB: `8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce`.
- Exact additive SQL: `db/drafts/vendor-retail-phase0.sql`.
- SQL SHA-256: `b9a39e3caede4c27b2eeb5bd1309dd0f68e6a726acd0c5fdefa300e9511ce47d`.
- Eight named objects: three tables, one index and four triggers. No alteration or removal of existing objects.
- Required existing columns in memberships, operating_locations, finance_customers and finance_invoices were inspected read-only. Recheck them at execution time.

Prepare a separately reviewed, production-target-pinned operation in the existing protected release process. Preserve distinct read/write credentials, owner dispatch, exact source/SQL pins, independent thusico approval and production environment approval. Do not broaden or repurpose the staging-only schema executor.

Before applying, obtain a fresh recovery bookmark and receipt containing target identity, prerequisite columns, integrity result and non-Vendor schema inventory hash. Reject pre-existing or partial Vendor objects, stale receipts and target or source drift. Apply only the exact qualified SQL, then verify all eight object definitions, unchanged non-Vendor inventory, empty new tables and integrity before permitting the feature flag. Never infer success from HTTP success alone. A failed or partially applied schema operation leaves Vendor disabled pending diagnosis; do not blindly reapply it.

Production application requires concrete owner authorization for this target, SQL and recovery plan. Existing staging authorizations do not authorize this production write. The source PR itself performs no remote migration, feature activation or deployment.

## Recovery

Keep Release 746 Worker version `2af7ebaa-ba39-4fc4-8c4d-3e9906d3d2a5` addressable. On activation failure, disable Vendor and restore that version. Leave additive Vendor schema and any subsequently recorded customer data intact. Never automatically drop Vendor tables or restore the entire database to an earlier bookmark after unrelated customer writes. Whole-database recovery requires a separate assessed operation.

## Acceptance before launch

1. Execute the one already authorized automated private Vendor checkout using reviewed staging automation, synthetic data, bounded requests, independent environment approval, verified access revocation, fixture cleanup and both Worker rollbacks. A previous successful staging lifecycle alone does not prove checkout.
2. Obtain exact-head independent source review, fresh CI, sealed artifact/BF-07 evidence and the protected production schema/activation review described above.
3. Verify actual new-account 14-day activation and the owner's existing verified-payment account's matching order, plan entitlement and access after refresh/relogin. Owner payment attestation is distinct from inspecting bank records. Do not create a second payment or change business records to manufacture acceptance.
4. Complete authenticated customer navigation and General AI/research follow-up checks. Synthetic Chromium is not physical Android acceptance or an authenticated production CPU trace.
5. Send the owner the promised short physical Android checklist for workspace readability/scrolling, Vendor checkout/retry, quotation PDF/share, Naledi chat/research and enabled voice permissions/stop/fallback. Record observed results and unresolved failures.
6. Preserve public legal/provider content approval, consent history, explicit deferred Phase-0 scope and Release 746 rollback readiness. Do not mark unfinished gates passed or publish an unreviewed disclosure.

Merge and deploy one qualified batch only after these gates are satisfied. Do not deploy arbitrary current main or reuse Release 746's old candidate authorization for a new artifact.
