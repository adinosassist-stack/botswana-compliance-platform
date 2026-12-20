# AI document production readiness — source-only review

**HOLD PRODUCTION / NO_PRODUCTION_CHANGES.** This is one qualification and release-preparation PR, not a production candidate, migration or activation authorization. All runtime code, schemas, deployment configuration and release manifests remain unchanged.

## Baseline and scoped candidate

Read-only evidence recorded 19 December 2026 (reconfirm before a later release):

| Item | Observed |
| --- | --- |
| Live /api/version | Release 732, source e5c3a994916ed7158204e79def4110d14a3e4cab |
| Sealed release tree | 9eb28dd81d1869758c8332f7d0f83ab366c14bf4 |
| Active Worker | bw-compliance-os, version b5b5a3e0-c7b1-4355-b8a7-10817866122c at 100% |
| Main at qualification start | fe1551163a15ff2bfdfd20ca400122c2529b8476; release manifest 727 |
| Production document activation | exports off; no dedicated production export D1/R2 present |
| Prior hosted browser evidence | [run 50557994544](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/50557994544), owner confirmed revised PDF opens; synthetic cleanup verified |

Main differs from sealed 732 (compare reported 461 commits ahead, 32 behind); never promote main wholesale. A separately authorized scoped candidate must start from the sealed 732 tree and selectively port only reviewed document integration hunks and locked dependencies. In particular review mixed Worker, deletion, router, frontend and package files against 732; retain all live quotation, employee reporting, finance, payments, auth, legal hold and release controls. No broad cherry-pick or copying entire mixed files from main. Re-run existing release qualification for all preserved functions and BF-07 against the exact new commit. No candidate or new release number is created here.

Offline helper (requires both exact commits in a local Git object store, never fetches or writes):
```sh
node scripts/check-ai-document-release-scope.mjs EXACT_CANDIDATE_COMMIT REVIEWED_TREE_DELTA_SHA256
```
First run without a reviewed digest outputs inventory/digest and exits nonzero; thusico independently reviews the complete tree diff (including shared-file hunks, dependencies, deletions, mode changes and compatibility) and records exact candidate SHA and delta digest outside the candidate's control. Second run requires that digest and the sealed 732 ancestor/manifest. Review the helper itself on trusted source, not an unreviewed candidate copy. It rejects unrelated paths, migration, deployment/config and manifest changes, deleted files, special file modes and mismatched or empty deltas. The path ceiling is intentionally conservative; any omitted necessary file requires explicit source review and test update, not a bypass. The helper's result is solely a source-scope check, not release preflight, an approval record or permission to deploy. Packaging and any later release-manifest step must use the existing protected workflow under separate explicit authorization and exact-SHA independent review.

## Exact schema and local qualification

Production candidate schema SHA-256: `b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398` (review-only SQL). The existing private staging database has `ai_document_drafts_staging` and a different `ai_document_export_jobs` definition; IF NOT EXISTS will not converge or fix it. Never apply the production DDL on that existing staging DB, core DB, or a live binding under this PR.

Run `THEBE_EXPORT_LOCAL_WORKER_QUALIFICATION=1 node --test tests/ai-export-production-store-qualification.test.mjs` via the existing private-export CI. Exact Wrangler statements, idempotence and full user-schema fingerprint (tables/indexes/triggers/SQL; excluding SQLite internals and D1's exact _cf_METADATA table) are tested with in-memory SQLite and disposable local workerd D1/R2. Actual application document route, real PDF renderer, server-owned prior reference, two mocked provider replies, two recorded core reservation/settlement pairs, isolation, unsupported old schema, erasure fence, interrupted object cleanup and retention while authoring is disabled are exercised. Core budget SQL recording is not core D1 migration or provider billing evidence. No external OpenAI request, remote D1/R2 or production network operation is used by this test. The fixture uses synthetic identifiers and in-process Request origin; do not spoof production identity in hosted staging.

## Remaining protected hosted qualification (not authorized here)

Before customer activation, independently review a reversible **production-compatible isolated staging profile** that uses the same schema, application handler, renderer, binding contract and default-off safety gates without identifying itself as production or aliasing either production or the incompatible existing staging store. Determine compatibility and isolation using read-only metadata first. Any staging profile adaptation, resource creation, schema application, provider call, test access window or cleanup run requires separate scoped owner authorization and thusico approval; stop if no safe existing isolated target and verified backup/restore path is available. Do not reset or migrate staging just to obtain a passing test.

Record exact candidate SHA, bundle digest, schema hash and canonical user-schema inventory, private D1/R2 identities and separation, staging route and access policy, independent approval, baseline versions, bounded restoration and cleanup, and no production changes. Require production-equivalent (not production credentials) plan CPU/memory and response size/latency evidence for maximum allowed content, authoring pre-render and download. Exercise create and same-conversation revision, supported Unicode, desktop plus real Android download/open, rejection of unsupported glyphs, revoked session, cross-tenant references, legal hold and erase checkpoint, interrupted R2 write and lifecycle cleanup. Test default-off and restart behavior, loss of D1/R2 access, metadata mismatch, and safe recovery. Record only redacted diagnostics, fixture counts and digests; zero remaining synthetic rows/objects/credentials and verified restoration. Prior browser success is useful but is not exact-schema hosted proof.

## Retention and rollback gates

- Current design retains drafts up to one hour, export job leases 10 minutes, retention sweep grace 60 seconds; reviewed bounded sweep removes expired rows and exact object keys. Confirm actual constants at the candidate SHA. Private R2 lifecycle backstop must be separately reviewed and verified for orphan objects (scope only dedicated export prefix; no public access, no core evidence bucket); expiry is asynchronous, never proof of immediate erasure. Document actual maximum observed lifecycle lag and escalation threshold before activation.
- Record actual D1 backup/Time Travel retention and recovery policy, R2 lifecycle policy and deletion guarantees with responsible owner/privacy review. Fence retains opaque tenant ID and timestamp to prevent resurrection; legal hold/approved deletion claim and backup restoration must never bypass it. After any restore reconcile fence state, expiry and exact tenant object inventory before reopening authoring. Never delete a fence to retry purge. Zero tenant rows alone is insufficient: verify exact-prefix object listing complete and empty, after lease and grace. Do not log document content, keys, tokens, or full tenant identities.
- Separate authorization is necessary before provisioning proposed dedicated production store `bw-ai-exports-production` and attesting actual assigned resources. Do not invent UUIDs, reuse staging, attach core DB or evidence R2, apply SQL automatically, or enable feature flags. Review budget price expiry and actual production configuration at release time.
- Before any later deployment, reverify Release 732 immutable rollback version and traffic, live manifest, quota, storage bindings and legal hold. Protected exact-SHA release preflight, evidence of backward compatibility, verified rollback plan, explicit owner authorization and thusico independent production approval are mandatory.
- On activation failure, stop new authoring/downloads first; keep the dedicated bindings and independent retention running while draining in-flight jobs, expired drafts and objects. Redacted alerts on retention failure, growing backlog, unexpected object, quota violation, 5xx, or cross-tenant anomaly block further activation. Verify current retention status and complete drain with zero relevant rows and objects and retained fences. If rollback to sealed 732 cannot run the retention/erasure path, do not switch traffic or detach bindings while data remains without an independently approved, tested retention-continuity plan. A blind version rollback after storing data is unsafe. Once drain/continuity is verified, use only the protected rollback process; verify active version/traffic and pre-existing quotation/employee/finance/payment behavior. No automatic rollback, resource deletion, remote schema change, retention-policy change, deployment or provider call is part of this PR.

## Approval gate

thusico must independently review this single source PR and exact-head checks. A merge is not authorization for hosted qualification, provisioning, remote schema changes, production release or activation. Remaining hosted qualification and rollback continuity are release blockers.
