"""Archive boundary regressions; optional real-archive tests use THEBE_ARCHIVE_DIR."""
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import tempfile
import textwrap
import shutil
import unittest
from unittest.mock import patch
import warnings
import zipfile

spec = importlib.util.spec_from_file_location("promotion", Path(__file__).resolve().parents[1] / "scripts/verify-release-746-promotion.py")
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


class ArchiveBoundary(unittest.TestCase):
    def read(self, entries, sidecar=None, expected=None):
        inner = io.BytesIO()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(inner, "w") as z:
                for name, data, mode in entries:
                    info = zipfile.ZipInfo(name)
                    info.external_attr = mode << 16
                    z.writestr(info, data)
        raw = inner.getvalue()
        sha = v.digest(raw)
        outer = io.BytesIO()
        with zipfile.ZipFile(outer, "w") as z:
            z.writestr("dist/TEST_RELEASE_SEALED.zip", raw)
            z.writestr("dist/TEST_RELEASE_SEALED.zip.sha256", sidecar or (sha + "  TEST_RELEASE_SEALED.zip\n"))
        with zipfile.ZipFile(io.BytesIO(outer.getvalue())) as z:
            return v.read_archive(z, expected or sha)

    def test_regular_file(self):
        self.assertEqual(self.read([("public/home.html", b"hello", stat.S_IFREG)])[0], {"public/home.html": b"hello"})

    def test_traversal(self):
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            self.read([("../escape", b"x", stat.S_IFREG)])

    def test_absolute(self):
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            self.read([("/escape", b"x", stat.S_IFREG)])

    def test_symlink(self):
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            self.read([("link", b"target", stat.S_IFLNK)])

    def test_duplicate(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.read([("same", b"one", stat.S_IFREG), ("same", b"two", stat.S_IFREG)])

    def test_digest(self):
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            self.read([("file", b"x", stat.S_IFREG)], expected="0" * 64)

    def test_sidecar(self):
        with self.assertRaisesRegex(ValueError, "sidecar mismatch"):
            self.read([("file", b"x", stat.S_IFREG)], sidecar="wrong")

    def test_missing_archive(self):
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, "w"):
            pass
        with zipfile.ZipFile(io.BytesIO(raw.getvalue())) as z:
            with self.assertRaisesRegex(ValueError, "Expected one"):
                v.read_archive(z, "0" * 64)


@unittest.skipUnless(os.environ.get("THEBE_ARCHIVE_DIR"), "Set THEBE_ARCHIVE_DIR for sealed artifact integration")
class SealedArtifacts(unittest.TestCase):
    def setUp(self):
        root = Path(os.environ["THEBE_ARCHIVE_DIR"])
        self.old, self.new = root / "release-745-rollback.zip", root / "release-746-seal.zip"

    def test_exact_archives(self):
        v.verify(self.old, self.new)

    def test_phase_specific_binding_attestations(self):
        workflow = (Path(__file__).resolve().parents[1] / ".github/workflows/deploy-employee-reporting-release-729.yml").read_text()
        extraction = textwrap.dedent(workflow.split("python3 - <<'PYTHON'\n", 1)[1].split("\n          PYTHON", 1)[0])
        with tempfile.TemporaryDirectory() as d:
            temp = Path(d)
            shutil.copyfile(self.old, temp / "release-745-rollback.zip")
            shutil.copyfile(self.new, temp / "release-746-seal.zip")
            with patch.dict(os.environ, {"RUNNER_TEMP": d}):
                exec(compile(extraction, "workflow-archive-extraction", "exec"), {})
            with zipfile.ZipFile(self.old) as outer:
                old, _, _ = v.read_archive(outer, v.BASELINE_INNER)
            baseline = temp / "release-745-binding-check"
            for filename in ["verify-live-core-only-bindings.mjs", "production-general-ai-profile.mjs"]:
                self.assertEqual((baseline / filename).read_bytes(), old["scripts/" + filename])
            self.assertNotIn(b"THEBE_GENERAL_AI_UI_ENABLED", (baseline / "production-general-ai-profile.mjs").read_bytes())
            self.assertIn(b"THEBE_GENERAL_AI_UI_ENABLED", (temp / "release-746-source/scripts/production-general-ai-profile.mjs").read_bytes())
        mutation = workflow.split("      - name: Deploy exact candidate to Cloudflare", 1)[1].split("      - name:", 1)[0]
        before, after = mutation.split('node "$WRANGLER_JS" deploy --secrets-file "$SECRETS_FILE" --config "$PROD_CONFIG"', 1)
        self.assertIn('node "$RUNNER_TEMP/release-745-binding-check/verify-live-core-only-bindings.mjs"', before)
        self.assertNotIn('node scripts/verify-live-core-only-bindings.mjs', before)
        self.assertIn('node scripts/verify-live-core-only-bindings.mjs', after)

    def test_outer_tampering(self):
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "tampered.zip"
            bad.write_bytes(self.new.read_bytes() + b"tampered")
            with self.assertRaisesRegex(ValueError, "Candidate artifact digest"):
                v.verify(self.old, bad)

    def test_receipt_identity_and_bindings(self):
        # Rehash only the outer test fixture to reach receipt checks; immutable
        # inner archive remains the real sealed artifact in every case.
        edits = [
            ("scope", "unreviewed"), ("releaseCandidate", "0" * 40),
            ("fullAuditSha256", "0" * 64), ("approvedSourceScope", []),
            ("files", []), ("releaseTree", "0" * 40),
            ("candidateQualificationRuns", []), ("reviewPullRequests", []),
            ("priorNarrowCandidate", "0" * 40), ("sealGateHead", "0" * 40),
            ("hostedVisualAcceptance", "fabricated"), ("previousSealAttempt", 0),
        ]
        for key, value in edits:
            with self.subTest(field=key), tempfile.TemporaryDirectory() as d:
                bad = Path(d) / "receipt.zip"
                with zipfile.ZipFile(self.new) as source, zipfile.ZipFile(bad, "w") as dest:
                    for info in source.infolist():
                        data = source.read(info)
                        if info.filename == "_temp/launch-batch-746-evidence.json":
                            receipt = json.loads(data)
                            receipt[key] = value
                            data = json.dumps(receipt).encode()
                        dest.writestr(info, data)
                with patch.object(v, "CANDIDATE_OUTER", v.digest(bad.read_bytes())):
                    with self.assertRaises(ValueError):
                        v.verify(self.old, bad)


if __name__ == "__main__":
    unittest.main()
