# Paid-launch public copy candidate and consent rollout

**REVIEW CANDIDATE — NOT LEGALLY APPROVED, NOT FOR PUBLICATION.**
Prepared 29 November 2026 against main `1aa7f8d18f4c6662753c934825c79852273c0de7`. Owner business decisions: merged #2946. Release 686 remains the live runtime.

## Exact proposed customer-facing edits

These are replacement/addition blocks for review, not public pages. Unchanged public clauses require whole-document legal review as well; approval of these blocks does not endorse all existing liability, unilateral-change or continued-use language.

### Terms: retain approved operator sentence

Thebe Desk is operated by Mothusi Banabotlhe, trading as Thebe Desk, a business name registered in Botswana on 20 November 2026.

This sentence is already approved and published. No new corporate identity, registration identifier or private address is proposed.

### Terms: trial, plans and payment

Eligible new workspaces may receive a 14-day trial without providing a payment card. Paid plans, prices in Pula and applicable limits are displayed on the pricing page.

Payment at the current Botswana launch stage is by manual bank transfer. Sending a receipt or payment reference does not itself prove settlement or activate paid access. An authorised platform billing review must match settled funds to the correct customer and record a valid payment allocation before paid activation. Contact billing support if a payment or plan allocation appears incorrect.

No pricing, trial length or payment workflow change is proposed by this text.

### Terms: cancellation, renewal and deletion

You may request cancellation through WhatsApp +267 74 583 606. Ordinary cancellation keeps access available until the end of the current paid period. A security, abuse, legal or other suspension may require separate handling under the applicable terms and law.

Renewal at the current launch stage uses manual payment and confirmed activation. Cancellation and account deletion are separate requests. You may request help with available data-export and deletion options. A legal hold or other lawful retention requirement may delay deletion.

Owner-approved principle: ordinary cancellation keeps paid-period access. Final legal review must assess suspension exceptions and actual operational handling; no new refund exclusion is implied.

### Terms: refund requests

For a refund request, contact WhatsApp +267 74 583 606. Each request receives individual review against the payment and service circumstances. We communicate the outcome and any available remedy. Nothing in this policy limits applicable rights or remedies that cannot lawfully be excluded.

Owner-approved principle: individual review preserving applicable rights. This candidate deliberately does not promise a processing deadline, define a blanket no-refund rule, grant automatic eligibility or predetermine unused-period refunds. Finalise the handling procedure, accountable role, method and any applicable mandatory timelines before publication.

### Terms and Privacy: public contact

For billing or privacy questions, contact WhatsApp +267 74 583 606 and state the type of request. Do not send passwords, bank-access credentials or unnecessary identity documents. We may need proportionate account verification through an appropriate private process before disclosing account information or making account changes.

Owner confirmed this channel for billing/privacy escalation. Independent reachability and handling are not established by the confirmation alone. Do not publish deployment-account emails as customer contacts.

### Privacy, Subprocessors and AI Data Use: factual provider candidate

Thebe Desk uses Cloudflare to operate application infrastructure, its workspace database and private file storage. Enabled general AI chat and web-research requests use OpenAI processing. Content submitted to these features may be sent to the provider to produce a response or perform research.

This technical wording is proposed for legal/privacy review, not an approved supplier contract statement. Verify feature payloads and current supplier agreements before publication. Do not claim a processing country, local-only storage, zero retention, no model training, certification, transfer safeguard or speech-provider identity from configuration alone. Keep existing sensitive-information guidance until those details are resolved. Retention/controller/processor/data-request descriptions and the DPA require final review; this block does not complete the entire Privacy Notice.

## Consent implementation finding

Source inspection found a gap in the previous documentation assumptions:

| Surface | Observed behaviour |
| --- | --- |
| `public/js/auth-portal.js` | Sends `legalAcceptance:{version:"2026-10-14",accepted:true}` after client checkbox checks |
| `public/js/register-direct.js`, `public/register-direct.html` | Send/display the same existing version |
| `cloudflare/src/worker.js`, POST /api/auth/register | Validates registration fields, rate limits and Turnstile, then creates tenant/user/membership/subscription in D1 batch; does not read legalAcceptance or persist its version in that batch |
| `server/server.js`, registerSchema / registration transaction | Schema does not include legalAcceptance; ACCOUNT_REGISTERED audit data omit acceptance/version |

Client checkbox behaviour does not establish server-enforced, durable legal acceptance. Do not state existing customers accepted future terms, backfill acceptance or silently reinterpret historical registration events. This finding is source evidence; no real production registration bypass was attempted.

## Required implementation contract before publication

1. Obtain approval of the complete linked Terms/Privacy/DPA/subprocessor/AI-use text and its effective version. No new date/version is selected here.
2. Define one authoritative accepted version shared by both registration entrypoints and both runtimes. Reject absent, false, malformed, stale or future acceptance before account creation; keep origin, rate limits, Turnstile and account-enumeration protections intact.
3. Retain minimal durable acceptance evidence: server-derived user/workspace, approved Terms and Privacy versions (and approved content identifiers), affirmative acceptance and server timestamp. Do not store passwords, unnecessary identifiers or treat a client timestamp as authority.
4. Make acceptance persistence atomic with each runtime's existing account-creation transaction/batch. A failed consent write must not leave a newly usable account. Replays/duplicate-email registration must neither duplicate accounts nor invent a new acceptance for an existing account. Preserve the generic duplicate/new-account response and timing boundary.
5. Review any new D1/Postgres schema and retention/audit design. Test them offline first; execute no production migration under this document's authority. Existing audit-sealing and canonical finance stores must not be weakened or repurposed casually.
6. Decide how existing accounts receive notice and, where required by the reviewed policy, affirm revised terms. Keep historical accepted versions immutable. Do not infer acceptance solely from existing login or a generic continued-use clause.
7. Add meaningful real-SQLite/Node-Postgres tests for atomic rollback, malformed/false/wrong-version requests, duplicate races, exact version evidence, tenant isolation and compatible existing-account login. Verify all registration callers/fixtures and any OAuth-created-account path before rollout.
8. Validate mobile/desktop legal links, unchecked checkbox behaviour, accessible error/retry states and consistency of displayed/sent/server-accepted versions. No contact messages, account creation or payment transactions are authorised for this documentation check.
9. Only after exact-head review/CI, independently reviewed schema readiness, BF-07 and separate deployment authorisation may approved notices, version metadata and enforcement ship together. Preserve the currently live version until that package is complete.

## Evidence and remaining decisions

- #2946 records the three confirmed business principles and the owner's reported successful subscription settlement/activation/persistent access. Reconcile existing private evidence in #1874; do not initiate another transaction merely for this packet.
- Final legal reviewer and exact approval record are not yet supplied. Technical `thusico` review is necessary source governance and is not represented as legal review.
- Accountable request handler, verified provider/privacy particulars, operational refund/cancellation procedure and the final effective version remain to be settled.
- Existing official CCA review reference, checked 29 November: https://cca.co.bw/consumer-rights-under-consumer-protection-act . This candidate preserves applicable rights; it does not derive a universal SaaS refund window from goods-specific examples.

**Scope:** documentation and review preparation only. No public HTML/JS, consent version, schema, account, payment, entitlement, provider setting or production deployment changes.
