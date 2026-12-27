# Naledi private staging deployment — operator guide

This is the short, safe path for qualifying General AI, Research and Voice on the existing private staging environment. It is **not** a production deployment and does not permanently switch on customer-facing features.

## One workflow

Open **Actions → Dock protected inert staging bootstrap → Run workflow**:

https://github.com/adinosassist-stack/botswana-compliance-platform/actions/workflows/dock-protected-staging-bootstrap.yml

Select branch `main`. Copy the current exact `main` commit SHA from the repository page into **Expected main SHA**. Do not use a remembered or stale SHA.

For the bounded combined private voice + assistant rehearsal, use:

| Input | Value |
|---|---|
| Mode | `deploy-private-dock` |
| Authorization | `DEPLOY_DOCK_PRIVATE_STAGING` |
| Chat only | `false` |
| Enable private voice | `true` |
| Release 735 voice | `false` |
| Document tester slot | `none` |
| Rollback workspace version | Exact currently active workspace Worker version UUID |
| Rollback backend version | Exact currently active private backend Worker version UUID |

Leave all optional inputs not listed above empty/default. Do not guess rollback version IDs. The protected preflight must confirm both pins and all required staging credentials. If it fails, stop and resolve the reported blocker; do not bypass it.

## Approval and execution

1. Start the workflow on `main` with the exact current SHA.
2. GitHub pauses at the `general-ai-private-staging` environment protection gate. The configured independent reviewer, `thusico`, must approve. No self-approval or bypass.
3. After approval, the workflow rechecks the exact main SHA, private Access configuration, active Worker versions, isolated D1 identity, and rollback readiness.
4. It opens a bounded synthetic voice window, validates the private workspace/backend deployment, and automatically restores the exact prior Worker versions at the end or on failure.
5. Review the workflow summary and logs for explicit success, rollback verification, fixture cleanup and no external messages.

## What this path does — and does not do

- Uses the existing private staging Workers and protected environment.
- Exercises the OpenAI-backed assistant path and the time-bounded voice path.
- Keeps ingress private behind Cloudflare Access and uses synthetic staging fixtures.
- Has automatic rollback; it is a rehearsal, not a permanent activation.
- Does not deploy production, change the production manifest, apply a schema, enable customer-facing flags, send WhatsApp/email, or authorize external actions.
- Does not by itself prove live research citations, document export/revision, or physical Android acceptance. Those remain separate acceptance gates.

## Production

Production is a separate release decision. Do not copy staging settings to production. A production release still requires its own manifest/release candidate, BF-07 qualification, independent review, rollback verification and explicit owner deployment approval.

## Troubleshooting

- **Missing rollback pin:** retrieve the exact currently active version UUID for each Worker from Cloudflare deployments. Do not use a previous run's value without checking it is still active.
- **Environment approval pending:** wait for `thusico`; do not change environment protections.
- **Main SHA moved:** restart only after copying the new exact main SHA and re-running preflight.
- **Credential or Access validation failed:** stop and repair the protected staging secret/variable through the approved process. Never paste credentials into workflow inputs or logs.
- **Automatic rollback or cleanup failed:** treat staging as unhealthy and resolve recovery before another run.

Last reviewed against `.github/workflows/dock-protected-staging-bootstrap.yml` and `scripts/execute-dock-staging-research.mjs`.
