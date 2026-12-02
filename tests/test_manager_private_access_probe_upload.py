"""Offline-only checks for the Manager probe upload boundary."""
import base64
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "probe", ROOT / "scripts/manager-private-access-probe-upload.py"
)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ProbeUploadTests(unittest.TestCase):
    def test_package_contains_only_verified_module(self):
        package = probe.package()
        self.assertEqual(set(package), {"main_module", "compatibility_date", "modules", "bindings"})
        self.assertEqual(package["bindings"], [])
        self.assertEqual(len(package["modules"]), 1)
        self.assertEqual(base64.b64decode(package["modules"][0]["content_base64"]),
                         probe.MODULE.read_bytes())
        with patch.object(probe, "DIGEST", "0" * 64):
            with self.assertRaises(probe.deploy.Denied):
                probe.package()

    def test_transport_denies_deployment_hostname_and_other_writes(self):
        allowed = probe.UploadClient._allowed
        self.assertTrue(allowed("POST", probe.UPLOAD))
        for path in (probe.deploy.DEPLOY_PATH, probe.deploy.VERSION_PATH,
                     probe.deploy.ACCOUNT_PATH + "/workers/domains",
                     probe.deploy.ZONE_PATH + "/dns_records"):
            for method in ("POST", "PUT", "DELETE"):
                with self.subTest(method=method, path=path):
                    self.assertFalse(allowed(method, path))

    def test_stale_main_blocks_before_upload(self):
        client = Mock()
        with patch.object(probe, "inventory"):
            with self.assertRaises(probe.deploy.Denied):
                probe.upload(client, Mock(side_effect=probe.deploy.Denied("Main moved")))
        client.request.assert_not_called()
