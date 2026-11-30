"""Dedicated manager review migration. No general SQL or production transport."""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
import re
import sqlite3
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("manager_protected", HERE / "manager-standalone-protected-runner.py")
protected = importlib.util.module_from_spec(spec)
spec.loader.exec_module(protected)
ACCOUNT = "f585813fa376f7c71c7d4a79254168fa"
DB = "1a2fc702-2592-491c-9f55-80e032a56dd8"
DB_NAME = "bw-manager-invitations-synthetic-staging"
MIGRATION = HERE.parent / "db/drafts/manager-daily-report-review.sql"
DIGEST = "ba1cece2806aa0b7b56d3a2333eaaecef8181cc1fea987169963107b4130f930"
ACTION = "APPROVE_MANAGER_ISOLATED_REVIEW_SCHEMA_ONLY"
STAMP = "NO_PUBLIC_INGRESS_OR_PRODUCTION_CHANGES"
WORKFLOW = ".github/workflows/manager-isolated-review-schema.yml"
ROOT = "/accounts/" + ACCOUNT
DB_PATH = ROOT + "/d1/database/" + DB
TABLE = "daily_report_manager_reviews"
BEFORE = "SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN ('tenants','users','daily_employee_reports','daily_report_manager_reviews') ORDER BY name"
AFTER = "SELECT name,sql FROM sqlite_master WHERE tbl_name='daily_report_manager_reviews' AND type IN ('table','index') ORDER BY name"
FK = "PRAGMA foreign_key_check"
COUNT = "SELECT COUNT(*) AS n FROM daily_report_manager_reviews"
INDEXES = {"daily_report_manager_reviews_final_uq","daily_report_manager_reviews_tenant_report_idx"}

STAGE = "startup"

def checkpoint(stage):
    global STAGE
    STAGE = stage
    # Fixed internal labels only: never credentials, request bodies or exceptions.
    print(json.dumps({"schema_stage": stage}), flush=True)

def need(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def migration():
    raw = MIGRATION.read_bytes()
    need(hashlib.sha256(raw).hexdigest() == DIGEST, "Migration checksum mismatch")
    return raw.decode("utf-8")

def rehearsal():
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys=ON")
    db.executescript("CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT NOT NULL); CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE daily_employee_reports(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id)); INSERT INTO tenants VALUES('t','Synthetic'); INSERT INTO users VALUES('m'); INSERT INTO daily_employee_reports VALUES('r','t');")
    for _ in range(2):
        db.executescript(migration())
    insert = "INSERT INTO daily_report_manager_reviews(id,tenant_id,report_id,revision_no,manager_user_id,action) VALUES(?,?,?,?,?,?)"
    db.execute(insert, ("a","t","r",0,"m","acknowledge"))
    db.execute(insert, ("b","t","r",0,"m","approve"))
    for record in [("c","t","r",0,"m","return"),("d","t","r",0,"m","approve"),("e","t","missing",0,"m","acknowledge"),("f","t","r",-1,"m","approve"),("g","t","r",1,"m","other")]:
        try:
            db.execute(insert, record)
        except sqlite3.IntegrityError:
            continue
        raise RuntimeError("Unexpected invalid migration write accepted")
    need(not db.execute(FK).fetchall(), "Foreign key failure")
    need({r[0] for r in db.execute(AFTER)} >= INDEXES | {TABLE}, "Schema rehearsal mismatch")
    print("OFFLINE_ONLY: additive schema rehearsal passed")

def gh_main(token):
    req = urllib.request.Request(protected.GITHUB_API+"/repos/"+protected.REPO+"/branches/main",headers={"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json"},method="GET")
    return protected._read_json(req).get("commit",{}).get("sha")

def authorize(args, env):
    need(bool(re.fullmatch(r"[a-f0-9]{40}",args.sha)), "Invalid exact main SHA")
    need(args.owner > 0 and args.reviewer > 0 and args.owner != args.reviewer, "Distinct approval comments required")
    expected={"GITHUB_ACTIONS":"true","GITHUB_EVENT_NAME":"workflow_dispatch","GITHUB_REPOSITORY":protected.REPO,"GITHUB_ACTOR":"adinosassist-stack","GITHUB_REF":"refs/heads/main","GITHUB_SHA":args.sha,"GITHUB_WORKFLOW_REF":protected.REPO+"/"+WORKFLOW+"@refs/heads/main"}
    need(all(env.get(k)==v for k,v in expected.items()),"Owner exact-main dispatch required")
    checkpoint("authorization_current_main")
    need(args.authorization==ACTION and gh_main(env["GH_TOKEN"])==args.sha,"Authorization or current main differs")
    for cid,login in [(args.owner,"adinosassist-stack"),(args.reviewer,"thusico")]:
        checkpoint("authorization_owner_comment" if login == "adinosassist-stack" else "authorization_reviewer_comment")
        c=protected._github_comment(env["GH_TOKEN"],cid)
        body=c.get("body","")
        need(c.get("user",{}).get("login")==login and body.splitlines()[0].strip()==ACTION and all(v in body for v in (args.sha,ACCOUNT,DB,DIGEST,STAMP,"RECOVERY_ACCEPTED")) and "REQUEST CHANGES" not in body.upper(),"Independent approval mismatch")

def run(args, env):
    checkpoint("authorization_identity")
    authorize(args,env)
    checkpoint("migration_checksum")
    sql=migration()
    checkpoint("credential_presence")
    token=env.get("MANAGER_REVIEW_SCHEMA_D1_TOKEN","")
    need(len(token)>=24,"Isolated D1 credential missing")
    def request(method,path,body=None):
        allowed_get={DB_PATH,DB_PATH+"/time_travel/bookmark",ROOT+"/workers/scripts/bw-manager-invitations-functional-private-staging/deployments"}
        allowed_sql={BEFORE,AFTER,FK,COUNT,sql}
        need((method=="GET" and path in allowed_get and body is None) or (method=="POST" and path==DB_PATH+"/query" and isinstance(body,dict) and set(body)=={"sql"} and body["sql"] in allowed_sql),"Request outside isolated schema scope")
        h={"Authorization":"Bearer "+token}
        if body is not None:h["Content-Type"]="application/json"
        req=urllib.request.Request(protected.API+path,data=json.dumps(body).encode() if body is not None else None,headers=h,method=method)
        value=protected._read_json(req)
        need(value.get("success") is True,"Provider request failed")
        return value["result"]
    def query(statement):
        rows=request("POST",DB_PATH+"/query",{"sql":statement})
        need(isinstance(rows,list) and len(rows)>0 and all(r.get("success") is True for r in rows),"Query failure")
        return [row for result in rows for row in result.get("results",[])]
    checkpoint("database_identity")
    db=request("GET",DB_PATH)
    need(db.get("uuid")==DB and db.get("name")==DB_NAME and db.get("read_replication",{}).get("mode")=="disabled","Isolated database identity differs")
    checkpoint("worker_deployments")
    deps=request("GET",ROOT+"/workers/scripts/bw-manager-invitations-functional-private-staging/deployments")
    need(isinstance(deps,dict) and deps.get("deployments")==[],"Worker deployment exists or status uncertain")
    checkpoint("base_schema")
    tables={r["name"]:r["sql"] for r in query(BEFORE)}
    need(set(tables)=={"tenants","users","daily_employee_reports"} and all("id TEXT PRIMARY KEY" in x for x in tables.values()),"Base tables changed or target exists")
    checkpoint("existing_foreign_keys")
    need(not query(FK),"Existing foreign-key violation")
    recovery_time=datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    checkpoint("recovery_bookmark")
    bookmark=request("GET",DB_PATH+"/time_travel/bookmark").get("bookmark")
    need(isinstance(bookmark,str) and len(bookmark)>=4,"Recovery bookmark missing")
    # Recovery reference remains private; an approved recovery action is separate.
    recovery=Path(env["RUNNER_TEMP"])/"manager-review-schema-recovery.json"
    recovery.write_text(json.dumps({"database":DB,"bookmark":bookmark,"migration_sha256":DIGEST,"source_sha":args.sha}))
    recovery.chmod(0o600)
    print(json.dumps({"recovery_timestamp_utc":recovery_time,"bookmark_sha256":hashlib.sha256(bookmark.encode()).hexdigest(),"database":DB}),flush=True)
    checkpoint("final_current_main")
    need(gh_main(env["GH_TOKEN"])==args.sha,"Main changed after preflight")
    checkpoint("apply_additive_schema")
    query(sql)  # Only authorized DDL; never retry after an ambiguous result.
    checkpoint("postflight_schema")
    need({r["name"] for r in query(AFTER)} >= INDEXES | {TABLE},"Postflight schema incomplete")
    checkpoint("postflight_rows_and_foreign_keys")
    need(query(COUNT)==[{"n":0}] and not query(FK),"Postflight rows or foreign keys unexpected")
    print(json.dumps({"status":"ISOLATED_ADDITIVE_SCHEMA_APPLIED","database":DB,"migration_sha256":DIGEST,"source_sha":args.sha,"production_changed":False,"activation_changed":False}))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--offline",action="store_true")
    p.add_argument("--sha",default="")
    p.add_argument("--owner",type=int,default=0)
    p.add_argument("--reviewer",type=int,default=0)
    p.add_argument("--authorization",default="")
    a=p.parse_args()
    try:
        rehearsal() if a.offline else run(a,os.environ)
    except Exception:
        raise SystemExit("DENIED or postflight uncertain at stage " + STAGE + "; no automatic retry. Inspect isolated inventory and recovery evidence.") from None
