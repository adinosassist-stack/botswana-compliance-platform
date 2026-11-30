"""Exact-artifact preparation for a new isolated manager Worker version.
Source-only: no network client, credentials, dispatch or deployment.
"""
import argparse
import hashlib
import importlib.util
import io
import json
import tarfile
import tomllib
import zipfile
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("transport", HERE / "manager-standalone-inert-version-transport.py")
transport = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transport)
ARTIFACT = 15420802975
SOURCE = "461d6467cc79a15ab0ff2566b1c3f8cf7f29770e"
ARCHIVE = "5c93cfbcfe95ea1344f27358ca798f741e08afa754fc1c89462462da4c346314"
WORKER = "dd2ced113e54e640218f98662cc577025de55982b51245856c3bfa801f8ee3bd"
MANIFEST = "e2c95b8c90373c64e267ac40c8097c4b08a854d09f1fcaf75d500b81ee649054"
ACCOUNT = "f585813fa376f7c71c7d4a79254168fa"
DB = "1a2fc702-2592-491c-9f55-80e032a56dd8"
WORKER_ID = "a83242df903d4fb7b4ad5ea9e5a1a509"
HOST = "manager-staging.thebedesk-test.win"
BASELINE = {"cc509d3c-75d4-450a-acb1-e2ecdcb245d7","b4c61970-0a0b-4c63-bc37-1b067e215a6d"}
ZIP_FILES = {"ARTIFACT-SHA256SUMS","ASSETS-SHA256SUMS","BUILD-REFERENCE.txt","BUNDLE-SHA256SUMS","REVIEW-ONLY-CONFIG.toml","SCHEMA-REVIEW-SHA256SUMS","bundle/README.md","bundle/worker.js","bundle/worker.js.map","public.tar"}
OUTER = {"ASSETS-SHA256SUMS","BUILD-REFERENCE.txt","BUNDLE-SHA256SUMS","REVIEW-ONLY-CONFIG.toml","SCHEMA-REVIEW-SHA256SUMS","public.tar"}
BUNDLE = {"bundle/README.md","bundle/worker.js","bundle/worker.js.map"}

def need(condition, msg):
    if not condition:
        raise ValueError(msg)

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def checks(raw):
    result = {}
    for line in raw.decode("utf-8").splitlines():
        digest, sep, name = line.partition("  ")
        need(sep and len(digest)==64 and all(c in "0123456789abcdef" for c in digest) and name not in result, "Invalid checksum line")
        result[name]=digest
    return result

def verify_archive(path, target):
    raw = Path(path).read_bytes()
    need(sha(raw)==ARCHIVE, "Exact ZIP digest mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        need(len(z.namelist())==len(ZIP_FILES) and set(z.namelist())==ZIP_FILES and z.testzip() is None, "Archive inventory mismatch")
        values={name:z.read(name) for name in ZIP_FILES}
    for key, inventory in [("ARTIFACT-SHA256SUMS",OUTER),("BUNDLE-SHA256SUMS",BUNDLE)]:
        m=checks(values[key])
        need(set(m)==inventory and all(sha(values[name])==digest for name,digest in m.items()),"Package checksum mismatch")
    need(sha(values["bundle/worker.js"])==WORKER,"Worker digest mismatch")
    need(("source_checkout_sha="+SOURCE+"\n") in values["BUILD-REFERENCE.txt"].decode(),"Source receipt mismatch")
    schema=checks(values["SCHEMA-REVIEW-SHA256SUMS"])
    need(schema.get("cloudflare/migrations/20261129_registration_legal_acceptance.sql")=="ea6fa7561e42b2b1baf123409f599752ff72ae997f0b46916c85d166b7a10bcf" and schema.get("db/drafts/manager-daily-report-review.sql")=="ba1cece2806aa0b7b56d3a2333eaaecef8181cc1fea987169963107b4130f930","Required schema receipts differ")
    c=tomllib.loads(values["REVIEW-ONLY-CONFIG.toml"].decode())
    need(set(c)=={"name","account_id","main","compatibility_date","workers_dev","preview_urls","keep_vars","vars","d1_databases","assets"},"Unexpected configuration fields")
    need(c["name"]==transport.WORKER and c["account_id"]==ACCOUNT and c["main"]=="src/worker.js" and c["compatibility_date"]=="2026-09-03","Worker identity mismatch")
    need(c["workers_dev"] is False and c["preview_urls"] is False and c["keep_vars"] is False,"Unexpected public exposure")
    need(c["d1_databases"]==[{"binding":"DB","database_name":"bw-manager-invitations-synthetic-staging","database_id":DB}],"D1 mismatch")
    need(c["assets"]=={"directory":"../public","binding":"ASSETS","not_found_handling":"404-page","html_handling":"auto-trailing-slash","run_worker_first":["/auth","/auth/*","/api/*","/manager-invite/*"]},"Asset routing mismatch")
    expected={"APP_ENV":"staging","REGISTRATION_MODE":"hold","PAYMENT_PROVIDER":"none","PUBLIC_ORIGIN":"https://"+HOST,"PUBLIC_APP_URL":"https://"+HOST}
    for key in ("MANAGER_INVITATIONS_PRIVATE_STAGING_ENABLED","MANAGER_INVITATIONS_SCHEMA_READY","MANAGER_INVITATIONS_ACCESS_READY","MANAGER_ACCESS_REQUESTS_ENABLED","MANAGER_ACCESS_PROVISIONING_ENABLED","EVIDENCE_UPLOADS_ENABLED","THEBE_GENERAL_AI_ENABLED","THEBE_AI_EXPORTS_ENABLED","POP_UPLOAD_STAGING_ENABLED"):
        expected[key]="false"
    need(c["vars"]==expected,"Activation or environment flags differ")
    asset_checks=checks(values["ASSETS-SHA256SUMS"])
    need(len(asset_checks)==289,"Asset count mismatch")
    target=Path(target)
    need(not target.exists(),"Preparation directory must be new")
    target.mkdir(parents=True)
    (target/"public").mkdir()
    seen=set()
    with tarfile.open(fileobj=io.BytesIO(values["public.tar"]),mode="r:") as tar:
        for member in tar:
            path=PurePosixPath(member.name)
            need(not path.is_absolute() and ".." not in path.parts and path.parts[0]=="public" and (member.isdir() or member.isfile()),"Unsafe asset archive member")
            if member.isdir():
                continue
            name=path.as_posix()
            need(name in asset_checks and name not in seen and member.size<=25*1024*1024,"Unexpected asset")
            b=tar.extractfile(member).read()
            need(sha(b)==asset_checks[name],"Asset digest mismatch")
            destination=target.joinpath(*path.parts)
            destination.parent.mkdir(parents=True,exist_ok=True)
            destination.write_bytes(b)
            seen.add(name)
    need(seen==set(asset_checks),"Missing asset")
    manifest=transport.offline.immutable.build_manifest(target/"public",expected_count=289)
    need(transport._hash_manifest(manifest)==MANIFEST,"Cloudflare asset manifest digest mismatch")
    (target/"worker.js").write_bytes(values["bundle/worker.js"])
    return c,manifest

def plan(config,manifest):
    bindings=[{"type":"d1","name":"DB","database_id":DB},{"type":"assets","name":"ASSETS"}]
    bindings.extend({"type":"plain_text","name":k,"text":v} for k,v in sorted(config["vars"].items()))
    return {"status":"PREPARED_OFFLINE_NO_UPLOAD","artifact_id":ARTIFACT,"source":SOURCE,"archive_sha256":ARCHIVE,"worker_sha256":WORKER,"manifest_sha256":MANIFEST,"assets":len(manifest),"account":ACCOUNT,"database":DB,"worker_id":WORKER_ID,"required_existing_undeployed_versions":sorted(BASELINE),"allowed_upload_paths":["POST "+transport.BASE+"/workers/scripts/"+transport.WORKER+"/assets-upload-session","POST "+transport.BASE+"/workers/assets/upload?base64=true","POST "+transport.BASE+"/workers/workers/"+WORKER_ID+"/versions?deploy=false"],"bindings":bindings,"deploy":False,"activation":False,"ingress":False,"credentials":False}

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--artifact",required=True)
    parser.add_argument("--prepare",required=True)
    args=parser.parse_args()
    c,m=verify_archive(args.artifact,args.prepare)
    print(json.dumps(plan(c,m),sort_keys=True))
