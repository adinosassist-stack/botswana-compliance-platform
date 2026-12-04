"""Protected upload of the independently verified functional Manager candidate.
No deployment, ingress, activation, DNS, production or database writes.
"""
import argparse
import base64
import importlib.util
import json
import os
import re
import urllib.request

from pathlib import Path

HERE=Path(__file__).resolve().parent
def load(name,filename):
    spec=importlib.util.spec_from_file_location(name,HERE/filename)
    obj=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj
p=load("plan","manager-refreshed-version-offline-plan.py")
r=load("protected","manager-standalone-protected-runner.py")
access_checks = load("access_checks", "manager_private_ingress_preflight.py")
t=p.transport
ACTION="APPROVE_MANAGER_FUNCTIONAL_VERSION_UPLOAD_ONLY"
STAMP="NO_PUBLIC_INGRESS_OR_PRODUCTION_CHANGES"
WORKFLOW=".github/workflows/manager-refreshed-version-upload.yml"
ZONE="5cf26ad83f8d5a5fb6ef97ce516b932b"
ROOT="/accounts/"+p.ACCOUNT
VERSIONS=ROOT+"/workers/workers/"+p.WORKER_ID+"/versions"
SCRIPT=ROOT+"/workers/scripts/"+t.WORKER
ZONE_ROOT="/zones/"+ZONE
READS={ROOT+"/d1/database/"+p.DB,ROOT+"/access/apps",ROOT+"/access/policies",ROOT+"/access/organizations",ROOT+"/access/identity_providers",ROOT+"/workers/domains",SCRIPT+"/deployments",SCRIPT+"/subdomain",VERSIONS,ZONE_ROOT,ZONE_ROOT+"/workers/routes",ZONE_ROOT+"/dns_records"}
WRITES={SCRIPT+"/assets-upload-session",ROOT+"/workers/assets/upload?base64=true",VERSIONS+"?deploy=false"}

STAGE="startup"
def checkpoint(stage):
    global STAGE
    STAGE=stage
    # Only internally selected labels and allowlisted resource paths; no secrets or errors.
    print(json.dumps({"upload_stage":stage}),flush=True)

def need(ok,msg):
    if not ok: raise ValueError(msg)

def main_sha(token):
    req=urllib.request.Request(r.GITHUB_API+"/repos/"+r.REPO+"/branches/main",headers={"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json"},method="GET")
    return r._read_json(req).get("commit",{}).get("sha")

def authorize(args,env):
    need(bool(re.fullmatch(r"[a-f0-9]{40}",args.sha)) and args.owner>0 and args.reviewer>0 and args.owner!=args.reviewer,"Exact SHA and separate approvals required")
    identity={"GITHUB_ACTIONS":"true","GITHUB_EVENT_NAME":"workflow_dispatch","GITHUB_REPOSITORY":r.REPO,"GITHUB_REF":"refs/heads/main","GITHUB_SHA":args.sha,"GITHUB_ACTOR":"adinosassist-stack","GITHUB_WORKFLOW_REF":r.REPO+"/"+WORKFLOW+"@refs/heads/main"}
    need(all(env.get(k)==v for k,v in identity.items()),"Owner exact main dispatch required")
    checkpoint("authorization_current_main")
    need(args.authorization==ACTION and main_sha(env["GH_TOKEN"])==args.sha,"Authorization/main mismatch")
    required=(args.sha,p.SOURCE,str(p.ARTIFACT),p.ARCHIVE,p.WORKER,p.MANIFEST,p.ACCOUNT,p.DB,p.WORKER_ID,p.HOST,p.ROLLBACK_DEPLOYMENT,p.ROLLBACK_VERSION,STAMP,"FUNCTIONAL_CANDIDATE_UNDEPLOYED","NO_DEPLOY")
    for cid,login in [(args.owner,"adinosassist-stack"),(args.reviewer,"thusico")]:
        checkpoint("authorization_owner_comment" if login=="adinosassist-stack" else "authorization_reviewer_comment")
        c=r._github_comment(env["GH_TOKEN"],cid)
        body=c.get("body","")
        need(c.get("user",{}).get("login")==login and body.splitlines()[:1]==[ACTION] and all(x in body for x in required) and "REQUEST CHANGES" not in body.upper(),"Independent approval mismatch")

class Client:
    def __init__(self,token):
        checkpoint("credential_presence")
        need(len(token)>=24,"Dedicated isolated credential missing")
        self._token=token
        self._write=r.CloudflareClient(token)
    def request(self,method,path,body=None,**kwargs):
        if method=="POST":
            need(path in WRITES,"Write outside exact isolated upload")
            checkpoint("write:"+path)
            return self._write.request(method,path,body=body,**kwargs)
        need(method=="GET" and body is None and not kwargs and (path in READS or bool(re.fullmatch(re.escape(VERSIONS)+r"/[0-9a-f-]{36}",path))),"Read outside exact isolated inventory")
        checkpoint("inventory_read:"+path)
        value=r._read_json(urllib.request.Request(r.API+path,headers={"Authorization":"Bearer "+self._token},method="GET"))
        need(value.get("success") is True,"Inventory read failed")
        # Deny a partial paginated inventory instead of assuming it is complete.
        info=value.get("result_info") or {}
        if path == SCRIPT + "/deployments":
            need(info.get("page", 1) == 1, "Active deployment page missing")
        else:
            need(info.get("total_pages",1)<=1,"Paginated inventory requires separate qualification")
        return value["result"]

def inventory(client):
    get=lambda path:client.request("GET",path)
    db=get(ROOT+"/d1/database/"+p.DB)
    need(db.get("uuid")==p.DB and db.get("name")=="bw-manager-invitations-synthetic-staging" and db.get("num_tables") in (13,14) and db.get("read_replication",{}).get("mode")=="disabled","Database identity mismatch")
    zone=get(ZONE_ROOT)
    need(zone.get("id")==ZONE and zone.get("account",{}).get("id")==p.ACCOUNT and zone.get("name")=="thebedesk-test.win","Zone identity mismatch")
    deployments = t._rows(get(SCRIPT + "/deployments"), "deployments")
    need(bool(deployments)
         and deployments[0].get("id") == p.ROLLBACK_DEPLOYMENT
         and deployments[0].get("versions") == [{"version_id": p.ROLLBACK_VERSION, "percentage": 100}],
         "Independently restored rollback deployment differs")
    sub=get(SCRIPT+"/subdomain")
    need(sub.get("enabled") is False and sub.get("previews_enabled") is False,"Public exposure enabled or unknown")
    need(not t._rows(get(ROOT+"/workers/domains"),"domains") and not t._rows(get(ZONE_ROOT+"/workers/routes"),"routes"),"Ingress exists")
    dns=t._rows(get(ZONE_ROOT+"/dns_records"),"DNS")
    need(not any(x.get("name") in (p.HOST,"*.thebedesk-test.win") for x in dns),"Exact or wildcard DNS exists")
    apps=t._rows(get(ROOT+"/access/apps"),"Access apps")
    policies=t._rows(get(ROOT+"/access/policies"),"Access policies")
    ids=t._rows(get(ROOT+"/access/identity_providers"),"IdPs")
    need(len(apps)==len(policies)==len(ids)==1,"Access inventory differs")
    access_checks.verify_access(apps[0], policies[0], ids[0], get(ROOT + "/access/organizations"))
    versions = t._rows(get(VERSIONS), "versions")
    version_ids = {version.get("id") for version in versions}
    need(len(version_ids) == len(versions)
         and all(isinstance(vid, str) and re.fullmatch(r"[0-9a-f-]{36}", vid) for vid in version_ids)
         and p.ROLLBACK_VERSION in version_ids, "Version inventory differs")
    return version_ids


def upload(client, config, manifest, prepared, verify_current, session_secret):
    prepared=Path(prepared)
    worker=(prepared/"worker.js").read_bytes()
    need(p.sha(worker)==p.WORKER and t._hash_manifest(manifest)==p.MANIFEST,"Prepared bytes changed")
    checkpoint("preupload_inventory")
    baseline = inventory(client)
    checkpoint("final_current_main")
    verify_current()
    need(len(session_secret) >= 32, "Dedicated staging session secret missing or too short")
    checkpoint("upload_assets")
    completion=t.upload_asset_buckets(client,manifest,t._assets(manifest,prepared))
    bindings = p.plan(config, manifest)["bindings"]
    for binding in bindings:
        if binding["type"] == "secret_text":
            binding["text"] = session_secret
    version=client.request("POST",VERSIONS+"?deploy=false",body={"main_module":"worker.js","compatibility_date":config["compatibility_date"],"modules":[{"name":"worker.js","content_type":"application/javascript+module","content_base64":base64.b64encode(worker).decode("ascii")}],"bindings":bindings,"assets":{"jwt":completion,"config":{k:config["assets"][k] for k in ("html_handling","not_found_handling","run_worker_first")}}})
    vid=version.get("id","")
    need(bool(re.fullmatch(r"[0-9a-f-]{36}",vid)) and vid not in baseline,"Unknown version result")
    checkpoint("postupload_inventory")
    need(inventory(client) == baseline | {vid}, "Post-upload version inventory differs")
    checkpoint("postupload_version")
    detail=client.request("GET",VERSIONS+"/"+vid)
    need(detail.get("id")==vid and detail.get("main_module")=="worker.js" and detail.get("compatibility_date")==config["compatibility_date"] and detail.get("urls")==[] and not detail.get("deployed_on"),"Version readback differs")
    def normalize(b):
        keys=("type","name","database_id") if b.get("type")=="d1" else ("type","name","text") if b.get("type")=="plain_text" else ("type","name")
        return tuple(b.get(k) for k in keys)
    need(sorted(map(normalize,detail.get("bindings",[])))==sorted(map(normalize,bindings)),"Version bindings differ")
    return {"status":"FUNCTIONAL_VERSION_UPLOADED_UNDEPLOYED","version_id":vid,"artifact_id":p.ARTIFACT,"source":p.SOURCE,"deployment":False,"ingress":False,"activation":False}

def run(args,env):
    checkpoint("authorization_identity")
    authorize(args,env)
    checkpoint("archive_verification")
    config,manifest=p.verify_archive(args.artifact,args.prepare)
    def current():
        need(main_sha(env["GH_TOKEN"])==args.sha,"Main moved")
    return upload(Client(env.get("MANAGER_STANDALONE_WORKER_TOKEN", "")),
                  config, manifest, args.prepare, current,
                  env.get("MANAGER_PRIVATE_STAGING_SESSION_SECRET", ""))

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    for key in ("artifact","prepare","sha","authorization"):parser.add_argument("--"+key,required=True)
    parser.add_argument("--owner",type=int,required=True)
    parser.add_argument("--reviewer",type=int,required=True)
    args=parser.parse_args()
    try:
        print(json.dumps(run(args,os.environ),sort_keys=True))
    except Exception:
        raise SystemExit("DENIED or postflight uncertain at stage "+STAGE+"; inspect isolated inventory; never automatically retry.") from None
