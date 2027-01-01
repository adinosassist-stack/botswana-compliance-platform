"""Build and exercise a disposable staging-only overlay of the verified 747 seal.

No deployment, config edits, provider calls, credentials or remote resources.
The three production modules and their storage guard remain byte-identical.
The generated modules are not mounted by any existing Worker entrypoint.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("seal747", HERE / "qualify-release-747-hosted-acceptance.py")
seal = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seal)

SOURCE = "cloudflare/src/ai-export-production-draft-source.js"
ROUTE = "cloudflare/src/general-ai-route.js"
DOWNLOAD = "server/ai-export-production-draft-download.js"
GUARD = "cloudflare/src/ai-export-production-storage-profile.js"
STAGE_SOURCE = "cloudflare/src/release-747-isolated-staging-authoring.js"
STAGE_ROUTE = "cloudflare/src/release-747-isolated-staging-route.js"
STAGE_DOWNLOAD = "server/release-747-isolated-staging-download.js"
PROFILE = "cloudflare/src/release-747-isolated-staging-profile.js"

# This is a stage-only conjunction, not an emulation of production metadata.
# Resource identity must additionally be attested by the protected staging workflow
# before any subsequent hosted execution is authorized.
PROFILE_JS = """
import {GENERAL_AI_PRICE_REVIEW_EXPIRES} from "./general-ai-shared-budget.js";
export const STAGE_ORIGIN="https://ai-staging.thebedesk.com";
export const STAGE_PDF_PATH="/api/ai/exports/staging-pdf";
export const STAGE_DATABASE="f962cc50-9cdb-4a20-a6ad-1b378c39f6ad";
export const STAGE_BUCKET="bw-ai-exports-production-compatible-staging";
export function stagingReady(env,now=Date.now()){
 const deadline=Number(env?.DOCK_DOCUMENT_WINDOW_DEADLINE);
 return env?.APP_ENV==="staging" && env.PUBLIC_ORIGIN===STAGE_ORIGIN &&
  env.DOCK_STAGING_PROVIDER==="openai-document" &&
  env.DOCK_STAGING_ADMISSION_ENABLED==="true" &&
  env.DOCK_STAGING_WORKSPACE_ORIGIN==="https://dock-staging.thebedesk.com" &&
  /^https:\\/\\/[a-z0-9-]+\\.cloudflareaccess\\.com$/.test(env.DOCK_STAGING_ACCESS_TEAM_ORIGIN??"") &&
  /^[a-f0-9]{64}$/.test(env.DOCK_STAGING_ACCESS_AUD??"") &&
  /^\\d{13}$/.test(env.DOCK_DOCUMENT_WINDOW_DEADLINE??"") &&
  Number.isSafeInteger(now) && deadline>now && deadline-now<=600000 &&
  now<Date.parse(GENERAL_AI_PRICE_REVIEW_EXPIRES) &&
  env.AI_EXPORT_STAGING_DATABASE_ID===STAGE_DATABASE && env.AI_EXPORT_STAGING_BUCKET===STAGE_BUCKET &&
  !env.AI_EXPORT_PRODUCTION_DATABASE_ID && !env.AI_EXPORT_PRODUCTION_BUCKET && !env.EVIDENCE &&
  env.THEBE_AI_COMPATIBLE_STAGING_PDF_ENABLED==="true" &&
  env.THEBE_GENERAL_AI_ENABLED==="true" && env.THEBE_GENERAL_AI_DOCUMENTS_ENABLED==="true" &&
  env.THEBE_GENERAL_AI_RESEARCH_ENABLED==="false" && env.THEBE_LIVE_VOICE_ENABLED==="false" &&
  env.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED==="true" && env.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED==="true" &&
  env.THEBE_AI_PRODUCTION_PDF_ENABLED!=="true" && env.THEBE_AI_PRODUCTION_RETENTION_ENABLED!=="true" &&
  env.THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED!=="true" &&
  env.THEBE_AI_BUDGET_ENFORCEMENT_ENABLED==="true" && env.THEBE_AI_BUDGET_RESERVATION_MICRO_USD==="100000" &&
  env.THEBE_GENERAL_AI_MODEL_PROVIDER==="openai" && env.THEBE_GENERAL_AI_MODEL==="gpt-4.1-mini-2025-04-14" &&
  typeof env.OPENAI_API_KEY==="string" && env.OPENAI_API_KEY.trim().length>0 &&
  typeof env.DOCK_RESEARCH_FIXTURE_USER_ID==="string" && !!env.DOCK_RESEARCH_FIXTURE_USER_ID &&
  typeof env.DOCK_RESEARCH_FIXTURE_TENANT_ID==="string" && !!env.DOCK_RESEARCH_FIXTURE_TENANT_ID &&
  typeof env.DB?.prepare==="function" && typeof env.AI_BUDGET_DB?.prepare==="function" &&
  typeof env.AI_EXPORT_DB?.prepare==="function" && env.AI_EXPORT_DB!==env.DB && env.AI_EXPORT_DB!==env.AI_BUDGET_DB &&
  ["put","get","head","delete","list"].every(k=>typeof env.EXPORTS?.[k]==="function") &&
  typeof env.GENERAL_AI_RATE_LIMITER?.limit==="function";
}
export function stagingOwner(env,auth){
 return auth?.role==="owner" && typeof auth.email==="string" && auth.email.endsWith(".invalid") &&
  auth.user_id===env.DOCK_RESEARCH_FIXTURE_USER_ID && auth.tenant_id===env.DOCK_RESEARCH_FIXTURE_TENANT_ID;
}
"""
AUTHORING_SUFFIX = """
// Generated isolation seam: all persistence and reauthorization logic is from the seal.
import {stagingReady,stagingOwner} from "./release-747-isolated-staging-profile.js";
const isolatedOwner=(env,auth)=>productionOwner(auth)&&stagingOwner(env,auth);
export function createIsolatedStagingDocumentSource(options){
 return createDocumentSource(options,stagingReady,isolatedOwner);
}
export function prepareIsolatedStagingDocumentAuthoring(options){
 return prepareDocumentAuthoring(options,stagingReady,isolatedOwner,createIsolatedStagingDocumentSource);
}
"""
DOWNLOAD_SUFFIX = """
import {createIsolatedStagingDocumentSource} from "../cloudflare/src/release-747-isolated-staging-authoring.js";
import {stagingReady,stagingOwner,STAGE_ORIGIN,STAGE_PDF_PATH} from "../cloudflare/src/release-747-isolated-staging-profile.js";
export function handleIsolatedStagingDraftPdf(options){
 return handleDraftPdf(options,{ready:stagingReady,origin:STAGE_ORIGIN,
  route:url=>url.origin===STAGE_ORIGIN&&url.pathname===STAGE_PDF_PATH&&!url.search&&!url.hash,
  owner:(env,auth)=>productionOwner(auth)&&stagingOwner(env,auth),createSource:createIsolatedStagingDocumentSource});
}
"""


def replace_once(text, old, new):
    seal.require(text.count(old) == 1, "sealed adapter seam mismatch")
    return text.replace(old, new, 1)


def build(files, root):
    root = Path(root)
    seal.require(root.is_dir() and not root.is_symlink() and not any(root.iterdir()), "empty disposable root required")
    route = files[ROUTE].decode()
    route = replace_once(route,
        'import {prepareProductionDocumentAuthoring,productionDocumentProfileReady} from "./ai-export-production-draft-source.js";',
        'import {prepareIsolatedStagingDocumentAuthoring} from "./release-747-isolated-staging-authoring.js";\n'
        'import {stagingReady,stagingOwner,STAGE_ORIGIN} from "./release-747-isolated-staging-profile.js";')
    route = replace_once(route, '  if(path!=="/api/ai/general")return null;',
        '  if(path!=="/api/ai/general")return null;\n'
        '  if(!stagingReady(env)||!request||new URL(request.url).origin!==STAGE_ORIGIN||'
        'new URL(request.url).pathname!==path||new URL(request.url).search)return reply({error:"feature_disabled"},404);\n'
        '  if(!stagingOwner(env,auth))return reply({error:"owner_required"},403);')
    route = replace_once(route, '  if(documentMode&&!productionDocumentProfileReady(env))',
        '  if(!documentMode||!stagingReady(env))')
    route = replace_once(route, 'await prepareProductionDocumentAuthoring(', 'await prepareIsolatedStagingDocumentAuthoring(')
    overlay = {PROFILE: PROFILE_JS.encode(), STAGE_SOURCE: files[SOURCE]+AUTHORING_SUFFIX.encode(),
        STAGE_ROUTE: route.encode(), STAGE_DOWNLOAD: files[DOWNLOAD]+DOWNLOAD_SUFFIX.encode()}
    seal.require(not set(files).intersection(overlay), "overlay collides with sealed files")
    for name, data in {**files, **overlay}.items():
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    # Prove all originals (not merely the changed seams) are unchanged.
    seal.require(all((root / name).read_bytes() == data for name, data in files.items()), "sealed bytes modified")
    return {name: hashlib.sha256(data).hexdigest() for name, data in sorted(overlay.items())}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: prepare-release-747-isolated-staging-adapter.py seal.zip")
    files = seal.read_seal(sys.argv[1])
    with tempfile.TemporaryDirectory(prefix="thebe-747-isolated-overlay-") as tmp:
        hashes = build(files, tmp)
        subprocess.run([shutil.which("node") or "node", "--test", str(HERE.parent / "tests" / "release-747-isolated-staging-adapter.test.mjs")],
                       check=True, env={"PATH": "/usr/local/bin:/usr/bin:/bin", "THEBE_747_OVERLAY": tmp})
        print(json.dumps({"releaseCandidate":seal.CANDIDATE, "sealArtifact":seal.ARTIFACT,
            "overlaySha256":hashes, "sealedFilesUnchanged":len(files), "hostedAcceptance":False,
            "providerAcceptance":False, "productionChanges":False, "workerMounted":False}, sort_keys=True))
