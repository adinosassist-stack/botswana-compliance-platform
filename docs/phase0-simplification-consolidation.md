# Phase 0 simplification consolidation

**Status:** source-only simplification candidate; not a deployment or activation authorization.  
**Prepared against main:** `00d94c05ed1f7de0817833c8f478d817f2c75668` (13 December 2026).

## Consolidated decisions

| Area | Existing foundation | Decision |
| --- | --- | --- |
| Authentication | `public/js/api-client.js` exposes shared `BW.api.createClient`. | Keep one client; no duplicate auth/session layer. Preserve origin, CSRF, tenant and role checks. |
| Quotations / invoices / Finance | `public/js/quotation-commercial-workspace.mjs` and server-side commercial workflow are already unified; PR #3195 consolidated confirmed mutation handling. | Reuse the editor and ledger. Preserve issued-document snapshots, idempotency and manual bank verification. No payment-provider activation. |
| Employee reporting | Daily reporting UI, compact Expected / Received / Missing metrics and reusable-link code already exist; PR #2894 merged. | Fix explicit synthetic Owner/Employee role selection. Validate owner-daily SQL digests before protected approval. Reuse accepted backend evidence where the code is unaffected. |
| Manager | PR #3195 consolidated session and confirmation handling; Manager activation was deferred. | Reuse existing RBAC and review boundaries. No new portal, decision route, schema apply or activation. |
| Compliance | Existing governed source/rule/calendar and maker-checker controls remain authoritative; PR #3195 consolidated session and confirmation handling. | Preserve source provenance, effective dates and audit history. Common-engine consolidation remains design work while regulatory activation is deferred. |
| Thebe AI / Proactive | Existing Dock, shared research readiness, owner attention, budget controls and notification outbox are present. | Reuse these; no second AI framework, scheduler, memory store or notification pipeline. |
| Documents / exports | PR #3164 structured authoring is default-off; PR #2118 private export foundation remains unmounted. Unicode rendering, persistent storage and hosted acceptance remain open. | Do not create a second renderer or activate exports/images. Preserve private storage, quotas, expiry, signatures and tenant authorization. |
| Property | Current layout and unavailable-state handling are already in source. | No parallel Property screen or new image pipeline. |
| Workspace / mobile | Single Dock, responsive navigation, compact FAQ and reporting KPI behavior already have regression coverage. | Retain white workspace, charcoal navigation, blue accents, compact type, keyboard access and safe areas. Remove duplicate Botswana stock-photo markup; keep the product preview. |
| Pricing / onboarding | Five-tier mapping and progressive onboarding foundations exist. Earlier registration-hold findings were superseded by Release 676 readback showing registration open. | Keep existing CTA and plan mapping; do not reintroduce a registration hold. |
| Staging / governance | PR #3199 improved Dock diagnostic error classification; PR #3200 is a proposal only and did not change protections. | Add a sanitized read-only manifest for Dock and Employee. Validate exact SHA, mode/authorization, Worker pins and Employee schema digests before protected approval. Keep independent `thusico` review, BF-07, rollback and cleanup. |
| Legacy cleanup | Many historical versioned assets/workflows remain. | No broad deletion without dependency/runtime audit. This batch removes only obsolete photo markup/styles and updates contracts. |

## Included in this batch

1. Require an explicit synthetic Employee or Owner role; reject unknown/missing roles before credentials reach either endpoint.
2. Add a shared, secret-free `scripts/phase0-qa-manifest.mjs` for Dock and Employee staging.
3. Emit manifests in the workflow summary before protected approval. Check Employee owner-daily digests against the exact checked-in SQL in the unprivileged offline job.
4. Declare reviewed Employee Worker pins once; retain critical checks at the protected boundary.
5. Remove both repeated Botswana stock photos from the homepage, keep the product preview, and update source plus live-browser contracts.
6. Record existing foundations and deferrals here to prevent duplicate implementations.

## Explicit exclusions

- No production deployment, release promotion or public feature activation.
- No branch-protection, required-reviewer, environment-rule or self-review changes.
- No Manager activation or regulatory publication/activation.
- No Worker deployment, D1/R2 mutation, schema apply, secret change or credential rotation.
- No AI export/image activation, customer download, external message, payment approval or automatic settlement.
- No Company Logo browser acceptance; it remains deferred.
- No new Dock dispatch or retry; run #57 remains tied to its existing SHA and approval.

## Current Dock diagnostic evidence

Dock run #57 completed with HTTP 400 / Cloudflare D1 code 7500 at the first synthetic tenant insert. The workflow verified cleanup. A read-only inspection confirms the expected `tenants(id,name)` table and prefix constraint are present; the isolated database is 114,688 bytes and the 30 D1 databases in the account total approximately 32.7 MB. These observations do not identify the exact cause. Cloudflare documents code 7500 as a generic D1 error that can represent a platform failure or a SQLite error; the full error message is required for diagnosis. This batch adds a bounded redacted message hint and fingerprint for a future separately authorized run. Do not retry the failed insert or dispatch another run automatically.

## Acceptance

Exact-head CI and focused tests must pass; independent `thusico` review must cover the final PR head. The existing Dock run #57 must reach a terminal state under its current approval; do not duplicate it. Live signed-in desktop and physical Android acceptance remains separate from source/CI success. Production and regulatory activation require separate authorization.
