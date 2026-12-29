"""Remove only the two pre-seeded Company Logo synthetic owners from isolated staging.

This workflow never deploys a Worker, attaches a hostname, changes DNS, or opens sign-in.
"""
import json
import os
import re
import subprocess
import urllib.error
import urllib.parse
import urllib.request

ACCOUNT = "ddd23cab31928a4bb3d4998df9b26d1d"
ZONE = "33e363d52b69c4a64dbb8a0891dbb3a9"
HOST = "company-logo-staging.thebedesk.com"
ACCESS_ID = "4dcb4a98-86c0-4a4a-bf0f-6049bba71064"
QUOTATION_HOST = "quotation-commercial-staging.thebedesk.com"
BROWSER = "bw-company-logo-browser-staging"
AUTH = "bw-company-logo-browser-auth-staging"
BROWSER_BASELINE = "7d5343c9-6eac-410c-bd7b-e73bc646af0b"
AUTH_BASELINE = "c5fce1fc-8921-4cd5-9abb-9ed1963f7140"
DB = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b"
BUCKET = "bw-company-logo-private-staging"
CLEANUP_AUTHORIZATION = "CLEANUP_SYNTHETIC_COMPANY_LOGO_OWNERS_ONLY"
FIXTURES = (
    {
        "tenant_id": "341982c4-88b9-4dbf-bd75-20497ff7310a",
        "tenant_name": "Synthetic Company Logo 1",
        "user_id": "12fa67ef-b2a9-4160-a954-8e812b06d33c",
    },
    {
        "tenant_id": "6394d38e-a7ca-485a-8073-9548289773f1",
        "tenant_name": "Synthetic Company Logo 2",
        "user_id": "d845cdfc-4c51-4ab8-8266-609da158a537",
    },
)
ORIGIN = "https://" + HOST
CLOUDFLARE = "https://api.cloudflare.com/client/v4"
ROOT = "/accounts/" + ACCOUNT
WORKER = ROOT + "/workers/scripts/"
DOMAINS = ROOT + "/workers/domains"
APPS = ROOT + "/access/apps"
D1 = ROOT + "/d1/database/" + DB
R2 = ROOT + "/r2/buckets/" + BUCKET
ASSET_ID = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
UUID = re.compile(r"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def require(value, message):
    if not value:
        raise RuntimeError(message)


def credential(name):
    token = os.environ.get(name, "")
    require(token and not re.search(r"\s", token), name + " missing or malformed")
    return token


def request(url, token, method="GET", body=None):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        url, headers=headers, method=method,
        data=None if body is None else json.dumps(body).encode(),
    )
    try:
        with OPENER.open(req, timeout=20) as response:
            raw = response.read()
            if method == "DELETE" and response.status in {200, 204} and not raw:
                return {"success": True, "result": None}
            return json.loads(raw)
    except urllib.error.HTTPError as error:
        raise RuntimeError("Cloudflare API HTTP " + str(error.code)) from None


def cf(path, token, method="GET", body=None):
    response = request(CLOUDFLARE + path, token, method, body)
    require(response.get("success") is True, "Cloudflare API rejected a read or cleanup request")
    return response


def current_main(source, token):
    url = "https://api.github.com/repos/adinosassist-stack/botswana-compliance-platform/branches/main"
    req = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    })
    try:
        with OPENER.open(req, timeout=20) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError("GitHub main readback HTTP " + str(error.code)) from None
    require(payload.get("commit", {}).get("sha") == source, "Main advanced")


def versions(name, token):
    return cf(WORKER + name + "/deployments", token)["result"]["deployments"][0]["versions"]


def verify_private(name, baseline, token):
    require(
        versions(name, token) == [{"version_id": baseline, "percentage": 100}],
        "Private Worker active version differs",
    )
    status = cf(WORKER + name + "/subdomain", token)["result"]
    require(status.get("enabled") is False and status.get("previews_enabled") is False,
            "Private Worker subdomain exposure differs")
    query = urllib.parse.urlencode({"service": name})
    require(cf(DOMAINS + "?" + query, token)["result"] == [],
            "Private Worker has a custom domain")
    deployed = cf(WORKER + name + "/versions/" + baseline, token)["result"]
    require(deployed.get("id") == baseline, "Private Worker version metadata differs")
    bindings = {item["name"]: item for item in deployed["resources"]["bindings"]}
    require(
        [(item["name"], item["id"]) for item in bindings.values() if item["type"] == "d1"] == [("DB", DB)],
        "Private Worker D1 binding differs",
    )
    if name == BROWSER:
        require(
            bindings.get("THEBE_COMPANY_LOGO_ENABLED", {}).get("text") == "false",
            "Company Logo feature flag is not disabled on the active Worker version",
        )
        require(
            bindings.get("COMPANY_LOGOS", {}).get("bucket_name") == BUCKET and
            bindings.get("STAGING_AUTH", {}).get("service") == AUTH,
            "Private Company Logo Worker bindings differ",
        )
        require(
            "LOGO_BROWSER_STAGING_TENANTS" not in bindings and
            "LOGO_BROWSER_STAGING_USERS" not in bindings,
            "Synthetic identity allowlists remain on the active Worker version",
        )


def exact_access_policy(token):
    app = cf(APPS + "/" + ACCESS_ID, token)["result"]
    require(
        app.get("domain") == HOST and app.get("type") == "self_hosted" and
        app.get("session_duration") == "15m",
        "Company Logo Access application differs",
    )
    destinations = app.get("destinations") or []
    require(
        len(destinations) == 1 and destinations[0].get("uri") == HOST and
        destinations[0].get("type") == "public" and not destinations[0].get("overrides"),
        "Company Logo Access destination differs",
    )
    quoted = urllib.parse.urlencode({"domain": QUOTATION_HOST, "exact": "true"})
    quotes = [
        row for row in cf(APPS + "?" + quoted, token)["result"]
        if row.get("domain") == QUOTATION_HOST
    ]
    require(len(quotes) == 1, "Quotation Access baseline missing")

    def sole_allow(app_id):
        rows = cf(APPS + "/" + app_id + "/policies", token)["result"]
        require(len(rows) == 1, "Unexpected Access policy count")
        policy = rows[0]
        identity = policy.get("include") or []
        require(
            policy.get("decision") == "allow" and len(identity) == 1 and
            set(identity[0]) == {"email"} and identity[0]["email"].get("email") and
            not policy.get("require") and not policy.get("exclude"),
            "Unexpected Access policy shape",
        )
        return identity[0]["email"]["email"]

    require(
        sole_allow(ACCESS_ID) == sole_allow(quotes[0]["id"]),
        "Company Logo Access tester differs from the approved quotation tester",
    )


def dns_records(token):
    query = urllib.parse.urlencode({"name": HOST})
    return cf("/zones/" + ZONE + "/dns_records?" + query, token)["result"]


def verify_private_bucket(token):
    require(cf(R2 + "/domains/custom", token)["result"]["domains"] == [],
            "Private logo bucket has a custom domain")
    require(cf(R2 + "/domains/managed", token)["result"]["enabled"] is False,
            "Private logo bucket managed domain is enabled")


def query(token, sql, params=None):
    body = {"sql": sql}
    if params is not None:
        body["params"] = list(params)
    results = cf(D1 + "/query", token, "POST", body)["result"]
    require(
        isinstance(results, list) and results and
        all(row.get("success") is True and isinstance(row.get("results"), list) for row in results),
        "Isolated D1 query failed",
    )
    return [row["results"] for row in results]


def expected_rows():
    ordered = sorted(FIXTURES, key=lambda item: item["tenant_id"])
    return {
        "identity": [{"database_id": DB}],
        "tenants": [{"id": item["tenant_id"], "name": item["tenant_name"]} for item in ordered],
        "users": [{
            "id": item["user_id"],
            "email": "company-logo-" + item["user_id"] + "@example.test",
        } for item in sorted(FIXTURES, key=lambda item: item["user_id"])],
        "memberships": [{
            "tenant_id": item["tenant_id"], "user_id": item["user_id"],
            "role": "owner", "status": "active",
        } for item in ordered],
    }


def fixture_snapshot(token):
    rows = query(token, """
SELECT database_id FROM company_logo_browser_staging_identity;
SELECT id, name FROM tenants ORDER BY id;
SELECT id, email FROM users ORDER BY id;
SELECT tenant_id, user_id, role, status FROM memberships ORDER BY tenant_id;
SELECT tenant_id, user_id FROM sessions ORDER BY tenant_id, user_id;
SELECT id, tenant_id, object_key FROM quotation_logo_assets ORDER BY tenant_id, id;
SELECT tenant_id, asset_id FROM quotation_logo_settings ORDER BY tenant_id;
PRAGMA foreign_key_check;
""")
    require(len(rows) == 8, "Unexpected isolated D1 readback shape")
    return {
        "identity": rows[0],
        "tenants": rows[1],
        "users": rows[2],
        "memberships": rows[3],
        "sessions": rows[4],
        "assets": rows[5],
        "settings": rows[6],
        "foreign_keys": rows[7],
    }


def validate_fixture_snapshot(snapshot):
    expected = expected_rows()
    for key, rows in expected.items():
        require(snapshot.get(key) == rows, "Synthetic Company Logo identity differs")
    pairs = {(item["tenant_id"], item["user_id"]) for item in FIXTURES}
    sessions = snapshot.get("sessions", [])
    require(len(sessions) <= 20, "Unexpected synthetic session count")
    require(
        all((row.get("tenant_id"), row.get("user_id")) in pairs for row in sessions),
        "Unexpected session outside the two synthetic owners",
    )
    assets = snapshot.get("assets", [])
    require(len(assets) <= 100, "Unexpected synthetic logo asset count")
    asset_pairs = set()
    object_keys = set()
    for row in assets:
        tenant_id = row.get("tenant_id")
        asset_id = row.get("id")
        key = row.get("object_key")
        require(
            tenant_id in {item["tenant_id"] for item in FIXTURES} and
            isinstance(asset_id, str) and ASSET_ID.fullmatch(asset_id) and
            key == "quotation-logos/" + tenant_id + "/" + asset_id,
            "Synthetic logo asset scope differs",
        )
        require(key not in object_keys, "Duplicate synthetic logo object key")
        object_keys.add(key)
        asset_pairs.add((tenant_id, asset_id))
    settings = snapshot.get("settings", [])
    require(len(settings) <= 2, "Unexpected synthetic logo settings count")
    setting_tenants = set()
    for row in settings:
        pair = (row.get("tenant_id"), row.get("asset_id"))
        require(pair in asset_pairs and pair[0] not in setting_tenants,
                "Synthetic logo settings reference differs")
        setting_tenants.add(pair[0])
    require(snapshot.get("foreign_keys") == [], "Isolated D1 foreign-key check failed")
    return {
        "sessions": len(sessions),
        "assets": len(assets),
        "settings": len(settings),
        "asset_keys": sorted(object_keys),
    }


def read_bucket_objects(token):
    result = cf(R2 + "/objects?per_page=100", token)
    require(not result.get("result_info", {}).get("is_truncated"),
            "Private logo bucket listing is truncated")
    objects = result["result"]
    require(isinstance(objects, list) and len(objects) <= 100,
            "Private logo bucket listing is unexpected")
    allowed_prefixes = tuple("quotation-logos/" + item["tenant_id"] + "/" for item in FIXTURES)
    keys = []
    for item in objects:
        key = item.get("key")
        require(
            isinstance(key, str) and key.startswith(allowed_prefixes) and
            ASSET_ID.fullmatch(key.rsplit("/", 1)[-1]) and key.count("/") == 2,
            "Private logo bucket contains an object outside the two synthetic tenants",
        )
        keys.append(key)
    require(len(keys) == len(set(keys)), "Private logo bucket returned duplicate object keys")
    return sorted(keys)


def verify_closed_environment(read, policy):
    exact_access_policy(policy)
    verify_private(AUTH, AUTH_BASELINE, read)
    verify_private(BROWSER, BROWSER_BASELINE, read)
    require(cf(DOMAINS + "?" + urllib.parse.urlencode({"hostname": HOST}), read)["result"] == [],
            "Company Logo staging hostname is attached")
    require(dns_records(policy) == [], "Company Logo staging DNS record remains")
    verify_private_bucket(read)


def delete_objects(keys, token):
    if keys:
        cf(R2 + "/objects", token, "DELETE", keys)
    require(read_bucket_objects(token) == [], "Synthetic logo object cleanup was not verified")


def delete_fixture_rows(write, read):
    first, second = sorted(FIXTURES, key=lambda item: item["tenant_id"])
    statements = [
        {"sql": "DELETE FROM quotation_logo_settings WHERE tenant_id IN (?, ?)",
         "params": [first["tenant_id"], second["tenant_id"]]},
        {"sql": "DELETE FROM quotation_logo_assets WHERE tenant_id IN (?, ?)",
         "params": [first["tenant_id"], second["tenant_id"]]},
        {"sql": "DELETE FROM sessions WHERE (tenant_id = ? AND user_id = ?) OR (tenant_id = ? AND user_id = ?)",
         "params": [first["tenant_id"], first["user_id"], second["tenant_id"], second["user_id"]]},
        {"sql": "DELETE FROM memberships WHERE (tenant_id = ? AND user_id = ?) OR (tenant_id = ? AND user_id = ?)",
         "params": [first["tenant_id"], first["user_id"], second["tenant_id"], second["user_id"]]},
        {"sql": "DELETE FROM users WHERE (id = ? AND email = ?) OR (id = ? AND email = ?)",
         "params": [
             first["user_id"], "company-logo-" + first["user_id"] + "@example.test",
             second["user_id"], "company-logo-" + second["user_id"] + "@example.test",
         ]},
        {"sql": "DELETE FROM tenants WHERE (id = ? AND name = ?) OR (id = ? AND name = ?)",
         "params": [
             first["tenant_id"], first["tenant_name"],
             second["tenant_id"], second["tenant_name"],
         ]},
    ]
    has_rate_limits = query(read, "SELECT name FROM sqlite_master WHERE name='auth_rate_limits'") == [
        [{"name": "auth_rate_limits"}],
    ]
    if has_rate_limits:
        statements.append({"sql": "DELETE FROM auth_rate_limits", "params": []})
    result = cf(D1 + "/query", write, "POST", {"batch": statements})["result"]
    require(
        isinstance(result, list) and len(result) == len(statements) and
        all(item.get("success") is True for item in result),
        "Synthetic Company Logo D1 cleanup failed",
    )
    remaining = query(read, """
SELECT count(*) AS count FROM tenants;
SELECT count(*) AS count FROM users;
SELECT count(*) AS count FROM memberships;
SELECT count(*) AS count FROM sessions;
SELECT count(*) AS count FROM quotation_logo_assets;
SELECT count(*) AS count FROM quotation_logo_settings;
PRAGMA foreign_key_check;
SELECT database_id FROM company_logo_browser_staging_identity;
""")
    require(
        remaining == [
            [{"count": 0}], [{"count": 0}], [{"count": 0}], [{"count": 0}],
            [{"count": 0}], [{"count": 0}], [], [{"database_id": DB}],
        ],
        "Synthetic Company Logo D1 cleanup readback differs",
    )
    if has_rate_limits:
        require(query(read, "SELECT count(*) AS count FROM auth_rate_limits") == [[{"count": 0}]],
                "Synthetic auth rate limit cleanup unverified")


def verify_authorization(value):
    require(value == CLEANUP_AUTHORIZATION, "Explicit cleanup authorization missing")


def run():
    verify_authorization(os.environ.get("LOGO_CLEANUP_AUTHORIZATION"))
    source = os.environ["EXPECTED_MAIN_SHA"]
    require(re.fullmatch(r"[a-f0-9]{40}", source),
            "Invalid expected main SHA")
    require(
        subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == source,
        "Checkout differs from expected main",
    )
    github = credential("GITHUB_TOKEN")
    read = credential("COMPANY_LOGO_STAGING_READ_TOKEN")
    policy = credential("COMPANY_LOGO_STAGING_ACCESS_DNS_READ_TOKEN")
    write = credential("COMPANY_LOGO_STAGING_D1_WRITE_TOKEN")
    cleanup = credential("COMPANY_LOGO_STAGING_R2_CLEANUP_TOKEN")

    current_main(source, github)
    verify_closed_environment(read, policy)
    require(cf(D1, read)["result"]["uuid"] == DB, "Isolated Company Logo D1 identity differs")
    snapshot = fixture_snapshot(read)
    details = validate_fixture_snapshot(snapshot)
    keys = read_bucket_objects(cleanup)
    recovery = cf(D1 + "/time_travel/bookmark", read)["result"]
    require(isinstance(recovery.get("bookmark"), str) and recovery["bookmark"],
            "Isolated D1 recovery bookmark unavailable")
    print(json.dumps({
        "phase": "preflight_verified",
        "sourceSha": source,
        "database": DB,
        "syntheticOwners": 2,
        "sessions": details["sessions"],
        "logoAssets": details["assets"],
        "logoSettings": details["settings"],
        "privateObjects": len(keys),
        "recoveryBookmark": "available",
    }), flush=True)

    # Re-read every safety boundary and the exact fixture set immediately before writes.
    current_main(source, github)
    verify_closed_environment(read, policy)
    require(cf(D1, read)["result"]["uuid"] == DB, "Isolated Company Logo D1 identity changed")
    require(fixture_snapshot(read) == snapshot, "Synthetic fixture rows changed after preflight")
    require(read_bucket_objects(cleanup) == keys, "Synthetic R2 objects changed after preflight")
    delete_objects(keys, cleanup)
    delete_fixture_rows(write, read)

    current_main(source, github)
    verify_closed_environment(read, policy)
    require(cf(D1, read)["result"]["uuid"] == DB, "Isolated Company Logo D1 identity changed after cleanup")
    require(read_bucket_objects(cleanup) == [], "Private logo bucket is not empty after cleanup")
    print(json.dumps({
        "phase": "cleanup_verified",
        "sourceSha": source,
        "syntheticTenantsRemoved": 2,
        "syntheticOwnersRemoved": 2,
        "syntheticSessionsRemoved": details["sessions"],
        "logoAssetsRemoved": details["assets"],
        "logoSettingsRemoved": details["settings"],
        "privateObjectsRemoved": len(keys),
        "hostnameAttached": False,
        "dnsRecordPresent": False,
        "browserWorkerAtDisabledBaseline": True,
        "featureFlagEnabled": False,
        "productionChanged": False,
    }), flush=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as error:
        reason = str(error)
        safe = (
            reason.startswith(("GitHub main readback HTTP ", "Cloudflare API HTTP ")) or
            reason in {
                "Main advanced", "Checkout differs from expected main",
                "Company Logo feature flag is not disabled on the active Worker version",
                "Company Logo staging hostname is attached",
                "Company Logo staging DNS record remains",
            }
        )
        print(reason if safe else "Company Logo synthetic-owner cleanup failed", flush=True)
        raise SystemExit(1)
