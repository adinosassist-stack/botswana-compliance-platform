# AI Dock renderer candidate — supply-chain evidence

**Status:** isolated review-only dependency graph. This does NOT approve or install renderer dependencies in the production runtime, nor activate customer exports.

At GitHub Actions run `40554964093`, the workflow `AI export artifact signature qualification` generated and archived an isolated npm package manifest and lockfile in artifact **ai-export-renderer-supply-chain-candidate** (artifact ID `12755588585`). Evidence collected 27 October 2026:

- Exact direct versions: `docx@9.5.1`, `pdf-lib@1.17.1`, `pptxgenjs@3.12.0`.
- Evaluated transitive override: `image-size -> npm:image-size-next@2.1.0`. This is a **third-party fork**, not an upstream patch. License, maintainer identity, security and API-compatibility assessment still require independent sign-off.
- Candidate `npm audit --omit=dev --audit-level=high` reported zero vulnerabilities **at the time of that isolated scan**; a clean audit is not a supply-chain guarantee.
- Artifact `package.json` SHA-256: `27ea20860e200e1f1d8f7b7046bb43213da89f95545be1bf639cd7d724243eba`.
- Artifact `package-lock.json` SHA-256: `ab1c27fb7dc9db4b25abe991b2d2e02826e5fe0f05cb5930b56b59e36d520504`.
- The candidate lockfile contained 32 package entries; the transitive overridden package appeared under `node_modules/image-size` with package name `image-size-next`, version 2.1.0.

The hashes above were verified against the downloaded GitHub Actions artifact, then recorded in the checksum file. They are historical evidence only.

## Current candidate — 27 December 2026

Run [52161284745](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/52161284745) failed closed because the regenerated lock differed from the historical hash. The original artifact is no longer available (GitHub returned 404), so the exact historical graph could not be compared. Artifact `17996164870` from the failed run contains the new manifest and lock. The manifest hash is unchanged; the new lock hash is `0119279029cabd68a9ab71c5e64d3491d8660653c9702ecd22751cb78a3a06f3`.

The candidate files are retained byte-for-byte under `tests/fixtures/ai-export-renderer-review/` for fresh independent review. The lock has 32 entries including the root, all non-root entries resolve to the npm registry and have integrity values, and the exact direct pins and existing image-size alias are unchanged. These structural checks do not establish absence of vulnerabilities or provenance of the fork.

The qualification workflow copies the pinned manifest and lock into the isolated candidate and checks both SHA-256 values before `npm ci --ignore-scripts`. It does not regenerate the graph. The strict audit, actual PDF/DOCX/PPTX file generation and text-only PPTX decoder checks remain mandatory. No production dependency or export activation is approved by this candidate. Fresh independent review of the new graph is required.

## Outstanding gates

1. Reviewer `thusico` independently evaluates the current PR, this artifact and third-party fork provenance. Do not approve an alias on the basis of an audit score alone.
2. Make an explicit production dependency architecture decision. The root `package.json` and `package-lock.json` are **untouched**, and the live Cloudflare Worker must not gain unlocked imports.
3. Only after approval, promote a real production locked dependency graph via a separate reviewed code change, with SBOM/licence/vulnerability review and staging renderer isolation evidence.
4. Complete dedicated private D1/R2 staging, ownership, file download and revocation E2E checks in [export launch gate #1868](https://github.com/adinosassist-stack/botswana-compliance-platform/issues/1868). Keep exports OFF until separately authorized.

[GitHub Actions run](https://github.com/adinosassist-stack/botswana-compliance-platform/actions/runs/40554964093).
