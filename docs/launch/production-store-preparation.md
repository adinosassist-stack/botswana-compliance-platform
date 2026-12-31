# One protected production preparation operation

The owner approved the bounded plan in PR #3449 by replying GO after being asked about one private AI database/bucket and the reviewed AI/Vendor schemas. This approval covers preparation; it does not activate features or approve a new Worker release. Preserve independent thusico source review and the existing production environment approval.

Use the existing **Thebe Desk Release 746 Promotion** workflow with mode `prepare-production-stores`, expected SHA equal to the independently reviewed current main commit, and confirmation `PREPARE_PRODUCTION_STORES_FEATURES_OFF`. This confirmation is a workflow input, not a request for another chat authorization. The existing owner-only, attempt-1 dispatch and `thebe-desk-production` concurrency lock remain required. The agent can fill the non-secret inputs. No new workflow, Worker, provider, credential, paid plan or route is created.

The operation:

- Verifies live Worker `bw-compliance-os` is still Release 746 version `2af7ebaa-ba39-4fc4-8c4d-3e9906d3d2a5` at 100%; Vendor/export activation is off and no export store is bound.
- Qualifies exact SQL bytes locally before network access: Vendor SHA-256 `b9a39e3caede4c27b2eeb5bd1309dd0f68e6a726acd0c5fdefa300e9511ce47d`, AI SHA-256 `b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398`. There are eight named Vendor objects and fourteen AI objects, including expiry indexes and erasure fences/triggers.
- Pins account `ddd23cab31928a4bb3d4998df9b26d1d`, existing core DB `8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce`, and exact new D1/R2 names `bw-ai-exports-production`. Checks names are absent; refuses an existing/partial target rather than creating duplicates or silently adopting it. Assigned D1 identity must differ from core and both staging stores.
- Checks core prerequisite columns, integrity and foreign keys; records a Time Travel bookmark and non-Vendor schema digest. Creates the one dedicated D1 and one private bucket, verifies no public managed/custom domains, and installs/reads back a one-day orphan/multipart backstop scoped only to `ai-exports/`.
- Obtains the new database's recovery bookmark, applies/reads back the exact AI schema, verifies empty tables, then rechecks core schema and a fresh bookmark before the additive Vendor DDL. Verifies all Vendor objects, empty new tables, unchanged unrelated schema; the exact additive SQL leaves existing customer rows untouched. Rechecks unchanged Worker/version/activation after preparation.
- Persists phase receipts, assigned identities, schema digests and bookmarks in a private seven-day workflow artifact, including requested-but-unverified phases on failure. No token, document content, customer row or provider response is logged. The existing production Cloudflare secret is used only inside the protected job; missing permissions stop the operation, not automatic scope expansion.

## Failure and release boundary

Do not blindly rerun a partial operation. If a resource exists or a write result was uncertain, use its receipt to inspect and independently review recovery/adoption. The executor performs no deletion, DROP, restore, account-plan change, Worker upload, binding change, user-data edit or provider request. Leave created resources private/unbound and features off. A later release must integrate the exact source and bindings, qualify retention/erasure and supported PDF behavior, retain BF-07 and independently reviewed rollback continuity, and pass the outstanding customer acceptance gates.

The one-day bucket rule is an asynchronous orphan backstop, not an immediate-erasure guarantee. Actual D1 backup/Time Travel retention, lifecycle lag, fence lifetime, privacy/provider disclosure and retention/erasure continuity still require confirmation before any customer document is stored. Turning authoring off after activation must keep retention and bindings attached until jobs/drafts/objects drain; do not restore the old Worker blindly after document writes. Vendor recovery likewise preserves additive tables and any future customer data.

## Evidence before this operation

Vendor private run #103 (`53024322977`) passed one checkout in nine requests, stock/cash/replay/location/scope checks, access revocation, target fixture cleanup and both Worker rollbacks. It did not exercise physical Android or the interactive browser. Production remained Release 746. A signed-in desktop AI create/revise test produced text and no PDF; this preparation addresses missing production storage prerequisites and does not by itself close that failed gate.
