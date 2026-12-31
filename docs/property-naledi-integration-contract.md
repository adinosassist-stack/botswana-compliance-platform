# Naledi Property integration — proposed contract
Not an enabled tool or authorization mechanism. Reuse the existing Naledi dispatcher and canonical Property, People, quotation and Finance services after architecture approval.

| Intent | Result | Boundary |
|---|---|---|
| Estimate works | Itemized draft, assumptions, missing rates | No invented rates or automatic publication |
| Material takeoff | Draft quantities and units | Explicit waste and measurement assumptions |
| Budget review | Read-only canonical project summary | Tenant and project authorization on every read |
| Site report | Draft from authorized diary records | No invented progress or evidence |
| Contractor reminder | Message draft | Confirm exact recipient and content before sending |
| Handover report | Draft from verified checklist | No automatic certification |
| Variation | Proposed delta tied to exact revision | Separate authorized approval; no automatic contract mutation |

## Acceptance gates
- Resolve tenant and actor from authenticated server context, never model output.
- Enforce canonical permissions and project ownership on every call; fail closed.
- Treat documents and model output as untrusted data; validate structured arguments.
- Bind any confirmation to exact action, target, revision and payload; reject replay or stale confirmations.
- No new payment execution, messaging provider, database or worker.
- Preserve audit records and existing rollback requirements.
- Test cross-tenant denial, missing rates, stale revision, replay, ambiguous project, and provider failure.
- Keep actions disabled until integration, runtime tests and independent approval are complete.
