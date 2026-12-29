from pathlib import Path
import runpy
import time
import unittest

build = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/build-dock-staging-research-config.py"))["build_profile"]
suffix = "a" * 32
access = dict(access_team_origin="https://example.cloudflareaccess.com", access_audience="b" * 64)


class VendorProfile(unittest.TestCase):
    def test_separate_stores(self):
        deadline = str(int(time.time() * 1000) + 300000)
        workspace = build("workspace", suffix, vendor_deadline=deadline, **access)
        backend = build("backend", suffix, vendor_deadline=deadline)
        self.assertEqual(workspace["d1_databases"], build("backend", suffix)["d1_databases"])
        self.assertEqual(backend["d1_databases"], workspace["d1_databases"] + [{
            "binding": "VENDOR_DB", "database_name": "bw-compliance-os-pop-staging",
            "database_id": "812f9021-890b-41e6-8fa1-6001f90a9b53",
        }])
        self.assertEqual(workspace["vars"]["DOCK_STAGING_ADMISSION_ENABLED"], "true")
        for profile in (workspace, backend):
            variables = profile["vars"]
            self.assertEqual(variables["DOCK_VENDOR_REHEARSAL_DEADLINE"], deadline)
            self.assertEqual(variables["DOCK_RESEARCH_FIXTURE_USER_ID"], f"dock-fixture-{suffix}-user")
            for flag in ("THEBE_GENERAL_AI_ENABLED", "THEBE_LIVE_VOICE_ENABLED", "DOCK_STAGING_RESEARCH_ENABLED"):
                self.assertEqual(variables[flag], "false")

    def test_reject_mixed_or_unbounded_windows(self):
        now = int(time.time() * 1000)
        for deadline in ("", str(now - 1), str(now + 900000)):
            with self.assertRaises(ValueError):
                build("backend", suffix, vendor_deadline=deadline)
        for extra in (dict(voice=True), dict(workers_ai=True), dict(document_exports=True)):
            with self.assertRaises(ValueError):
                build("backend", suffix, vendor_deadline=str(now + 60000), **extra)
        with self.assertRaises(ValueError):
            build("workspace", suffix, vendor_deadline=str(now + 60000))


if __name__ == "__main__":
    unittest.main()
