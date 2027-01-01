# Release 747 combined customer activation
**Scope: offline evidence only.** Exact sealed commit `d1cfc3dcc9b359cd89998620e508e38c61536dd0`, manifest source `9bf87cbb89d86669ea7d3f636708022096cbba26`. Neither candidate nor production source is changed.

## Repeatable qualification
The dedicated job in existing Billing staging isolation qualification checks out the immutable candidate separately and runs the acceptance harness through its actual Worker request handler using fresh local workerd D1 and existing schema plus the registration consent migration. The local synthetic configuration supplies fake bank details; only loopback network access is permitted by the harness; no payment provider or AI credentials are supplied. The test deliberately enables the evidence feature only in its ephemeral configuration to exercise subscription guards with an empty request; no upload is created. Local fixture timestamps simulate expiry without modifying any real clock.

| Scenario | Required evidence |
|---|---|
| Signup and legal acceptance | Rejected without acceptance; one user per email; consent recorded; 14-day trial |
| Trial and expiry | Current trial admits entitled request; expired trial rejects it; retained records readable |
| Manual payment | P349 Protect order, duplicate-safe checkout; proof submission alone does not activate |
| Independent verification | Unrelated tenant and unauthorised customer rejected; all three bank matching attestations required |
| Paid access & renewal | Verified synthetic transfer activates access once; expiry blocks paid actions; renewal restores access |
| Isolation and cleanup | Other tenant not activated, existing data retained, all sessions revoked, ephemeral DB disposed |

Local test passed on 1 January 2027 (Node 22.23.2; one combined runtime scenario). No actual bank payment was performed.

## Hosted acceptance remains outstanding
Existing billing staging is read-only by design and deliberately prohibits registration and payment mutations. Read-only inspection found the registration consent table absent. Do not relax its public endpoint, use production customer records, or declare hosted billing acceptance based on local proof.

A future **single** protected hosted run requires separate owner authorization, thusico independent review, verified isolated database identity, exact migration compatibility (including legal acceptance and idempotency), recovery and cleanup plan, and an existing private Access-protected machine-only Worker route with a narrowly bound synthetic fixture. No new infrastructure, broad account-level write credentials, real payment, provider calls, public write route or production changes. Verify synthetic records only, exact rollback, zero fixture residuals and unchanged unrelated data before recording hosted acceptance. If these preconditions cannot be proved, stop. Keep the Release 747 billing-and-paid-activation gate open until qualifying hosted evidence and independent review exist.
