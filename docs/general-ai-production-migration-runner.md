# Release 685 budget migration: protected runner

This is a migration-only transport for the already approved operation in [PR #2941, comment 7256646868](https://github.com/adinosassist-stack/botswana-compliance-platform/pull/2941#issuecomment-7256646868). It does not modify or deploy runtime code, change network allowlists, rotate credentials, change feature flags or call OpenAI.

The Cloudflare connector could initialize a SQL-file import but its upload-host restriction blocked the temporary R2 upload. No ingest request or budget schema change occurred. This workflow uses the existing protected GitHub production runner and its existing Cloudflare production credential, following the same official Wrangler file-import transport as the repository's employee workflow migrations. It is not an arbitrary URL fetcher or SQL proxy. The connector's network restrictions remain unchanged.

## Fixed execution scope

- Qualified runtime release SHA: `799dcf9a0975d972037634f9110694e51e6f55af`; manifest sequence 685; embedded source `ec1ea45ac9f1cb6bb117258a045d8d5ad91bda82`.
- Worker baseline: `bw-compliance-os`, active/latest version `1d79a5a9-ef39-4e13-8922-87da3c3bec2f` at 100%.
- Cloudflare account: `ddd23cab31928a4bb3d4998df9b26d1d`; existing production D1: `8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce`.
- First file: `cloudflare/schema/general-ai-shared-budget.sql`, SHA-256 `8757cd0d08f0ffcf60b197c6138e1f4c1062b312ebf655ac94272850a3e4f548`.
- Second file: `cloudflare/schema/general-ai-shared-budget-settlement.sql`, SHA-256 `edcb3ced82fca3e0f66f7e08b89247a3c32d6db5e5dd4c415c774d0c058efa86`.

The SQL bytes are extracted from the fixed release commit, not from mutable operation-head files, and both hashes must match before any import. The script accepts no arbitrary SQL, database, hostname, release or Worker input. Inspect mode is the default. Neither mode enables AI.

## Authority and recovery

The owner must dispatch from protected main with the exact reviewed **operation SHA** in `expected_sha`. The operation SHA is separate from the fixed runtime release SHA. Thusico must independently approve the operation PR and the protected `production` environment. The script verifies those approvals, the existing exact-scope operational comment, successful operation-PR qualification, current-main Governance and Recovery CI, and the unexpired Release 685 BF-07 artifact. It refuses runtime/unrelated changes between that release and the operation: only this workflow, its script/test and this document may differ.

Before each file, it rechecks authority, main, unchanged active/latest Worker, both feature flags false, required model/provider/budget/limiter bindings, database health and schema state. A fresh production Time Travel bookmark is recorded before migration. It compares schema definitions, not merely table names. An exact original-only schema can resume at the settlement file; exact complete schema is a no-op; incompatible/partial objects refuse execution.

Wrangler `4.135.0` is installed from the official npm registry in an isolated runner-temporary directory. Each approved file is sent with `wrangler d1 execute --remote --file`, preserving the supported whole-file import/rollback boundary. The official [Wrangler implementation](https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/d1/execute.ts) states that failed file execution returns the DB to its original state; [Cloudflare's import documentation](https://developers.cloudflare.com/d1/best-practices/import-export-data/) documents this transport. There are no automatic write retries. A first-file success followed by second-file failure leaves only the reviewed original budget schema; both flags stay off. Refresh checks and deliberately rerun only after diagnosing the failure.

Reports retain the operation/release IDs, SQL checksums, recovery bookmark and completed stages, with no credentials, prompts or customer data. The workflow shares `thebe-desk-production` concurrency and uses the existing protected environment. It does not create a migration Worker, database or new credential, and does not restore production automatically.

## Execution order

1. Complete the operation PR's CI and independent thusico review, then merge. Wait for exact merged-main Governance and Recovery CI.
2. The owner dispatches **General AI protected production migration**, selecting `migrate` and the exact merged operation SHA. Preserve thusico's independent protected production approval. `inspect` is available for a read-only report.
3. Verify the workflow report and exact complete schema, zero FK violations, healthy application and feature flags still false.
4. Continue the separately approved two-flag activation through the existing Cloudflare settings operation, preserving every other binding/setting. The shared US$10 UTC-calendar-month cap, voice exclusion and optional provider/manual/hosted-test waiver remain unchanged. This migration workflow is not proof of live provider availability, correct live citations or actual billed costs.
5. Activation rollback sets both feature flags false and preserves reservations/settlements. No table deletion, ledger reset or production restore is authorized here.

## Verification

The operation tests exercise the public migration coordinator against real disposable SQLite, including ordered imports, preserved unrelated data, inspect/no-op/resume behavior and rollback of a deliberately failed settlement file. Boundary tests reject wrong identities, missing independent approvals, unqualified/drifted sources, expired artifacts, altered SQL, mismatched Worker/profile and incompatible schemas. The existing real Miniflare D1 budget suite remains part of workflow qualification.
