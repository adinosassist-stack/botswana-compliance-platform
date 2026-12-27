# Phase 0 consolidated simplification acceptance

This is the review handoff for launch tracker #2735. PR #3195 is already merged. This follow-on source batch covers billing confirmation/session readback, shared exact Employee staging version pins and a redundant staging-mode alias. It does not authorize live actions, remove legacy data or replace BF-07.

## One review, existing gates

- Independently review the exact combined source and required CI; verify current main at dispatch, not a historical PR SHA. Keep the existing protected environment approvals, first-attempt restrictions, source and schema digest validation, isolated database, exact pre-deploy pins, post-deploy checks, exposure denial and rollback evidence.
- The two reviewed browser Worker version pins are declared once in the protected Employee job. Updating either is a source change requiring normal review. Do not dynamically treat observed deployment versions as approved.
- Manual bank payments remain the only qualified paid-launch path. Separate cleared-funds and exact-amount confirmations, settled bank transaction ID, verified fulfillment, audit and tenant permissions remain mandatory.
- Legacy cleanup in this batch is restricted to redundant staging conditions. Before deleting any further files, inventory static and dynamic imports, release-bound asset manifests, Worker routes, scripts, migrations, rollback dependencies and retained evidence. Preserve legacy cleanup and zero-orphan qualification workflows. Do not delete production records or migrations under this authority.

## Consolidated acceptance evidence (not yet executed)

| Area | Required evidence |
| --- | --- |
| Shared session / permissions | Signed-in desktop and physical Android, authorized role transitions and negative tenant/branch checks; no stale readback after loss of permission |
| Company Logo | Upload supported images, save/reload and verify quotation/invoice/PDF rendering |
| Commercial | Create, save, issue, share PDF via WhatsApp on physical Android, recipient opens PDF, convert once, retain issued content and payment integrity |
| Employee | Submit daily work/cash report, review, correct, verify totals and duplicate/conflict handling |
| AI | Signed-in general chat, live cited research, follow-up, voice, document draft/revision, image generation and PDF export; incomplete/unavailable capabilities are not passes |
| Proactive Intelligence | Owner opt-in, four-day installation weather with source and unavailable states, deduplication and approved communication drafts |
| Property | Existing authorized portfolio and unavailable states, no inferred value or cross-tenant data |
| Billing | Isolated qualification of manual payment and subscription access; genuine independently observed cleared bank credit is required for any live payment approval |
| Manager and Compliance | Source/security review included; activation, regulatory evidence reconciliation and publication require their own authorization |
| Deployment | Existing BF-07 and protected exact-source release gates, recovery evidence, readback, rollback and cleanup; production only after explicit authorization |

Reuse accepted evidence only where source, configuration and scope are still applicable. Record new regressions and live acceptance gaps against #2735 instead of adding duplicate trackers or infrastructure. No production deployment, external messaging, payment settlement, regulatory publication, or fixture creation follows from this document alone.
