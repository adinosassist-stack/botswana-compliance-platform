import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / "scripts" / "company-logo-browser-fixture-cleanup.py"
spec = importlib.util.spec_from_file_location("company_logo_fixture_cleanup", script)
cleanup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cleanup)


def valid_snapshot():
    expected = cleanup.expected_rows()
    return {
        **expected,
        "sessions": [],
        "assets": [],
        "settings": [],
        "foreign_keys": [],
    }


class TestCleanupScope(unittest.TestCase):
    def test_requires_the_explicit_cleanup_authorization(self):
        cleanup.verify_authorization("CLEANUP_SYNTHETIC_COMPANY_LOGO_OWNERS_ONLY")
        with self.assertRaisesRegex(RuntimeError, "Explicit cleanup authorization missing"):
            cleanup.verify_authorization("DO_NOT_RUN")

    def test_accepts_only_the_two_exact_synthetic_owners(self):
        details = cleanup.validate_fixture_snapshot(valid_snapshot())
        self.assertEqual(details, {"sessions": 0, "assets": 0, "settings": 0, "asset_keys": []})

    def test_rejects_an_unexpected_tenant_or_owner(self):
        snapshot = valid_snapshot()
        snapshot["tenants"][0]["name"] = "Customer Company"
        with self.assertRaisesRegex(RuntimeError, "identity differs"):
            cleanup.validate_fixture_snapshot(snapshot)

        snapshot = valid_snapshot()
        snapshot["users"][0]["email"] = "real@example.com"
        with self.assertRaisesRegex(RuntimeError, "identity differs"):
            cleanup.validate_fixture_snapshot(snapshot)

    def test_rejects_sessions_not_owned_by_the_two_synthetic_users(self):
        snapshot = valid_snapshot()
        snapshot["sessions"] = [{"tenant_id": cleanup.FIXTURES[0]["tenant_id"],
                                 "user_id": "not-a-synthetic-user"}]
        with self.assertRaisesRegex(RuntimeError, "session outside"):
            cleanup.validate_fixture_snapshot(snapshot)

    def test_accepts_only_exact_tenant_scoped_logo_keys_and_settings(self):
        snapshot = valid_snapshot()
        fixture = cleanup.FIXTURES[0]
        snapshot["assets"] = [{
            "id": "asset_01",
            "tenant_id": fixture["tenant_id"],
            "object_key": "quotation-logos/" + fixture["tenant_id"] + "/asset_01",
        }]
        snapshot["settings"] = [{"tenant_id": fixture["tenant_id"], "asset_id": "asset_01"}]
        self.assertEqual(cleanup.validate_fixture_snapshot(snapshot)["assets"], 1)

        snapshot["assets"][0]["object_key"] = "quotation-logos/other/asset_01"
        with self.assertRaisesRegex(RuntimeError, "asset scope differs"):
            cleanup.validate_fixture_snapshot(snapshot)

    def test_rejects_settings_for_another_tenant_or_unknown_asset(self):
        snapshot = valid_snapshot()
        fixture = cleanup.FIXTURES[0]
        snapshot["assets"] = [{
            "id": "asset_01",
            "tenant_id": fixture["tenant_id"],
            "object_key": "quotation-logos/" + fixture["tenant_id"] + "/asset_01",
        }]
        snapshot["settings"] = [{"tenant_id": cleanup.FIXTURES[1]["tenant_id"], "asset_id": "asset_01"}]
        with self.assertRaisesRegex(RuntimeError, "settings reference differs"):
            cleanup.validate_fixture_snapshot(snapshot)

    def test_rejects_foreign_key_errors(self):
        snapshot = valid_snapshot()
        snapshot["foreign_keys"] = [{"table": "sessions"}]
        with self.assertRaisesRegex(RuntimeError, "foreign-key"):
            cleanup.validate_fixture_snapshot(snapshot)

    def test_bucket_listing_must_be_complete_and_limited_to_fixture_prefixes(self):
        first = cleanup.FIXTURES[0]["tenant_id"]
        key = "quotation-logos/" + first + "/asset_01"
        with patch.object(cleanup, "cf", return_value={
            "result": [{"key": key}], "result_info": {"is_truncated": False},
        }):
            self.assertEqual(cleanup.read_bucket_objects("redacted"), [key])
        with patch.object(cleanup, "cf", return_value={
            "result": [{"key": "unrelated/customer/object"}], "result_info": {"is_truncated": False},
        }):
            with self.assertRaisesRegex(RuntimeError, "outside the two synthetic tenants"):
                cleanup.read_bucket_objects("redacted")
        with patch.object(cleanup, "cf", return_value={
            "result": [], "result_info": {"is_truncated": True},
        }):
            with self.assertRaisesRegex(RuntimeError, "truncated"):
                cleanup.read_bucket_objects("redacted")

    def test_active_version_binding_must_keep_feature_flag_disabled(self):
        binding_rows = [
            {"name": "DB", "type": "d1", "id": cleanup.DB},
            {"name": "THEBE_COMPANY_LOGO_ENABLED", "type": "plain_text", "text": "false"},
            {"name": "COMPANY_LOGOS", "type": "r2_bucket", "bucket_name": cleanup.BUCKET},
            {"name": "STAGING_AUTH", "type": "service", "service": cleanup.AUTH},
        ]
        version_path = cleanup.WORKER + cleanup.BROWSER + "/versions/" + cleanup.BROWSER_BASELINE

        def read(path, token):
            if path.endswith("/subdomain"):
                return {"result": {"enabled": False, "previews_enabled": False}}
            if path.startswith(cleanup.DOMAINS + "?"):
                return {"result": []}
            self.assertEqual(path, version_path)
            return {"result": {"id": cleanup.BROWSER_BASELINE,
                               "resources": {"bindings": binding_rows}}}

        with patch.object(cleanup, "versions",
                          return_value=[{"version_id": cleanup.BROWSER_BASELINE, "percentage": 100}]), \
             patch.object(cleanup, "cf", side_effect=read):
            cleanup.verify_private(cleanup.BROWSER, cleanup.BROWSER_BASELINE, "redacted")
            binding_rows[1]["text"] = "true"
            with self.assertRaisesRegex(RuntimeError, "feature flag is not disabled"):
                cleanup.verify_private(cleanup.BROWSER, cleanup.BROWSER_BASELINE, "redacted")


if __name__ == "__main__":
    unittest.main()
