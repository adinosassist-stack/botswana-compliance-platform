# Quotation-only release proposal

This is a design for governance review. It confers no production authority.

- Live baseline: Release 727 source `c266646e037b1bcc2125a32fab039901bdc6d8fd`.
- Qualified backport: `4ba444668b03296dfdb712e3eb0b7ebcc4f8c974` ([PR #3211](https://github.com/adinosassist-stack/botswana-compliance-platform/pull/3211)).
- Allowed source paths: `public/js/quotation-commercial-workspace.mjs`, `public/js/quotation-customizable-page.mjs`, and `tests/quotation-commercial-browser.test.mjs`. The test must stay out of production payloads.

## Proposed workflow

1. Keep the existing main-only production workflow unmodified. Define any future scoped workflow on protected main, with a fixed owner initiator, explicit immutable candidate and baseline inputs, and the existing independently reviewed production environment.
2. Before exposing production credentials, verify the candidate tree, approved ancestry, exact diff allowlist, signer identity and CI for the exact candidate tree. Build and seal the artifact against that tree and scope with BF-07. Verify Recovery CI and artifact provenance before promotion.
3. Require separate owner authorization of the exact artifact and independent `thusico` approval on the protected job. Use the same governed Cloudflare deployment mechanism, identity, and rollback controls. Pin and recheck live source, active Worker version and runtime configuration immediately before mutation. Abort on drift, missing evidence, or additional file changes. Preserve bindings and data.
4. Verify deployed version and artifact provenance, then use the existing synthetic quote to verify Send fallback and both printed pages. Roll back through the approved production mechanism if postflight fails. Physical Android remains a device check. Direct PDF renderer failure is outside the scope of this backport.

## Review decision

Confirm whether the existing production environment and release authority model can support this narrow path without weakening protection. Any policy, workflow or production change requires its own exact-scope review. Until then, the candidate remains qualified source only.

Tracking: [#2735](https://github.com/adinosassist-stack/botswana-compliance-platform/issues/2735#issuecomment-7690182727).
