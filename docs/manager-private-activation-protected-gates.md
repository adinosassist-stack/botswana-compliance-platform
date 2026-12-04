# Manager private staging activation: consolidated protected gates

**Status:** code-only review and historical read-only inventory. **NO remote
execution authorized** by this PR, this document, the offline qualification
workflow, or the earlier candidate-upload approvals. Tracking issue #2599.

## Pinned exact scope (21 November 2026)

- Reviewed main SHA: `96645f46d670c46e05dbad3af1ae846172d32cc1`; a changed main requires fresh provenance.
- Isolated account `f585813fa376f7c71c7d4a79254168fa`, zone `thebedesk-test.win` ID
  `5cf26ad83f8d5a5fb6ef97ce516b932b`.
- Candidate Worker `bw-manager-invitations-functional-private-staging`
  (ID `a83242df903d4fb7b4ad5ea9e5a1a509`), version `b4c61970-0a0b-4c63-bc37-1b067e215a6d`.
- Baseline version `cc509d3c-75d4-450a-acb1-e2ecdcb245d7`, remain available as inert rollback reference.
- Candidate artifact Worker SHA-256 `9a9496e2481a03db0c9f1dcaccc89a450d5048f1bad3523ab6454b240a0bc75e`,
  278-asset manifest SHA-256 `2b06f615812022db4a5d2ace49bce433cb1929d25ebde37228dc88d5325f3f6e`.
- Synthetic D1 `1a2fc702-2592-491c-9f55-80e032a56dd8`, 13 tables at inventory check;
  no production bindings.
- Exact test host `manager-staging.thebedesk-test.win`. Access application
  `fa020bbc-0407-40f0-873e-e79537dcf021`, single-allow policy
  `6fc750df-7e40-492f-845d-47e6e5deab0b`, authorized tester
  `banabothem@yahoo.com`, default-deny and pinned IdP.
- Current inventory: two undeployed versions, zero deployments, zero
  Worker routes, zero Worker custom domains, zero DNS records for the test host;
  workers.dev and previews disabled.

## What this batch actually implements

- `scripts/manager-private-activation-qualification.py`: an **offline-only**
  snapshot validator for immutable account/zone/Worker/candidate/D1, Access
  policy, single tester, exact candidate bindings and no ingress; deliberately
  denies a changed main SHA and carries no network or write capability.
- `tests/test_manager_private_activation_qualification.py`: reject wrong
  account, D1, candidate, new versions, deployments, routes, DNS, Access
  bypass, wrong flags, leaked secrets, missing dedicated secret binding,
  production dependencies and stale approvals. Separate approval phase markers.
- `.github/workflows/manager-private-activation-qualification.yml`:
  runs these offline tests on the PR and by manual request with
  `contents:read` only. No Cloudflare credentials or environment secrets.
- Snapshot fixture documents a historical observation, **never** fresh
  execution authority. Passing CI does not prove live Access interception,
  a recovery bookmark or a functional Manager login.

## Separate protected execution implementation STILL required

Before any remote write, a later independently reviewed PR must implement
an execution runner that **fetches live GitHub comment authors and current
main**, verifies actual Cloudflare state and refuses stale evidence or unknown
API responses. It must use a dedicated protected environment with
`thusico` as required reviewer, self-review prevention, no admin bypass,
`main`-only restrictions, minimum-privilege secrets and audit redaction.

**Phase 1: deploy pinned candidate without ingress.** Separate exact-version
owner and independent `thusico` comment approvals must include
`APPROVE_MANAGER_PRIVATE_DEPLOY_NO_INGRESS`, the exact SHA,
Worker/artifact hashes, immutable D1/account and
`NO_PUBLIC_INGRESS_OR_PRODUCTION_CHANGES`. Deploy version `b4c61970-0a0b-4c63-bc37-1b067e215a6d`
only after fresh D1/Access/rollback and configuration checks. Do not add
DNS, routes, custom domains, workers.dev, previews or public activation.

**Phase 2: introduce exact Access-protected test hostname.** Require new,
independent approvals including
`APPROVE_MANAGER_PRIVATE_INGRESS_TEST_ONLY`. Establish a private,
non-production origin only after independently verifying Cloudflare Access
is in front of the Worker. Test seven unauthenticated paths and non-allowlisted
identity denial **before** serving application responses. If enforcement
cannot be verified, stop and roll back only the new test ingress under the
approved runbook. No wildcard route or `thebedesk.com` production zone.

**Phase 3: synthetic functional qualification.** Owner invitation, token
single-use/replay denial, manager login, assigned-branch dashboard,
cross-tenant and unassigned-branch denial, grant revocation, suspension and
D1 time-travel recovery/teardown. Redact all tokens/cookies and capture
independently reviewed evidence. No real customer data.

## Safety decisions

- Earlier owner comment #7066670095 and independent comment #7066632566
  approved **candidate upload only**. They cannot authorize either phase.
- No live ingress means no browser smoke-test claim. Do not announce private
  login as active.
- A freshly re-verified snapshot, actual Access-negative probes, D1 recovery,
  approved execution mechanism and independent release decisions are all
  outstanding. The successful version upload alone is not enough.

## Phase 2 inert origin preparation

The existing no-ingress deployment remains pinned to version
`89f74c38-6b18-4fa1-947a-a3f9c1defd50`, deployment
`ed082d5f-435a-4c6c-8dc9-587e9ca742a8`. It is the rollback reference.
The temporary test module `cloudflare/staging/manager-staging-access-probe.mjs`
must be packaged as a distinct reviewable version of the **same isolated Worker**
with no assets, bindings or secrets. Apply that version before any hostname
attachment. Keep workers.dev and previews disabled.

A denied request must be intercepted by Cloudflare Access without reaching the
origin marker. A permitted tester should see an empty 404 with
`X-Thebe-Manager-Staging-Probe: inert-origin` after successful Access sign-in.
A 404 with that marker in an anonymous or denied session is an enforcement
failure. Capture the seven anonymous paths and the non-allowlisted identity
result before considering a separate functional activation. Do not log cookies,
tokens or full Access redirect URLs. This source does not attach the hostname or
authorize an execution workflow.

### Temporary anonymous Access qualification

The owner-dispatched `manager-private-ingress-test.yml` verifies the existing
probe version by checksum and explicit zero bindings. It preflights the exact
Access policy and prior deployment before replacing it with the inert probe.
Only then may it attach the exact test hostname. It validates seven anonymous
HTTPS redirects without following them, removes the hostname, verifies routes,
DNS and public preview state, and restores the prior version. The prior version
is restored via a new deployment record.

Before dispatch, independently verify the dedicated environment
`manager-private-ingress-test-protected` requires thusico review, prevents
self-review and administrator bypass, and is restricted to main. Provision a
short-lived, isolated token under `MANAGER_PRIVATE_INGRESS_TEST_TOKEN` with
Workers Scripts Edit, D1 Read, Access Apps and Policies Read, and Access
Organizations, Identity Providers and Groups Read on the staging account.
Scope Zone Read, DNS Read and Workers Routes Read to `thebedesk-test.win`.
Custom Domain attach and detach use Workers Scripts Edit. Obtain separately
authored exact-SHA approvals on #2599 and separate environment approval.

If the workflow is interrupted or cannot confirm cleanup, inspect the exact
mapping and active deployment. Keep the inert probe serving while a mapping,
route, DNS record or preview remains. Remove only the new exact-host mapping
under the approved recovery operation and verify ingress is absent before
restoring the prior Worker version. Do not retry blindly. A successful run
establishes anonymous interception only. An approved interactive Access test
still needs to demonstrate the permitted tester and a denied non-allowlisted
identity before Manager activation.

### Interactive Access qualification against the inert probe

Use `mode=interactive` on the same protected workflow only after independent
source review, passing CI, and separate owner and thusico approval comments on
#2599. The first line of both comments is
`APPROVE_MANAGER_PRIVATE_INTERACTIVE_ACCESS_ONLY`. Include the current main SHA,
the exact account, zone, Worker ID, D1, hostname, probe version and checksum,
rollback version and active deployment ID, plus these acknowledgments:

```text
INERT_PROBE_INTERACTIVE_AND_TEARDOWN_ONLY
INTERACTIVE_WINDOW_480_SECONDS
NO_PUBLIC_INGRESS_OR_PRODUCTION_CHANGES
```

The workflow first verifies all seven anonymous redirects. Once the logs say
the interactive window is open, use separate clean browser sessions for the
allowlisted tester and an existing, controlled, unlisted test mailbox. The
allowlisted tester must complete the One-time PIN sign-in and observe the empty
404 carrying `X-Thebe-Manager-Staging-Probe: inert-origin`. The unlisted tester
must observe Access denial without receiving that marker. Follow the normal
Access flow and do not change the Access policy or disclose PINs or cookies.

After both observations, the owner and thusico each independently add a new
comment on #2599 containing exactly the three-line receipt printed in the
workflow logs. It is specific to the run ID, attempt, and main SHA. The runner
verifies the two GitHub authors and receipt timing. The receipts are human
attestations of the Access observations. The workflow records them separately
from its automated anonymous results. No functional Manager sign-in is tested.

The interactive window ends as soon as both receipts are verified, or after
eight minutes. A timeout, failed verification, or catchable interruption enters
the existing teardown path. Verify the temporary mapping and DNS are absent and
the rollback Worker version is active. If runner loss prevents teardown,
follow the isolated recovery procedure before retrying. Functional Manager
activation remains a separately reviewed and authorized operation.
