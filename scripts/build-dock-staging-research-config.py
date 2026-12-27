"""Build Wrangler profiles for a protected, synthetic Dock research run."""
import argparse
import json
from pathlib import Path
import re
import tomllib
import time

ROOT = Path(__file__).resolve().parents[1]
DOCK_ORIGIN = "https://dock-staging.thebedesk.com"
DATABASE = {
    "binding": "DB",
    "database_name": "bw-dock-hosted-synthetic-staging",
    "database_id": "c63255cf-c589-4f6b-99c7-2d2e437566b5",
}
WORKERS = {
    "workspace": ("bw-dock-research-workspace-staging", "general-ai-dock-workspace-staging-worker.js"),
    "backend": ("bw-dock-private-ai-staging", "general-ai-staging-entry.js"),
}


def build_profile(role, fixture_suffix, voice=False, access_team_origin=None, access_audience=None, workers_ai=False,
                  native_run_id=None, native_deadline=None, document_exports=False, hosted_document_browser=False,
                  document_window_deadline=None, compatible_document_storage=False, vendor_deadline=None):
    vendor = vendor_deadline is not None
    if vendor:
        now = int(time.time() * 1000)
        if (voice or workers_ai or document_exports or hosted_document_browser or native_run_id is not None
                or native_deadline is not None or not re.fullmatch(r"[0-9]{13}", vendor_deadline)
                or not now < int(vendor_deadline) <= now + 600000):
            raise ValueError("Vendor requires a separate window of at most ten minutes")
        if role == "workspace" and not (access_team_origin and access_audience):
            raise ValueError("Vendor requires Access admission")
    native_reuse = native_run_id is not None or native_deadline is not None
    if native_reuse and (role != "workspace" or not workers_ai or voice
            or not re.fullmatch(r"[a-f0-9]{32}", native_run_id or "")
            or not re.fullmatch(r"[0-9]{13}", native_deadline or "")
            or not access_team_origin or not access_audience):
        raise ValueError("Native Dock reuse requires exact protected workspace, run, deadline and Access identity")
    # The hosted OpenAI document profile is a separate, explicit offline
    # candidate. No ordinary profile can enable it or use its storage.
    if hosted_document_browser and (not document_exports or workers_ai or voice or native_reuse):
        raise ValueError("Hosted document browser requires isolated OpenAI document exports")
    if compatible_document_storage and (not hosted_document_browser or document_window_deadline is None):
        raise ValueError("Compatible document storage requires an explicit bounded hosted browser window")
    if document_window_deadline is not None:
        now = int(time.time() * 1000)
        if (not hosted_document_browser or not re.fullmatch(r"[0-9]{13}", document_window_deadline)
                or not now < int(document_window_deadline) <= now + 600000):
            raise ValueError("Document window requires a future deadline within ten minutes")
    if hosted_document_browser and role == "workspace" and (not access_team_origin or not access_audience):
        raise ValueError("Hosted document browser requires exact Access issuer and audience")
    if document_exports and ((not workers_ai and not hosted_document_browser) or voice or native_reuse):
        raise ValueError("Document exports require an isolated document rehearsal")
    if workers_ai and voice:
        raise ValueError("Workers AI document rehearsal does not use the voice provider")
    if access_team_origin is not None or access_audience is not None:
        if (role != "workspace" or not (voice or native_reuse or hosted_document_browser or vendor)
                or not re.fullmatch(r"https://[a-z0-9-]+\.cloudflareaccess\.com", access_team_origin or "")
                or not re.fullmatch(r"[a-f0-9]{64}", access_audience or "")):
            raise ValueError("Dock invitation admission requires an eligible workspace and exact Access issuer and audience")
    if not re.fullmatch(r"[a-f0-9]{32}", fixture_suffix):
        raise ValueError("Expected a 32-character hexadecimal synthetic fixture suffix")
    directory = ROOT / "cloudflare"
    source = directory / f"wrangler.dock-hosted-staging-{role}.review.toml"
    profile = tomllib.loads(source.read_text())
    worker, entry = WORKERS[role]
    expected_keys = {"name", "main", "compatibility_date", "workers_dev", "preview_urls",
                     "keep_vars", "vars", "d1_databases"}
    if role == "workspace":
        expected_keys |= {"assets", "services"}
        if profile.get("services") != [{"binding": "STAGING_AI", "service": WORKERS["backend"][0]}]:
            raise ValueError("Unexpected workspace service binding")
        if profile.get("assets") != {"directory": "../public", "binding": "ASSETS", "run_worker_first": True}:
            raise ValueError("Unexpected workspace assets binding")
        profile["assets"]["directory"] = str(ROOT / "public")
    if (set(profile) != expected_keys or profile["name"] != worker or profile["main"] != "src/" + entry
            or profile["d1_databases"] != [DATABASE]
            or any(profile[key] is not False for key in ("workers_dev", "preview_urls", "keep_vars"))):
        raise ValueError("Unexpected Dock staging Worker profile")
    profile["main"] = str(directory / "src" / entry)
    variables = {
        "APP_ENV": "staging",
        "AI_FEATURES_DEFAULT": "off",
        "REGISTRATION_MODE": "hold",
        "PAYMENT_PROVIDER": "none",
        "AGENT_BOUNDED_TASK_EXECUTION_ENABLED": "0",
        "THEBE_INTERNAL_AUTONOMY_ENABLED": "false",
        "THEBE_LIVE_VOICE_ENABLED": "true" if voice and role == "workspace" else "false",
        "THEBE_GPT_LIVE_PREVIEW_ENABLED": "false",
        "THEBE_MARKETING_VOICE_ENABLED": "false",
        "THEBE_GENERAL_AI_ENABLED": "true" if role == "backend" else "false",
        "THEBE_GENERAL_AI_RESEARCH_ENABLED": "true" if role == "backend" else "false",
    }
    if role == "workspace":
        variables.update(
            DOCK_STAGING_WORKSPACE_ORIGIN=DOCK_ORIGIN,
            PUBLIC_ORIGIN=DOCK_ORIGIN,
            PUBLIC_APP_URL=DOCK_ORIGIN,
            DOCK_STAGING_RESEARCH_ENABLED="true",
            DOCK_RESEARCH_FIXTURE_USER_ID=f"dock-fixture-{fixture_suffix}-user",
            DOCK_RESEARCH_FIXTURE_TENANT_ID=f"dock-fixture-{fixture_suffix}-tenant",
        )
    else:
        variables.update(
            PUBLIC_ORIGIN="https://ai-staging.thebedesk.com",
            PUBLIC_APP_URL="https://ai-staging.thebedesk.com",
            THEBE_GENERAL_AI_RESEARCH_PROVIDER="openai",
        )
        profile["ratelimits"] = [{
            "name": "GENERAL_AI_RATE_LIMITER",
            "namespace_id": "78212079",
            "simple": {"limit": 3, "period": 60},
        }]
    if access_team_origin:
        variables.update(
            DOCK_STAGING_ACCESS_TEAM_ORIGIN=access_team_origin,
            DOCK_STAGING_ACCESS_AUD=access_audience,
        )
        if voice or hosted_document_browser:
            variables["DOCK_STAGING_ADMISSION_ENABLED"] = "true"
    if vendor:
        variables.update(
            DOCK_VENDOR_REHEARSAL_ENABLED="true",
            DOCK_VENDOR_REHEARSAL_DEADLINE=vendor_deadline,
            DOCK_RESEARCH_FIXTURE_USER_ID=f"dock-fixture-{fixture_suffix}-user",
            DOCK_RESEARCH_FIXTURE_TENANT_ID=f"dock-fixture-{fixture_suffix}-tenant",
            THEBE_GENERAL_AI_ENABLED="false",
            THEBE_GENERAL_AI_RESEARCH_ENABLED="false",
            DOCK_STAGING_RESEARCH_ENABLED="false",
        )
        if role == "workspace":
            variables["DOCK_STAGING_ADMISSION_ENABLED"] = "true"
            variables["DOCK_VENDOR_WINDOW_NATIVE"] = "true"
        else:
            variables.pop("THEBE_GENERAL_AI_RESEARCH_PROVIDER")
            profile.pop("ratelimits")
            variables["VENDOR_POP_STAGING_DATABASE_ID"] = "812f9021-890b-41e6-8fa1-6001f90a9b53"
            profile["d1_databases"].append({
                "binding": "VENDOR_DB",
                "database_name": "bw-compliance-os-pop-staging",
                "database_id": variables["VENDOR_POP_STAGING_DATABASE_ID"],
            })
        profile["vars"] = variables
        return profile
    if native_reuse:
        variables.update(
            DOCK_NATIVE_REUSE_ENABLED="true",
            DOCK_NATIVE_REUSE_RUN_ID=native_run_id,
            DOCK_NATIVE_REUSE_DEADLINE=native_deadline,
        )
    if role == "backend" and not workers_ai:
        variables["THEBE_GENERAL_AI_MODEL"] = "gpt-4.1-mini-2025-04-14"
    if workers_ai:
        variables["THEBE_GENERAL_AI_DOCUMENTS_ENABLED"] = "true"
        variables["DOCK_STAGING_PROVIDER"] = "workers-ai"
        if role == "backend":
            variables.update(
                THEBE_GENERAL_AI_MODEL_PROVIDER="workers-ai",
                THEBE_GENERAL_AI_RESEARCH_PROVIDER="brave",
                THEBE_GENERAL_AI_RESEARCH_ENABLED="false",
                THEBE_AI_BUDGET_ENFORCEMENT_ENABLED="true",
                THEBE_AI_BUDGET_RESERVATION_MICRO_USD="100000",
            )
            profile["ai"] = {"binding": "AI"}
            profile["d1_databases"].append({**DATABASE, "binding": "AI_BUDGET_DB"})
    if hosted_document_browser:
        variables.update(
            DOCK_STAGING_PROVIDER="openai-document",
            THEBE_GENERAL_AI_DOCUMENTS_ENABLED="true",
            THEBE_GENERAL_AI_RESEARCH_ENABLED="false",
        )
        if role == "backend":
            variables.update(
                THEBE_GENERAL_AI_MODEL_PROVIDER="openai",
                THEBE_AI_BUDGET_ENFORCEMENT_ENABLED="true",
                THEBE_AI_BUDGET_RESERVATION_MICRO_USD="100000",
            )
            profile["d1_databases"].append({**DATABASE, "binding": "AI_BUDGET_DB"})
    if document_window_deadline is not None:
        variables["DOCK_DOCUMENT_WINDOW_DEADLINE"] = document_window_deadline
    if document_exports:
        variables.update(
            THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED="true",
            THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED="true",
            DOCK_RESEARCH_FIXTURE_USER_ID=f"dock-fixture-{fixture_suffix}-user",
            DOCK_RESEARCH_FIXTURE_TENANT_ID=f"dock-fixture-{fixture_suffix}-tenant",
        )
        if role == "backend":
            export_id = ("f962cc50-9cdb-4a20-a6ad-1b378c39f6ad" if compatible_document_storage
                         else "ee6ddc6b-9de7-43f5-97e8-39442f1d1135")
            export_name = ("bw-ai-exports-production-compatible-staging" if compatible_document_storage
                           else "bw-ai-exports-staging")
            variables.update(AI_EXPORT_STAGING_DATABASE_ID=export_id, AI_EXPORT_STAGING_BUCKET=export_name)
            if compatible_document_storage:
                variables["THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED"] = "true"
            profile["main"] = str(directory / "src" / "ai-export-staging-dock-backend.js")
            profile["compatibility_flags"] = ["nodejs_compat"]
            profile["d1_databases"].append({
                "binding": "AI_EXPORT_DB",
                "database_name": export_name,
                "database_id": export_id,
            })
            profile["r2_buckets"] = [{"binding": "EXPORTS", "bucket_name": export_name}]
    profile["observability"] = {
        "enabled": True,
        "logs": {"enabled": True, "invocation_logs": False, "head_sampling_rate": 1},
    }
    variables["DOCK_STAGING_TRACE_ENABLED"] = "true"
    profile["vars"] = variables
    return profile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("role", choices=WORKERS)
    parser.add_argument("fixture_suffix")
    parser.add_argument("--voice", action="store_true")
    parser.add_argument("--workers-ai", action="store_true")
    parser.add_argument("--access-team-origin")
    parser.add_argument("--access-audience")
    parser.add_argument("--native-run-id")
    parser.add_argument("--native-deadline")
    parser.add_argument("--document-exports", action="store_true")
    parser.add_argument("--hosted-document-browser", action="store_true")
    parser.add_argument("--document-window-deadline")
    parser.add_argument("--compatible-document-storage", action="store_true")
    parser.add_argument("--vendor-deadline")
    args = parser.parse_args()
    print(json.dumps(build_profile(args.role, args.fixture_suffix, args.voice, args.access_team_origin, args.access_audience,
                                   args.workers_ai, args.native_run_id, args.native_deadline, args.document_exports,
                                   args.hosted_document_browser, args.document_window_deadline, args.compatible_document_storage, args.vendor_deadline), indent=2))


if __name__ == "__main__":
    main()
