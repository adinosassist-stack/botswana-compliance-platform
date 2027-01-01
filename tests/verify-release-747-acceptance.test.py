import copy
import importlib.util
import json
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / "scripts/verify-release-747-acceptance.py"
spec = importlib.util.spec_from_file_location("acceptance", path)
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)

class TestAcceptance(unittest.TestCase):
    def setUp(self):
        self.record = {"schema":1,"candidate":a.CANDIDATE,"source":a.SOURCE,"cleanupRun":53196363629,
            "pdfRehearsalRun":53170188118,"gates":{key:{"status":"passed",
            "evidence":["https://github.com/adinosassist-stack/botswana-compliance-platform/issues/2735"],
            "summary":"Synthetic offline acceptance validator fixture."} for key in a.GATES}}
    def test_complete_shape_is_not_authority(self):
        self.assertFalse(a.validate(self.record)["authorization"])
    def test_missing_each_gate(self):
        for name in a.GATES:
            with self.subTest(name=name):
                r = copy.deepcopy(self.record); del r["gates"][name]
                with self.assertRaises(ValueError): a.validate(r)
    def test_pending_gate(self):
        self.record["gates"]["local_pdf_opening"]["status"] = "pending"
        with self.assertRaises(ValueError): a.validate(self.record)
    def test_missing_evidence(self):
        self.record["gates"]["privacy_disclosures"]["evidence"] = []
        with self.assertRaises(ValueError): a.validate(self.record)
    def test_wrong_repository(self):
        self.record["gates"]["android_acceptance"]["evidence"] = ["https://github.com/other/repo/issues/1"]
        with self.assertRaises(ValueError): a.validate(self.record)
    def test_wrong_candidate_or_runs(self):
        for name,value in (("candidate","0"*40),("cleanupRun",53173944101),("pdfRehearsalRun",53167053787)):
            with self.subTest(name=name):
                r = copy.deepcopy(self.record); r[name] = value
                with self.assertRaises(ValueError): a.validate(r)
    def test_duplicate_json_key(self):
        with self.assertRaises(ValueError): json.loads('{"schema":1,"schema":1}', object_pairs_hook=a.unique)
    def test_cannot_add_authority_flag(self):
        self.record["authorization"] = True
        with self.assertRaises(ValueError): a.validate(self.record)
if __name__ == "__main__": unittest.main()
