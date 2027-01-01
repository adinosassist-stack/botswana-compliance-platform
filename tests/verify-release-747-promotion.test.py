"""Offline exact-git and adversarial checks for Release 747 archive-pair preparation."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/verify-release-747-promotion.py"
spec = importlib.util.spec_from_file_location("promotion747", SCRIPT)
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


class PromotionPreparation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = v.source_files(ROOT, v.BASELINE, v.BASELINE_TREE, 3625)
        cls.new = v.source_files(ROOT, v.seal.CANDIDATE, v.seal.TREE, 3663)

    def test_exact_real_source_pair(self):
        self.assertEqual(v.validate_source_pair(self.old, self.new),
                         {"added": 38, "modified": 32, "removed": 0})

    def test_wrong_git_tree_rejected(self):
        with self.assertRaisesRegex(ValueError, "exact commit/tree"):
            v.source_files(ROOT, v.BASELINE, v.seal.TREE, 3625)

    def test_altered_candidate_manifest_rejected(self):
        bad = dict(self.new)
        bad["release/production.json"] = self.old["release/production.json"]
        with self.assertRaisesRegex(ValueError, "candidate manifest"):
            v.validate_source_pair(self.old, bad)

    def test_modified_schema_rejected(self):
        bad = dict(self.new)
        bad["db/drafts/vendor-retail-phase0.sql"] += b"\n-- drift"
        with self.assertRaisesRegex(ValueError, "SQL drift"):
            v.validate_source_pair(self.old, bad)

    def test_added_unreviewed_file_rejected(self):
        bad = dict(self.new, extra=b"x")
        with self.assertRaisesRegex(ValueError, "scope"):
            v.validate_source_pair(self.old, bad)

    def test_modified_config_rejected(self):
        bad = dict(self.new)
        bad["cloudflare/wrangler.toml"] += b"\n"
        with self.assertRaises(ValueError):
            v.validate_source_pair(self.old, bad)

    def test_already_enabled_configuration_rejected(self):
        old, new = dict(self.old), dict(self.new)
        path = "cloudflare/wrangler.toml"
        for files in (old, new):
            files[path] = files[path].replace(
                b'THEBE_AI_EXPORTS_ENABLED = "false"', b'THEBE_AI_EXPORTS_ENABLED = "true"')
        with self.assertRaisesRegex(ValueError, "unexpectedly active"):
            v.validate_source_pair(old, new)

    def test_archive_inventory_and_content(self):
        artificial = dict(self.new)
        artificial.update({name: b"evidence" for name in v.seal.GENERATED})
        v.validate_archive(self.new, artificial)
        for mutate in ("extra", "missing", "changed"):
            with self.subTest(mutate=mutate):
                bad = dict(artificial)
                if mutate == "extra":
                    bad["extra"] = b"x"
                elif mutate == "missing":
                    del bad["release/production.json"]
                else:
                    bad["release/production.json"] += b" "
                with self.assertRaises(ValueError):
                    v.validate_archive(self.new, bad)

    def test_forged_rollback_and_candidate_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "fake.zip"
            file.write_bytes(b"forged")
            with self.assertRaisesRegex(ValueError, "rollback outer digest"):
                v.read_rollback(file)
            with self.assertRaisesRegex(ValueError, "outer digest"):
                v.seal.read_seal(file)

    def test_forged_store_receipt_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "fake.zip"
            file.write_bytes(b"forged")
            with self.assertRaisesRegex(ValueError, "store receipt digest"):
                v.read_store_receipt(file)

    def test_missing_store_receipt_is_fail_closed(self):
        result = subprocess.run([sys.executable, str(SCRIPT), "--repo", str(ROOT),
                                 "--rollback", "missing.zip", "--candidate", "missing.zip"],
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("exact store receipt required", result.stderr)

    def test_no_archives_is_fail_closed(self):
        result = subprocess.run([sys.executable, str(SCRIPT), "--repo", str(ROOT)],
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("both exact archives required", result.stderr)

    def test_source_only_is_not_approval(self):
        result = subprocess.check_output([sys.executable, str(SCRIPT), "--repo", str(ROOT),
                                          "--source-only"], text=True)
        evidence = json.loads(result)
        self.assertTrue(evidence["sourcePairVerified"])
        for name in ("archivePairVerified", "liveAcceptanceVerified", "promotionAuthorized",
                     "activationAuthorized", "productionChanges", "historicalStoreReceiptVerified", "sealedVendorEnabled",
                     "sealedAiExportsEnabled"):
            self.assertFalse(evidence[name], name)


if __name__ == "__main__":
    unittest.main()
