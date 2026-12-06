"""Run a temporary anonymous Access probe and restore the isolated Worker."""
import argparse
from datetime import datetime, timezone
import importlib.util
import json
import os
import signal
import socket
import subprocess
from pathlib import Path
import re
import time
import urllib.parse
import urllib.request

import manager_private_ingress_preflight as checks

spec = importlib.util.spec_from_file_location(
    "manager_deploy", Path(__file__).with_name("manager-private-no-ingress-deploy.py")
)
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
q = deploy.q

ACTION = "APPROVE_MANAGER_PRIVATE_INGRESS_TEST_ONLY"
FUNCTIONAL_ACTION = "APPROVE_MANAGER_HOSTED_SYNTHETIC_ACCEPTANCE_ONLY"
FUNCTIONAL_ROLLBACK = "dce21bc0-1fda-4792-b076-224d1e29b06a"
FUNCTIONAL_SEED_RUN = "47531019521"
FUNCTIONAL_SEED_ATTEMPT = 3
FUNCTIONAL_SEED_SHA = "a94c825047a84dc6c9f4320a786e963c272fe2ed"
FUNCTIONAL_FIXTURE = "8cec2810-ba52-4b87-ac55-12fc5879e8d2"
INTERACTIVE_ACTION = "APPROVE_MANAGER_PRIVATE_INTERACTIVE_ACCESS_ONLY"
INTERACTIVE_WINDOW_SECONDS = 480
OWNER_REVIEWER = ("adinosassist-stack", "thusico")
RECOVERY_ACTION = "APPROVE_MANAGER_PRIVATE_INGRESS_RECOVERY_ONLY"
RECOVERY_DOMAIN = "5bf124cfebd0c9ac5c5c4e324c7e4f52b33c0d7d"
RECOVERY_RUN = "46948156995"
RECOVERY_ORIGINAL_DEPLOYMENT = "ed082d5f-435a-4c6c-8dc9-587e9ca742a8"
WORKFLOW = ".github/workflows/manager-private-ingress-test.yml"
DOMAINS = deploy.ACCOUNT_PATH + "/workers/domains"
WORKER = deploy.ACCOUNT_PATH + "/workers/scripts/" + q.WORKER_NAME
SUBDOMAIN = WORKER + "/subdomain"
ROUTES = deploy.ZONE_PATH + "/workers/routes"
DNS = deploy.ZONE_PATH + "/dns_records"
ACCESS = deploy.ACCOUNT_PATH + "/access"
VERSION = deploy.VERSION_PATH + "/" + checks.PROBE_VERSION
SCRIPT_VERSION = WORKER + "/versions/" + checks.PROBE_VERSION
PATHS = ("/", "/auth", "/auth/login", "/api/", "/api/version", "/manager-invite/", "/assets/")
DOMAIN = {"hostname": checks.HOST, "service": q.WORKER_NAME, "zone_id": q.ZONE,
          "previews_enabled": False, "enabled": True}
READS = {DOMAINS, SUBDOMAIN, ROUTES, DNS, deploy.DEPLOY_PATH, deploy.ZONE_PATH,
         VERSION + "?include=modules", SCRIPT_VERSION, ACCESS + "/apps",
         ACCESS + "/policies", ACCESS + "/identity_providers", ACCESS + "/organizations",
         deploy.ACCOUNT_PATH + "/d1/database/" + q.D1 + "/time_travel/bookmark"}


FIXTURE_D1_QUERY = deploy.ACCOUNT_PATH + "/d1/database/" + q.D1 + "/query"
FIXTURE_OWNER_SQL = (
    "SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id "
    "WHERE u.id=? AND u.email=? AND m.role='owner' AND m.status='active' "
    "AND (SELECT COUNT(*) FROM users)=1 AND (SELECT COUNT(*) FROM tenants)=2 "
    "AND (SELECT COUNT(*) FROM operating_locations)=2 "
    "AND (SELECT COUNT(*) FROM sessions)=0 AND (SELECT COUNT(*) FROM workspace_manager_invites)=0"
)


def fixture_query(fixture_id):
    checks.require(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", fixture_id or ""),
                   "Exact synthetic fixture ID required")
    return {"sql": FIXTURE_OWNER_SQL, "params": [fixture_id, f"manager-owner-{fixture_id}@example.invalid"]}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read_response(request):
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=12) as response:
        if request.method == "DELETE" and response.status == 204:
            return {"success": True}
        return json.load(response)


class Cloudflare:
    def __init__(self, token, *, functional=False):
        checks.require(len(token) >= 24, "Dedicated staging token missing")
        self._token = token
        self._functional = functional

    def request(self, method, path, payload=None):
        read = method == "GET" and path in READS and payload is None
        if self._functional and method == "GET" and payload is None:
            read = read or path == functional_version_path()
        attach = method == "PUT" and path == DOMAINS and payload == DOMAIN
        publish = method == "POST" and path == deploy.DEPLOY_PATH and payload in (
            deployment_payload(checks.PROBE_VERSION), deployment_payload(checks.ROLLBACK_VERSION))
        if self._functional and method == "POST" and path == deploy.DEPLOY_PATH:
            from manager_private_functional_preflight import CANDIDATE
            publish = publish or payload == deployment_payload(CANDIDATE)
        detach = (method == "DELETE" and payload is None and
                  re.fullmatch(re.escape(DOMAINS) + r"/(?:[0-9a-f]{32}|[0-9a-f]{40})", path))
        fixture_read = False
        if self._functional and method == "POST" and path == FIXTURE_D1_QUERY and isinstance(payload, dict):
            params = payload.get("params")
            fixture_read = (isinstance(params, list) and len(params) == 2
                            and isinstance(params[0], str) and payload == fixture_query(params[0]))
        checks.require(read or attach or publish or detach or fixture_read, "Cloudflare operation denied")
        request = urllib.request.Request(
            deploy.previous.API + path,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Authorization": "Bearer " + self._token, "Content-Type": "application/json"},
            method=method,
        )
        value = read_response(request)
        pagination = value.get("result_info") or {}
        # The active deployment is the first row of page one. Older history is irrelevant.
        if read and path == deploy.DEPLOY_PATH:
            complete = pagination.get("page", 1) == 1
        else:
            complete = pagination.get("total_pages", 1) <= 1
        checks.require(value.get("success") is True and complete, "Cloudflare verification failed")
        return value.get("result")


def deployment_payload(version):
    return {"strategy": "percentage", "versions": [{"version_id": version, "percentage": 100}]}


def authorize(args, env):
    expected = {
        "GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": q.REPO,
        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_ACTOR": "adinosassist-stack",
        "GITHUB_REF": "refs/heads/main", "GITHUB_SHA": args.sha,
        "GITHUB_WORKFLOW_REF": q.REPO + "/" + WORKFLOW + "@refs/heads/main",
    }
    checks.require(re.fullmatch(r"[0-9a-f]{40}", args.sha)
                   and all(env.get(k) == v for k, v in expected.items())
                   and args.owner > 0 and args.reviewer > 0 and args.owner != args.reviewer,
                   "Owner dispatch and distinct approvals required")
    token = env["GH_TOKEN"]
    required = (args.sha, checks.HOST, checks.PROBE_VERSION, checks.PROBE_SHA256,
                checks.ROLLBACK_VERSION, q.ACCOUNT,
                q.ZONE, q.WORKER_ID, q.D1, q.NO_PRODUCTION)
    action = ACTION
    if args.mode == "recover":
        action = RECOVERY_ACTION
        required += (RECOVERY_DOMAIN, RECOVERY_RUN, RECOVERY_ORIGINAL_DEPLOYMENT,
                     "REMOVE_MAPPING_AND_RESTORE_ONLY")
    elif args.mode == "functional":
        from manager_private_functional_preflight import CANDIDATE, CANDIDATE_ASSET_MANIFEST, UPLOAD_RUN, UPLOAD_ATTEMPT, upload
        checks.require(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", args.fixture or ""),
                       "Exact synthetic fixture ID required")
        action = FUNCTIONAL_ACTION
        required += (CANDIDATE, upload.WORKER, CANDIDATE_ASSET_MANIFEST, f"{UPLOAD_RUN}/{UPLOAD_ATTEMPT}",
                     FUNCTIONAL_ROLLBACK, args.fixture, "SYNTHETIC_FIXTURE_AND_TEARDOWN_ONLY")
        seed_run = getattr(args, "seed_run", "")
        checks.require(re.fullmatch(r"[1-9][0-9]*", seed_run), "Exact fixture seed run required")
        required += (f"SEED_RUN {seed_run}",)
    elif args.mode == "interactive":
        action = INTERACTIVE_ACTION
        required += (checks.ROLLBACK_DEPLOYMENT, "INERT_PROBE_INTERACTIVE_AND_TEARDOWN_ONLY",
                     "INTERACTIVE_WINDOW_480_SECONDS")
    else:
        required += (checks.ROLLBACK_DEPLOYMENT, "ANONYMOUS_PROBE_AND_TEARDOWN_ONLY")
    for cid, actor in ((args.owner, "adinosassist-stack"), (args.reviewer, "thusico")):
        entry = deploy.github_get(token, "/issues/comments/" + str(cid))
        body = entry.get("body") or ""
        checks.require(entry.get("user", {}).get("login") == actor
                       and entry.get("issue_url") == deploy.GH_API + "/issues/2599"
                       and body.splitlines()[:1] == [action]
                       and all(value in body for value in required)
                       and "REQUEST CHANGES" not in body.upper(), "Approval differs")
    verify_main(token, args.sha)


def verify_main(token, sha):
    checks.require(deploy.github_get(token, "/branches/main").get("commit", {}).get("sha") == sha,
                   "Main moved")


def preflight(client, *, rollback_deployment=None):
    get = lambda path: client.request("GET", path)
    print("ingress: preflight zone", flush=True)
    zone = get(deploy.ZONE_PATH)
    checks.require(zone.get("id") == q.ZONE and zone.get("name") == q.ZONE_NAME
                   and zone.get("status") == "active"
                   and zone.get("account", {}).get("id") == q.ACCOUNT, "Zone differs")
    print("ingress: preflight Access inventory", flush=True)
    apps = get(ACCESS + "/apps")
    policies = get(ACCESS + "/policies")
    idps = get(ACCESS + "/identity_providers")
    checks.require(len(apps) == len(policies) == len(idps) == 1, "Access inventory differs")
    checks.verify_access(apps[0], policies[0], idps[0], get(ACCESS + "/organizations"))
    print("ingress: preflight probe integrity", flush=True)
    checks.verify_probe(get(VERSION + "?include=modules"), get(SCRIPT_VERSION))
    print("ingress: preflight rollback and ingress inventory", flush=True)
    checks.verify_rollback(active_deployments(client), get(SUBDOMAIN), get(DOMAINS), get(ROUTES), get(DNS),
                           deployment_id=rollback_deployment)
    print("ingress: preflight D1 recovery bookmark", flush=True)
    bookmark = get(deploy.ACCOUNT_PATH + "/d1/database/" + q.D1 + "/time_travel/bookmark")
    checks.require(isinstance(bookmark.get("bookmark"), str) and bool(bookmark["bookmark"]),
                   "D1 recovery bookmark unavailable")


def active_deployments(client):
    return deploy.rows(client.request("GET", deploy.DEPLOY_PATH), "deployments")


def active_version(client):
    rows = active_deployments(client)
    checks.require(bool(rows), "No active deployment")
    configs = rows[0].get("versions") or []
    checks.require(len(configs) == 1 and configs[0].get("percentage") == 100,
                   "Unexpected active Worker split")
    return configs[0].get("version_id")


def exact_mapping(domain):
    return (domain.get("hostname") == checks.HOST and domain.get("service") == q.WORKER_NAME
            and domain.get("zone_id") == q.ZONE)


def access_intercepts(status, headers):
    if headers.get("X-Thebe-Manager-Staging-Probe") is not None:
        raise ValueError("Anonymous request reached the probe origin")
    target = urllib.parse.urlsplit(headers.get("Location") or "")
    return (status in (302, 303, 307, 308) and target.scheme == "https"
            and target.netloc == checks.ACCESS_ORIGIN and target.path == "/cdn-cgi/access/login/"
            + checks.HOST)


def wait_dns_ready(client):
    # Only the inert, zero-binding probe is attached during this bounded wait.
    # Check the zone's authoritative servers and the runner's ordinary resolver.
    # No custom DNS records, resolver overrides, or origin bypass are allowed.
    servers = client.request("GET", deploy.ZONE_PATH).get("name_servers")
    checks.require(isinstance(servers, list) and len(servers) == 2
                   and all(isinstance(s, str) and re.fullmatch(r"[a-z0-9-]+\.ns\.cloudflare\.com", s)
                           for s in servers), "Unexpected authoritative DNS servers")
    deadline = time.monotonic() + 180
    outcome = "authoritative-dns-not-ready"
    while time.monotonic() < deadline:
        ready = True
        for server in servers:
            answer = subprocess.run(
                ["dig", "+time=2", "+tries=1", "+short", "@" + server, checks.HOST, "A"],
                capture_output=True, text=True, timeout=5, check=False)
            if answer.returncode != 0 or not any(
                    re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", row.strip())
                    for row in answer.stdout.splitlines()):
                ready = False
        if ready:
            outcome = "runner-dns-not-ready"
            try:
                if socket.getaddrinfo(checks.HOST, 443, type=socket.SOCK_STREAM):
                    print("ingress: authoritative and runner DNS ready", flush=True)
                    return
            except socket.gaierror:
                pass
        time.sleep(5)
    print(f"ingress: DNS readiness failed ({outcome})", flush=True)
    raise ValueError("DNS readiness not verified")


def response_evidence(status, headers):
    # Allowlisted metadata only: never emit raw headers, Location, cookies or body.
    ray = headers.get("CF-Ray", "")
    ray = ray if re.fullmatch(r"[a-fA-F0-9]{16,32}(?:-[A-Z]{3})?", ray) else "unavailable"
    mitigation = headers.get("cf-mitigated", "").lower() == "challenge"
    edge = headers.get("Server", "").lower() == "cloudflare"
    origin = headers.get("X-Thebe-Manager-Staging-Probe") is not None
    return (f"http={status} ray={ray} cloudflare-server={int(edge)} "
            f"challenge={int(mitigation)} probe-origin={int(origin)}")


def check_anonymous(path):
    url = "https://" + checks.HOST + path
    script = Path(__file__).with_name("manager_private_ingress_chromium.mjs")
    browser_env = {key: os.environ[key] for key in (
        "HOME", "PATH", "TMPDIR", "PLAYWRIGHT_BROWSERS_PATH", "MANAGER_BROWSER_ENGINE_ROOT"
    ) if key in os.environ}
    try:
        result = subprocess.run(["node", str(script), url], capture_output=True, text=True,
                                timeout=25, check=True, env=browser_env)
        response = json.loads(result.stdout)
        status, headers = response["status"], response["headers"]
    except subprocess.TimeoutExpired:
        raise ValueError("Chromium navigation timed out") from None
    except (OSError, subprocess.CalledProcessError, ValueError, KeyError, TypeError):
        raise ValueError("Chromium navigation failed") from None
    checks.require(type(status) is int and 100 <= status <= 599
                   and isinstance(headers, dict) and all(isinstance(v, str) for v in headers.values()),
                   "Invalid Chromium response evidence")
    print("ingress: Chromium response " + response_evidence(status, headers), flush=True)
    checks.require(access_intercepts(status, headers), "Cloudflare Access redirect not verified")


def teardown(client, attachment_attempted, probe_deployment_attempted, expected_domain=None,
             *, temporary_versions=None):
    temporary_versions = temporary_versions or {checks.PROBE_VERSION}
    domains = client.request("GET", DOMAINS)
    if domains:
        checks.require(attachment_attempted and len(domains) == 1 and exact_mapping(domains[0])
                       and (expected_domain is None or domains[0].get("id") == expected_domain),
                       "Unexpected domain inventory during teardown")
        client.request("DELETE", DOMAINS + "/" + domains[0]["id"])
    # Restore application bytes only after the temporary ingress is independently absent.
    for _ in range(8):
        dns = client.request("GET", DNS)
        if (client.request("GET", DOMAINS) == [] and client.request("GET", ROUTES) == []
                and not any(row.get("name") in (checks.HOST, "*.thebedesk-test.win") for row in dns)):
            break
        time.sleep(3)
    else:
        raise ValueError("Staging hostname removal unverified; do not restore application version")
    subdomain = client.request("GET", SUBDOMAIN)
    checks.require(subdomain.get("enabled") is False and subdomain.get("previews_enabled") is False,
                   "Unexpected public or preview endpoint before rollback")
    current = active_version(client)
    if probe_deployment_attempted and current in temporary_versions:
        client.request("POST", deploy.DEPLOY_PATH, deployment_payload(checks.ROLLBACK_VERSION))
        # The deployment inventory may briefly still report the inert version after publication.
        for _ in range(8):
            current = active_version(client)
            if current == checks.ROLLBACK_VERSION:
                break
            time.sleep(3)
    checks.require(current == checks.ROLLBACK_VERSION, "Rollback version differs")


def wait_interactive_evidence(token, sha, run_id, attempt, verify_current):
    receipt = (
        f"MANAGER_INERT_ACCESS_WITNESSED {run_id}/{attempt} {sha}\n"
        "ALLOWLISTED_TESTER_REACHED_INERT_PROBE\n"
        "UNLISTED_TEST_IDENTITY_DENIED"
    )
    wait_for_witnesses(token, run_id, attempt, verify_current, receipt)


class WitnessDeadlineExceeded(ValueError):
    pass


def wait_for_witnesses(token, run_id, attempt, verify_current, receipt):
    checks.require(re.fullmatch(r"[0-9]+", run_id) and re.fullmatch(r"[0-9]+", attempt),
                   "Invalid interactive run identity")
    started = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    query = urllib.parse.urlencode({"since": started, "per_page": 100})
    endpoint = "/issues/2599/comments?" + query
    deadline = time.monotonic() + INTERACTIVE_WINDOW_SECONDS
    print(f"ingress: interactive window open for up to {INTERACTIVE_WINDOW_SECONDS} seconds", flush=True)
    print("ingress: owner and reviewer receipt on issue #2599 after both observations:", flush=True)
    print(receipt, flush=True)
    while time.monotonic() < deadline:
        verify_current()
        comments = deploy.github_get(token, endpoint, response_type=list)
        checks.require(len(comments) < 100, "Interactive receipt inventory incomplete")
        witnessed = {
            entry.get("user", {}).get("login") for entry in comments
            if entry.get("issue_url") == deploy.GH_API + "/issues/2599"
            and (entry.get("created_at") or "") >= started
            and (entry.get("body") or "").strip() == receipt
        }
        if set(OWNER_REVIEWER) <= witnessed and time.monotonic() < deadline:
            print("ingress: owner and reviewer interactive receipts verified", flush=True)
            return
        time.sleep(min(10, max(0, deadline - time.monotonic())))
    raise WitnessDeadlineExceeded("Interactive Access receipts missing at deadline")


def run(client, verify_current, check_path=check_anonymous, check_dns=wait_dns_ready,
        *, interactive_evidence=None):
    preflight(client)
    verify_current()
    print("ingress: preflight passed", flush=True)
    attachment_attempted = False
    try:
        client.request("POST", deploy.DEPLOY_PATH, deployment_payload(checks.PROBE_VERSION))
        checks.require(active_version(client) == checks.PROBE_VERSION, "Inert deployment unverified")
        print("ingress: inert probe deployed", flush=True)
        verify_current()
        attachment_attempted = True
        result = client.request("PUT", DOMAINS, DOMAIN)
        checks.require(exact_mapping(result) and result.get("enabled") is True
                       and result.get("previews_enabled") is False, "Staging hostname attachment unverified")
        print("ingress: exact temporary hostname attached", flush=True)
        print("ingress: waiting for DNS readiness", flush=True)
        check_dns(client)
        verify_current()
        for index, path in enumerate(PATHS, start=1):
            print(f"ingress: checking anonymous path {index}", flush=True)
            check_path(path)
            print(f"ingress: anonymous path {index} intercepted", flush=True)
        if interactive_evidence is not None:
            interactive_evidence()
    finally:
        for signum in (signal.SIGINT, signal.SIGTERM):
            if signal.getsignal(signum) == interrupt_probe:
                signal.signal(signum, signal.SIG_IGN)
        print("ingress: teardown started", flush=True)
        teardown(client, attachment_attempted, probe_deployment_attempted=True)
        print("ingress: teardown verified", flush=True)
    return {"anonymous_paths_verified": len(PATHS), "hostname_removed": True,
            "rollback_version": checks.ROLLBACK_VERSION, "authenticated_paths_verified": False,
            "interactive_inert_access_attested": interactive_evidence is not None}



def functional_version_path():
    from manager_private_functional_preflight import CANDIDATE
    return deploy.VERSION_PATH + "/" + CANDIDATE + "?include=modules"



FUNCTIONAL_CHECKS = frozenset((
    "owner_invitation", "activation", "replay_denial", "manager_login",
    "assigned_dashboard", "foreign_workspace_denial", "branch_revocation",
    "suspension", "suspended_login_denial",
))


def wait_functional_evidence(token, sha, run_id, attempt, verify_current, fixture_id):
    from manager_private_functional_preflight import CANDIDATE

    checks.require(re.fullmatch(r"[a-f0-9-]{36}", fixture_id), "Invalid synthetic fixture identity")
    receipt = "\n".join((
        f"MANAGER_HOSTED_ACCEPTANCE_WITNESSED {run_id}/{attempt} {sha}",
        f"CANDIDATE {CANDIDATE}",
        f"FIXTURE {fixture_id}",
        *sorted(FUNCTIONAL_CHECKS),
    ))
    print(f"ingress: functional staging sign-in https://{checks.HOST}/auth", flush=True)
    wait_for_witnesses(token, run_id, attempt, verify_current, receipt)
    return dict.fromkeys(FUNCTIONAL_CHECKS, True)


def verify_fixture_seed(client, token, seed_run, fixture_id):
    checks.require(seed_run == FUNCTIONAL_SEED_RUN and fixture_id == FUNCTIONAL_FIXTURE,
                   "Unexpected protected fixture seed or fixture identity")
    receipt = deploy.github_get(token, f"/actions/runs/{seed_run}/attempts/{FUNCTIONAL_SEED_ATTEMPT}")
    checks.require(receipt.get("conclusion") == "success"
                   and receipt.get("status") == "completed"
                   and receipt.get("head_sha") == FUNCTIONAL_SEED_SHA
                   and receipt.get("run_attempt") == FUNCTIONAL_SEED_ATTEMPT
                   and receipt.get("event") == "workflow_dispatch"
                   and receipt.get("actor", {}).get("login") == "adinosassist-stack"
                   and receipt.get("path") == ".github/workflows/manager-functional-fixture.yml",
                   "Protected fixture seed run could not be verified")
    rows = client.request("POST", FIXTURE_D1_QUERY, fixture_query(fixture_id))
    checks.require(isinstance(rows, list) and len(rows) == 1 and rows[0].get("success") is True
                   and rows[0].get("results") == [{"id": fixture_id}],
                   "Hosted synthetic fixture does not match the empty-session baseline")

def run_functional(client, verify_current, verify_fixtures, accept,
                   *, check_path=check_anonymous, check_dns=wait_dns_ready):
    """Run inside a protected caller that authorizes and owns the synthetic fixture lifecycle."""
    from manager_private_functional_preflight import CANDIDATE, verify_candidate
    preflight(client, rollback_deployment=FUNCTIONAL_ROLLBACK)
    verify_candidate(client.request("GET", functional_version_path()))
    verify_fixtures()
    verify_current()
    attachment_attempted = False
    mapping_id = None
    try:
        client.request("POST", deploy.DEPLOY_PATH, deployment_payload(checks.PROBE_VERSION))
        checks.require(active_version(client) == checks.PROBE_VERSION, "Inert probe not active")
        verify_current()
        attachment_attempted = True
        mapping = client.request("PUT", DOMAINS, DOMAIN)
        checks.require(exact_mapping(mapping) and mapping.get("enabled") is True
                       and mapping.get("previews_enabled") is False, "Unexpected temporary mapping")
        mapping_id = mapping.get("id")
        checks.require(isinstance(mapping_id, str) and re.fullmatch(r"(?:[0-9a-f]{32}|[0-9a-f]{40})", mapping_id),
                       "Mapping ID missing")
        check_dns(client)
        for path in PATHS:
            check_path(path)
        verify_current()
        checks.require(active_version(client) == checks.PROBE_VERSION, "Inert deployment moved")
        client.request("POST", deploy.DEPLOY_PATH, deployment_payload(CANDIDATE))
        checks.require(active_version(client) == CANDIDATE, "Functional candidate not active")
        for path in PATHS:
            check_path(path)
        verify_current()
        acceptance = accept()
        checks.require(isinstance(acceptance, dict)
                       and set(acceptance) == FUNCTIONAL_CHECKS
                       and all(status is True for status in acceptance.values()),
                       "Hosted synthetic acceptance evidence incomplete")
    except WitnessDeadlineExceeded:
        print("ingress: functional witness deadline elapsed without both receipts", flush=True)
        raise
    finally:
        print("ingress: functional teardown started", flush=True)
        teardown(client, attachment_attempted, probe_deployment_attempted=True,
                 expected_domain=mapping_id, temporary_versions={checks.PROBE_VERSION, CANDIDATE})
        print("ingress: functional teardown verified", flush=True)
    return {"candidate": CANDIDATE, "hosted_acceptance_verified": True,
            "hostname_removed": True, "rollback_version": checks.ROLLBACK_VERSION}

def recover(client, verify_current):
    checks.require(active_version(client) == checks.PROBE_VERSION,
                   "The isolated inert probe is not active")
    domains = client.request("GET", DOMAINS)
    checks.require(domains == [] or (len(domains) == 1 and exact_mapping(domains[0])
                                     and domains[0].get("id") == RECOVERY_DOMAIN),
                   "The temporary mapping differs")
    verify_current()
    teardown(client, attachment_attempted=True, probe_deployment_attempted=True,
             expected_domain=RECOVERY_DOMAIN)
    return {"hostname_removed": True, "rollback_version": checks.ROLLBACK_VERSION,
            "access_evidence": "NOT_VERIFIED", "recovery_only": True}


def interrupt_probe(signum, frame):
    if signum == signal.SIGALRM:
        raise WitnessDeadlineExceeded("Interactive Access receipts missing at deadline")
    raise RuntimeError("Ingress execution interrupted")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("test", "interactive", "recover", "functional"), default="test")
    parser.add_argument("--sha", required=True)
    parser.add_argument("--owner", type=int, required=True)
    parser.add_argument("--reviewer", type=int, required=True)
    parser.add_argument("--fixture", default="")
    parser.add_argument("--seed-run", default="")
    args = parser.parse_args()
    try:
        print("ingress: authorization verification", flush=True)
        authorize(args, os.environ)
        print("ingress: authorization passed", flush=True)
        client = Cloudflare(os.environ.get("MANAGER_PRIVATE_INGRESS_TEST_TOKEN", ""),
                            functional=args.mode == "functional")
        token = os.environ["GH_TOKEN"]

        def verify_current():
            verify_main(token, args.sha)

        if args.mode == "recover":
            result = recover(client, verify_current)
        else:
            signal.signal(signal.SIGINT, interrupt_probe)
            signal.signal(signal.SIGTERM, interrupt_probe)
            interactive_evidence = None
            if args.mode == "interactive":
                run_id = os.environ["GITHUB_RUN_ID"]
                attempt = os.environ["GITHUB_RUN_ATTEMPT"]

                def interactive_evidence():
                    # Bound API reads as well as the poll loop. Disarm before teardown.
                    signal.signal(signal.SIGALRM, interrupt_probe)
                    signal.alarm(INTERACTIVE_WINDOW_SECONDS)
                    try:
                        wait_interactive_evidence(token, args.sha, run_id, attempt, verify_current)
                    finally:
                        signal.alarm(0)

            if args.mode == "functional":
                def accept():
                    signal.signal(signal.SIGALRM, interrupt_probe)
                    signal.alarm(INTERACTIVE_WINDOW_SECONDS)
                    try:
                        return wait_functional_evidence(token, args.sha, os.environ["GITHUB_RUN_ID"],
                                                        os.environ["GITHUB_RUN_ATTEMPT"], verify_current,
                                                        args.fixture)
                    finally:
                        signal.alarm(0)

                result = run_functional(client, verify_current,
                                        lambda: verify_fixture_seed(client, token, args.seed_run,
                                                                    args.fixture),
                                        accept)
            else:
                result = run(client, verify_current, interactive_evidence=interactive_evidence)
    except (RuntimeError, ValueError, TypeError, KeyError, OSError):
        raise SystemExit("Ingress test failed or teardown is uncertain. Verify isolated inventory before retrying.") from None
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
