// Offline review aid, not a promotion or deploy command.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";

export const SEALED_RELEASE_732="9eb28dd81d1869758c8332f7d0f83ab366c14bf4";
export const LIVE_RELEASE_732_SOURCE="e5c3a994916ed7158204e79def4110d14a3e4cab";
// Conservative path ceiling, NOT blanket permission to copy these mixed files.
// Changes within shared files and the dependency manifest need hunk-level review.
const paths=new Set([
 "cloudflare/src/ai-export-production-draft-source.js",
 "cloudflare/src/ai-export-production-erasure.js",
 "cloudflare/src/ai-export-production-retention.js",
 "cloudflare/src/general-ai-model-provider.js",
 "cloudflare/src/general-ai-research-orchestrator.js",
 "cloudflare/src/general-ai-research-policy.js",
 "cloudflare/src/general-ai-route.js",
 "cloudflare/src/production-entry.js",
 "cloudflare/src/worker.js",
 "cloudflare/src/agentic-core.js",
 "server/ai-document-export-model.js",
 "server/ai-document-renderer.js",
 "server/ai-export-pdf-renderer.js",
 "server/ai-export-production-draft-download.js",
 "server/ai-export-production-pdf-renderer.js",
 "server/assets/ai-pdf-noto-sans-regular.js",
 "server/assets/NotoSans-OFL.txt",
 "shared/ai-document-model.js",
 "public/js/workspace-runtime-20261001b.js",
 "public/js/thebe-live-voice.js",
 "public/js/api-client.js",
 "public/js/components.js",
 "public/assets/thebe-ai-dock.css",
 "package.json",
 "package-lock.json",
 "docs/ai-export-production-schema-candidate.sql",
 "docs/ai-document-production-integration-next.md",
 "docs/ai-document-production-release-readiness.md",
 "scripts/check-ai-document-release-scope.mjs",
 "tests/ai-export-production-store-qualification.test.mjs",
 "tests/general-ai-production-document-candidate.test.mjs",
 "tests/general-ai-production-html-capability.test.mjs",
 "tests/general-ai-production-unicode.test.mjs",
 "tests/general-ai-route.test.mjs",
 "tests/ai-dock-document-authoring.test.mjs"
]);
const sha=/^[a-f0-9]{40}$/;
export function inspectReleaseDelta(raw){
 const fields=raw.split("\0");
 if(fields.pop()!==""||fields.length===0||fields.length%2)throw Error("empty_or_invalid_tree_delta");
 const changed=[];
 for(let i=0;i<fields.length;i+=2){
  const match=/^:(000000|100644) (100644) ([a-f0-9]{40}) ([a-f0-9]{40}) ([AM])$/.exec(fields[i]);
  const path=fields[i+1];
  if(!match||!paths.has(path)||changed.includes(path))throw Error("out_of_scope_tree_delta: "+JSON.stringify(path));
  // No deletes, renames, symlinks, submodules or executable mode changes.
  if((match[5]==="A")!==(match[1]==="000000")||(match[5]==="A")!==(match[3]==="0".repeat(40))||match[4]==="0".repeat(40))throw Error("invalid_tree_delta");
  changed.push(path);
 }
 return {changed,digest:createHash("sha256").update(raw).digest("hex")};
}
function git(...args){return execFileSync("git",["--no-replace-objects",...args],{encoding:"utf8",maxBuffer:8*1024*1024,stdio:["ignore","pipe","pipe"]})}
export function inspectCandidate(candidate){
 if(!sha.test(candidate)||candidate===SEALED_RELEASE_732)throw Error("exact_distinct_commit_required");
 if(git("rev-parse",candidate+"^{commit}").trim()!==candidate)throw Error("exact_commit_required");
 const baseline=JSON.parse(git("show",SEALED_RELEASE_732+":release/production.json"));
 if(baseline.sequence!==732||baseline.sourceSha!==LIVE_RELEASE_732_SOURCE||baseline.release!=="production")throw Error("sealed_release_732_mismatch");
 git("merge-base","--is-ancestor",SEALED_RELEASE_732,candidate);
 const raw=git("diff","--no-ext-diff","--no-renames","--raw","--no-abbrev","-z",SEALED_RELEASE_732,candidate,"--");
 return {baseline:SEALED_RELEASE_732,candidate,...inspectReleaseDelta(raw),productionReady:false,promotionAuthorized:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [candidate,reviewedDigest,...extra]=process.argv.slice(2);
  if(extra.length)throw Error("usage: node scripts/check-ai-document-release-scope.mjs EXACT_CANDIDATE_SHA REVIEWED_DELTA_SHA256");
  const result=inspectCandidate(candidate??"");
  const exactReviewedDelta=/^[a-f0-9]{64}$/.test(reviewedDigest??"")&&reviewedDigest===result.digest;
  console.log(JSON.stringify({...result,exactReviewedDelta},null,2));
  if(!exactReviewedDelta)process.exitCode=1;
 }catch(error){console.error("AI document scope gate blocked:",error.message);process.exitCode=1}
}
