"""Read-only preparation of a scoped release receipt; never authorizes deployment."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

SHA = re.compile(r"[0-9a-f]{40}")
MANIFEST = "release/production.json"
PIN_FILES = ("package.json", "package-lock.json", "sbom.cdx.json", ".npmrc",
             ".nvmrc", "cloudflare/wrangler.toml")
SEVERITIES = ("info", "low", "moderate", "high", "critical")
REGISTRY = "https://registry.npmjs.org/"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def git(repo, *args):
    return subprocess.check_output(
        ["git", "--no-replace-objects", "-C", str(repo), *args],
        stderr=subprocess.DEVNULL, timeout=30,
    )


def exact_commit(repo, value):
    require(isinstance(value, str) and SHA.fullmatch(value), "Use full immutable commit SHAs")
    require(git(repo, "rev-parse", "--verify", value + "^{commit}").decode().strip() == value,
            "Commit did not resolve exactly")
    return value


def blob(repo, commit, path):
    return git(repo, "show", f"{commit}:{path}")


def unique_json(raw):
    def unique_pairs(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "Duplicate JSON key")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique_pairs)


def manifest(repo, commit):
    value = unique_json(blob(repo, commit, MANIFEST))
    require(isinstance(value, dict) and set(value) == {"schema", "release", "sequence", "sourceSha"},
            "Unexpected production manifest schema")
    require(type(value["schema"]) is int and value["schema"] == 1 and value["release"] == "production"
            and type(value["sequence"]) is int and value["sequence"] > 0
            and isinstance(value["sourceSha"], str) and SHA.fullmatch(value["sourceSha"]),
            "Invalid production manifest identity")
    return value


def changes(repo, base, head):
    raw = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames",
              "--name-status", "-z", base, head).split(b"\0")
    require(raw[-1] == b"" and (len(raw)-1) % 2 == 0, "Malformed Git scope")
    result = []
    for status, path in zip(raw[0:-1:2], raw[1:-1:2]):
        status, path = status.decode("ascii"), path.decode("utf-8")
        require(status in ("A", "M", "D"), "Unsupported change type; review manually")
        require(path and not path.startswith("/") and ".." not in Path(path).parts,
                "Unsafe Git path")
        result.append({"status": status, "path": path})
    return result


def validate_scope(actual, expected):
    require(isinstance(expected, list) and all(
        isinstance(row, dict) and set(row) == {"status", "path"} and
        isinstance(row["path"], str) and row["status"] in ("A", "M", "D")
        for row in expected), "Expected a reviewed status/path list")
    key = lambda row: (row["path"], row["status"])
    require(len({key(row) for row in expected}) == len(expected), "Duplicate reviewed scope entry")
    require(sorted(map(key, actual)) == sorted(map(key, expected)), "Candidate scope differs from supplied review list")


def receipt(repo, baseline, candidate, *, expected_scope=None):
    baseline = exact_commit(repo, baseline)
    candidate = exact_commit(repo, candidate)
    old, new = manifest(repo, baseline), manifest(repo, candidate)
    old_source = exact_commit(repo, old["sourceSha"])
    require(git(repo, "rev-list", "--parents", "-n", "1", baseline).decode().split() == [baseline, old_source]
            and changes(repo, old_source, baseline) in ([{"status": "M", "path": MANIFEST}],
                                                           [{"status": "A", "path": MANIFEST}]),
            "Retained baseline does not have its declared manifest-only authority")
    require(new["sequence"] == old["sequence"] + 1, "Release must advance exactly one sequence")
    source = exact_commit(repo, new["sourceSha"])
    parents = git(repo, "rev-list", "--parents", "-n", "1", candidate).decode().split()
    require(parents == [candidate, source], "Candidate must have exactly its declared source as sole parent")
    require(changes(repo, source, candidate) == [{"status": "M", "path": MANIFEST}],
            "Candidate authority commit is not manifest-only")
    ancestry = subprocess.run(["git", "--no-replace-objects", "-C", str(repo),
                               "merge-base", "--is-ancestor", baseline, source],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
    require(ancestry.returncode == 0, "Candidate source does not descend from retained baseline")
    require(not git(repo, "rev-list", "--merges", f"{baseline}..{candidate}").strip(),
            "Scoped release has a merge in its candidate lineage; review manually")
    scope = changes(repo, baseline, candidate)
    if expected_scope is not None:
        validate_scope(scope, expected_scope)
    pins = {path: sha256(blob(repo, candidate, path)) for path in PIN_FILES}
    return {
        "kind": "scoped-release-preparation-v1",
        "authority": "READ_ONLY_NOT_QUALIFIED_NOT_AUTHORIZED",
        "baseline": {"candidate": baseline, "sequence": old["sequence"], "source": old["sourceSha"],
                     "tree": git(repo, "rev-parse", baseline + "^{tree}").decode().strip()},
        "candidate": {"commit": candidate, "sequence": new["sequence"], "source": source,
                      "tree": git(repo, "rev-parse", candidate + "^{tree}").decode().strip()},
        "changedPaths": scope,
        "scopeComparison": "matches_supplied_list" if expected_scope is not None else "review_required",
        "sha256": pins,
        "audit": {"status": "not_run"},
        "remainingGates": ["verify_live_baseline_and_retained_rollback", "exact_head_ci",
                           "genuine_independent_review", "protected_BF07_seal",
                           "protected_preflight", "explicit_owner_deployment_authorization",
                           "independent_production_environment_approval", "postdeploy_acceptance"],
    }


def audit_summary(raw, returncode):
    try:
        value = unique_json(raw)
        counts = value["metadata"]["vulnerabilities"]
        require(not value.get("error") and value.get("auditReportVersion") == 2,
                "npm audit unavailable or unsupported")
        require(isinstance(value["vulnerabilities"], dict), "Malformed npm advisory report")
        require(set(counts) == set(SEVERITIES) | {"total"} and
                all(type(counts[k]) is int and counts[k] >= 0 for k in counts) and
                counts["total"] == sum(counts[k] for k in SEVERITIES), "Malformed severity counts")
        require((counts["total"] == 0) == (not value["vulnerabilities"]), "Inconsistent advisory report")
        return {"status": "pass" if returncode == 0 and counts["total"] == 0 else "blocked",
                "counts": counts,
                "packages": sorted(value["vulnerabilities"])[:100],
                "reportSha256": sha256(raw)}
    except (ValueError, KeyError, TypeError, AttributeError):
        return {"status": "unavailable", "reportSha256": sha256(raw)}


def early_registry_audit(repo, candidate, *, runner=subprocess.run):
    """Audit exact Git blobs in a temporary directory; no install, fixes or scripts."""
    package = blob(repo, candidate, "package.json")
    lock = blob(repo, candidate, "package-lock.json")
    manager = unique_json(package)["packageManager"]
    require(isinstance(manager, str) and re.fullmatch(r"npm@\d+\.\d+\.\d+", manager),
            "Candidate needs exact pinned npm version")
    with tempfile.TemporaryDirectory(prefix="thebe-early-audit-") as directory:
        root = Path(directory)
        (root / "package.json").write_bytes(package)
        (root / "package-lock.json").write_bytes(lock)
        (root / "user.npmrc").touch()
        (root / "global.npmrc").touch()
        env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": directory,
               "NPM_CONFIG_USERCONFIG": str(root / "user.npmrc"),
               "NPM_CONFIG_GLOBALCONFIG": str(root / "global.npmrc"), "LC_ALL": "C"}
        version = runner(["npm", "--version"], cwd=root, env=env, capture_output=True, timeout=15)
        require(version.returncode == 0 and version.stdout.decode().strip() == manager[4:],
                "Run with the candidate's pinned npm version")
        checks = {}
        for key, mode in (("full", "--include=dev"), ("production", "--omit=dev")):
            try:
                result = runner(["npm", "audit", "--package-lock-only", "--ignore-scripts",
                                 mode, "--audit-level=info", "--no-fund", "--json",
                                 f"--registry={REGISTRY}"],
                                cwd=root, env=env, capture_output=True, timeout=120)
                checks[key] = audit_summary(result.stdout, result.returncode)
            except (OSError, subprocess.TimeoutExpired):
                checks[key] = {"status": "unavailable"}
            require((root / "package-lock.json").read_bytes() == lock and
                    (root / "package.json").read_bytes() == package,
                    "Audit unexpectedly changed exact dependency input")
        return {"status": "pass" if all(v["status"] == "pass" for v in checks.values()) else "blocked",
                "lockSha256": sha256(lock), "checks": checks,
                "note": "Early scan only; fresh protected BF-07 audit still mandatory."}



GITHUB_REPO = "adinosassist-stack/botswana-compliance-platform"


def github_get(path, *, paginated=False):
    require(path.startswith(f"/repos/{GITHUB_REPO}/"), "Only the Thebe release repo is supported")
    cmd = ["gh", "api", "--method", "GET"]
    if paginated:
        cmd += ["--paginate", "--slurp"]
    return json.loads(subprocess.check_output(cmd + [path], stderr=subprocess.DEVNULL, timeout=40))


def github_evidence(plan, pr_number, rollback_artifact=None, *, get=github_get):
    """Collect compact review, exact-head CI and rollback metadata, not release authority."""
    require(type(pr_number) is int and pr_number > 0, "Invalid qualification PR")
    prefix = f"/repos/{GITHUB_REPO}"
    head = plan["candidate"]["commit"]
    pr = get(f"{prefix}/pulls/{pr_number}")
    require(pr["number"] == pr_number and pr["head"]["sha"] == head,
            "Qualification PR does not match the exact candidate")
    branch = pr["head"]["ref"]
    require(pr["head"]["repo"]["full_name"] == GITHUB_REPO and
            pr["base"]["repo"]["full_name"] == GITHUB_REPO, "Qualification PR repository mismatch")
    review_pages = get(f"{prefix}/pulls/{pr_number}/reviews?per_page=100", paginated=True)
    require(isinstance(review_pages, list) and all(isinstance(p, list) for p in review_pages),
            "Incomplete review response")
    reviews = [r for page in review_pages for r in page]
    exact = [r for r in reviews if r.get("commit_id") == head and
             r.get("user", {}).get("login") == "thusico" and r["user"].get("id") == 203964304]
    exact.sort(key=lambda r: (r.get("submitted_at") or "", r.get("id") or 0))
    latest = exact[-1] if exact else {}
    independent = (latest.get("state") == "APPROVED" and
                   pr.get("user", {}).get("id") != 203964304)
    result = get(f"{prefix}/actions/runs?head_sha={head}&event=pull_request&per_page=100")
    runs = result["workflow_runs"]
    require(isinstance(runs, list), "Malformed CI response")
    entries = []
    for run in runs:
        matches = (run.get("head_sha") == head and run.get("head_branch") == branch and
                   run.get("event") == "pull_request")
        entries.append({"id": run.get("id"), "path": run.get("path"), "status": run.get("status"),
                        "conclusion": run.get("conclusion"), "attempt": run.get("run_attempt"),
                        "exactHead": matches})
    complete = type(result.get("total_count")) is int and result["total_count"] == len(entries)
    passed = [e for e in entries if e["exactHead"] and e["attempt"] == 1 and
              e["status"] == "completed" and e["conclusion"] == "success"]
    evidence = {"qualificationPr": pr_number, "branch": branch, "prMerged": pr.get("merged") is True,
                "independentExactReviewObserved": independent, "reviewId": latest.get("id"),
                "reviewState": latest.get("state"), "ciListComplete": complete,
                "observedSuccessfulFirstAttemptRunIds": sorted(e["id"] for e in passed),
                "ciRuns": entries, "judgment": "READ_ONLY_METADATA_NOT_REQUIRED_GATE_QUALIFICATION"}
    if rollback_artifact is not None:
        require(type(rollback_artifact) is int and rollback_artifact > 0, "Invalid rollback artifact ID")
        artifact = get(f"{prefix}/actions/artifacts/{rollback_artifact}")
        require(artifact.get("id") == rollback_artifact, "Rollback artifact identity mismatch")
        run_id = artifact.get("workflow_run", {}).get("id")
        require(type(run_id) is int and run_id > 0, "Rollback workflow run is missing")
        run = get(f"{prefix}/actions/runs/{run_id}")
        digest = artifact.get("digest")
        evidence["rollbackMetadata"] = {
            "artifactId": rollback_artifact, "runId": run_id, "expired": artifact.get("expired"),
            "digest": digest if isinstance(digest, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", digest) else None,
            "runHead": run.get("head_sha"), "runStatus": run.get("status"),
            "runConclusion": run.get("conclusion"), "runAttempt": run.get("run_attempt"),
            "runMatchesId": run.get("id") == run_id,
            "archiveBytesAndBaselineProvenanceVerified": False,
        }
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--baseline", required=True, help="Retained live candidate SHA, not arbitrary main")
    parser.add_argument("--candidate", required=True, help="Next exact scoped candidate SHA")
    parser.add_argument("--scope", type=Path, help="Optional reviewed JSON status/path list")
    parser.add_argument("--audit", action="store_true", help="Run early full and production registry audits")
    parser.add_argument("--qualification-pr", type=int, help="Read exact candidate PR review and CI metadata via gh")
    parser.add_argument("--rollback-artifact", type=int, help="Read retained rollback artifact and workflow metadata")
    args = parser.parse_args()
    try:
        require(args.rollback_artifact is None or args.qualification_pr is not None,
                "Use --qualification-pr with --rollback-artifact")
        expected = unique_json(args.scope.read_text()) if args.scope else None
        if args.scope:
            require(isinstance(expected, list), "Scope file must contain a status/path list")
        result = receipt(args.repo, args.baseline, args.candidate, expected_scope=expected)
        if args.qualification_pr is not None:
            result["githubEvidence"] = github_evidence(result, args.qualification_pr, args.rollback_artifact)
        if args.audit:
            result["audit"] = early_registry_audit(args.repo, args.candidate)
        print(json.dumps(result, indent=2, sort_keys=True))
        return 2 if result["audit"]["status"] == "blocked" else 0
    except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.SubprocessError) as exc:
        parser.exit(2, f"Release preparation blocked: {exc}\n")


if __name__ == "__main__":
    raise SystemExit(main())
