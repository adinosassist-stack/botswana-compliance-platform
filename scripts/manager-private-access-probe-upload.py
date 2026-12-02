"""Upload only the pinned binding-free Manager staging probe."""
import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "manager_deploy", ROOT / "scripts/manager-private-no-ingress-deploy.py"
)
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

ACTION = "APPROVE_MANAGER_PRIVATE_ACCESS_PROBE_UPLOAD_ONLY"
WORKFLOW = ".github/workflows/manager-private-access-probe-upload.yml"
SOURCE = "9bd16b6ac4b741d512eff409276dc1a5086de954"
DIGEST = "df651b9d2c6e22207a58e95213aeb5425dd9cf8685c8fb10c6a1d2c1702ecf12"
DEPLOYMENT = "ed082d5f-435a-4c6c-8dc9-587e9ca742a8"
MODULE = ROOT / "cloudflare/staging/manager-staging-access-probe.mjs"
UPLOAD = deploy.VERSION_PATH + "?deploy=false"
BASELINE = {deploy.q.BASELINE_FIRST, deploy.q.BASELINE, deploy.q.CANDIDATE}
UUID = r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"
need = deploy.need


class UploadClient(deploy.previous.CloudflareClient):
    @staticmethod
    def _allowed(method, path):
        if method == "POST":
            return path == UPLOAD
        return method == "GET" and (
            deploy.DeploymentClient._allowed(method, path)
            or re.fullmatch(re.escape(deploy.VERSION_PATH) + "/" + UUID, path) is not None
        )


def package():
    body = MODULE.read_bytes()
    need(hashlib.sha256(body).hexdigest() == DIGEST, "Probe digest differs")
    return {
        "main_module": "worker.js",
        "compatibility_date": "2026-09-03",
        "modules": [{
            "name": "worker.js",
            "content_type": "application/javascript+module",
            "content_base64": base64.b64encode(body).decode("ascii"),
        }],
        "bindings": [],
    }


def current_main(token, sha):
    need(deploy.github_get(token, "/branches/main").get("commit", {}).get("sha") == sha,
         "Main moved")


def authorize(args, env):
    need(re.fullmatch(r"[0-9a-f]{40}", args.sha) and args.owner > 0
         and args.reviewer > 0 and args.owner != args.reviewer,
         "Exact SHA and independent approvals required")
    expected = {
        "GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REPOSITORY": deploy.q.REPO, "GITHUB_ACTOR": "adinosassist-stack",
        "GITHUB_SHA": args.sha, "GITHUB_REF": "refs/heads/main",
        "GITHUB_WORKFLOW_REF": deploy.q.REPO + "/" + WORKFLOW + "@refs/heads/main",
    }
    need(all(env.get(k) == v for k, v in expected.items()), "Owner dispatch required")
    token = env["GH_TOKEN"]
    current_main(token, args.sha)
    required = (args.sha, SOURCE, DIGEST, DEPLOYMENT, deploy.q.CANDIDATE,
                deploy.q.ACCOUNT, deploy.q.WORKER_ID, deploy.q.HOST,
                deploy.q.NO_PRODUCTION, "NO_DEPLOY_OR_HOSTNAME_ATTACHMENT")
    for cid, actor in ((args.owner, "adinosassist-stack"), (args.reviewer, "thusico")):
        comment = deploy.github_get(token, "/issues/comments/" + str(cid))
        body = comment.get("body") or ""
        need(comment.get("user", {}).get("login") == actor
             and comment.get("issue_url") == deploy.GH_API + "/issues/2599"
             and body.splitlines()[:1] == [ACTION]
             and all(value in body for value in required)
             and "REQUEST CHANGES" not in body.upper(), "Approval differs")


def inventory(client, expected):
    deploy.postflight(client, DEPLOYMENT)
    versions = deploy.rows(client.request("GET", deploy.VERSION_PATH), "versions")
    need(len(versions) == len(expected) and {v.get("id") for v in versions} == expected,
         "Version inventory changed")


def upload(client, verify_current):
    payload = package()
    inventory(client, BASELINE)
    verify_current()
    result = client.request("POST", UPLOAD, body=payload)
    version = result.get("id") or ""
    need(re.fullmatch(UUID, version) and version not in BASELINE, "Upload result uncertain")
    inventory(client, BASELINE | {version})
    detail = client.request("GET", deploy.VERSION_PATH + "/" + version)
    need(detail.get("id") == version and detail.get("main_module") == "worker.js"
         and detail.get("compatibility_date") == payload["compatibility_date"]
         and detail.get("bindings") == [] and detail.get("urls") == []
         and not detail.get("deployed_on"), "Probe readback differs")
    return {"version": version, "sha256": DIGEST, "deployment_changed": False, "ingress": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--owner", type=int, required=True)
    parser.add_argument("--reviewer", type=int, required=True)
    args = parser.parse_args()
    try:
        authorize(args, os.environ)
        token = os.environ.get("MANAGER_ACCESS_PROBE_UPLOAD_TOKEN", "")
        need(len(token) >= 24, "Dedicated token missing")
        receipt = upload(UploadClient(token), lambda: current_main(os.environ["GH_TOKEN"], args.sha))
    except (ValueError, TypeError, KeyError, OSError, RuntimeError):
        raise SystemExit("Probe upload denied or outcome uncertain. Check isolated inventory before retrying.") from None
    print(json.dumps(receipt, sort_keys=True))


if __name__ == "__main__":
    main()
