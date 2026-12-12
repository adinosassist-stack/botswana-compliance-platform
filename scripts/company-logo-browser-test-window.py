"""Open and retire one protected, synthetic Company Logo browser test window."""
import json
import os
import re
import signal
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ACCOUNT = "ddd23cab31928a4bb3d4998df9b26d1d"
ZONE = "33e363d52b69c4a64dbb8a0891dbb3a9"
HOST = "company-logo-staging.thebedesk.com"
ACCESS_ID = "4dcb4a98-86c0-4a4a-bf0f-6049bba71064"
ACCESS_TEAM = "patient-night-bd34.cloudflareaccess.com"
DNS_READY_SECONDS = 300
QUOTATION_HOST = "quotation-commercial-staging.thebedesk.com"
BROWSER = "bw-company-logo-browser-staging"
AUTH = "bw-company-logo-browser-auth-staging"
BROWSER_BASELINE = "7d5343c9-6eac-410c-bd7b-e73bc646af0b"
AUTH_BASELINE = "c5fce1fc-8921-4cd5-9abb-9ed1963f7140"
DB = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b"
BUCKET = "bw-company-logo-private-staging"
TENANTS = ("341982c4-88b9-4dbf-bd75-20497ff7310a", "6394d38e-a7ca-485a-8073-9548289773f1")
USERS = ("12fa67ef-b2a9-4160-a954-8e812b06d33c", "d845cdfc-4c51-4ab8-8266-609da158a537")
ORIGIN = "https://" + HOST
CLOUDFLARE = "https://api.cloudflare.com/client/v4"
ROOT = "/accounts/" + ACCOUNT
WORKER = ROOT + "/workers/scripts/"
DOMAINS = ROOT + "/workers/domains"
APPS = ROOT + "/access/apps"
D1 = ROOT + "/d1/database/" + DB
R2 = ROOT + "/r2/buckets/" + BUCKET
CONFIG = "cloudflare/wrangler.company-logo-browser-staging.toml"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

OPENER = urllib.request.build_opener(NoRedirect())

def require(value, message):
    if not value:
        raise RuntimeError(message)

def credential(name):
    token = os.environ.get(name, "")
    require(token and not re.search(r"\s", token), name + " missing or malformed")
    return token

def request(url, token, label, method="GET", body=None):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, headers=headers, method=method,
                                 data=None if body is None else json.dumps(body).encode())
    try:
        with OPENER.open(req, timeout=20) as response:
            raw = response.read()
            if method == "DELETE" and response.status in {200, 204} and not raw:
                return {"success": True, "result": None}
            return json.loads(raw)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{label} HTTP {error.code}") from None

def cf(path, token, method="GET", body=None):
    response = request(CLOUDFLARE + path, token, method + " " + path.split("?")[0], method, body)
    require(response.get("success") is True, "Cloudflare rejected " + method + " " + path.split("?")[0])
    return response

def exact_policy(token):
    app = cf(APPS + "/" + ACCESS_ID, token)["result"]
    require(app.get("domain") == HOST and app.get("type") == "self_hosted" and
            app.get("session_duration") == "15m", "Logo Access app differs")
    destinations = app.get("destinations") or []
    require(len(destinations) == 1 and destinations[0].get("uri") == HOST and
            destinations[0].get("type") == "public" and not destinations[0].get("overrides"),
            "Logo Access destination or overrides differ")
    quoted = urllib.parse.urlencode({"domain": QUOTATION_HOST, "exact": "true"})
    quotes = [row for row in cf(APPS + "?" + quoted, token)["result"] if row.get("domain") == QUOTATION_HOST]
    require(len(quotes) == 1, "Quotation Access baseline missing")
    def sole_allow(app_id):
        rows = cf(APPS + "/" + app_id + "/policies", token)["result"]
        require(len(rows) == 1, "Unexpected Access policy count")
        policy = rows[0]
        identity = policy.get("include") or []
        require(policy.get("decision") == "allow" and len(identity) == 1 and
                set(identity[0]) == {"email"} and identity[0]["email"].get("email") and
                not policy.get("require") and not policy.get("exclude"), "Unexpected Access policy shape")
        return identity[0]["email"]["email"]
    require(sole_allow(ACCESS_ID) == sole_allow(quotes[0]["id"]), "Logo tester differs from approved quotation tester")

def current_main(source, token):
    url = "https://api.github.com/repos/adinosassist-stack/botswana-compliance-platform/branches/main"
    require(request(url, token, "GitHub main")["commit"]["sha"] == source, "Main advanced")

def domains(token):
    query = urllib.parse.urlencode({"hostname": HOST})
    return cf(DOMAINS + "?" + query, token)["result"]

def dns(token):
    query = urllib.parse.urlencode({"name": HOST})
    return cf("/zones/" + ZONE + "/dns_records?" + query, token)["result"]

def versions(name, token):
    return cf(WORKER + name + "/deployments", token)["result"]["deployments"][0]["versions"]

def verify_private(name, baseline, token):
    require(versions(name, token) == [{"version_id": baseline, "percentage": 100}], "Private Worker version differs")
    status = cf(WORKER + name + "/subdomain", token)["result"]
    require(status["enabled"] is False and status["previews_enabled"] is False, "Worker subdomain exposure differs")
    query = urllib.parse.urlencode({"service": name})
    require(cf(DOMAINS + "?" + query, token)["result"] == [], "Worker already has a domain")
    # Script settings can describe the latest upload after rolling traffic back.
    deployed = cf(WORKER + name + "/versions/" + baseline, token)["result"]
    require(deployed.get("id") == baseline, "Private Worker version metadata differs")
    bindings = {b["name"]: b for b in deployed["resources"]["bindings"]}
    require([(b["name"], b["id"]) for b in bindings.values() if b["type"] == "d1"] == [("DB", DB)],
            "Worker D1 binding differs")
    if name == BROWSER:
        require(bindings["THEBE_COMPANY_LOGO_ENABLED"]["text"] == "false" and
                bindings["COMPANY_LOGOS"]["bucket_name"] == BUCKET and bindings["STAGING_AUTH"]["service"] == AUTH,
                "Browser staging bindings differ")

def query(token, sql, params=None):
    body = {"sql": sql}
    if params is not None:
        body["params"] = list(params)
    results = cf(D1 + "/query", token, "POST", body)["result"]
    require(results and all(row.get("success") is True for row in results), "D1 query failed")
    return [row["results"] for row in results]

def fixture_baseline(token):
    require(query(token, "SELECT count(*) AS count FROM auth_rate_limits") == [[{"count": 0}]],
            "Synthetic auth rate limits are not empty")
    result = query(token, "SELECT database_id FROM company_logo_browser_staging_identity; "
                   "SELECT tenant_id, user_id FROM memberships WHERE role='owner' AND status='active' ORDER BY tenant_id; "
                   "SELECT (SELECT count(*) FROM tenants) AS tenants, (SELECT count(*) FROM users) AS users, "
                   "(SELECT count(*) FROM memberships) AS memberships, (SELECT count(*) FROM sessions) AS sessions, "
                   "(SELECT count(*) FROM quotation_logo_assets) AS assets, "
                   "(SELECT count(*) FROM quotation_logo_settings) AS settings; PRAGMA foreign_key_check")
    expected = [{"tenant_id": tenant, "user_id": user} for tenant, user in zip(TENANTS, USERS)]
    require(result == [[{"database_id": DB}], expected,
                       [{"tenants": 2, "users": 2, "memberships": 2, "sessions": 0, "assets": 0, "settings": 0}], []],
            "Synthetic fixture baseline differs")

def public_dns_ready():
    # A Worker custom hostname may publish either address family. Check both
    # independently so an empty A response does not hide a valid AAAA record.
    for record, record_type in (("A", 1), ("AAAA", 28)):
        query = urllib.parse.urlencode({"name": HOST, "type": record})
        req = urllib.request.Request("https://cloudflare-dns.com/dns-query?" + query,
                                     headers={"Accept": "application/dns-json"})
        try:
            with OPENER.open(req, timeout=10) as response:
                payload = json.load(response)
        except (OSError, ValueError):
            # A transient failure for one query must not prevent checking the
            # other address family. The caller continues polling if neither works.
            continue
        if payload.get("Status") == 0 and any(
            row.get("type") == record_type for row in payload.get("Answer", [])
        ):
            return True
    return False

def chromium_access_response(path):
    probe = Path(__file__).with_name("manager_private_ingress_chromium.mjs")
    browser_env = {key: os.environ[key] for key in (
        "HOME", "PATH", "TMPDIR", "PLAYWRIGHT_BROWSERS_PATH", "MANAGER_BROWSER_ENGINE_ROOT"
    ) if key in os.environ}
    try:
        result = subprocess.run(["node", str(probe), ORIGIN + path], capture_output=True,
                                text=True, timeout=20, check=True, env=browser_env)
        payload = json.loads(result.stdout)
        status, headers = payload["status"], payload["headers"]
        if type(status) is not int or not 100 <= status <= 599 or not isinstance(headers, dict):
            raise ValueError("Invalid navigation response")
        if not all(isinstance(value, str) for value in headers.values()):
            raise ValueError("Invalid navigation headers")
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        raise RuntimeError("Anonymous Chromium navigation failed") from None
    return status, headers

def anonymous_denied(diagnostics=None):
    for path in ("/app/settings/company-logo/sign-in", "/app/settings/company-logo", "/api/quotation/logo"):
        try:
            status, headers = chromium_access_response(path)
        except RuntimeError:
            if diagnostics is not None:
                diagnostics.append({"route": path, "reason": "chromium_navigation_failed"})
            raise
        redirect = urllib.parse.urlsplit(headers.get("Location", ""))
        valid_status = status in {302, 303, 307, 308}
        valid_origin = redirect.scheme == "https" and redirect.netloc == ACCESS_TEAM
        valid_path = redirect.path == "/cdn-cgi/access/login/" + HOST
        if not (valid_status and valid_origin and valid_path):
            if diagnostics is not None:
                details = {"route": path, "status": status,
                           "expectedAccessOrigin": valid_origin, "expectedAccessPath": valid_path,
                           "cloudflareChallenge": headers.get("cf-mitigated", "").lower() == "challenge"}
                ray = headers.get("CF-Ray", "")
                if re.fullmatch(r"[a-fA-F0-9]{16,32}(?:-[A-Z]{3})?", ray):
                    details["cloudflareRay"] = ray
                diagnostics.append(details)
            return False
    return True

def wait_for_anonymous_access(seconds, failure):
    diagnostics = []
    def check():
        diagnostics.clear()
        return anonymous_denied(diagnostics)
    try:
        wait_until(check, seconds, failure=failure)
    except RuntimeError:
        print(json.dumps({"phase": "anonymous_access_unverified", "lastProbe": diagnostics}), flush=True)
        raise

def wait_until(check, seconds, interval=3, failure="Expected staging state was not verified"):
    end = time.monotonic() + seconds
    last_error = None
    while time.monotonic() < end:
        try:
            if check():
                return
        except (RuntimeError, OSError) as error:
            last_error = error
        time.sleep(interval)
    raise RuntimeError(failure) from last_error

def delete_fixture_objects(token):
    for tenant in TENANTS:
        prefix = "quotation-logos/" + tenant + "/"
        path = R2 + "/objects"
        listing = path + "?" + urllib.parse.urlencode({"prefix": prefix, "per_page": 100})
        page = cf(listing, token)
        require(not page.get("result_info", {}).get("is_truncated"), "Fixture object list is truncated")
        keys = [row["key"] for row in page["result"]]
        require(all(key.startswith(prefix) for key in keys), "Unexpected object key in fixture prefix")
        if keys:
            cf(path, token, "DELETE", keys)
        require(cf(listing, token)["result"] == [], "Fixture object cleanup unverified")

def remove_fixtures(write, read):
    batch = [{"sql": "DELETE FROM auth_rate_limits", "params": []}]
    for tenant, user in zip(TENANTS, USERS):
        for statement, params in (
            ("DELETE FROM quotation_logo_settings WHERE tenant_id=?", [tenant]),
            ("DELETE FROM quotation_logo_assets WHERE tenant_id=?", [tenant]),
            ("DELETE FROM sessions WHERE tenant_id=? AND user_id=?", [tenant, user]),
            ("DELETE FROM memberships WHERE tenant_id=? AND user_id=?", [tenant, user]),
            ("DELETE FROM users WHERE id=? AND email=?", [user, "company-logo-" + user + "@example.test"]),
            ("DELETE FROM tenants WHERE id=? AND name IN ('Synthetic Company Logo 1','Synthetic Company Logo 2')", [tenant]),
        ):
            batch.append({"sql": statement, "params": params})
    result = cf(D1 + "/query", write, "POST", {"batch": batch})["result"]
    require(result and all(item.get("success") is True for item in result), "Fixture cleanup failed")
    counts = query(read, "SELECT (SELECT count(*) FROM tenants) AS tenants, (SELECT count(*) FROM users) AS users, "
                   "(SELECT count(*) FROM memberships) AS memberships, (SELECT count(*) FROM sessions) AS sessions, "
                   "(SELECT count(*) FROM quotation_logo_assets) AS assets, "
                   "(SELECT count(*) FROM quotation_logo_settings) AS settings; PRAGMA foreign_key_check")
    require(counts == [[{"tenants": 0, "users": 0, "memberships": 0, "sessions": 0, "assets": 0, "settings": 0}], []],
            "Fixture cleanup or foreign-key verification failed")
    require(query(read, "SELECT count(*) AS count FROM auth_rate_limits") == [[{"count": 0}]],
            "Synthetic auth rate limit cleanup unverified")

def run():
    source = os.environ["EXPECTED_MAIN_SHA"]
    require(re.fullmatch(r"[a-f0-9]{40}", source), "Invalid source SHA")
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == source, "Checkout differs")
    github = credential("GITHUB_TOKEN")
    read = credential("COMPANY_LOGO_STAGING_READ_TOKEN")
    deploy = credential("CLOUDFLARE_API_TOKEN")
    policy = credential("COMPANY_LOGO_STAGING_ACCESS_DNS_READ_TOKEN")
    write = credential("COMPANY_LOGO_STAGING_D1_WRITE_TOKEN")
    cleanup = credential("COMPANY_LOGO_STAGING_R2_CLEANUP_TOKEN")

    current_main(source, github)
    exact_policy(policy)
    verify_private(AUTH, AUTH_BASELINE, read)
    verify_private(BROWSER, BROWSER_BASELINE, read)
    fixture_baseline(read)
    require(domains(read) == [] and dns(policy) == [], "Staging hostname is already attached")
    require(cf(R2 + "/domains/custom", read)["result"]["domains"] == [] and
            cf(R2 + "/domains/managed", read)["result"]["enabled"] is False, "Staging bucket is public")
    require(cf(R2 + "/objects?per_page=1", cleanup)["result"] == [], "Isolated logo bucket is not empty")
    before = cf(D1 + "/time_travel/bookmark", read)["result"]
    require(before.get("bookmark"), "Time Travel bookmark unavailable")
    print(json.dumps({"phase": "preflight", "database": DB, "recoveryTime": datetime.now(timezone.utc).isoformat()}), flush=True)

    attached = False
    activation_attempted = False
    try:
        current_main(source, github)
        exact_policy(policy)
        attached = True
        result = cf(DOMAINS, deploy, "PUT", {
            "hostname": HOST, "service": BROWSER, "zone_id": ZONE, "enabled": True, "previews_enabled": False,
        })["result"]
        require(result.get("hostname") == HOST and result.get("service") == BROWSER and result.get("id"),
                "Worker domain attachment differs")
        print("Waiting for public staging DNS and anonymous Access redirects; logo access remains disabled.", flush=True)
        deadline = time.monotonic() + DNS_READY_SECONDS
        wait_until(public_dns_ready, DNS_READY_SECONDS,
                   failure="Company Logo staging public DNS did not resolve before activation")
        wait_for_anonymous_access(max(0, deadline - time.monotonic()),
                                  "Company Logo staging DNS resolved but anonymous Access redirects were not verified")
        print("Public staging DNS and anonymous Access redirects verified.", flush=True)
        exact_policy(policy)
        current_main(source, github)
        expiry = datetime.now(timezone.utc) + timedelta(minutes=10)
        expiry_text = expiry.isoformat()
        activation_attempted = True
        deploy_env = {key: value for key, value in os.environ.items() if key not in {
            "GITHUB_TOKEN", "COMPANY_LOGO_STAGING_READ_TOKEN", "COMPANY_LOGO_STAGING_ACCESS_DNS_READ_TOKEN",
            "COMPANY_LOGO_STAGING_D1_WRITE_TOKEN", "COMPANY_LOGO_STAGING_R2_CLEANUP_TOKEN",
        }}
        subprocess.run(["npx", "--no-install", "wrangler", "deploy", "--config", CONFIG,
                        "--var", "THEBE_COMPANY_LOGO_ENABLED:true",
                        "--var", "LOGO_BROWSER_STAGING_TENANTS:" + ",".join(TENANTS),
                        "--var", "LOGO_BROWSER_STAGING_USERS:" + ",".join(USERS),
                        "--var", "LOGO_BROWSER_STAGING_EXPIRES_AT:" + expiry_text],
                       env=deploy_env, check=True, timeout=120)
        binding = {b["name"]: b for b in cf(WORKER + BROWSER + "/settings", read)["result"]["bindings"]}
        require(binding["THEBE_COMPANY_LOGO_ENABLED"]["text"] == "true" and
                binding["LOGO_BROWSER_STAGING_EXPIRES_AT"]["text"] == expiry_text,
                "Enabled test window bindings differ")
        exact_policy(policy)
        if domains(read) == []:
            reattached = cf(DOMAINS, deploy, "PUT", {
                "hostname": HOST, "service": BROWSER, "zone_id": ZONE, "enabled": True, "previews_enabled": False,
            })["result"]
            require(reattached.get("hostname") == HOST and reattached.get("service") == BROWSER,
                    "Worker domain reattachment differs")
        wait_for_anonymous_access(30, "Company Logo staging anonymous Access failed after activation")
        print(json.dumps({"phase": "browser_window_ready", "signIn": ORIGIN + "/app/settings/company-logo/sign-in",
                          "expiresAt": expiry_text}), flush=True)
        while datetime.now(timezone.utc) < expiry:
            exact_policy(policy)
            require(anonymous_denied(), "Anonymous Access redirect changed")
            time.sleep(15)
    finally:
        for name in (signal.SIGINT, signal.SIGTERM):
            signal.signal(name, signal.SIG_IGN)
        errors = []
        if attached:
            try:
                records = domains(read)
                require(all(item.get("hostname") == HOST and item.get("service") == BROWSER and
                            item.get("zone_id") == ZONE and item.get("id") for item in records),
                        "Cannot safely detach unexpected hostname binding")
                for record in records:
                    cf(DOMAINS + "/" + record["id"], deploy, "DELETE")
            except Exception as error:
                errors.append("Hostname removal: " + type(error).__name__)
        if activation_attempted:
            try:
                cf(WORKER + BROWSER + "/deployments", deploy, "POST", {
                    "strategy": "percentage", "versions": [{"version_id": BROWSER_BASELINE, "percentage": 100}],
                })
                wait_until(lambda: versions(BROWSER, read) == [{"version_id": BROWSER_BASELINE, "percentage": 100}], 45)
            except Exception as error:
                errors.append("Worker rollback: " + type(error).__name__)
        if attached:
            try:
                wait_until(lambda: domains(read) == [] and dns(policy) == [], 45)
                verify_private(BROWSER, BROWSER_BASELINE, read)
                verify_private(AUTH, AUTH_BASELINE, read)
                print("Hostname and DNS removed; disabled browser Worker restored.", flush=True)
            except Exception as error:
                errors.append("Ingress and rollback verification: " + type(error).__name__)
        if activation_attempted and not errors:
            try:
                delete_fixture_objects(cleanup)
                remove_fixtures(write, read)
                print("Synthetic logo objects, owners and sessions removed.", flush=True)
            except Exception as error:
                errors.append("Fixture cleanup: " + type(error).__name__)
        require(not errors, "; ".join(errors))

def interrupted(signum, _frame):
    raise InterruptedError(f"Test window interrupted ({signum})")

if __name__ == "__main__":
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, interrupted)
    run()
