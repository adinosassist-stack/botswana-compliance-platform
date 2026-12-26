"""Verify the reviewed workspace archive against the live Release 736 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "3fb56b14079e768c8fddbf67a73614b1e30e3570"
BASELINE_SOURCE = "9dd825f8daa7d47d3c3d7da7f77e0a12109ba46f"
CANDIDATE = "184524de602c3d630dda8784d0775ab457d10783"
SOURCE = "992dfaa5ea9db9bda830117f621a021dc2a16912"
TREE = "f625833102ede0f9210dc55f96f5ae1225d2502e"
BASELINE_OUTER = "055d730df6bb940e264a314b69c75e9152fe0e0cb2206744f28fc863cc6ca5da"
BASELINE_INNER = "8f118f6b4aa9840de5425ecc53abe4c0c1c45f700cc77bd29497bd1a8a502bb9"
CANDIDATE_OUTER = "5cd4657aac6e663824edb67a48fa46849f064096048773e961138d67119a422a"
CANDIDATE_INNER = "e2bb120fd875f7b6d0017285442ee483f0148b36897031664c0f51ca4dd5dcef"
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
        evidence = json.loads(outer.read("_temp/workspace-737-evidence.json"))
        full_audit = outer.read("_temp/workspace-737-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "workspace-737-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE,
            "Workspace release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", CANDIDATE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "476f4f58b23215af8e85fed1ae4f6beab6cf10a4",
        "GITHUB_RUN_ID": "52011610257",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52001373973 and evidence["baselineSealArtifact"] == 17932422593
            and evidence["qualificationRun"] == 52011610257 and evidence["sourceQualificationRun"] == 52007637210
            and evidence["reviewPullRequests"] == [3348, 3349],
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
    require(len(source) == 15 and evidence["approvedSourceScope"] == sorted(source)
            and not any("migrations" in name.split("/") for name in source), "Reviewed source scope mismatch")
    require(not (old.keys() - new.keys())
            and new.keys() - old.keys() == {"tests/workspace-reference-alignment-browser.mjs"},
            "Unexpected archive file additions or removals")
    changed = {name for name in old.keys() | new.keys() if old.get(name) != new.get(name)}
    require(source <= changed <= source | GENERATED, "Archive contains unreviewed changes")
    require(evidence["files"] == [{"path": name, "sha256": digest(new[name])} for name in sorted(source)],
            "Sealed source digests mismatch")
    for name in source:
        require(new[name] == git("show", f"{CANDIDATE}:{name}"), f"Sealed source differs from Git: {name}")
    for name in ("package-lock.json", "sbom.cdx.json", "cloudflare/wrangler.toml"):
        require(new[name] == git("show", f"{CANDIDATE}:{name}"), f"Deployment input differs from Git: {name}")
    require(json.loads(new["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 737, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 737 archive verified against Release 736: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 737 archive preflight failed: {error}\n")
