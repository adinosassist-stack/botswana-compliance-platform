# Production-compatible AI export staging — source-only storage gate

**HOLD — NO_PRODUCTION_CHANGES.** The provision-only gate in #1868 has completed. This PR proposes the exact new staging identity and an inert review profile, plus one separately authorized protected schema-only action using the existing isolated schema workflow. It does not apply schema, change Workers/bindings/traffic, seed fixtures, issue provider requests, or approve any hosted window or customer activation.

## Resource contract and isolation

| Item | Review target |
| --- | --- |
| New dedicated export D1 | bw-ai-exports-production-compatible-staging, f962cc50-9cdb-4a20-a6ad-1b378c39f6ad |
| New private export R2 | bw-ai-exports-production-compatible-staging |
| Retained isolated auth/budget D1 | bw-dock-hosted-synthetic-staging, c63255cf-c589-4f6b-99c7-2d2e437566b5 |
| Backend Worker / origin | bw-dock-private-ai-staging / https://ai-staging.thebedesk.com |
| Workspace Worker / origin | bw-dock-research-workspace-staging / https://dock-staging.thebedesk.com |
| Backend future binding contract | DB = isolated auth/budget D1; AI_EXPORT_DB = new dedicated D1; EXPORTS = new private R2 |
| Workspace future binding contract | DB = isolated auth D1; STAGING_AI = existing backend |
| Baseline pins | Core production Worker version `1716908e-6426-450f-8adf-9117a5d932cd` from [Release 738](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/52018615676) and both private staging versions in the source profile, each at 100% |

The new storage pair is distinct from the older private export staging schema and from the core production DB/evidence bucket. The earlier staging D1/R2 must not be migrated or rebound by this action. No new Worker, binding, public URL, custom domain, cron or credential is created. The proposed contract in `scripts/ai-export-compatible-staging-profile.mjs` is deliberately **not a deployable Wrangler configuration**. It is fixed at APP_ENV=staging, exact staging origins, all AI document/retention/access flags off, no new route, and no runtime mounting. Production guard explicitly rejects the new staging D1 UUID, just as it rejects the earlier staging and core UUIDs; actual production origin, bucket, flags and behavior otherwise remain unchanged.

The production authoring/download/retention adapters still enforce their real production identity; do not spoof production to make them pass. A subsequent independently reviewed staging-only runtime context must mount the same authoring handler, PDF renderer and retention/erasure logic using the real private staging origin, exact resource identities, synthetic owner/session/membership/CSRF and private relay, not a fabricated production environment. Scope that adaptation explicitly, including the budget contract (actual staging auth DB schema and bounded provider budget) and no fake EVIDENCE binding. This PR does not implement that runtime mount, replace the existing hosted workflow, or claim production-equivalent hosted qualification.

## Protected exact schema-only action (not authorized by this PR)

The review-only SQL file `docs/ai-export-production-schema-candidate.sql` is **unchanged**, SHA-256 `b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398`. SQLite qualifies all 14 schema objects including all six complete erasure triggers; the readback fingerprint must be the exact canonical inventory (including SQL, not just names). The prior exact-schema local workerd qualification is unchanged.

Extend the existing `AI export protected isolated staging schema apply` workflow rather than create a duplicate. After independently approved merge and exact-head CI, the owner may separately authorize one dispatch from current protected main:

- expected_main_sha: exact reviewed **then-current** main SHA (do not reuse the PR head)
- expected_database_id: f962cc50-9cdb-4a20-a6ad-1b378c39f6ad
- expected_schema_sha256: b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398
- authorization: APPLY_AI_EXPORT_COMPATIBLE_STAGING_SCHEMA_ONLY
- recovery_acceptance: ACCEPT_AI_EXPORT_COMPATIBLE_STAGING_TIME_TRAVEL_RECOVERY

The original workflow's required independent `thusico` approval, non-bypassable environment checks, protected main, exact SHA, owner/triggering actor and first-attempt restrictions remain in place. The PR path runs only offline tests. No dispatch is authorized here.

Use the existing protected D1 read/write credentials (distinct). The compatible diagnostic, preparation and apply steps all require a separate protected environment secret `AI_EXPORT_COMPATIBLE_STAGING_METADATA_TOKEN` (in `general-ai-private-staging`), not the shared Dock provisioning credential. Diagnostic run 50652664715 failed at `r2_bucket_identity` with HTTP 403; the provisioning credential has no R2 permission. Do not broaden, rotate, revoke or modify that credential or reuse a production credential. No token or GitHub secret is created by this source change.

Inventory existing credentials and reuse only a suitable, securely available read-only metadata principal if independently approved; otherwise separately authorize one short-lived dedicated token with only R2 metadata/object-list read and Worker metadata read permissions necessary for the exact existing checks. Prefer the narrowest supported bucket/Worker resource scopes; if Cloudflare requires account scope for specific reads, disclose that scope and obtain separate independent approval before creating a token. No D1, write, Access, DNS, route, deploy, or provider permissions are necessary for this metadata role. Verify actual permissions, expiry and the protected secret mapping without exposing its value. A missing secret must fail closed. Run the independently approved diagnostic-only mode (`DIAGNOSE_AI_EXPORT_COMPATIBLE_STAGING_READ_ONLY`, recovery acceptance `DO_NOT_RUN`) to establish actual access before requesting any new schema authorization. Before dispatch, verify both D1 credentials are current, least-privilege for this exact new D1 and the metadata credential is sufficient for the fixed GET-only metadata reads. The script makes no IAM changes, never prints credentials, actual bookmark or returned raw objects, and fails closed if reachability or permissions are insufficient; it does not attempt token renewal or fallback. The metadata credential is used only for GET operations against the named bucket and three named Workers. Review its actual scope before authorization; this source PR has not verified token coverage or the provider's real multi-statement trigger parsing.

1. Check current main, exact D1 identity under both credentials and full empty schema plus quick_check. Confirm the bucket name, managed URL disabled, no custom domains, complete empty listing, the three existing Worker version pins and their expected legacy/core bindings. The new pair must not be bound to any of those Workers. Independently recheck full account binding inventory and provisioning receipt before dispatch; this helper is not account-wide binding attestation.
2. Fetch the isolated D1 Time Travel bookmark with the read token. In the protected job, record source SHA, run ID, new database ID, bucket, digest, empty baseline fingerprint and bookmark. Upload the recovery artifact **before** the apply step. The apply step requires the upload to succeed; no recovery artifact means no write.
3. Re-read the exact receipt, current main, identities, privacy/bindings/versions and empty database immediately before one bounded request with only the immutable reviewed DDL. The provider may reject or partially apply multi-statement SQL; any uncertainty is a stop, not a retry. Re-read the exact canonical schema inventory, count all four tables (all zero, including erasure fences), quick_check, privacy and the active pins, and main.
4. If an operation fails before the write, preserve the empty store and diagnose. If the request or readback is ambiguous or mismatches, stop; keep the stored preapply recovery receipt and inspect actual read-only inventory. **Do not retry, DROP, reset, automatically restore or delete resources.** A separate authorized and independently reviewed Time Travel restoration of only this new staging D1 may recover the empty baseline if necessary; verify exact target, bookmark age/availability, no bindings/traffic, zero objects, post-restore full schema/quick_check and the same pins. Do not use the old staging D1 or production as a recovery target. The receipt does not prove recoverability or authorize actual recovery.

## Gates after schema qualification

This is storage initialization only. Hosted end-to-end qualification needs a separately reviewed runtime context/profile and exact source/bundle/DDL readback, independent private R2 lifecycle and actual backup/recovery retention evidence, desktop and physical Android create/revise/download, supported glyph scope, session revocation/tenant isolation, legal hold and fence, interrupted R2 writes, maximum content CPU/memory/latency and restoration with zero synthetic rows/objects. Keep retention available after authoring closes until drain is proven; do not detach while data remains. No release manifest, production storage, provider request, actual deployment or activation in this PR.
