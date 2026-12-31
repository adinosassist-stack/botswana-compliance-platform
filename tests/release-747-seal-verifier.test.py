import importlib.util
import io
import os
from pathlib import Path
import stat
import tempfile
import unittest
import warnings
import zipfile

spec=importlib.util.spec_from_file_location("verifier",Path(__file__).with_name("qualify-release-747-hosted-acceptance.py"))
# Also support the checked-in scripts/ and tests/ layout.
if not Path(spec.origin).is_file():
    spec=importlib.util.spec_from_file_location("verifier",Path(__file__).resolve().parents[1]/"scripts/qualify-release-747-hosted-acceptance.py")
v=importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

def fixture(names, mode=stat.S_IFREG):
    raw=io.BytesIO()
    with warnings.catch_warnings(), zipfile.ZipFile(raw,"w") as z:
        warnings.simplefilter("ignore",UserWarning)
        for name in names:
            item=zipfile.ZipInfo(name)
            item.create_system=3
            item.external_attr=(mode|0o600)<<16
            z.writestr(item,b"data")
    return zipfile.ZipFile(io.BytesIO(raw.getvalue()))

class SafeArchiveTests(unittest.TestCase):
    def test_normal(self):
        with fixture(["public/index.html","tests/example.js"]) as z:
            self.assertEqual(len(v.regular_files(z)),2)
    def test_traversal_and_noncanonical(self):
        for name in ["../out","/absolute","public/../out","public//index.html","C:out","public\\out"]:
            with self.subTest(name=name), fixture([name]) as z, self.assertRaises(ValueError):
                v.regular_files(z)
    def test_duplicate_case_and_symlink(self):
        for names in [["x","x"],["public/AA","public/aa"]]:
            with fixture(names) as z, self.assertRaises(ValueError):
                v.regular_files(z)
        with fixture(["public/symlink"],stat.S_IFLNK) as z, self.assertRaises(ValueError):
            v.regular_files(z)
    def test_corrupt_outer(self):
        with tempfile.TemporaryDirectory() as root:
            p=Path(root)/"seal.zip"
            p.write_bytes(b"not a sealed archive")
            with self.assertRaisesRegex(ValueError,"outer digest mismatch"):
                v.read_seal(p)
    def test_real_seal(self):
        p=os.environ.get("THEBE_RELEASE_747_SEAL")
        self.assertTrue(p,"real retained seal required")
        self.assertEqual(len(v.read_seal(p)),3666)

if __name__=="__main__":
    unittest.main()
