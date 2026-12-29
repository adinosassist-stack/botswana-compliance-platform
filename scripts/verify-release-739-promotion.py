"""Verify the reviewed continuity archive against the live Release 738 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "912b7536fccd1d9948fb4e7c95d0453c2dab44e3"
BASELINE_SOURCE = "dedb768d9f38716d4ea6fc0177d6c1d032519509"
CANDIDATE = "b7a5f07e4fe8d543fdec3f7a9d0a0b10e34ad7d1"
SOURCE = "d4afc02d3030482d5badbf2bedf21c66fd84a8d1"
TREE = "95ff59c588668114d6318409a95c5aaebd56962a"
BASELINE_OUTER = "1ea14e0bb9f285fe8e5b07c76f0395337472936b3d1df4c96e9a8a014af725b9"
BASELINE_INNER = "5035179fb8550efdb59426a9a2f5bd6762aa167bad4683b9ca03b13c7e886ddd"
CANDIDATE_OUTER = "5d61174050c025bb0277e32f14f06448e5b371702dcafcfd39898bdef1e7f208"
CANDIDATE_INNER = "2d8651e1e030574a5b0c1aac42f28638a29deb807013311b9513d6a62c74d022"
GENERATED = {"audit-report.json", "bf07-evidence.json", "bf07-provenance.json"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def git(*args):
    return subprocess.check_output(["git", *args])


def read_archive(outer, expected_digest):
    names = [name for name in outer.namelist() if name.endswith("_RELEASE_SEALED.zip")]
    require(len(names) == 1, "Expected one sealed archive")
    name = names[0]
    raw = outer.read(name)
    sidecar = outer.read(name + ".sha256")
    require(digest(raw) == expected_digest, "Sealed archive digest mismatch")
    require(sidecar.decode().split() == [expected_digest, PurePosixPath(name).name],
            "Sealed archive sidecar mismatch")
    files = {}
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for entry in archive.infolist():
            path = PurePosixPath(entry.filename)
            require(not path.is_absolute() and ".." not in path.parts
                    and not stat.S_ISLNK(entry.external_attr >> 16),
                    f"Unsafe sealed archive entry: {entry.filename}")
            if not entry.is_dir():
                require(entry.filename not in files, f"Duplicate sealed entry: {entry.filename}")
                files[entry.filename] = archive.read(entry)
    return files, name, sidecar


def verify(rollback, candidate):
    require(digest(rollback.read_bytes()) == BASELINE_OUTER, "Rollback artifact digest mismatch")
    require(digest(candidate.read_bytes()) == CANDIDATE_OUTER, "Candidate artifact digest mismatch")
    with zipfile.ZipFile(rollback) as outer:
        old, _, _ = read_archive(outer, BASELINE_INNER)
    with zipfile.ZipFile(candidate) as outer:
        new, archive, sidecar = read_archive(outer, CANDIDATE_INNER)
        evidence = json.loads(outer.read("_temp/continuity-739-evidence.json"))
        full_audit = outer.read("_temp/continuity-739-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "continuity-739-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["originalContinuitySource"] == "8ceb23dbf11eb0b99781818c6803cf7da5b8e373"
            and evidence["reviewedSourceHead"] == "1aa406f57dc0ed9a1b0060a165c43eface3b3323"
            and evidence["scope"] == "pricing-review-continuity-only"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", CANDIDATE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "c53ba2dc1460341d2425fc4d284d83fb7402a689",
        "GITHUB_RUN_ID": "52510009379",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52016956099 and evidence["baselineSealArtifact"] == 17939227280
            and evidence["qualificationRun"] == 52510009379 and evidence["sourceQualificationRun"] == 52499907707
            and evidence["reviewPullRequests"] == [3394, 3396, 3397, 3398, 3399, 3400, 3401, 3402],
            "Rollback, qualification or review identity mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["sealedArchiveSha256"] == CANDIDATE_INNER
            and proof["sealedSidecarSha256"] == digest(sidecar), "BF-07 provenance mismatch")
    for raw in (new["audit-report.json"], full_audit):
        audit = json.loads(raw)
        require(audit["auditReportVersion"] == 2 and audit["vulnerabilities"] == {}
                and audit["metadata"]["vulnerabilities"]["total"] == 0, "Unexpected audit findings")

    source = set(git("diff", "--name-only", BASELINE, CANDIDATE).decode().splitlines())
    require(source == {"cloudflare/src/general-ai-shared-budget.js", "docs/general-ai-shared-budget-activation.md", "package.json", "release/production.json", "tests/general-ai-shared-budget.test.mjs"} and evidence["approvedSourceScope"] == sorted(source)
            and not any("migrations" in name.split("/") for name in source), "Reviewed source scope mismatch")
    require(old.keys() == new.keys(), "Unexpected archive file additions or removals")
    changed = {name for name in old.keys() | new.keys() if old.get(name) != new.get(name)}
    require(source <= changed <= source | GENERATED, "Archive contains unreviewed changes")
    require(evidence["files"] == [{"path": name, "sha256": digest(new[name])} for name in sorted(source)],
            "Sealed source digests mismatch")
    for name in source:
        require(new[name] == git("show", f"{CANDIDATE}:{name}"), f"Sealed source differs from Git: {name}")
    for name in ("package-lock.json", "sbom.cdx.json", "cloudflare/wrangler.toml"):
        require(new[name] == git("show", f"{CANDIDATE}:{name}"), f"Deployment input differs from Git: {name}")
    require(json.loads(new["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 739, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 739 archive verified against Release 738: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 739 archive preflight failed: {error}\n")
