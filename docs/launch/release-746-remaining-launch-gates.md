# Release 746 remaining launch gates

**Internal evidence checkpoint — 31 December 2026.** Release 746 is deployed. This document records remaining acceptance work; it does not authorize another deployment or certify paid-launch/privacy readiness.

## Verified release and functional checkpoint

Protected deployment [52975898845](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/52975898845), independently approved by thusico, succeeded for candidate `f7744a0d7f95c0f25ff03cd698e29a6b4e8c020f`; live source is `9d056a76e3ac287df198aa7420ecc5adb79ea64e`. The retained Release 745 rollback is still addressable.

Observed in the signed-in Thebe QA Test company: a general knowledge prompt answered; a separate public research prompt answered with an official NASA source. Desktop full-screen Naledi and narrow-screen Money/quotation scroll containment passed browser checks. These two prompts do not establish every conversation, tenant-isolation, voice or accessibility acceptance criterion. No customer finance or quotation records were edited.

## Open gate matrix

| Gate | Current evidence | What remains | Tracking |
| --- | --- | --- | --- |
| General AI and research | Two current live synthetic UI flows passed; trusted routing markers enabled | Broader research quality/failure corpus, Market behavior and business-context diagnostics | #2048, #1934 |
| Physical Android | Responsive connected-Chrome checks passed | Actual Android phone: Today/Money/quotes scrolling, keyboard/composer visibility, full-screen/restore, rotation and retained navigation | #2881 |
| Navigation responsiveness | Existing source summarizers and synthetic freeze guards; current pages opened successfully | Authenticated representative cold/warm timing, long tasks, CPU and hydration/network evidence; mobile and desktop | #1701 |
| Provider/privacy disclosure | Cloudflare/OpenAI active; Modified Abuse Monitoring owner-confirmed | Privately verify project controls and feature scope, data-sharing settings, regions/retention/contracts; reviewed wording and governed publication | #2413; [decision packet](paid-launch-decisions-20261129.md#release-746-provider-disclosure-checkpoint--31-december-2026) |
| Voice | Not exercised in this acceptance task | Preserve existing parked scope; obtain explicit scope before new voice/provider rehearsals | #2881 |

## Navigation evidence collection

Use the existing `scripts/workspace-navigation-cpu-profile.mjs` and `scripts/workspace-navigation-performance-summary.mjs` rather than creating another profiler or synthetic pass report. Existing tests characterize these helpers; no new trace was captured for this checkpoint.

1. Work only in an authorized synthetic company and record the exact live release/source and test-data scale. A company label alone does not prove all listed records are synthetic; do not inspect or export unrelated records.
2. Capture cold and warm Today → Money → Quotations → Work → People navigation on desktop and an actual Android device. Separate activation time from settled/hydrated time and network waits.
3. Collect supported long-task samples, click-to-paint timing, CPU summaries and relevant redacted console/request diagnostics through an authorized profiling surface. Unsupported or missing observer data is unavailable evidence, never zero.
4. Keep raw traces, URLs, local variables, account identifiers and network payloads private. Publish only sanitized per-view timings and approved function summaries. Do not export browser cookies, reuse session credentials in another automation surface, inject profiling code through a DOM-only browser tool, or install tooling that changes production.
5. Apply the existing synthetic 200 ms activation/worst-long-task guard only in its intended harness. It is not a new user-latency SLO or proof of real-user responsiveness. Record actual hydration and settled-frame results separately.
6. If a freeze is reproduced, identify the responsible runtime path before changing code, add an appropriate regression and consolidate compatible fixes under existing review/release gates. Do not close #1701 because navigation completed or offline tests passed.

The currently connected browser surface supports interaction and DOM/layout reads, not an authenticated Chrome CPU trace or an attached physical Android device. The measurements above remain pending; no latency numbers are fabricated.

## Public disclosure change boundary

The provider checkpoint is internal draft content. Preserve the approved operator identity and existing Terms/Privacy consent history. Public AI Data Use, Subprocessors, Privacy and Data Processing pages are unchanged by this checkpoint. An eventual publication must use reviewed facts, coordinated notice/version rules where applicable, independent content/engineering review and the protected release process.

## Vendor staging lifecycle and tester handoff

Protected Vendor run [101 / 53008345368](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/53008345368) at reviewed main `d5b88baa7a97febd6f886b58eec49be634802e78` completed successfully after thusico's independent environment approval. It opened the bounded synthetic window, revoked synthetic access, removed its fixtures and restored the exact workspace/backend rollback versions. Read-only checks confirmed zero remaining run-owned tenants in both stores. This establishes the hosted staging lifecycle; interactive Vendor checkout and physical Android acceptance were **not performed**. The tester completed Cloudflare Access but did not possess the separate synthetic workspace invitation.

### Automated replacement for the manual checkout test

The owner has selected one automated private checkout test instead of the manual invitation handoff. The existing invitation secret was saved on 31 December 2026 at 18:04:04Z (save metadata only; its value was not inspected). The protected runner consumes that existing secret directly. No operator invitation entry, new credential, policy expansion, test infrastructure or provider call is required by the automated path.

The Vendor branch now invokes `scripts/vendor-private-checkout.mjs` after native fixture creation. The test authenticates through the existing Access-protected admission route, keeps the returned synthetic session cookie in process memory, and only uses the exact staging origin and run-owned synthetic IDs. Redirects are never followed; requests, response bodies, per-request timeouts and the overall window are bounded. Credentials, cookies and response bodies are never logged.

One cash checkout sells two seeded sample packs at P5 each. It verifies the initial stock/cost baseline, P10 cash and sales, P5 cost/gross profit, remaining stock of eight packs, replay of the same request key without a second event, and unchanged stock/cash in the second synthetic location. A forged scope read must be rejected. It also checks that the authenticated workspace response contains the Vendor marker and asset wiring. This is an HTTP checkout acceptance test, not an interactive browser rendering or physical Android test.

The automated exercise runs inside the existing five-minute native lifecycle. Its success is reported only after access revocation, fixture cleanup/readback and both exact Worker rollbacks succeed. A checkout failure is not retried and still takes the same recovery path. The general voice path keeps its existing behavior when no exercise callback is supplied. Provider, research and voice execution remain disabled for Vendor.

Before dispatch, require exact-head source review/CI and reviewed protected main, fresh rollback and isolated database identities, valid machine/API credential lifetimes and the separately protected thusico environment approval. The new automated test replaces the one newly authorized rehearsal; it does not authorize an extra run or extend the window. No new owner authorization is requested merely for replacing the manual execution method. Source review and protected environment approval remain mandatory.

Local evidence: two exercise-order/recovery regression checks failed before implementation, then passed. All 47 focused checkout, native lifecycle, admission, Vendor fixture, relay and schema checks passed, along with two isolation-profile tests, both staging auth-contract checks and syntax checks. The checkout tests use the actual Vendor HTTP handler and real SQLite transactions, with the external Access/network boundary simulated. They are not a hosted automated pass. Run 101 remains lifecycle-only evidence; the new automated hosted checkout remains pending.

No invitation value was read, no additional private run was dispatched and production was not changed by preparing this patch. Interactive browser and actual Android acceptance remain separate open evidence.
