# Thebe AI — open-domain Q&A and grounded research rollout

Tracking: #2048. Status: the authenticated General AI backend and provider/budget controls are configured on production, but the user-facing Ask Thebe capability marker remains disabled. Live signed-in desktop and Android acceptance is still required.

The new pure module `cloudflare/src/general-ai-research-policy.js` classifies general, research and tenant-sensitive queries without granting permissions or executing actions. Citation metadata never claims verified research when no search was actually performed.

## Integration gates still required

1. Preserve the existing authenticated `/api/ai/general` route, origin/CSRF checks, tenant isolation, rate limiter and shared-budget enforcement.
2. Emit server-rendered chat/research capability markers only behind the separate `THEBE_GENERAL_AI_UI_ENABLED` gate, on the configured workspace origin and only when provider, rate-limit and required budget configuration are ready.
3. Keep the production UI gate false until hosted signed-in desktop and Android acceptance is complete and separately approved.
4. Structured document authoring is now implemented behind `THEBE_GENERAL_AI_DOCUMENTS_ENABLED`: strict letter/report/research/proposal output, bounded prior-turn context and same-page revision of the previous draft. The client preview is editable. The draft is not persisted across reloads; PDF/DOCX/PPTX export remains unmounted, and image generation is not implemented.
5. Keep citations tied to actual provider research, disclose snippet-level limitations, and complete source freshness/provenance and prompt-injection regression checks.
6. Complete cross-tenant auth, failure modes, model costs, accessibility, Setswana/English and mobile voice regression testing. Add server-side persistence for structured drafts before claiming reload continuity.
7. Require CI, independent review by thusico and explicit release approval before any user-facing production activation.

No production deployment, credential changes, billing activation or autonomous business writes are authorized by this batch.

## Integration update (#2049)
- The authenticated `/api/ai/general` route is registered in `agentic-core.js`, with origin and CSRF enforcement.
- The existing owner Ask Thebe renderer can route to general AI only when the production entry injects trusted server-rendered capability markers. This is now controlled by a separate `THEBE_GENERAL_AI_UI_ENABLED` gate; the production Wrangler profile explicitly defaults it to `false`. The backend activation flags do not independently expose the feature to users.
- Server adapter credentials: `OPENAI_API_KEY` and `THEBE_GENERAL_AI_MODEL`; research uses the configured provider credential (`OPENAI_API_KEY` for native OpenAI research or `BRAVE_SEARCH_API_KEY` for Brave). Never expose keys in HTML or logs.
- Backend gates: `THEBE_GENERAL_AI_ENABLED=true`; research additionally requires `THEBE_GENERAL_AI_RESEARCH_ENABLED=true` and the configured provider credential.
- User-facing gate: `THEBE_GENERAL_AI_UI_ENABLED=true` is separately required before the production entry injects the trusted chat marker; the research marker also requires its own research flag and credential.
- **Mandatory rate limit:** a configured Cloudflare `GENERAL_AI_RATE_LIMITER` binding exposing `limit({key})`, keyed by tenant and actor. Missing binding returns 503; exhausted budget returns 429.
- Search results currently use provider snippets, not independently fetched full documents. Citation links must be interpreted accordingly. Full-page source verification remains pending.
- Public Market dock is not wired to this route; do not expose tenant-authenticated service to anonymous visitors without a separate policy.
- CI, quota settings, model account billing, feature-flag provisioning, mobile/voice regressions, independent review and staging approval are still required. No feature activation or production deployment.

## Cloudflare deployment posture (read-only audit, 10 December 2026)

The current production Worker has the General AI backend and research flags enabled, the OpenAI provider/model credential, the `GENERAL_AI_RATE_LIMITER` binding, and the shared-budget D1 reservation/settlement tables. Its `THEBE_GENERAL_AI_UI_ENABLED` flag is absent, which is false by default. The production Wrangler profile now states this UI gate explicitly as `false`. This preserves the backend's existing configuration without exposing the general chat route through the normal Ask Thebe UI.

A dedicated staging Worker still needs its own independently verified provider secret, `GENERAL_AI_RATE_LIMITER`, workspace origin, authenticated synthetic identity and budget configuration. The new document-authoring flag must remain false until the same-session workflow is verified and a persistence design is approved. Use a unique namespace and conservative per-actor limits; do not reuse the production binding or copy production secrets. Exercise model and research with non-sensitive prompts and record actual response evidence.

Do not equate successful mocked-provider CI with staging qualification or independent approval of the final head. Any new commit after human approval must be reviewed against current governance rules.

## Exact next staging acceptance checklist

A read-only Cloudflare inspection on 10 December 2026 confirmed the production backend configuration described above. It uses native OpenAI research, so a Brave key is not required. The separate UI gate is absent from the live Worker and therefore remains false. This production inventory does not establish the configuration of a dedicated staging Worker. Never copy production secrets into staging or log them.

1. Confirm the **actual** staging Worker script, dedicated hostname, and authenticated test identity; ensure it is not production and its `PUBLIC_ORIGIN` exactly matches that hostname.
2. Provision a dedicated `GENERAL_AI_RATE_LIMITER` binding in staging and confirm its namespace is unused. Do not silently reuse production or `PUBLIC_RATE_LIMITER`.
3. Add the model and provider secrets through the approved staging secret manager. Do not commit secret values. Set `THEBE_GENERAL_AI_ENABLED=true`, `THEBE_GENERAL_AI_RESEARCH_ENABLED=true`, and `THEBE_GENERAL_AI_UI_ENABLED=true` only in the dedicated staging Worker after reviewing the exposure, spend, and exact signed-in test identity.
4. First verify unauthenticated callers receive 401 (or 404 while disabled); then run the opt-in authenticated smoke script with non-sensitive prompts. Confirm HTTPS citations and the disclaimer that snippets are not full-page verification.
5. Review provider costs, quota/spend budget, timeout handling, tenant isolation, and the default-disabled state before preparing production rollout.
6. Re-run all current-head required checks, obtain fresh thusico approval, and follow main-production-governance. This checklist does **not** authorize production deployment.

Smoke script: `scripts/general-ai-staging-preflight.mjs`. It is not scheduled or invoked by ordinary CI because it requires live credentials and can incur costs.

### Workers AI staging provider

Set `THEBE_GENERAL_AI_MODEL_PROVIDER=workers-ai` only in an approved isolated staging profile with the `AI` Worker binding, the existing General AI rate limiter, and tenant budget enforcement (`THEBE_AI_BUDGET_ENFORCEMENT_ENABLED=true`, `AI_BUDGET_DB`, and a positive reviewed `THEBE_AI_BUDGET_RESERVATION_MICRO_USD`). It runs the pinned Cloudflare-hosted Llama model for chat and structured documents without an OpenAI key. Keep the existing UI and document flags subject to staging approval. Production and the OpenAI-specific shared-budget profile reject this selection. Live research can use the independently configured Brave path. Voice, image generation, PDF download, and signed-in desktop and Android acceptance remain separate.

The existing protected Dock workflow accepts `rehearse-workers-ai` with `REHEARSE_DOCK_WORKERS_AI`, both exact rollback versions and voice disabled. It reuses the isolated Dock D1 and existing Access policy, captures recovery evidence before applying the two idempotent staging budget SQL candidates, and caps the synthetic tenant at USD 0.30 in conservative reservations. The rehearsal checks chat, a proposal draft, a revision, and three metered usage records. It restores both Worker versions and verifies fixture and budget-row cleanup. The additive staging schema remains in place. Browser and Android interaction still need signed-in acceptance.
