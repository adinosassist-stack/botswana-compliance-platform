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
ARTIFACT = 16210034399
SOURCE = "e20f676cf3d62991618072e44eb67bf712031535"
ARCHIVE = "fca2ea7f0881f0d58c6fe943f27dda37a677c80a5ee3dcd628f901bb87f59685"
WORKER = "bb64693ff1ebbdb4bd88ee860ffb6916118ed03bd6113768153f33464e54ee5e"
MANIFEST = "61821a9cacb68c12a60793b86a2e3960d74ca1161d3442daf9caa7e45517a374"
ACCOUNT = "f585813fa376f7c71c7d4a79254168fa"
DB = "1a2fc702-2592-491c-9f55-80e032a56dd8"
WORKER_ID = "a83242df903d4fb7b4ad5ea9e5a1a509"
HOST = "manager-staging.thebedesk-test.win"
ROLLBACK_VERSION = "89f74c38-6b18-4fa1-947a-a3f9c1defd50"
ROLLBACK_DEPLOYMENT = "8c7e7ee0-6727-4f7b-a1b9-1b1c34f5d501"
ASSET_COUNT = 296
FUNCTIONAL_FLAGS = (
    "MANAGER_INVITATIONS_PRIVATE_STAGING_ENABLED",
    "MANAGER_INVITATIONS_SCHEMA_READY",
    "MANAGER_INVITATIONS_ACCESS_READY",
    "MANAGER_ACCESS_REQUESTS_ENABLED",
)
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
    need(len(asset_checks)==ASSET_COUNT,"Asset count mismatch")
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
    manifest=transport.offline.immutable.build_manifest(target/"public",expected_count=ASSET_COUNT)
    need(transport._hash_manifest(manifest)==MANIFEST,"Cloudflare asset manifest digest mismatch")
    (target/"worker.js").write_bytes(values["bundle/worker.js"])
    return c,manifest

def plan(config,manifest):
    bindings=[{"type":"d1","name":"DB","database_id":DB},{"type":"assets","name":"ASSETS"}]
    bindings.append({"type": "secret_text", "name": "SESSION_SECRET"})
    bindings.extend(
        {"type": "plain_text", "name": key, "text": "true" if key in FUNCTIONAL_FLAGS else value}
        for key, value in sorted(config["vars"].items())
    )
    return {"status":"PREPARED_OFFLINE_NO_UPLOAD","artifact_id":ARTIFACT,"source":SOURCE,"archive_sha256":ARCHIVE,"worker_sha256":WORKER,"manifest_sha256":MANIFEST,"assets":len(manifest),"account":ACCOUNT,"database":DB,"worker_id":WORKER_ID,"rollback_version":ROLLBACK_VERSION,"rollback_deployment":ROLLBACK_DEPLOYMENT,"allowed_upload_paths":["POST "+transport.BASE+"/workers/scripts/"+transport.WORKER+"/assets-upload-session","POST "+transport.BASE+"/workers/assets/upload?base64=true","POST "+transport.BASE+"/workers/workers/"+WORKER_ID+"/versions?deploy=false"],"bindings":bindings,"deploy":False,"activation":False,"ingress":False,"staging_session_secret_required_for_upload":True}

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--artifact",required=True)
    parser.add_argument("--prepare",required=True)
    args=parser.parse_args()
    c,m=verify_archive(args.artifact,args.prepare)
    print(json.dumps(plan(c,m),sort_keys=True))
