import copy
import importlib.util
import io
from pathlib import Path
import stat
import tempfile
import unittest
import zipfile

PATH = Path(__file__).resolve().parents[1] / "scripts/qualify-release-735-staging-assets.py"
spec = importlib.util.spec_from_file_location("sealed_assets", PATH)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def archive(rows):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, body, mode in rows:
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = mode << 16
            z.writestr(info, body)
    return zipfile.ZipFile(io.BytesIO(buf.getvalue()))


class SealedAssets(unittest.TestCase):
    def test_extract_only_public_regular_files(self):
        with archive([
            ("public/app/index.html", b"sealed app", stat.S_IFREG | 0o644),
            ("cloudflare/src/old-wrapper.js", b"must not overlay", stat.S_IFREG | 0o644),
        ]) as z:
            self.assertEqual(module.public_assets(z), {"app/index.html": b"sealed app"})

    def test_unsafe_paths_symlinks_and_duplicate_case_rejected(self):
        for name, mode in [
            ("public/../old-wrapper.js", stat.S_IFREG),
            ("public/a/../b", stat.S_IFREG),
            ("public//a", stat.S_IFREG),
            ("public/a\\b", stat.S_IFREG),
            ("public/link", stat.S_IFLNK),
            ("public/fifo", stat.S_IFIFO),
            ("public/.hidden", stat.S_IFREG),
        ]:
            with self.subTest(name=name), archive([(name, b"x", mode)]) as z:
                with self.assertRaises(ValueError):
                    module.public_assets(z)
        with archive([("public/A.js", b"a", stat.S_IFREG), ("public/a.js", b"b", stat.S_IFREG)]) as z:
            with self.assertRaises(ValueError):
                module.public_assets(z)

    def test_wrong_outer_digest_does_not_extract(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "wrong.zip"
            p.write_bytes(b"invalid")
            with self.assertRaisesRegex(ValueError, "outer digest"):
                module.read_seal(p)

    def test_overlay_keeps_exact_guarded_profile_except_asset_directory(self):
        role = "workspace"
        profile = module.generated_profile("document", role, 0x1234)
        original = copy.deepcopy(profile)
        with tempfile.TemporaryDirectory() as d:
            output = module.overlay_profile(profile, Path(d), "document")
            self.assertEqual(profile, original)
            self.assertEqual(output["assets"]["directory"], str(Path(d).resolve()))
            output["assets"]["directory"] = original["assets"]["directory"]
            self.assertEqual(output, original)

    def test_tree_digest_binds_names_and_bytes_not_order(self):
        first = {"b.js": b"b", "a.js": b"a"}
        self.assertEqual(module.tree_digest(first), module.tree_digest(dict(reversed(list(first.items())))))
        self.assertNotEqual(module.tree_digest(first), module.tree_digest({"b.js": b"x", "a.js": b"a"}))
        self.assertNotEqual(module.tree_digest(first), module.tree_digest({"c.js": b"b", "a.js": b"a"}))

    def test_voice_overlay_retains_deadline_and_limits(self):
        profile = module.generated_profile("voice", "workspace", 0x1234)
        with tempfile.TemporaryDirectory() as d:
            output = module.overlay_profile(profile, Path(d), "voice")
            self.assertEqual(output["vars"], profile["vars"])
            for key, value in [
                ("DOCK_STAGING_VOICE_WINDOW_DEADLINE", "1000000000000"),
                ("THEBE_LIVE_VOICE_MAX_SESSION_SECONDS", "600"),
                ("THEBE_LIVE_VOICE_MAX_USER_STARTS_PER_HOUR", "9"),
                ("DOCK_STAGING_ADMISSION_ENABLED", "false"),
            ]:
                wrong = copy.deepcopy(profile)
                wrong["vars"][key] = value
                with self.assertRaises(ValueError):
                    module.overlay_profile(wrong, Path(d), "voice")

    def test_overlay_rejects_unsafe_profile(self):
        profile = module.generated_profile("document", "workspace", 0x1234)
        mutations = [
            ("name", "bw-compliance-os"),
            ("main", str(module.ROOT / "cloudflare/src/production-entry.js")),
            ("routes", [{"pattern": "thebedesk.com/*"}]),
            ("workers_dev", True),
            ("assets", {"directory": str(module.ROOT / "public"), "binding": "ASSETS", "run_worker_first": False}),
            ("d1_databases", [{"binding": "DB", "database_id": "production"}]),
            ("services", [{"binding": "STAGING_AI", "service": "production"}]),
        ]
        with tempfile.TemporaryDirectory() as d:
            for key, value in mutations:
                with self.subTest(key=key):
                    wrong = copy.deepcopy(profile)
                    wrong[key] = value
                    with self.assertRaises(ValueError):
                        module.overlay_profile(wrong, Path(d), "document")
            wrong = copy.deepcopy(profile)
            wrong["vars"]["DOCK_DOCUMENT_WINDOW_DEADLINE"] = ""
            with self.assertRaises(ValueError):
                module.overlay_profile(wrong, Path(d), "document")

if __name__ == "__main__":
    unittest.main()
