"""Exact corrected Release 747 seal and narrowly scoped PDF deployment configuration.
Read-only verification and deterministic local render; no network or cloud mutation.
"""
import argparse
import copy
import io
import json
from pathlib import Path
import re
import sqlite3
import tomllib
import zipfile
import importlib.util

_spec = importlib.util.spec_from_file_location("promotion747", Path(__file__).with_name("verify-release-747-promotion.py"))
promotion = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(promotion)
seal = promotion.seal
require, sha = seal.require, seal.sha

CANDIDATE = "f521ac3d2707c34e490317c29a4de84957d17c29"
SOURCE = "d803477dc5b14c2835840e4f6700ff4c53327de3"
TREE = "71535903f3211009ee8ef1d09744ba500f362341"
WORKFLOW = "50d600c7c0fd638b9e02e387503a791b24a3dd86"
RUN = 53324545635
ARTIFACT = 18475828894
OUTER = "4c2064d1d99653c597922fc3a2ad015483adb88ffb7c65291c946143fc24841f"
INNER = "36f1f5ebd2f53435cbb4127773ca12e9aea5d03fce7b3c4aa55acca285f50336"
SIDECAR = "236b0a5869f3e95ca2795a1ad5de25b93c28cb40a11c024fc42b466efde5f5b4"
PROOF = "275550113a7794d9b7ded47d0bcf73a22d60cffc90e9a44a2bc613e552a67f04"
CHANGED = {
    "public/index.html": "cbae8b5c7aea8a4d558eacc746eb87d58e18559c472cb3afa08536806a6012f5",
    "public/js/quotation-commercial-workspace.mjs": "9bca7f086300b6061f7793dd2c9048819268a4974f74c9e20f28b08e8dafbd3b",
    "public/js/quotation-customizable-page.mjs": "44b3609af038ac0e8e2857b22b9279b82ff0b00581dff847e7e6dcb80e98109f",
    "public/js/thebe-live-voice.js": "6a85dc55dc45de12fbe79345b30595694f0381706fa9074b6ad8cc8ec3af4785",
    "public/js/workspace-runtime-20261001b.js": "2f467fdb28d55160e5e91caa3361403f228bbdf8b09457bb8ddc15df09dd89c6",
    "release/production.json": "fc0107f25924226ee0900b22f9b883eb52d52716387265e71314218d5f264ba0",
    "tests/ai-dock-general-conversation-routing.test.mjs": "7fcfb1ee4f7fb28e3eff46f63f1d93e0c5f8beb516ea3b03f3332d876128b5e7",
    "tests/general-ai-production-naledi-pdf-workspace.test.mjs": "b231b2d3fe071348586a22d770a22a4b0ddb2526e972d223c5d4b7c314140e85",
}
CORE = "8e6ae3fe-e7bc-4e98-a310-ce5dd85a3dce"
DATABASE = "d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5"
BUCKET = "bw-ai-exports-production"
FLAGS = {
    "THEBE_AI_EXPORTS_ENABLED": "true",
    "THEBE_GENERAL_AI_DOCUMENTS_ENABLED": "true",
    "THEBE_AI_PRODUCTION_PDF_ENABLED": "true",
    "THEBE_AI_PRODUCTION_RETENTION_ENABLED": "true",
    "AI_EXPORT_PRODUCTION_DATABASE_ID": DATABASE,
    "AI_EXPORT_PRODUCTION_BUCKET": BUCKET,
}
D1 = {"binding": "AI_EXPORT_DB", "database_name": BUCKET, "database_id": DATABASE}
R2 = {"binding": "EXPORTS", "bucket_name": BUCKET}

def verify_archive(original_path, corrected_path, repo):
    original = seal.read_seal(original_path)
    raw = Path(corrected_path).read_bytes()
    require(sha(raw) == OUTER, "corrected artifact outer digest mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        outer = seal.regular_files(z)
    name = "dist/" + seal.NAME
    proof_name = "dist/bf07-verification/release-provenance.json"
    receipt_name = "_temp/release-747-consolidated-seal.json"
    require(set(outer) == {name, name+".sha256", proof_name, receipt_name}, "corrected artifact inventory mismatch")
    inner, side, proof = outer[name], outer[name+".sha256"], outer[proof_name]
    require(sha(inner)==INNER and sha(side)==SIDECAR and sha(proof)==PROOF
            and side.decode().split()==[INNER,seal.NAME], "corrected inner digest mismatch")
    receipt = json.loads(outer[receipt_name])
    require(type(receipt["schema"]) is int and receipt["schema"]==1
            and receipt["kind"]=="release-747-consolidated-seal"
            and receipt["candidateMerge"]=="064e80bebf3f71e216df2fced5425f1989f4a6dd"
            and receipt["previousPdfSealArtifact"]==18460116095
            and receipt["sealGateHead"]=="b3ed78e5bfacb25d906f2c475689f44550fa144a"
            and receipt["releaseCandidate"]==CANDIDATE and receipt["sourceCandidate"]==SOURCE
            and receipt["releaseTree"]==TREE and receipt["qualificationRun"]==RUN
            and receipt["originalCandidate"]==seal.CANDIDATE and receipt["originalSealArtifact"]==seal.ARTIFACT
            and receipt["rollbackArtifact"]==promotion.BASELINE_ARTIFACT and receipt["storeArtifact"]==promotion.STORE_ARTIFACT
            and receipt["reviewPullRequests"]==[3489,3491,3492,3493,3494,3495,3500,3501,3502,3503,3504]
            and receipt["pdfReviewComment"]==8294748376 and receipt["productionChanges"] is False
            and receipt["productionAuthorization"] is False and receipt["liveProviderAcceptance"]=="not_run"
            and receipt["archiveSha256"]==INNER and receipt["sidecarSha256"]==SIDECAR
            and receipt["provenanceSha256"]==PROOF
            and receipt["changedFiles"]==[{"path":p,"sha256":CHANGED[p]} for p in sorted(CHANGED)],
            "corrected seal receipt mismatch")
    with zipfile.ZipFile(io.BytesIO(inner)) as z:
        corrected = seal.regular_files(z)
    require(original.keys()==corrected.keys(), "corrected archive inventory drift")
    delta={p for p in original if original[p]!=corrected[p]}
    require(set(CHANGED)<=delta<=set(CHANGED)|seal.GENERATED, "corrected archive scope drift")
    require(all(sha(corrected[p])==digest for p,digest in CHANGED.items()), "changed file digest mismatch")
    promotion.validate_archive(promotion.source_files(repo,CANDIDATE,TREE,3663),corrected)
    p=json.loads(proof)
    require(p["exactArchiveVerified"] is True and p["source"]=={"repository":seal.REPO,"commit":WORKFLOW,
            "ref":"refs/heads/main","runId":str(RUN),"runAttempt":"1"}
            and p["sealedArchiveSha256"]==INNER and p["sealedSidecarSha256"]==SIDECAR
            and p["evidenceSha256"]==sha(corrected["bf07-evidence.json"])
            and p["embeddedProvenanceSha256"]==sha(corrected["bf07-provenance.json"]), "corrected proof mismatch")
    require(json.loads(corrected["release/production.json"])=={"schema":1,"release":"production","sequence":747,"sourceSha":SOURCE},
            "corrected manifest mismatch")
    return {"candidate":CANDIDATE,"sealArtifact":ARTIFACT,"archiveVerified":True,"productionChanges":False}

def render_profile(config):
    before = tomllib.loads(config)
    require(before["name"]=="bw-compliance-os" and not before.get("env") and not before.get("build"),
            "unexpected production deployment target or override")
    vars=before["vars"]
    require(vars["APP_ENV"]=="production" and vars["PUBLIC_ORIGIN"]=="https://thebedesk.com"
            and vars["THEBE_AI_EXPORTS_ENABLED"]=="false" and vars["THEBE_GENERAL_AI_ENABLED"]=="true"
            and vars["POP_UPLOAD_STAGING_ENABLED"]=="false" and vars["PAYMENT_PROVIDER"]=="none"
            and vars.get("THEBE_VENDOR_MODE_ENABLED","false")=="false", "not the qualified core-only profile")
    require(all(k not in vars for k in FLAGS if k!="THEBE_AI_EXPORTS_ENABLED"), "existing PDF override")
    require(before["d1_databases"]==[{"binding":"DB","database_name":"bw-compliance-os","database_id":CORE}]
            and before["r2_buckets"]==[{"binding":"EVIDENCE","bucket_name":"bw-compliance-evidence"}],
            "core storage mismatch")
    values="\n".join(f'{k} = "{v}"' for k,v in FLAGS.items() if k!="THEBE_AI_EXPORTS_ENABLED")
    rendered,count=re.subn(r'(?m)^THEBE_AI_EXPORTS_ENABLED\s*=\s*"false"\s*$', 'THEBE_AI_EXPORTS_ENABLED = "true"\n'+values,config)
    require(count==1,"unexpected export flag spelling")
    rendered+='\n[[d1_databases]]\n'+'\n'.join(f'{k} = "{v}"' for k,v in D1.items())+'\n'
    rendered+='\n[[r2_buckets]]\n'+'\n'.join(f'{k} = "{v}"' for k,v in R2.items())+'\n'
    expected=copy.deepcopy(before)
    expected["vars"].update(FLAGS)
    expected["d1_databases"].append(D1)
    expected["r2_buckets"].append(R2)
    require(tomllib.loads(rendered)==expected,"unexpected PDF deployment profile delta")
    return rendered

def verify_live(payload):
    require(payload["success"] is True,"active version inspection failed")
    bindings=payload["result"]["resources"]["bindings"]
    def one(name):
        matches=[b for b in bindings if b["name"]==name]
        require(len(matches)==1,"missing or duplicate binding: "+name)
        return matches[0]
    for key, value in FLAGS.items():
        b=one(key)
        require(b["type"]=="plain_text" and b["text"]==value,"PDF binding mismatch: "+key)
    for name,identity in (("DB",CORE),("AI_EXPORT_DB",DATABASE)):
        b=one(name)
        require(b["type"]=="d1" and b["id"]==identity,"D1 binding mismatch: "+name)
    for name,identity in (("EVIDENCE","bw-compliance-evidence"),("EXPORTS",BUCKET)):
        b=one(name)
        require(b["type"]=="r2_bucket" and b["bucket_name"]==identity,"R2 binding mismatch: "+name)
    require({b["name"] for b in bindings if b["type"]=="d1"}=={"DB","AI_EXPORT_DB"}
            and {b["name"] for b in bindings if b["type"]=="r2_bucket"}=={"EVIDENCE","EXPORTS"},
            "unexpected storage binding")
    return {"pdfBindingsVerified":True}

def verify_schema(payload, sql):
    require(sha(sql)==promotion.SOURCE_HASHES["docs/ai-export-production-schema-candidate.sql"],"AI schema SQL drift")
    require(payload["success"] is True and len(payload["result"])==1 and payload["result"][0]["success"] is True,
            "AI schema inventory unavailable")
    rows=payload["result"][0]["results"]
    def canonical(row):
        return (row["type"],row["name"],re.sub(r"\s+"," ",row["sql"]).strip().removesuffix(";"))
    system=[r for r in rows if r["name"]=="_cf_KV"]
    require(len(system)==1 and canonical(system[0])[:2]==("table","_cf_KV")
            and re.sub(r"\s+","",system[0]["sql"])=="CREATETABLE_cf_KV(keyTEXTPRIMARYKEY,valueBLOB)WITHOUTROWID",
            "unexpected D1 system object")
    with sqlite3.connect(":memory:") as conn:
        conn.row_factory=sqlite3.Row
        conn.executescript(sql.decode())
        expected={canonical(r) for r in conn.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'")}
    actual=[canonical(r) for r in rows if r["name"]!="_cf_KV"]
    require(len(actual)==len(expected)==14 and set(actual)==expected,"AI schema inventory drift")
    return {"aiSchemaVerified":True}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest="mode",required=True)
    v=sub.add_parser("verify-seal")
    v.add_argument("--original",required=True,type=Path)
    v.add_argument("--corrected",required=True,type=Path)
    v.add_argument("--repo",type=Path,default=Path.cwd())
    r=sub.add_parser("render-profile"); r.add_argument("config",type=Path)
    l=sub.add_parser("verify-live"); l.add_argument("version",type=Path)
    s=sub.add_parser("verify-schema"); s.add_argument("inventory",type=Path); s.add_argument("sql",type=Path)
    a=p.parse_args()
    if a.mode=="render-profile":
        print(render_profile(a.config.read_text()),end="")
    elif a.mode=="verify-live":
        print(json.dumps(verify_live(json.loads(a.version.read_text()))))
    elif a.mode=="verify-schema":
        print(json.dumps(verify_schema(json.loads(a.inventory.read_text()),a.sql.read_bytes())))
    else:
        print(json.dumps(verify_archive(a.original,a.corrected,a.repo)))

if __name__=="__main__":
    main()
