# Property commercial integration
Source inspected: cloudflare/src/quotation-commercial-workflow.js on main. Proposed integration, not activated.
- Reuse quotation_commercial_documents and its existing owner-only handler. Do not relax role or feature flag boundaries.
- Convert calculated estimate lines to the canonical document format only after validating unit precision, rounding and total parity. Reject unrepresentable amounts; never silently round twice.
- Store tenant-scoped links to canonical document ID and exact issued revision. Issuance is not client acceptance.
- Resolve canonical document server-side; verify quote kind, issued status, tenant, revision and total before recording an independently authorized acceptance.
- Project creation must be atomic with acceptance consumption and uniquely keyed by tenant and accepted quote revision. Replays return the same project; conflicting payloads fail.
- Invoice conversion must use the existing canonical workflow and customer validation; no parallel invoice records or payment execution.
- Do not expose bank details in Property summaries or Naledi context.
- Test cross-tenant links, draft quotes, stale revision, total mismatch, duplicate conversion, concurrent acceptance, rollback and audit failure.
- No schema application or route activation in this documentation change.
