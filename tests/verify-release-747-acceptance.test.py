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
            "pdfRehearsalRun":53170188118,"sealRun":53324545635,"sealArtifact":18475828894,"gates":{key:{"status":"passed",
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
        for name,value in (("candidate","0"*40),("candidate","6ba708a70e81d2a0c205a5ddfd488a7172e4eac1"),("source","7c2352250d24bebbf0cebdb50162b9b7b22416d5"),("sealRun",53283172162),("sealArtifact",18460116095),("candidate","d1cfc3dcc9b359cd89998620e508e38c61536dd0"),("sealRun",53047882424),("sealArtifact",18363859014),("cleanupRun",53173944101),("pdfRehearsalRun",53167053787)):
            with self.subTest(name=name):
                r = copy.deepcopy(self.record); r[name] = value
                with self.assertRaises(ValueError): a.validate(r)
    def test_duplicate_json_key(self):
        with self.assertRaises(ValueError): json.loads('{"schema":1,"schema":1}', object_pairs_hook=a.unique)
    def test_cannot_add_authority_flag(self):
        self.record["authorization"] = True
        with self.assertRaises(ValueError): a.validate(self.record)
profile_path=path.with_name("verify-release-747-pdf-promotion.py")
profile_spec=importlib.util.spec_from_file_location("pdf_profile",profile_path)
pdf=importlib.util.module_from_spec(profile_spec)
profile_spec.loader.exec_module(pdf)

class TestPdfProfile(unittest.TestCase):
    def setUp(self):
        self.config = ('''name = "bw-compliance-os"
[vars]
APP_ENV = "production"
PUBLIC_ORIGIN = "https://thebedesk.com"
THEBE_AI_EXPORTS_ENABLED = "false"
THEBE_GENERAL_AI_ENABLED = "true"
POP_UPLOAD_STAGING_ENABLED = "false"
PAYMENT_PROVIDER = "none"
[[d1_databases]]
binding = "DB"
database_name = "bw-compliance-os"
database_id = "8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce"
[[r2_buckets]]
binding = "EVIDENCE"
bucket_name = "bw-compliance-evidence"
''')
    def test_pdf_only_delta(self):
        import tomllib
        before=tomllib.loads(self.config)
        after=tomllib.loads(pdf.render_profile(self.config))
        self.assertEqual({k:v for k,v in after["vars"].items() if before["vars"].get(k)!=v},pdf.FLAGS)
        self.assertEqual(after["d1_databases"],before["d1_databases"]+[pdf.D1])
        self.assertEqual(after["r2_buckets"],before["r2_buckets"]+[pdf.R2])
    def test_forbidden_profile_drift(self):
        for mutation in (self.config.replace(pdf.CORE,pdf.DATABASE),
                         self.config.replace("bw-compliance-evidence",pdf.BUCKET),
                         self.config.replace('POP_UPLOAD_STAGING_ENABLED = "false"','POP_UPLOAD_STAGING_ENABLED = "true"'),
                         self.config+'\n[env.preview]\nname="unexpected"\n',
                         pdf.render_profile(self.config)):
            with self.assertRaises(ValueError): pdf.render_profile(mutation)
    def test_immutable_pdf_bindings(self):
        bindings=[{"name":k,"type":"plain_text","text":v} for k,v in pdf.FLAGS.items()]
        bindings += [{"name":n,"type":"d1","id":v} for n,v in (("DB",pdf.CORE),("AI_EXPORT_DB",pdf.DATABASE))]
        bindings += [{"name":n,"type":"r2_bucket","bucket_name":v} for n,v in (("EVIDENCE","bw-compliance-evidence"),("EXPORTS",pdf.BUCKET))]
        payload={"success":True,"result":{"resources":{"bindings":bindings}}}
        self.assertTrue(pdf.verify_live(payload)["pdfBindingsVerified"])
        for name in list(pdf.FLAGS)+["AI_EXPORT_DB","EXPORTS"]:
            with self.subTest(name=name):
                changed=copy.deepcopy(payload)
                changed["result"]["resources"]["bindings"]=[b for b in bindings if b["name"]!=name]
                with self.assertRaises(ValueError):pdf.verify_live(changed)
    def test_schema_inventory(self):
        import sqlite3
        sql=(path.parents[1]/"docs/ai-export-production-schema-candidate.sql").read_bytes()
        with sqlite3.connect(":memory:") as conn:
            conn.row_factory=sqlite3.Row
            conn.executescript(sql.decode())
            rows=[dict(r) for r in conn.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'")]
        rows.append({"type":"table","name":"_cf_KV","sql":"CREATE TABLE _cf_KV ( key TEXT PRIMARY KEY, value BLOB ) WITHOUT ROWID"})
        payload={"success":True,"result":[{"success":True,"results":rows}]}
        self.assertTrue(pdf.verify_schema(payload,sql)["aiSchemaVerified"])
        rows.pop(0)
        with self.assertRaises(ValueError):pdf.verify_schema(payload,sql)

if __name__ == "__main__": unittest.main()
