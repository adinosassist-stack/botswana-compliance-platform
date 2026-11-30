# Approved 29 November notice revision — source preparation

Thusico approved the wording in #2947 and specified 29 November 2026 as the effective date in the PR discussion. This follow-up removes the draft marker, sets the registration consent identifier to `2026-11-29`, and pins the exact final Terms/Privacy bytes with new SHA256 identifiers. All three registration clients and server-derived evidence move together. Exact-head review of this finalization, required CI and separate protected publication approval remain necessary. No legal compliance determination or completed provider/privacy particulars are inferred.

The effective date identifies the approved notice revision; it does not claim publication or user acceptance occurred on that date. Actual acceptance timestamps remain database-generated. Existing consent rows are not updated, migrated, backfilled or relabelled. Existing account sign-in is unchanged; this change introduces no existing-account re-consent mechanism. New registration rejects old-version consent rather than recording it against the new content. A browser holding stale registration assets must reload before registering; no previous version is silently accepted.

Deploy the finalized pages, clients and server evidence constants together through one sealed release. Do not upload pages independently. Retain prior release artifacts and immutable consent evidence. A rollback must restore the matching complete release; it must not rewrite evidence or claim prior users accepted these new notices. This source change needs no database migration. Existing schema, account deletion/retention behavior and OAuth creation boundary remain unchanged. Any later wording or date change requires refreshed hashes and new exact-head review.

## Historical initial enforcement rollout record

# Registration legal acceptance — implementation and rollout

Source/test preparation only. No production SQL, deployment, legal version bump or new public wording is authorised here. Current published version remains 2026-10-14. This technical fix does not replace final legal approval tracked in #2413/#2948.

Password registration in both Worker/D1 and Node/Postgres now requires the exact current version with accepted=true. The server retains its own user/workspace identity, Terms and Privacy versions and content SHA256 identifiers, and a database-generated acceptance timestamp. Browser-supplied evidence identities, hashes and timestamps are ignored. Existing account logins do not acquire invented historical consent.

D1 inserts acceptance in the existing account-creation batch. Node inserts it inside the existing account-creation/audit transaction. Failures roll back the new account. Duplicate-email paths retain generic asynchronous responses and timing protection; a non-duplicate Worker constraint failure now returns failure instead of a false generic success. New OAuth accounts are refused unless the server-signed state contains validated acceptance; current social start states carry none, so users must first create a workspace through the explicit registration form. Existing OAuth sign-in and explicit linking keep their ownership checks. No provider configuration is enabled by this change.

Minimal new evidence tables are bound to the membership's composite tenant/user identity, prohibit UPDATE, and follow membership/account deletion cascades. There is no history backfill, new customer-data API, financial record or entitlement change. Any future retention/legal-hold requirement for acceptance evidence must be reviewed before changing this deletion behaviour.

## Offline verification

The regression against the previous Worker returns 202 for missing acceptance where the new test requires 400. The new Worker tests use real isolated Miniflare D1 and the actual request handler: invalid/false/stale version, server-derived content evidence, duplicate/replay, concurrent creation, rollback on consent failure, tenant mismatch, immutable evidence, deletion cascade and consent-free new OAuth denial with existing-account sign-in preserved.

The dedicated CI runs the actual Node registration schema and transaction handler against real disposable PostgreSQL, with provider/auth middleware stubbed. It checks validation, durable evidence, replay/races, rollback on consent/audit failure, membership foreign keys, immutability/deletion and new OAuth denial. It is transactional route qualification, not a full browser or booted-server test. The existing Recovery CI separately runs the full Postgres migration/API lifecycle; its registration caller now sends the existing current version. Existing signed synthetic scripts also send that version, but are not executed by preparing this source.

No local PostgreSQL service was available during initial preparation; the PostgreSQL suite must pass in CI before this change is qualified. Registration input/timing, onboarding and full release-entry transport regressions remain part of verification. Browser and real-customer acceptance are not claimed.

## Separate deployment prerequisites

1. Exact-head independent review and all CI, including real PostgreSQL and main Recovery, must pass. Recheck current main and cumulative release scope; do not use earlier Release 686 deployment authority for this change.
2. Review migrations `cloudflare/migrations/20261129_registration_legal_acceptance.sql` and `db/migrations/033_registration_legal_acceptance.sql`. The fresh Node schema includes the same definitions. The checksum-pinned D1 baseline stays unchanged; fresh D1 test/bootstrap databases must apply the new consent migration after that baseline. Do not apply PostgreSQL SQL to D1 or infer a new production Node database exists.
3. Obtain separate exact-resource/checksum/source owner and independent operational approval, fresh recovery bookmark and schema-drift verification before any production migration. Only the runtime's actual approved database is eligible. No migration runner or credential is introduced here.
4. Apply and verify the approved runtime's evidence schema before deploying enforcement. The protected deployment workflow now runs a fixed read-only metadata SELECT and compares the table/immutability-trigger definitions to the reviewed migration before preparing the runtime secrets file or uploading the Worker; missing or drifted schema aborts before deployment. This check never imports SQL. The new code's readiness includes consent-table availability (and D1 immutability trigger); absent schema must not be represented as ready. Verify membership foreign keys, content fields and immutability in migration qualification.
5. Prepare a new manifest-only release, seal BF-07 and obtain separate exact-SHA deployment authorisation and independent protected production approval. Preserve the budget ledger and other runtime settings. Rollback may restore prior code but must not drop retained consent evidence; enforcement rollback and any temporary registration restriction need explicit operational consideration.
6. A future legal-document revision needs approved complete copy and content identifiers, coordinated clients/server, existing-account notice/acceptance policy and tests. Do not rewrite old records or silently change the current version.

