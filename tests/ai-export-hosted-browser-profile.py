"""Offline contract for the separately gated hosted document candidate."""
import importlib.util
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("dock_config", root / "scripts/build-dock-staging-research-config.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
build = module.build_profile
suffix = "0123456789abcdef" * 2
access = {"access_team_origin":"https://example.cloudflareaccess.com","access_audience":"a"*64}
opts = {"document_exports":True,"hosted_document_browser":True}
workspace = build("workspace", suffix, **access, **opts)
backend = build("backend", suffix, **opts)
for profile in (workspace,backend):
    assert profile["workers_dev"] is profile["preview_urls"] is profile["keep_vars"] is False
    assert "routes" not in profile
    v=profile["vars"]
    assert v["APP_ENV"]=="staging"
    assert v["DOCK_STAGING_PROVIDER"]=="openai-document"
    assert v["THEBE_GENERAL_AI_DOCUMENTS_ENABLED"]=="true"
    assert v["THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED"]=="true"
    assert v["THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED"]=="true"
    assert v["THEBE_GENERAL_AI_RESEARCH_ENABLED"]==v["THEBE_LIVE_VOICE_ENABLED"]=="false"
    assert v["REGISTRATION_MODE"]=="hold" and v["PAYMENT_PROVIDER"]=="none"
    assert v["DOCK_RESEARCH_FIXTURE_USER_ID"]=="dock-fixture-"+suffix+"-user"
    assert v["DOCK_RESEARCH_FIXTURE_TENANT_ID"]=="dock-fixture-"+suffix+"-tenant"
    assert "OPENAI_API_KEY" not in v and "DOCK_NATIVE_REUSE_ENABLED" not in v
    assert "DOCK_DOCUMENT_WINDOW_DEADLINE" not in v
assert workspace["name"]=="bw-dock-research-workspace-staging"
assert workspace["vars"]["DOCK_STAGING_ADMISSION_ENABLED"]=="true"
assert workspace["vars"]["DOCK_STAGING_ACCESS_AUD"]==access["access_audience"]
assert workspace["vars"]["DOCK_STAGING_ACCESS_TEAM_ORIGIN"]==access["access_team_origin"]
assert workspace["services"]==[{"binding":"STAGING_AI","service":"bw-dock-private-ai-staging"}]
assert len(workspace["d1_databases"])==1 and "r2_buckets" not in workspace
assert backend["name"]=="bw-dock-private-ai-staging"
assert backend["main"].endswith("/ai-export-staging-dock-backend.js")
assert backend["vars"]["THEBE_GENERAL_AI_MODEL_PROVIDER"]=="openai"
assert backend["vars"]["THEBE_GENERAL_AI_MODEL"]=="gpt-4.1-mini-2025-04-14"
assert backend["vars"]["THEBE_AI_BUDGET_ENFORCEMENT_ENABLED"]=="true"
assert backend["vars"]["THEBE_AI_BUDGET_RESERVATION_MICRO_USD"]=="100000"
assert backend["compatibility_flags"]==["nodejs_compat"]
assert [(x["binding"],x["database_id"]) for x in backend["d1_databases"]]==[
    ("DB","c63255cf-c589-4f6b-99c7-2d2e437566b5"),
    ("AI_BUDGET_DB","c63255cf-c589-4f6b-99c7-2d2e437566b5"),
    ("AI_EXPORT_DB","ee6ddc6b-9de7-43f5-97e8-39442f1d1135")]
assert backend["r2_buckets"]==[{"binding":"EXPORTS","bucket_name":"bw-ai-exports-staging"}]
assert "ai" not in backend
def denied(role, **kwargs):
    try: build(role,suffix,**kwargs)
    except ValueError: return
    raise AssertionError("invalid hosted document profile was accepted")
denied("workspace", **opts)
denied("workspace", **opts, access_team_origin="https://wrong.example.com",access_audience="a"*64)
denied("backend", **opts, **access)
denied("backend", hosted_document_browser=True)
denied("backend", **opts, workers_ai=True)
denied("backend", **opts, voice=True)
denied("workspace", **opts, **access, native_run_id="c"*32,native_deadline="1770000000000")
denied("backend",document_exports=True)
deadline=str(int(time.time()*1000)+300000)
for role in ("backend","workspace"):
    access_opts=access if role=="workspace" else {}
    timed=build(role,suffix,**opts,**access_opts,document_window_deadline=deadline)
    assert timed["vars"]["DOCK_DOCUMENT_WINDOW_DEADLINE"]==deadline
    assert "DOCK_DOCUMENT_WINDOW_INVITATION" not in timed["vars"]
    denied(role,document_window_deadline=deadline)
    denied(role,**opts,**access_opts,document_window_deadline="not-a-deadline")
    denied(role,**opts,**access_opts,document_window_deadline=str(int(time.time()*1000)-1000))
    denied(role,**opts,**access_opts,document_window_deadline=str(int(time.time()*1000)+700000))
compatible = build("backend", suffix, **opts, document_window_deadline=deadline, compatible_document_storage=True)
assert compatible["vars"]["THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED"] == "true"
assert compatible["vars"]["AI_EXPORT_STAGING_DATABASE_ID"] == "f962cc50-9cdb-4a20-a6ad-1b378c39f6ad"
assert compatible["vars"]["AI_EXPORT_STAGING_BUCKET"] == "bw-ai-exports-production-compatible-staging"
assert [(entry["binding"], entry["database_id"]) for entry in compatible["d1_databases"]] == [
    ("DB", "c63255cf-c589-4f6b-99c7-2d2e437566b5"),
    ("AI_BUDGET_DB", "c63255cf-c589-4f6b-99c7-2d2e437566b5"),
    ("AI_EXPORT_DB", "f962cc50-9cdb-4a20-a6ad-1b378c39f6ad"),
]
assert compatible["r2_buckets"] == [{"binding": "EXPORTS", "bucket_name": "bw-ai-exports-production-compatible-staging"}]
assert "THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED" not in backend["vars"]
compatible_workspace = build("workspace", suffix, **opts, **access, document_window_deadline=deadline, compatible_document_storage=True)
assert "r2_buckets" not in compatible_workspace
assert "THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED" not in compatible_workspace["vars"]
denied("backend", **opts, compatible_document_storage=True)
denied("backend", document_exports=True, workers_ai=True, compatible_document_storage=True)
for role in ("backend","workspace"):
    regular=build(role,suffix)
    assert "THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED" not in regular["vars"]
    assert "r2_buckets" not in regular
    assert "DOCK_STAGING_ADMISSION_ENABLED" not in regular["vars"]
    workers=build(role,suffix,workers_ai=True,document_exports=True)
    assert workers["vars"]["DOCK_STAGING_PROVIDER"]=="workers-ai"
    assert workers["vars"]["THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED"]=="true"
print("Hosted document browser candidate profile contract passed; no live calls.")
