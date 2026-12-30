"""Verify the reviewed Naledi identity archive against the live Release 742 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "66ec7bff4f97ab01922a8f734431c74e544dcc66"
BASELINE_SOURCE = "6403b2fe1c011ba4a01585fcf8ffba455c160514"
CANDIDATE = "ceb95c4d410a45cae1fe4bbc8955358f996f2260"
SOURCE = "08c3c9587bcfc2dee5fff9606aac3bc1c3f41038"
TREE = "69e6edf88699729b5194e6c0e67d85da3c29b5cc"
BASELINE_OUTER = "32909f716fcd8763d652d6b356b64f7326031d1fbdb7ac1c51b5c0a5a90d7df1"
BASELINE_INNER = "c11de7f0a95c29996284a62df3f89bd75f63d77a9d2a1863a504321b32565be6"
CANDIDATE_OUTER = "7aef4871f155dc41f2a8313c8123496b12299a859915d0dc6bb8023d94d5982e"
CANDIDATE_INNER = "4e4e810fdcd3053c5c47c59d262d1a4b151b8bdc670414539c5c8f049e52d376"
BASELINE_TREE = "63453dcddcab034846ed168e71194a2cb435ff53"
APPROVED_SCOPE = set(['.github/workflows/batch-a-customer-launch-acceptance.yml', 'cloudflare/src/worker.js', 'public/js/owner-command-centre.js', 'release/production.json', 'tests/ai-advisor-business-guidance.test.mjs', 'tests/manager-invitations-pages.test.mjs', 'tests/v116-thebe-super-agent-ask-anything.mjs'])
ADDED_TESTS = set()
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
        evidence = json.loads(outer.read("_temp/naledi-identity-743-evidence.json"))
        full_audit = outer.read("_temp/naledi-identity-743-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "naledi-identity-743-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["scope"] == "naledi-identity-only"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", TREE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "494c81438ce15e015eef394d9b7e970791b95414",
        "GITHUB_RUN_ID": "52830590397",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52771424212 and evidence["baselineSealArtifact"] == 18249728455
            and evidence["qualificationRun"] == 52830590397
            and evidence["reviewPullRequests"] == [3426, 3427, 3428, 3429, 3430],
            "Rollback, qualification or review identity mismatch")
    require(evidence["qualifiedCandidate"] == 'ceb95c4d410a45cae1fe4bbc8955358f996f2260'
            and evidence["sourceQualificationRun"] == 52822263761
            and evidence["candidateQualificationRuns"] == [52822263646, 52822263683, 52822263741, 52822263761, 52822263770, 52822263772, 52822263804, 52822263813, 52822263862, 52822263903, 52822263917, 52822264013, 52822264058, 52822264089, 52822264131]
            and evidence["previousCandidate"] == '0f740596bed7082f34d74b41691b735a486a467f'
            and evidence["previousCandidateQualificationRuns"] == [52808052669, 52808052678, 52808052691, 52808052721, 52808052726, 52808052743, 52808052755, 52808052779, 52808052784, 52808052806, 52808052808, 52808052822, 52808052835, 52808052842, 52808052918, 52808052956, 52808052977, 52808053017, 52808053025, 52808053029, 52808053045, 52808053204, 52808053217]
            and evidence["previousSealAttempt"] == 52821300476
            and evidence["failedDiagnosticRun"] == 52821745482
            and evidence["hostedVisualAcceptance"] == "not_run", "UI qualification receipt mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["exactArchiveVerified"] is True
            and proof["source"] == {"repository": evidence["workflow"]["GITHUB_REPOSITORY"],
                                    "commit": evidence["workflow"]["GITHUB_SHA"], "ref": "refs/heads/main",
                                    "runId": "52830590397", "runAttempt": "1"}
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
        "schema": 1, "release": "production", "sequence": 743, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 743 archive verified against Release 742: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 743 archive preflight failed: {error}\n")
