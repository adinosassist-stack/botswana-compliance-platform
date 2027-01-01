"""Verify the reviewed consolidated launch repair archive against the live Release 745 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import tomllib
import zipfile


BASELINE = "dd8d13309beb94b16e3e7acffd7d4444db93f036"
BASELINE_SOURCE = "5db629ec309fb3c1754e463a21c9238c4f6a02f5"
CANDIDATE = "f7744a0d7f95c0f25ff03cd698e29a6b4e8c020f"
SOURCE = "9d056a76e3ac287df198aa7420ecc5adb79ea64e"
TREE = "6fb76e23e2fe0468ae2ae78ff59a4de86b402062"
BASELINE_OUTER = "4dc580d26fa779b692dc294a428ee16198cf0ccfa094d138f8df751bd6604eaa"
BASELINE_INNER = "ce502fc31130c5db7cc5a450702b1bd243bb1e2c7276a494bc3fedb558725fd2"
CANDIDATE_OUTER = "159252bd81ac0f8e7e1d25f68bc245f2f7d8c0fc5cc419fe6d1fa2428f16f0ed"
CANDIDATE_INNER = "c60ede4d1637bfbc5c0d3e39026a307e26239556663af28e4bbe655c8cdcb191"
BASELINE_TREE = "3c662a27af9b51603ef7f30ad0d82180595e4b7f"
APPROVED_SCOPE = set(['.github/workflows/general-ai-production-readiness-offline.yml', '.github/workflows/quotation-commercial-batch.yml', '.github/workflows/workspace-ui-batch.yml', 'cloudflare/src/production-entry.js', 'cloudflare/wrangler.toml', 'package-lock.json', 'package.json', 'public/assets/workspace-ui-consolidation-20261010.css', 'public/js/quotation-logo-editor.mjs', 'release/production.json', 'sbom.cdx.json', 'scripts/dependency-policy.mjs', 'scripts/production-general-ai-profile.mjs', 'tests/company-logo-protected-upload.test.mjs', 'tests/dependency-policy-guard.test.mjs', 'tests/general-ai-owner-routing.test.mjs', 'tests/quotation-logo-editor.test.mjs', 'tests/workspace-readability-browser.mjs'])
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
        evidence = json.loads(outer.read("_temp/launch-batch-746-evidence.json"))
        full_audit = outer.read("_temp/launch-batch-746-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "launch-batch-746-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["scope"] == "consolidated-launch-blocker-batch"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", TREE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "559cab52091fe208b592e9c14ea4c49e3c2d6b5f",
        "GITHUB_RUN_ID": "52942399449",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52880676171 and evidence["baselineSealArtifact"] == 18293814290
            and evidence["qualificationRun"] == 52942399449
            and evidence["reviewPullRequests"] == [3188, 3446, 3447, 3450, 3451],
            "Rollback, qualification or review identity mismatch")
    require(evidence['previousSealAttempt'] == 52936599029
            and evidence['candidateQualificationRuns'] == [52938280188, 52938280214, 52938280222, 52938280280, 52938280294, 52938280302, 52938280312, 52938280317, 52938280335, 52938280339, 52938280343, 52938280390, 52938280407, 52938280417, 52938280422]
            and evidence['priorNarrowCandidate'] == '3f24fc1a72a74ffc5dc5b4f6046ea33d001fdbe8'
            and evidence['sealGateHead'] == '6663d78aff620dd8df9947a316113a47b89d2824'
            and evidence['hostedVisualAcceptance'] == 'not_run', "Candidate qualification receipt mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["exactArchiveVerified"] is True
            and proof["source"] == {"repository": evidence["workflow"]["GITHUB_REPOSITORY"],
                                    "commit": evidence["workflow"]["GITHUB_SHA"], "ref": "refs/heads/main",
                                    "runId": "52942399449", "runAttempt": "1"}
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
    old_config=tomllib.loads(old["cloudflare/wrangler.toml"].decode())
    new_config=tomllib.loads(new["cloudflare/wrangler.toml"].decode())
    for key in ["THEBE_GENERAL_AI_UI_ENABLED","THEBE_AI_AUTO_ROUTING_ENABLED"]:
        require(key not in old_config["vars"] and new_config["vars"].pop(key)=="true", "UI routing activation mismatch")
    require(new_config==old_config, "Unexpected production configuration change")
    require(digest(new["package-lock.json"])=="151b6180e9d24573370a8aad0c01d3c1c4dc77f16712a9cc3d4007a8c29d3962"
            and digest(new["sbom.cdx.json"])=="3200ee3a040a95362c40ea68f2d1495f0e4be654bdfa5669391e7cf9e613c479", "Dependency evidence mismatch")
    old_package=json.loads(old["package.json"]);new_package=json.loads(new["package.json"])
    require(old_package["overrides"]["miniflare"]["ws"]=="8.23.2"
            and new_package["overrides"]["miniflare"]["ws"]=="8.23.4", "WebSocket override mismatch")
    new_package["overrides"]["miniflare"]["ws"]="8.23.2"
    require(old_package==new_package, "Unexpected package policy change")
    old_lock=json.loads(old["package-lock.json"]);new_lock=json.loads(new["package-lock.json"])
    old_ws=old_lock["packages"].pop("node_modules/ws");new_ws=new_lock["packages"].pop("node_modules/ws")
    require(old_lock==new_lock and old_ws["version"]=="8.23.2" and new_ws["version"]=="8.23.4"
            and new_ws["dev"] is True and new_ws["resolved"]=="https://registry.npmjs.org/ws/-/ws-8.23.4.tgz"
            and new_ws["integrity"]=="sha512-fCvBW950sCPQdxt9hnxMvBNfEuoVX+yoX47AfFV1lrNkH2UVa51ek9M44MbNYqJ8yL6akB3JNdzSYGjeDv3DMw==", "Unexpected dependency lock change")
    require(json.loads(new["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 746, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 746 archive verified against Release 745: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 746 archive preflight failed: {error}\n")
