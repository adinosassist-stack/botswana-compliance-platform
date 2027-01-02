"""Prepare a disposable, protected Release 747 staging tree, never deploy it."""
import importlib.util
import argparse
import io
import zipfile
from pathlib import Path
import hashlib
import json

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("adapter747", HERE / "prepare-release-747-isolated-staging-adapter.py")
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)

ENTRY = "cloudflare/src/release-747-protected-staging-backend.js"
ASSETS = "release-747-staging-public"
BACKEND = """
import {readDockResearchFixture} from "./general-ai-staging-entry.js";
import {stagingReady,stagingOwner,STAGE_ORIGIN,STAGE_PDF_PATH} from "./release-747-isolated-staging-profile.js";
import {handleGeneralAiRoute} from "./release-747-isolated-staging-route.js";
import {handleIsolatedStagingDraftPdf} from "../../server/release-747-isolated-staging-download.js";
import {handleAiExportStagingStorageControl,AI_EXPORT_STORAGE_CONTROL_PATH} from "./ai-export-staging-storage-control.js";
const deny=status=>new Response(null,{status,headers:{"cache-control":"no-store"}});
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname===AI_EXPORT_STORAGE_CONTROL_PATH)return handleAiExportStagingStorageControl(request,env);
  if(!stagingReady(env))return deny(404);
  if(url.origin!==STAGE_ORIGIN||url.search||url.hash||
    !["/api/ai/general",STAGE_PDF_PATH].includes(url.pathname))return deny(404);
  if(request.method!=="POST")return deny(405);
  if(request.headers.get("origin")!==STAGE_ORIGIN)return deny(403);
  const current=()=>readDockResearchFixture(request,env).catch(()=>null);
  const auth=await current();
  if(!stagingOwner(env,auth)||!auth.csrf_token||request.headers.get("x-csrf-token")!==auth.csrf_token)return deny(403);
  if(!stagingReady(env))return deny(404);
  const response=url.pathname===STAGE_PDF_PATH
    ?await handleIsolatedStagingDraftPdf({request,env,authenticate:current})
    :await handleGeneralAiRoute({request,path:url.pathname,env,auth,readCurrentAuth:current});
  if(!stagingReady(env)){
    await response.body?.cancel().catch(()=>{});
    return deny(404);
  }
  return response;
 }
};
"""

def read_candidate(seal_path, consolidated_path=None, repo=Path.cwd()):
    # Historical offline qualification remains available, but the protected
    # Release 747 dispatch must supply both immutable artifacts.
    if consolidated_path is None:
        return adapter.seal.read_seal(seal_path), adapter.seal.CANDIDATE, adapter.seal.ARTIFACT
    verifier_spec = importlib.util.spec_from_file_location(
        "promotion747pdf", HERE / "verify-release-747-pdf-promotion.py")
    verifier = importlib.util.module_from_spec(verifier_spec)
    verifier_spec.loader.exec_module(verifier)
    receipt = verifier.verify_archive(seal_path, consolidated_path, repo)
    raw = Path(consolidated_path).read_bytes()
    adapter.seal.require(adapter.seal.sha(raw) == verifier.OUTER, "consolidated archive bytes changed")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        outer = adapter.seal.regular_files(z)
    with zipfile.ZipFile(io.BytesIO(outer["dist/" + adapter.seal.NAME])) as z:
        files = adapter.seal.regular_files(z)
    return files, receipt["candidate"], receipt["sealArtifact"]


def build(seal_path, root, consolidated_path=None, repo=Path.cwd()):
    root = Path(root)
    files, candidate, artifact = read_candidate(seal_path, consolidated_path, repo)
    hashes = adapter.build(files, root)
    staged = {n[7:]: d for n, d in files.items() if n.startswith("public/")}
    # Only the browser's explicit staging UI gate, PDF path and transport are
    # derived. Never represent the staging origin or storage as production.
    voice = staged["js/thebe-live-voice.js"].decode()
    voice = adapter.replace_once(voice,
        'shellVisible()&&global.location.origin==="https://thebedesk.com"&&commandCentreRole()==="owner"',
        'shellVisible()&&global.location.origin==="https://dock-staging.thebedesk.com"&&commandCentreRole()==="owner"')
    voice = adapter.replace_once(voice, 'meta[name="thebe-ai-production-pdf-download-enabled"]',
        'meta[name="thebe-ai-staging-pdf-download-enabled"]')
    voice = adapter.replace_once(voice, 'client.requestRaw("/api/ai/exports/pdf",',
        'client.requestRaw("/api/ai/exports/staging-pdf",')
    staged["js/thebe-live-voice.js"] = voice.encode()
    api = staged["js/api-client.js"].decode()
    api = adapter.replace_once(api, 'function transportApiUrl(logicalTarget,transport="root"){',
        'function transportApiUrl(logicalTarget,transport="root"){\n'
        '      if(global.location.origin==="https://dock-staging.thebedesk.com"&&'
        '["/api/ai/general","/api/ai/exports/staging-pdf"].includes(new URL(logicalTarget).pathname))return logicalTarget;')
    staged["js/api-client.js"] = api.encode()
    html = staged["index.html"].decode()
    html = adapter.replace_once(html, '<meta name="bw-runtime-mode" content="production" />',
                                '<meta name="bw-runtime-mode" content="staging" />')
    staged["index.html"] = html.encode()
    for name, data in staged.items():
        target = root / ASSETS / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    adapter.seal.require(not (root / ENTRY).exists(), "backend entry collision")
    storage_control_source = HERE.parent / "cloudflare/src/ai-export-staging-storage-control.js"
    storage_control_target = root / "cloudflare/src/ai-export-staging-storage-control.js"
    adapter.seal.require(storage_control_source.is_file(), "storage control source missing")
    adapter.seal.require(not storage_control_target.exists(), "storage control overlay collision")
    storage_control_target.parent.mkdir(parents=True, exist_ok=True)
    storage_control_target.write_bytes(storage_control_source.read_bytes())
    (root / ENTRY).write_text(BACKEND)
    # The candidate's existing headless browser case is reused verbatim except
    # staging origin, capability, route, and derived asset paths.
    browser = files["tests/consolidated-naledi-pdf-workspace-browser.mjs"].decode()
    for old, new in [("https://thebedesk.com", "https://dock-staging.thebedesk.com"),
                     ("thebe-ai-production-pdf-download-enabled", "thebe-ai-staging-pdf-download-enabled"),
                     ("/api/ai/exports/pdf", "/api/ai/exports/staging-pdf"),
                     ("public/js/thebe-live-voice.js", ASSETS+"/js/thebe-live-voice.js"),
                     ("public/assets/thebe-ai-dock.css", ASSETS+"/assets/thebe-ai-dock.css")]:
        adapter.seal.require(old in browser, "sealed browser test seam missing")
        browser = browser.replace(old, new)
    test_path = root / "tests/release-747-derived-browser.mjs"
    adapter.seal.require(not test_path.exists(), "browser evidence collision")
    test_path.write_text(browser)
    adapter.seal.require(all((root / n).read_bytes() == d for n, d in files.items()), "sealed originals changed")
    changed = sorted(n for n,d in staged.items() if d != files["public/"+n])
    adapter.seal.require(changed == ["index.html","js/api-client.js","js/thebe-live-voice.js"],"unexpected browser derivation")
    hashes[ENTRY] = hashlib.sha256(BACKEND.encode()).hexdigest()
    return {"releaseCandidate":candidate,"sealArtifact":artifact,
        "overlaySha256":hashes,"stagingPublicSha256":hashlib.sha256(json.dumps(
            {n:hashlib.sha256(d).hexdigest() for n,d in staged.items()},sort_keys=True,separators=(",",":")).encode()).hexdigest(),
        "changedStagingAssets":changed,"sealedFilesUnchanged":len(files),"hostedAcceptance":False,"productionChanges":False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("root", type=Path)
    parser.add_argument("--consolidated", type=Path)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    args = parser.parse_args()
    print(json.dumps(build(args.original, args.root, args.consolidated, args.repo), sort_keys=True))
