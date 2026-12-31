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

Before any additional timed rehearsal:

1. Confirm the approved tester already controls the existing invitation privately. GitHub cannot recover the saved value of `general-ai-private-staging / DOCK_STAGING_VENDOR_INVITATION`. If it is unavailable, obtain explicit owner authorization and independent review to replace only that existing secret. The invitation format is `dock-test-` followed by 64 cryptographically random lowercase hexadecimal characters. Do not use a real invitation in documentation, chat, logs, screenshots or example commands.
2. Have the owner complete any authorized replacement through the protected secret field and retain a private tester copy before dispatch. The browser credential handoff must be completed by the user. Verify only the secret's save timestamp and operator readiness; do not read or export its value. Replacing this invitation does not authorize API-token rotation, changing Access policies, broadening permissions or a live rehearsal.
3. Complete Cloudflare tester sign-in before starting the timed workflow. Keep the authenticated staging tab ready. Only enter the invitation on the existing protected `/dock-staging/sign-in` page after the new synthetic fixture is active.
4. Obtain explicit authorization for one fresh five-minute synthetic rehearsal and thusico's separate protected-environment approval. Run 101 consumed its single-run authorization. Do not rerun the completed job or extend the window to compensate for missing operator setup.
5. Check current source, rollback versions, machine-token validity for the full window and recovery interval, current API-token expiries, isolated database identities and disabled provider/voice scope. The Vendor runner now invokes the existing Access asset probe and service-lifetime guard before either Worker is activated, matching the existing voice preflight.
6. During the bounded window, verify the synthetic catalogue and locations, cash checkout, resulting stock/cash/day totals and refresh behavior. Check the second location remains separate. Test physical Android only if an actual device is available; responsive emulation is separate evidence. Do not send receipts to real customers or invoke AI/voice providers.
7. Verify synthetic access revocation, complete run-owned fixture cleanup and both exact rollback versions before reporting success. Retire temporary rehearsal metadata access under its existing authorization. Keep broader Vendor acceptance open until the interactive evidence is recorded.

Local repair evidence: the added Vendor preflight ordering regression failed before the fix and passed afterward. Thirty focused window/recovery, Vendor fixture, relay and schema checks passed; two isolation-profile tests and both staging auth-contract checks passed. These checks are offline evidence and do not substitute for another independently approved hosted acceptance run. No invitation replacement, new rehearsal, schema application or production deployment is performed by this source-only change.
