"""Read-only evidence required before attaching the Manager staging hostname."""
import base64
import binascii
import hashlib

PROBE_VERSION = "ef4e13fe-6193-4362-b249-1ac8f4e8fbf0"
PROBE_SHA256 = "df651b9d2c6e22207a58e95213aeb5425dd9cf8685c8fb10c6a1d2c1702ecf12"
ROLLBACK_DEPLOYMENT = "8c7e7ee0-6727-4f7b-a1b9-1b1c34f5d501"
ROLLBACK_VERSION = "89f74c38-6b18-4fa1-947a-a3f9c1defd50"
HOST = "manager-staging.thebedesk-test.win"
ACCESS_APP = "fa020bbc-0407-40f0-873e-e79537dcf021"
ACCESS_POLICY = "6fc750df-7e40-492f-845d-47e6e5deab0b"
ACCESS_IDP = "a8fac234-02d0-4f3e-a821-471cf4eee7f8"
ACCESS_ORIGIN = "rapid-surf-c481.cloudflareaccess.com"
ACCESS_TESTER = "banabothem@yahoo.com"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_probe(version, script_version):
    require(version.get("id") == script_version.get("id") == PROBE_VERSION,
            "Unexpected probe version")
    require(version.get("main_module") == "worker.js"
            and version.get("compatibility_date") == "2026-09-03"
            and version.get("urls") == [] and not version.get("deployed_on"),
            "Probe runtime or ingress differs")
    require((script_version.get("resources") or {}).get("bindings") == [],
            "Explicit zero bindings required")
    modules = version.get("modules")
    require(isinstance(modules, list) and len(modules) == 1,
            "Expected exactly one probe module")
    module = modules[0]
    require(module.get("name") == "worker.js"
            and module.get("content_type") == "application/javascript+module",
            "Unexpected probe module")
    try:
        content = base64.b64decode(module["content_base64"], validate=True)
    except (KeyError, TypeError, ValueError, binascii.Error):
        raise ValueError("Invalid probe module bytes") from None
    require(hashlib.sha256(content).hexdigest() == PROBE_SHA256,
            "Probe checksum differs")


def verify_access(app, policy, idp, organization):
    require(app.get("id") == ACCESS_APP and app.get("type") == "self_hosted"
            and app.get("domain") == HOST
            and app.get("destinations") == [{"type": "public", "uri": HOST}]
            and [row.get("id") for row in app.get("policies", [])] == [ACCESS_POLICY]
            and app.get("allowed_idps") == [ACCESS_IDP], "Access application differs")
    require(policy.get("id") == ACCESS_POLICY and policy.get("decision") == "allow"
            and policy.get("include") == [{"email": {"email": ACCESS_TESTER}}]
            and policy.get("exclude") == [] and policy.get("require") == [],
            "Access policy differs")
    require(idp.get("id") == ACCESS_IDP and idp.get("type") == "onetimepin",
            "Access identity provider differs")
    require(organization.get("auth_domain") == ACCESS_ORIGIN
            and organization.get("deny_unmatched_requests") is True,
            "Access organization enforcement differs")


def verify_rollback(deployments, subdomain, domains, routes, dns, *, deployment_id=None):
    require(bool(deployments)
            and deployments[0].get("id") == (deployment_id or ROLLBACK_DEPLOYMENT)
            and deployments[0].get("versions") ==
            [{"version_id": ROLLBACK_VERSION, "percentage": 100}],
            "Rollback deployment differs")
    require(subdomain.get("enabled") is False
            and subdomain.get("previews_enabled") is False,
            "Public or preview URL enabled")
    require(domains == [] and routes == [], "Existing Worker ingress found")
    require(isinstance(dns, list) and not any(
        record.get("name") in (HOST, "*.thebedesk-test.win") for record in dns
    ), "Exact or wildcard staging DNS found")
