"""Verify the reviewed consolidated launch repair archive against the live Release 744 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "96048974ab520e1d6de9cc4c9d5c64720918aee8"
BASELINE_SOURCE = "117322c3beba5ee1956f14ecbd178a01670589ed"
CANDIDATE = "dd8d13309beb94b16e3e7acffd7d4444db93f036"
SOURCE = "5db629ec309fb3c1754e463a21c9238c4f6a02f5"
TREE = "3c662a27af9b51603ef7f30ad0d82180595e4b7f"
BASELINE_OUTER = "46e58cc2cdc2510ff9e10144570f3d88759f5c6d52c976f3ae74a4d6079fcd34"
BASELINE_INNER = "2b27fa987d50aee6365bd5a318543b35dfbd719b9363c6c978cfb5068da7f9a2"
CANDIDATE_OUTER = "4dc580d26fa779b692dc294a428ee16198cf0ccfa094d138f8df751bd6604eaa"
CANDIDATE_INNER = "ce502fc31130c5db7cc5a450702b1bd243bb1e2c7276a494bc3fedb558725fd2"
BASELINE_TREE = "286f6ebecccf99b53c0648372d627eee7a31a2ff"
APPROVED_SCOPE = set(['cloudflare/src/general-ai-model-provider.js', 'cloudflare/src/general-ai-route.js', 'public/js/employee-daily-reporting.mjs', 'public/js/owner-proactive-attention.mjs', 'public/js/quotation-commercial-workspace.mjs', 'public/js/quotation-customizable-page.mjs', 'release/production.json', 'tests/employee-daily-reporting-browser.test.mjs', 'tests/general-ai-route.test.mjs', 'tests/owner-proactive-browser.test.mjs', 'tests/quotation-commercial-browser.test.mjs'])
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
        evidence = json.loads(outer.read("_temp/launch-batch-745-evidence.json"))
        full_audit = outer.read("_temp/launch-batch-745-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "launch-batch-745-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["scope"] == "consolidated-launch-blocker-batch"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", TREE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "0ed1b61d02e7af2156697fbe417e616db2e40bc8",
        "GITHUB_RUN_ID": "52880676171",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52866971949 and evidence["baselineSealArtifact"] == 18288989527
            and evidence["qualificationRun"] == 52880676171
            and evidence["reviewPullRequests"] == [3138, 3162, 3185, 3195, 3442, 3443, 3444],
            "Rollback, qualification or review identity mismatch")
    require(evidence['candidateQualificationRuns'] == [52878402318, 52878402351, 52878402359, 52878402380, 52878402383, 52878402388, 52878402404, 52878402436, 52878402439, 52878402444, 52878402450, 52878402458, 52878402471, 52878402473, 52878402479, 52878402487, 52878402492, 52878402496]
            and evidence['priorNarrowCandidate'] == '8f28b2807f461e6c47121de939942c81e551cc93'
            and evidence['sealGateHead'] == '1c036cca04a8bfa4a669889f329ad35f69b9fd48'
            and evidence['hostedVisualAcceptance'] == 'not_run', "Candidate qualification receipt mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["exactArchiveVerified"] is True
            and proof["source"] == {"repository": evidence["workflow"]["GITHUB_REPOSITORY"],
                                    "commit": evidence["workflow"]["GITHUB_SHA"], "ref": "refs/heads/main",
                                    "runId": "52880676171", "runAttempt": "1"}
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
        "schema": 1, "release": "production", "sequence": 745, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 745 archive verified against Release 744: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 745 archive preflight failed: {error}\n")
