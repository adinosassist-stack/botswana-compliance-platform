# Interactive Access qualification against the inert probe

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
