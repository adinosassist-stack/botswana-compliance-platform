"""Offline tests for evidence before Manager ingress is attached."""
import base64
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import manager_private_ingress_preflight as preflight


class ManagerIngressEvidenceTests(unittest.TestCase):
    def test_probe_requires_matching_bytes_and_explicit_empty_bindings(self):
        source = ROOT / "cloudflare/staging/manager-staging-access-probe.mjs"
        version = {
            "id": preflight.PROBE_VERSION, "main_module": "worker.js",
            "compatibility_date": "2026-09-03", "urls": [],
            "modules": [{
                "name": "worker.js", "content_type": "application/javascript+module",
                "content_base64": base64.b64encode(source.read_bytes()).decode("ascii"),
            }],
        }
        detail = {"id": preflight.PROBE_VERSION, "resources": {"bindings": []}}
        preflight.verify_probe(version, detail)
        with self.assertRaisesRegex(ValueError, "zero bindings"):
            preflight.verify_probe(version, {**detail, "resources": {}})
        with self.assertRaisesRegex(ValueError, "Unexpected probe version"):
            preflight.verify_probe(version, {**detail, "id": preflight.ROLLBACK_VERSION})
        version["modules"][0]["content_base64"] = "YQ=="
        with self.assertRaisesRegex(ValueError, "checksum"):
            preflight.verify_probe(version, detail)

    def test_access_requires_the_reviewed_tester_and_default_deny(self):
        app = {
            "id": preflight.ACCESS_APP, "type": "self_hosted", "domain": preflight.HOST,
            "destinations": [{"type": "public", "uri": preflight.HOST}],
            "policies": [{"id": preflight.ACCESS_POLICY}], "allowed_idps": [preflight.ACCESS_IDP],
        }
        policy = {"id": preflight.ACCESS_POLICY, "decision": "allow", "exclude": [],
                  "require": [], "include": [{"email": {"email": preflight.ACCESS_TESTER}}]}
        idp = {"id": preflight.ACCESS_IDP, "type": "onetimepin"}
        organization = {"auth_domain": preflight.ACCESS_ORIGIN, "deny_unmatched_requests": True}
        preflight.verify_access(app, policy, idp, organization)
        with self.assertRaisesRegex(ValueError, "policy"):
            preflight.verify_access(app, {**policy, "include": [{"everyone": {}}]}, idp, organization)
        with self.assertRaisesRegex(ValueError, "organization"):
            preflight.verify_access(app, policy, idp, {**organization, "deny_unmatched_requests": False})

    def test_rollback_rejects_a_wildcard_dns_record_or_changed_version(self):
        subdomain = {"enabled": False, "previews_enabled": False}
        deployments = [{"id": preflight.ROLLBACK_DEPLOYMENT,
                        "versions": [{"version_id": preflight.ROLLBACK_VERSION, "percentage": 100}]}]
        history = [{"id": "previous-deployment", "versions": []}]
        preflight.verify_rollback(deployments + history, subdomain, [], [], [])
        with self.assertRaisesRegex(ValueError, "Rollback"):
            preflight.verify_rollback(history + deployments, subdomain, [], [], [])
        with self.assertRaisesRegex(ValueError, "DNS"):
            preflight.verify_rollback(deployments, subdomain, [], [], [{"name": "*.thebedesk-test.win"}])
        with self.assertRaisesRegex(ValueError, "Rollback"):
            preflight.verify_rollback([], subdomain, [], [], [])
