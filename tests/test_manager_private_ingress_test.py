"""Offline tests for the temporary Access probe and teardown sequence."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import manager_private_ingress_test as runner


class Remote:
    def __init__(self):
        self.version = runner.checks.ROLLBACK_VERSION
        self.domains = []
        self.writes = []

    def request(self, method, path, body=None):
        if method == "GET":
            return {
                runner.DOMAINS: self.domains,
                runner.DNS: [],
                runner.ROUTES: [],
                runner.SUBDOMAIN: {"enabled": False, "previews_enabled": False},
                runner.deploy.DEPLOY_PATH: [{"versions": [{"version_id": self.version, "percentage": 100}]}],
            }[path]
        self.writes.append((method, path))
        if method == "POST":
            assert not self.domains
            self.version = body["versions"][0]["version_id"]
        elif method == "PUT":
            assert self.version == runner.checks.PROBE_VERSION
            self.domains = [{**body, "id": "e" * 32}]
            return self.domains[0]
        elif method == "DELETE":
            assert path == runner.DOMAINS + "/" + "e" * 32
            self.domains = []


class IngressTests(unittest.TestCase):
    def test_seven_paths_run_only_after_probe_deployment_and_attachment(self):
        remote = Remote()
        observed = []

        def check(path):
            self.assertEqual(remote.version, runner.checks.PROBE_VERSION)
            self.assertEqual(len(remote.domains), 1)
            observed.append(path)

        with patch.object(runner, "preflight"):
            result = runner.run(remote, lambda: None, check)
        self.assertEqual(tuple(observed), runner.PATHS)
        self.assertTrue(result["hostname_removed"])
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
        self.assertEqual([x[0] for x in remote.writes], ["POST", "PUT", "DELETE", "POST"])

    def test_probe_error_still_removes_mapping_before_restoring(self):
        remote = Remote()
        with patch.object(runner, "preflight"):
            with self.assertRaisesRegex(ValueError, "validation failed"):
                runner.run(remote, lambda: None, self.reject_path)
        self.assertEqual([x[0] for x in remote.writes], ["POST", "PUT", "DELETE", "POST"])

    def test_foreign_mapping_blocks_rollback(self):
        remote = Remote()
        remote.version = runner.checks.PROBE_VERSION
        remote.domains = [{"hostname": "unrelated.example"}]
        with self.assertRaisesRegex(ValueError, "Unexpected domain"):
            runner.teardown(remote, True, True)
        self.assertEqual(remote.writes, [])
        self.assertEqual(remote.version, runner.checks.PROBE_VERSION)

    def test_only_pinned_access_intercept_passes(self):
        location = "https://" + runner.checks.ACCESS_ORIGIN + "/cdn-cgi/access/login/" + runner.checks.HOST
        self.assertTrue(runner.access_intercepts(302, {"Location": location}))
        self.assertFalse(runner.access_intercepts(302, {"Location": location.replace(".com", ".com.invalid")}))
        self.assertFalse(runner.access_intercepts(404, {}))
        with self.assertRaisesRegex(ValueError, "reached"):
            runner.access_intercepts(404, {"X-Thebe-Manager-Staging-Probe": "inert-origin"})

    @staticmethod
    def reject_path(path):
        raise ValueError("validation failed")
