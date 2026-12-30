"""Verify the reviewed launch recovery archive against the live Release 741 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "0523fae449de6914c5145930182483dc94c9a67f"
BASELINE_SOURCE = "5561fcbd2da8d409a65257b892ea79aebfdc36f0"
CANDIDATE = "66ec7bff4f97ab01922a8f734431c74e544dcc66"
SOURCE = "6403b2fe1c011ba4a01585fcf8ffba455c160514"
TREE = "63453dcddcab034846ed168e71194a2cb435ff53"
BASELINE_OUTER = "46df83786b99a0f3199b9440200565d1002f6022899b8b83b1f2a00ae64ffc3d"
BASELINE_INNER = "3aac6b4952479c9e745da92d74505586578d07fac4fb6dd3ac04569c8cc7d1dc"
CANDIDATE_OUTER = "32909f716fcd8763d652d6b356b64f7326031d1fbdb7ac1c51b5c0a5a90d7df1"
CANDIDATE_INNER = "c11de7f0a95c29996284a62df3f89bd75f63d77a9d2a1863a504321b32565be6"
BASELINE_TREE = "ea276203d36e72e266a63d51cbc3cedcd434b59f"
APPROVED_SCOPE = set(['.github/workflows/recovery-ci.yml', '.github/workflows/workspace-ui-batch.yml', 'public/assets/workspace-visual-consistency-v319.css', 'public/js/api-client.js', 'public/js/daily-report-money-v331.js', 'release/production.json', 'tests/api-client-deadline-classification.test.mjs', 'tests/daily-report-money-recovery.test.mjs', 'tests/workspace-scroll-containment-browser.mjs'])
ADDED_TESTS = {'tests/daily-report-money-recovery.test.mjs', 'tests/workspace-scroll-containment-browser.mjs'}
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
        evidence = json.loads(outer.read("_temp/launch-recovery-742-evidence.json"))
        full_audit = outer.read("_temp/launch-recovery-742-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "launch-recovery-742-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["scope"] == "launch-recovery-only"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", TREE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "3a94818da9b323b1d2b927f4ad71a32542425304",
        "GITHUB_RUN_ID": "52771424212",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52720804527 and evidence["baselineSealArtifact"] == 18228137697
            and evidence["qualificationRun"] == 52771424212
            and evidence["reviewPullRequests"] == [3422, 3423, 3424],
            "Rollback, qualification or review identity mismatch")
    require(evidence["uiQualificationSource"] == '66ec7bff4f97ab01922a8f734431c74e544dcc66'
            and evidence["sourceQualificationRun"] == 52767927789
            and evidence["candidateQualificationRuns"] == [52767927695, 52767927778, 52767927676, 52767927845, 52767927725, 52767927787, 52767927896, 52767927683, 52767927807, 52767927670, 52767927704, 52767927693, 52767927694, 52767927789]
            and evidence["hostedVisualAcceptance"] == "not_run", "UI qualification receipt mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["exactArchiveVerified"] is True
            and proof["source"] == {"repository": evidence["workflow"]["GITHUB_REPOSITORY"],
                                    "commit": evidence["workflow"]["GITHUB_SHA"], "ref": "refs/heads/main",
                                    "runId": "52771424212", "runAttempt": "1"}
            and proof["evidenceSha256"] == digest(new["bf07-evidence.json"])
            and proof["embeddedProvenanceSha256"] == digest(new["bf07-provenance.json"])
            and proof["sealedArchiveSha256"] == CANDIDATE_INNER
            and proof["sealedSidecarSha256"] == digest(sidecar), "BF-07 provenance mismatch")
    for raw in (new["audit-report.json"], full_audit):
        audit = json.loads(raw)
        require(audit["auditReportVersion"] == 2 and audit["vulnerabilities"] == {}
                and audit["metadata"]["vulnerabilities"]["total"] == 0, "Unexpected audit findings")

    source = set(git("diff", "--no-renames", "--name-only", BASELINE_TREE, TREE).decode().splitlines())
    require(source == APPROVED_SCOPE and evidence["approvedSourceScope"] == sorted(source)
            and not any("migrations" in name.split("/") for name in source), "Reviewed source scope mismatch")
    require(new.keys() - old.keys() == ADDED_TESTS and not old.keys() - new.keys(),
            "Unexpected archive file additions or removals")
    changed = {name for name in old.keys() | new.keys() if old.get(name) != new.get(name)}
    require(source <= changed <= source | GENERATED, "Archive contains unreviewed changes")
    require(evidence["files"] == [{"path": name, "sha256": digest(new[name])} for name in sorted(source)],
            "Sealed source digests mismatch")
    for name in source:
        require(new[name] == git("show", f"{TREE}:{name}"), f"Sealed source differs from Git: {name}")
    for name in ("package-lock.json", "sbom.cdx.json", "cloudflare/wrangler.toml"):
        require(new[name] == git("show", f"{TREE}:{name}"), f"Deployment input differs from Git: {name}")
    require(json.loads(new["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 742, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 742 archive verified against Release 741: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 742 archive preflight failed: {error}\n")
