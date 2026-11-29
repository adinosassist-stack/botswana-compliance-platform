# General AI and web research: shared US$10 activation package

Tracker: #2735. Owner requested production General AI and web research and selected a shared US$10 calendar-month budget on 2026-11-28. This source change prepares that activation; both production feature switches remain false. It does not deploy or apply SQL.

## Enforced behavior

All tenants, users and founder accounts share one UTC-calendar-month ledger in the existing application D1 binding `DB`. No tenant identifier or amount is accepted from the request. A single SQLite statement and trigger reserve US$0.10 before each provider request. The 101st combined chat/research request is denied before network access. Failed, timed-out, interrupted and malformed provider responses keep their reservation. Reservations are never automatically refunded, edited or deleted. Monthly rows are created atomically on first use; previous months remain intact. This conservative allowance can stop requests before the actual provider invoice reaches US$10.

The cap covers only `/api/ai/general` chat and web research. Voice, reports and other uses of the account's API key have separate budgets and are not counted here. This is not an account-wide OpenAI billing limit.

Production always requires the shared guard, based on `APP_ENV=production` or the production origin. Missing/mismatched configuration, missing SQL, database errors, expiration of the price review and budget exhaustion fail closed. Existing authentication, CSRF, private-business/action refusal and the dedicated per-user/tenant rate limiter run before provider access. The legacy optional tenant budget may impose an additional restriction but cannot bypass the global cap.

## Bounded provider profile

- Exact model: `gpt-4.1-mini-2025-04-14`; research provider: `openai`.
- Existing server-side `OPENAI_API_KEY`; no browser key and no Brave credential.
- Chat: at most 8,000 question code units, fixed application instructions, 1,200 output tokens, no tools, `store:false`.
- Research: at most 8,000 question code units, 1,200 output tokens, one built-in `web_search` tool call, low search context, no fallback paid completion after search failure, `store:false`.
- Fixed OpenAI endpoints only. Cloudflare-compatible manual redirect handling rejects non-2xx responses and does not forward credentials to a redirect target. Each adapter has an 18-second deadline; there are no retries.

Pricing reviewed 2026-11-28 against the official [model page](https://developers.openai.com/api/docs/models/gpt-4.1-mini) and [pricing page](https://developers.openai.com/api/docs/pricing): US$0.40/million input tokens, US$1.60/million output tokens, US$0.01/search call, with an 8,000-input-token search block for this model family. Even a conservative 64,000 input-token allowance plus that search block, one search and 1,200 output tokens is below US$0.10. The source profile refuses requests beginning 2027-01-01 UTC until a reviewed price/profile update is released. Changing model/provider requires requalification rather than an arbitrary environment override.

The model is marked deprecated in current OpenAI documentation. Exact snapshot availability and `web_search` support remain unverified. The owner waived optional manual/provider and hosted retests on 2026-11-29; do not restart these or ask the owner to repeat them. A waiver is not evidence of availability, price correctness or successful activation. Carry these uncertainties into the independent operational decision. If the model is unavailable, leave both switches off and review a replacement profile; do not silently substitute a model. The price bound assumes those published provider rates; a provider billing change requires disabling and reviewing the profile.

## Qualification and activation order

1. Merge this one consolidated source PR only after fresh CI and independent thusico approval at its exact head. Qualify the resulting protected-main source through the normal release manifest, BF-07, recovery and protected production deployment process. Keep both General AI flags false during this release.
2. Independently review the exact SHA and SHA-256 of `cloudflare/schema/general-ai-shared-budget.sql`. Verify current production recovery readiness and capture a production D1 bookmark before any write. Obtain the separate operational approval for applying only this additive migration to production D1 `8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce`. No existing quotation or finance tables are altered. Execute statements with the repository's trigger-aware SQL splitter. Reapplying the migration preserves reservations.
3. Verify deployed source identity and required schema/trigger definitions. Verify the dedicated `GENERAL_AI_RATE_LIMITER` (namespace `78212735`, 6 requests/60 seconds), fixed model, `openai` research provider, shared-budget flag true, budget value `10000000`, existing DB binding and secret binding name. Never read or print secret values. Reject any pre-existing incompatible table/trigger definition rather than relying on `IF NOT EXISTS` to repair it.
4. Record the owner's 2026-11-29 waiver of optional provider/manual retesting. Exact model availability, live citations and actual billed cost remain unverified; do not report a provider acceptance pass. Required automated CI, source/configuration review, recovery readiness and independent operational approval remain in force. No duplicate direct API smoke calls outside the ledger. If the owner separately requests future live verification, paid requests must reserve from the same US$10 allowance before network access.
5. Owner authorization and independent thusico operational approval must identify the qualified release, exact migration and US$10 scope. Only then enable `THEBE_GENERAL_AI_ENABLED=true` and `THEBE_GENERAL_AI_RESEARCH_ENABLED=true` on `bw-compliance-os` in account `ddd23cab31928a4bb3d4998df9b26d1d`. Preserve every other binding and existing feature setting. No private quotation resource changes.
6. Preserve the owner's optional hosted/manual acceptance waiver. Authenticated chat, live clickable citations and physical device acceptance remain unverified until actually observed; do not claim them from mocked CI or deployment alone. Record deployed identity and configuration through permitted read-only inspection, preserving independent approval and rollback controls. Do not exhaust production quota to test exhaustion.

## Recovery and kill switches

Set both feature flags false on provider, citation, budget or availability failure and verify the endpoint fails closed. Keep the ledger and reservations intact. Disabling General AI is the operational rollback; do not drop tables, delete usage or lower reserved amounts. Runtime rollback follows the normal protected release process. Restore production D1 only under its separate recovery procedure and approval, since a restore affects unrelated application records.

## Offline evidence

`node --test tests/general-ai-*.test.mjs tests/ai-budget*.test.mjs tests/ai-usage-journal.test.mjs` includes real disposable Miniflare D1 concurrency, mixed tenants/founder usage, duplicate reservations, immutable balances, month separation, idempotent migration, missing-schema/configuration denials and held reservations after an ambiguous provider failure. A real workerd fetch test exercises both fixed endpoints and rejects redirects without forwarding credentials. Provider responses are synthetic in offline tests; they do not establish live provider availability or hosted acceptance.
