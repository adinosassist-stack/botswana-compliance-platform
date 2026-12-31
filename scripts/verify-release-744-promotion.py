"""Verify the reviewed Naledi workspace archive against the live Release 743 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "ceb95c4d410a45cae1fe4bbc8955358f996f2260"
BASELINE_SOURCE = "08c3c9587bcfc2dee5fff9606aac3bc1c3f41038"
CANDIDATE = "96048974ab520e1d6de9cc4c9d5c64720918aee8"
SOURCE = "117322c3beba5ee1956f14ecbd178a01670589ed"
TREE = "286f6ebecccf99b53c0648372d627eee7a31a2ff"
BASELINE_OUTER = "7aef4871f155dc41f2a8313c8123496b12299a859915d0dc6bb8023d94d5982e"
BASELINE_INNER = "4e4e810fdcd3053c5c47c59d262d1a4b151b8bdc670414539c5c8f049e52d376"
CANDIDATE_OUTER = "46e58cc2cdc2510ff9e10144570f3d88759f5c6d52c976f3ae74a4d6079fcd34"
CANDIDATE_INNER = "2b27fa987d50aee6365bd5a318543b35dfbd719b9363c6c978cfb5068da7f9a2"
BASELINE_TREE = "69e6edf88699729b5194e6c0e67d85da3c29b5cc"
APPROVED_SCOPE = set(['.github/workflows/quotation-commercial-batch.yml', '.github/workflows/v319-owner-ask-render.yml', 'package-lock.json', 'package.json', 'public/index.html', 'public/js/owner-ask-thebe-render-v321.js', 'public/js/owner-ask-thebe-stable-v320.js', 'public/js/owner-focus-strip-v296.js', 'public/js/workspace-readiness-v305.js', 'release/production.json', 'sbom.cdx.json', 'scripts/dependency-policy.mjs', 'tests/dependency-policy-guard.test.mjs', 'tests/owner-naledi-render-behavior.test.mjs', 'tests/quotation-commercial-browser.test.mjs', 'tests/v116-owner-retention-loop-adversarial.mjs', 'tests/v319-owner-ask-render-decoupling.mjs'])
ADDED_TESTS = {'tests/owner-naledi-render-behavior.test.mjs', 'tests/dependency-policy-guard.test.mjs'}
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
        evidence = json.loads(outer.read("_temp/naledi-workspace-744-evidence.json"))
        full_audit = outer.read("_temp/naledi-workspace-744-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "naledi-workspace-744-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["scope"] == "naledi-workspace-labels-only"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", TREE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "838538d0536188790dd0dcd907d0aae18b2466d4",
        "GITHUB_RUN_ID": "52866971949",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52830590397 and evidence["baselineSealArtifact"] == 18274575719
            and evidence["qualificationRun"] == 52866971949
            and evidence["reviewPullRequests"] == [3432, 3434, 3435, 3436, 3437, 3438, 3439],
            "Rollback, qualification or review identity mismatch")
    require(evidence['qualifiedCandidate'] == '96048974ab520e1d6de9cc4c9d5c64720918aee8'
            and evidence['sourceQualificationRun'] == 52861883257
            and evidence['candidateQualificationRuns'] == [52861883257, 52861883266, 52861883270, 52861883280, 52861883287, 52861883289, 52861883290, 52861883303, 52861883334, 52861883348, 52861883377, 52861883397, 52861883409]
            and evidence['reviewedMainQualificationRuns'] == [52854458977, 52854458983, 52854458988, 52854459004, 52854459021, 52854459039, 52854459059, 52854459064, 52854459065, 52854459069, 52854459080, 52854459111, 52854459154, 52854459167, 52854459170, 52854459174, 52854459189, 52854459190, 52854459273, 52854459719]
            and evidence['previousCandidate'] == 'e32f0b4ff32dd39e4e6820224b8200dc40c36666'
            and evidence['previousCandidateQualificationRuns'] == [52855725915, 52855725941, 52855725943, 52855725950, 52855725951, 52855725959, 52855725968, 52855725972, 52855725982, 52855725986, 52855726002, 52855726014, 52855726024, 52855726033, 52855726041, 52855726052, 52855726096, 52855726130]
            and evidence['previousSealAttempt'] == 52864083009
            and evidence['freshLockSealAttempt'] == 52858086394
            and evidence['dependencyDiagnosticRun'] == 52860236883
            and evidence['dependencyDiagnosticArtifact'] == 18285932024
            and evidence['dependencyDiagnosticSha256'] == '6452f750dabae6bc91ad2726921e0208345aaf7e1070f10b3d84c429da751161'
            and evidence['hostedVisualAcceptance'] == 'not_run', "Candidate qualification receipt mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["exactArchiveVerified"] is True
            and proof["source"] == {"repository": evidence["workflow"]["GITHUB_REPOSITORY"],
                                    "commit": evidence["workflow"]["GITHUB_SHA"], "ref": "refs/heads/main",
                                    "runId": "52866971949", "runAttempt": "1"}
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
        "schema": 1, "release": "production", "sequence": 744, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 744 archive verified against Release 743: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 744 archive preflight failed: {error}\n")
