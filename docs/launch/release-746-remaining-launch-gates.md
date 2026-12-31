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
