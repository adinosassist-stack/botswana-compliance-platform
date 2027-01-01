# Scoped release preparation: reusable receipt (no deploy)

## Why this exists

The live reviewed releases are isolated candidate lineages; repository main can
contain unrelated unqualified features and an older production manifest. Do not
switch on the generic current-main deploy workflow merely to make releases easier.

On December 31 Release 746 passed its candidate review and CI; its seal failed
the separate full development-dependency audit, requiring a same-release
patch and reseal. We repeatedly hand-copy source/tree/manifest hashes, exact CI
run IDs and rollback artifact metadata into release-specific gates. This tool
reduces that work without altering any protected authority.

## Recommended operating flow

1. **Prepare once:** choose the retained, independently verified live candidate
   and next isolated candidate. Generate the receipt and run full and production
   dependency audits before review or BF-07. Freeze the candidate; review its
   exact changes and scope.
2. **Qualify and seal once:** keep genuine independent review, all required
   exact-head CI, current-main/reviewed-scope checks, retained rollback artifact
   bytes/provenance and fresh BF-07 audits. Use the receipt as reviewed input
   rather than copying independently derived pins.
3. **Promote once:** use the existing protected preflight and production
   workflow. Owner explicitly authorizes the exact sealed release, independent
   production environment approval remains necessary, then verify actual
   live identity, readiness and smoke checks. Any drift or failed gate stops.

The preparation helper is deliberately not deployable authority. It neither
merges, dispatches, edits the checkout, applies schema nor accesses Cloudflare.

## Run from a Git checkout

Use the full SHAs of the actual last live sealed candidate and the next isolated
candidate. Do **not** derive the live baseline from the main manifest.

```sh
python3 scripts/prepare-scoped-release.py \
  --baseline "$RETAINED_LIVE_CANDIDATE" \
  --candidate "$NEXT_SCOPED_CANDIDATE" \
  --qualification-pr "$QUALIFICATION_PR" \
  --rollback-artifact "$RETAINED_SEAL_ARTIFACT_ID" \
  --audit > release-preparation.json
```

This is a read-only tool. The optional GitHub metadata arguments use authenticated
`gh api --method GET` against the existing Thebe repository; no approval or
write is performed. The optional registry audit uses the candidate's exact
package/lock bytes in a disposable directory, the candidate's pinned npm version,
the public npm registry, no inherited token/config environment, and no install
or scripts. A vulnerability, unavailable registry, malformed report, version
mismatch or changed audit input prevents a passing audit result. The scan
must still be repeated inside the final protected BF-07 stage because advisories
can change after preparation.

Optionally supply `--scope reviewed-paths.json`: the reviewed list of
`{"status":"M","path":"..."}` / A / D objects must match the candidate diff
exactly. A list alone is **not** proof of approval or of safe scope.

The receipt derives candidate sequence/source/tree, changed paths and dependency/
configuration hashes directly from Git objects. It collects exact-head successful
first-attempt GitHub run IDs and the observed current thusico review, plus retained
artifact metadata. A truncated CI list, stale review, rerun, expired artifact or
absent metadata cannot substitute for the existing required-gates check.
Artifact metadata is not verification of archive bytes or source provenance.

## Transition boundary

This source-only first step leaves all existing seal/deploy workflows and
production configuration unchanged. Continue using the currently reviewed
release-specific gates for 746. A later independently reviewed change can
consume a versioned, immutable receipt in one reusable protected scoped-release
workflow instead of generating a new seal job, pin script and promotion verifier
for every release. That workflow must implement the same existing release
governance, retained rollback and exact verified evidence checks and reject
unapproved scope, stale source/digests, changed configuration, failed audits,
missing jobs and any missing independent or owner approval. Never feed arbitrary
receipt JSON into a workflow with production secrets. Test the new path against
the existing gates in a no-deploy comparison before using it for production.
No changes to approval policy, protected environments or release authority are
made by this helper.

## One-command preparation for an already sealed release

Release 747 is the first fixed, independently reviewed profile. Its integrated
source history contains merges, so the ordinary linear receipt correctly
refuses it. The sealed profile accepts **only** the exact 747 candidate and
retained 746 rollback, and runs the existing independently reviewed
`verify-release-747-promotion.py` checks against the original archive bytes
and prepared-store receipt before allowing that specific historical lineage.
The ordinary receipt still refuses arbitrary merge lineages.

When authenticated GitHub CLI and the candidate's pinned npm are available:

```sh
python3 scripts/prepare-scoped-release.py --sealed-profile 747 \
  --download-artifacts --github --audit --verify-live > release-preparation.json
```

No manually copied commit IDs, artifact IDs, review PR numbers, or source hashes
are required. The three downloads are fixed authenticated GitHub GETs; the
temporary directory is removed. For a disconnected checkout with the authorized
archives already downloaded, name the files `18363859014.zip` (747 seal),
`18319972936.zip` (746 rollback), and `18357149441.zip` (prepared-store
receipt), then use:

```sh
python3 scripts/prepare-scoped-release.py --sealed-profile 747 \
  --artifacts-dir /path/to/authorized-archives --verify-live > release-preparation.json
```

The operator summary separates verified archive/source bytes, historical seal
audit, prepared-but-disabled features, current public baseline, fresh optional
audit and observed review/CI evidence. Missing artifacts, drift, unqualified
merge history or failed live identity stop preparation. On Release 747, a
verified historical seal is not evidence that the unresolved private staging
cleanup, live provider qualification, Android/customer acceptance, subscription
activation or privacy disclosures passed. Those gates still require their
separate evidence and genuine review.

**HOLD** remains explicit: the packet does not authorize or dispatch any
deployment, change a protected workflow, or reopen an approved release. Use it
as input to the existing protected qualification and promotion process;
authorization, independent environment approval, exact source and rollback
preflight, and post-deployment acceptance remain authoritative.
