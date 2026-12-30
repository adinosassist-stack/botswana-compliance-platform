"""Verify the reviewed workspace UI archive against the live Release 740 rollback."""

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile


BASELINE = "208fcc6a02a4149e3f5340378053a596360c89f3"
BASELINE_SOURCE = "90559853979a4fd33dccf96b09246cf40b7f9dc0"
CANDIDATE = "0523fae449de6914c5145930182483dc94c9a67f"
SOURCE = "5561fcbd2da8d409a65257b892ea79aebfdc36f0"
TREE = "ea276203d36e72e266a63d51cbc3cedcd434b59f"
BASELINE_OUTER = "2774c841c021af56a1517b8534270508a0291e3f202209f64048d9cf909e2258"
BASELINE_INNER = "58eed3f59bd86f3cd8db826461ebe8d2cc0a6232db07ccb85e45bd769aa0913f"
CANDIDATE_OUTER = "46df83786b99a0f3199b9440200565d1002f6022899b8b83b1f2a00ae64ffc3d"
CANDIDATE_INNER = "3aac6b4952479c9e745da92d74505586578d07fac4fb6dd3ac04569c8cc7d1dc"
BASELINE_TREE = "95a3d2661b7541a49fd9e4997737f6ddc21a9553"
APPROVED_SCOPE = set(['.github/workflows/dock-composer-ci.yml', '.github/workflows/workspace-ui-batch.yml', 'public/assets/market-approved-landing-v1.css', 'public/assets/thebe-ai-immersive-v1.css', 'public/assets/workspace-visual-consistency-v319.css', 'public/home.html', 'public/js/market-approved-landing-v1.js', 'public/js/owner-command-centre.js', 'public/js/owner-workspace-circular-v3.mjs', 'public/js/reporter-link-redirect.js', 'public/js/thebe-live-voice.js', 'release/production.json', 'scripts/production-synthetic-full-user-wrapper.mjs', 'tests/ai-dock-advisor-deadline.test.mjs', 'tests/ai-dock-empty-advisor-response.test.mjs', 'tests/ai-dock-voice-context-navigation.test.mjs', 'tests/combined-mobile-notification-aura-browser-2813.mjs', 'tests/dock-chat-home-browser.mjs', 'tests/dock-chat-navigation-browser.mjs', 'tests/dock-composer-browser.mjs', 'tests/dock-composer-focus-browser.mjs', 'tests/market-approved-landing-v1.test.mjs', 'tests/market-photo-hero-browser.mjs', 'tests/naledi-mobile-launcher.test.mjs', 'tests/thebe-aura-fullscreen-browser.mjs', 'tests/v101-gpt-live-voice-foundation.mjs', 'tests/v113-workspace-people-reporting-hero-adversarial.mjs', 'tests/v162-thebe-dock-blue-motion.mjs', 'tests/v163-thebe-dock-release-identity.mjs', 'tests/v246-spatial-dock-browser.mjs', 'tests/v247-pricing-voice-continuity.mjs', 'tests/v269-emergency-dock-browser.mjs', 'tests/v292-dock-visual-contract-browser.mjs', 'tests/workspace-readability-browser.mjs', 'tests/workspace-readability.test.mjs'])
ADDED_TESTS = set(['tests/market-photo-hero-browser.mjs', 'tests/naledi-mobile-launcher.test.mjs', 'tests/workspace-readability-browser.mjs', 'tests/workspace-readability.test.mjs'])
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
        evidence = json.loads(outer.read("_temp/workspace-ui-741-evidence.json"))
        full_audit = outer.read("_temp/workspace-ui-741-full-audit.json")
        provenance = outer.read("dist/bf07-verification/release-provenance.json")

    require(evidence["kind"] == "workspace-ui-741-seal" and evidence["baseline"] == BASELINE
            and evidence["baselineSource"] == BASELINE_SOURCE
            and evidence["releaseCandidate"] == CANDIDATE and evidence["sourceCandidate"] == SOURCE
            and evidence["scope"] == "workspace-ui-only"
            and evidence["liveProviderAcceptance"] == "not_run",
            "Continuity release identity mismatch")
    require(evidence["releaseTree"] == TREE == git("rev-parse", TREE + "^{tree}").decode().strip(),
            "Candidate tree mismatch")
    require(evidence["workflow"] == {
        "GITHUB_REPOSITORY": "adinosassist-stack/botswana-compliance-platform",
        "GITHUB_SHA": "e1e1158698fad798ee5c349450954b3f7b7df908",
        "GITHUB_RUN_ID": "52720804527",
        "GITHUB_RUN_ATTEMPT": "1",
    }, "Seal workflow identity mismatch")
    require(evidence["baselineSealRun"] == 52631799689 and evidence["baselineSealArtifact"] == 18192680010
            and evidence["qualificationRun"] == 52720804527
            and evidence["reviewPullRequests"] == [3412, 3413, 3414, 3415, 3417, 3419],
            "Rollback, qualification or review identity mismatch")
    require(evidence["uiQualificationSource"] == 'fe6246101f78e048e14fbd933267f139f1ade56d'
            and evidence["sourceQualificationRun"] == 52712003748
            and evidence["repairQualificationRuns"] == [52716112754, 52716112785, 52716112771, 52716112685, 52716112702, 52716112690, 52716112726, 52716112907]
            and evidence["previousSealAttempt"] == 52714919972
            and evidence["hostedVisualAcceptance"] == "not_run", "UI qualification receipt mismatch")
    require(evidence["archive"] == {"sha256": CANDIDATE_INNER, "sidecarSha256": digest(sidecar),
                                    "name": PurePosixPath(archive).name}, "Archive evidence mismatch")
    require(evidence["fullAuditSha256"] == digest(full_audit)
            and evidence["bf07ReleaseProvenanceSha256"] == digest(provenance), "Evidence digest mismatch")
    proof = json.loads(provenance)
    require(proof["exactArchiveVerified"] is True
            and proof["source"] == {"repository": evidence["workflow"]["GITHUB_REPOSITORY"],
                                    "commit": evidence["workflow"]["GITHUB_SHA"], "ref": "refs/heads/main",
                                    "runId": "52720804527", "runAttempt": "1"}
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
        "schema": 1, "release": "production", "sequence": 741, "sourceSha": SOURCE,
    }, "Release manifest mismatch")
    print(f"Release 741 archive verified against Release 740: {len(source)} reviewed files, zero audit findings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 741 archive preflight failed: {error}\n")
