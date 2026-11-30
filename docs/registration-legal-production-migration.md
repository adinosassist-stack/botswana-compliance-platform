# Registration consent production migration runner

**Preparation only. No execution, production SQL or deployment approval is supplied by this document or its PR.**

Reviewed application source is `ccda3f0c7ee22bf842d6eebd8d380b647d73ef15` (#2951), including the merged manager interaction guards and staging-only workflow preparation. That application source requires the new consent schema before deployment. The new release must preserve the already-active Release 686 configuration.

## Exact proposed operation

- Cloudflare account: `ddd23cab31928a4bb3d4998df9b26d1d`.
- Only database: production D1 `bw-compliance-os`, `8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce`.
- Only file: `cloudflare/migrations/20261129_registration_legal_acceptance.sql` read from the fixed reviewed source above.
- SHA256: `ea6fa7561e42b2b1baf123409f599752ff72ae997f0b46916c85d166b7a10bcf`.
- Creates only the membership-bound consent table and its immutability trigger. No backfill, new customer acceptance, Worker upload, feature setting, payment/entitlement action or PostgreSQL operation.

## Qualified execution boundary

The existing Cloudflare connector's SQL-import upload host was previously network-blocked. Do not bypass that restriction or replace the supported file import with an assumed-atomic REST query batch. This separate reviewed workflow uses the existing protected production GitHub runner and its existing Cloudflare credential, with official Wrangler 4.135.0 installed from the official npm registry, and `wrangler d1 execute --remote --file`. The supported whole-file import/rollback transport follows the same qualification basis as the prior reviewed General AI migration (#2942): https://developers.cloudflare.com/d1/best-practices/import-export-data/ and https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/d1/execute.ts . There are no automatic SQL retries.

Qualification uses a disposable real SQLite database and an injected API/transport boundary. It verifies the single pinned file, exact post-schema and zero generated acceptance rows, sentinel preservation, inspect/no-op paths, schema/runtime drift refusal, missing recovery evidence, stale/wrong source review and operational approval, expired seal, missing protected approval and atomic-failure handling. The test adapter's rollback does not by itself prove remote transport behaviour; the pinned official file-import path supplies that boundary. No tests call production or paid providers.

## Release and authority checks

1. This operational PR must change exactly its four new files, pass its offline workflow and receive current independent thusico review. No application source, consent SQL, original pinned D1 baseline or existing migration runner is modified.
2. Merge it and prepare a separate manifest-only **Release 688** PR from that final main. The executable main must be the merged manifest commit; the manifest source must be its first parent, which must be this independently reviewed operational merge. Relative to the fixed application source, only the four operation files and release manifest may differ. Any intervening application/other changes require a refreshed reviewed runner; do not weaken the drift check.
3. Before execution, require current main Governance/Recovery and an unexpired exact-SHA BF-07 artifact. Independently verify the published seal as part of release preparation. The runner rechecks metadata and independent source, operational and release PR reviews.
4. Obtain separate owner authorisation of the exact migration scope and final release SHA. The owner alone dispatches the main workflow with exact SHA, mode and the independent approval comment ID. Default mode is **inspect**. Both modes remain behind protected production approval and the shared `thebe-desk-production` concurrency group.
5. Thusico must post the exact `approvalText(finalSha)` exported by `scripts/registration-legal-production-migration.mjs` as an operational approval comment on tracker #2735. The runner requires that author, exact text, tracker identity and final SHA; it does not treat source review as migration authority. The protected production approval must independently be granted by thusico as well.

The approval text deliberately approves only the SQL operation. A later Worker deployment needs its own owner authorisation and protected production approval; it is never dispatched by this runner.

## Recovery, live baseline and data checks

Before import, the runner requires live Release 686 source `8bdeb7145e3559f3364208dfc603421248523d03`, immutable active/latest Worker version `0bd62548-9756-4368-a30c-b97ad8545dd7` at 100%, the exact production DB binding, and the already-approved capped General AI/research profile and limiter. It makes no Worker changes.

Fresh `quick_check`, foreign-key check and Time Travel bookmark must pass. The observed consent schema must be absent or exactly complete; unknown/partial definitions refuse execution. Immediately before import, source authority, live runtime, DB health, schema absence and SQL checksum are rechecked. The report is saved before any write and records an attempted import before invoking transport, so an interrupted attempt is not represented as proof of no write.

A complete, empty schema is a verified no-op. After import, verify exact definitions, empty acceptance table, unchanged live runtime and DB health. An import error or timeout stops without retry; diagnose the actual schema state before a deliberately authorised rerun. Do not use the presence of a table alone as evidence of successful qualification.

Rollback retains the consent schema and any evidence. Do not drop tables, delete records or restore production automatically. If import fails, supported whole-file rollback is the first boundary. Escalate ambiguous/failed recovery after inspecting current state. Previous Release 686 remains the application baseline until a separately approved deployment. Any future rollback that removes server consent enforcement needs explicit operational consideration.

## Current readiness and remaining steps

Read-only preflight on 29 November found D1 quick_check ok, no FK violations, correct membership composite PK and no consent table/trigger, with bookmark `000009de-00000000-00005132-4e7f8ef372b4f5867561ea9752b92ba6`. This is historical preparation evidence; a new bookmark and all checks are required at execution. No data or provider calls were made by that preflight.

Merge/review this runner, qualify/seal Release 688, obtain the separate approvals, then apply only this file through the protected runner. After verified migration, the separately authorised deployment's existing consent predeploy gate will independently check schema before Worker upload. Current Terms/Privacy version remains 2026-10-14; final legal/public-copy approval is still tracked separately in #2413/#2948. Source implementation and operational schema qualification do not establish legal acceptance.

The integrated application base is `4a0cf9f469c3f448ce087e012a1d7896be6a67ce` (#2954). The runner requires its independent review as well as #2951, pins SQL extraction to the original consent source, and permits only the four operation files and release manifest after this integrated base.

Release 687 cannot execute this operation because manager operational files merged concurrently beyond its original pinned integration base. This refresh pins the already reviewed final manager integration, retains the original consent SQL checksum/source and immutable Release 686 runtime baseline, accepts only added or modified versions of the same four operational files, and targets Release 688. Renames, deletions, additional files and later source drift still refuse. No production execution is authorized by this refresh.
