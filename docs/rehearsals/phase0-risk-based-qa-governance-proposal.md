# Phase 0 risk-based QA governance — proposal only

Status: proposed, not operative. Tracks #2735. Owner requested a review of repetitive manual staging approvals on 13 December 2026 (Botswana). Existing rulesets, environment protections, required reviewers, credentials, authorization scopes, source pins and production release gates remain authoritative. This document grants no operational authorization.

## Goal

Reduce unnecessary reviewer interruptions without reducing separation of duties for high-impact changes or allowing unreviewed code access to sensitive resources. Preserve valid acceptance evidence and reuse existing staging infrastructure.

## Risk classification for review

| Class | Examples | Proposed treatment |
| --- | --- | --- |
| A: offline or read-only | Local/unit tests, static analysis, synthetic offline fixtures, approved read-only staging diagnostics | Run automatically where already permitted; no secrets in untrusted jobs |
| B: bounded isolated QA | Repeatable synthetic browser tests, isolated fixture creation and cleanup, reviewed staging-only deployments | Evaluate whether an independently approved, narrowly scoped QA policy can authorize repeatable runs with enforced automated gates; until formally adopted retain current per-run approval |
| C: sensitive or consequential | Production deployments, real customer data, authorization changes, credential scope, public exposure, regulatory publication, release authority and changes to these governance rules | Independent review and appropriate protected environment authorization remain mandatory |

Uncertain classification defaults to the more restrictive class. A staging label alone is not evidence of isolation. No automated process may approve its own changes to the classifier, test policy or privileges.

## Required evidence before considering Class B

Document resource inventory and separation from production, credential scope, synthetic-only tenant constraints, existing private ingress, approved source and artifact provenance, reviewed rollback reference, test budget, execution concurrency, deterministic cleanup and expiry, and auditable failure handling. Prove negative cases including wrong account, unexpected binding, unreviewed source, cross-tenant access, unavailable rollback, failed cleanup and external side effects. Missing evidence fails closed.

Propose a bounded pilot scope and independent reviewer sign-off on its exact controls and revocation criteria before implementation. Maintain a manual emergency stop and restore the previous protected policy on any isolation or audit failure. Any eventual operational change must be separately reviewed and implemented through the existing governance process. Do not alter protections to unblock an already waiting run.

## Immediate execution under existing policy

Keep Dock run #55 and PRs #3198, #3159 and #3199 on their existing review paths. Do not invalidate the active reviewed source merely to prepare this proposal. Retain Employee backend evidence and explicitly distinguish hosted browser acceptance, offline CI and unfinished feature implementation. Manager and regulatory activation remain deferred. Production remains untouched.

## Review deliverables

Inventory current gates, classify each operation with rationale, demonstrate the isolation and negative-test evidence, agree bounded scope and audit/rollback procedures, and independently review the proposal before any implementation. Until the actual policy and controls are approved and verified, the current rules remain unchanged.
