import {test} from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {bindRelease747Profile,verifyRelease747Version} from "../scripts/release-747-protected-staging-integration.mjs";

const root=process.env.THEBE_747_INTEGRATION_ROOT;
assert.ok(root);
const team="https://fixture.cloudflareaccess.com",aud="a".repeat(64),suffix="b".repeat(32),deadline=String(Date.now()+120000);
const profile=role=>JSON.parse(execFileSync("python3",["scripts/build-dock-staging-research-config.py",role,suffix,
 ...(role==="workspace"?["--access-team-origin",team,"--access-audience",aud]:[]),
 "--document-exports","--hosted-document-browser","--document-window-deadline",deadline,"--compatible-document-storage"],{encoding:"utf8"}));
const backend=(await import(pathToFileURL(resolve(root,"cloudflare/src/release-747-protected-staging-backend.js")))).default;
const origin="https://ai-staging.thebedesk.com";
const csrf="a".repeat(64);
const actor={role:"owner",user_id:"dock-fixture-"+suffix+"-user",tenant_id:"dock-fixture-"+suffix+"-tenant",email:"synthetic@example.invalid",csrf_token:csrf};
const never=()=>{throw Error("unexpected external operation");};
globalThis.fetch=never;
function fixture(){
 const {vars}=bindRelease747Profile(profile("backend"),"backend",root,team,aud);
 return {...vars,SESSION_SECRET:"offline",OPENAI_API_KEY:"synthetic",
  DB:{prepare(sql){assert.match(sql,/SELECT s\.user_id/);return {bind(){return {first:async()=>actor};}}}},
  AI_BUDGET_DB:{prepare:never},AI_EXPORT_DB:{prepare(sql){assert.match(sql,/ai_document_erasure_fences/);return {bind(){return {first:async()=>null};}}}},
  EXPORTS:Object.fromEntries(["put","get","head","delete","list"].map(k=>[k,never])),
  GENERAL_AI_RATE_LIMITER:{limit:async()=>({success:false})}};
}
const request=(path,body,csrfProof=csrf)=>new Request(origin+path,{method:"POST",headers:{origin,"content-type":"application/json",cookie:"__Host-bw_session="+"b".repeat(64),"x-csrf-token":csrfProof},body:JSON.stringify(body)});
test("protected profiles mount only the derived backend and stage public assets",()=>{
 const a=bindRelease747Profile(profile("workspace"),"workspace",root,team,aud);
 const b=bindRelease747Profile(profile("backend"),"backend",root,team,aud);
 assert.equal(a.assets.directory,resolve(root,"release-747-staging-public"));
 assert.equal(b.main,resolve(root,"cloudflare/src/release-747-protected-staging-backend.js"));
 assert.equal(b.vars.DOCK_STAGING_ACCESS_AUD,a.vars.DOCK_STAGING_ACCESS_AUD);
 const bad=profile("backend");bad.d1_databases[2].database_id="d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5";
 assert.throws(()=>bindRelease747Profile(bad,"backend",root,team,aud),/database_mismatch/);
});
test("mounted backend checks real fixture lookup, origin, CSRF, window and budget before provider",async()=>{
 const env=fixture(),body={question:"Draft a synthetic proposal",documentMode:true};
 assert.equal((await backend.fetch(request("/api/ai/general",body),env)).status,429);
 assert.equal((await backend.fetch(request("/api/ai/general",body,"wrong"),env)).status,403);
 assert.equal((await backend.fetch(request("/api/ai/exports/staging-pdf",{}),env)).status,400);
 assert.equal((await backend.fetch(request("/api/ai/exports/pdf",{}),env)).status,404);
 assert.equal((await backend.fetch(request("/api/ai/general",body),{...env,APP_ENV:"production"})).status,404);
 assert.equal((await backend.fetch(request("/api/ai/general",body),{...env,DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()-1)})).status,404);
});
test("version readback fails closed for a production ID or extra storage",()=>{
 const versions=role=>{
  const p=profile(role);
  return {id:"v",resources:{bindings:[...p.d1_databases.map(b=>({type:"d1",name:b.binding,id:b.database_id})),
    ...(p.r2_buckets??[]).map(b=>({type:"r2_bucket",name:b.binding,bucket_name:b.bucket_name})),
    ...(p.services??[]).map(b=>({type:"service",name:b.binding,service:b.service}))]}};
 };
 verifyRelease747Version("workspace",versions("workspace"),"v");verifyRelease747Version("backend",versions("backend"),"v");
 const v=versions("backend");v.resources.bindings.push({type:"r2_bucket",name:"EVIDENCE",bucket_name:"production"});
 assert.throws(()=>verifyRelease747Version("backend",v,"v"),/bucket_mismatch/);
 assert.throws(()=>verifyRelease747Version("workspace",versions("workspace"),"other"),/version_readback/);
});
test("derived browser assets select stage route without mutating sealed production UI",()=>{
 const orig=readFileSync(resolve(root,"public/js/thebe-live-voice.js"),"utf8");
 const derived=readFileSync(resolve(root,"release-747-staging-public/js/thebe-live-voice.js"),"utf8");
 assert.match(orig,/client.requestRaw\("\/api\/ai\/exports\/pdf"/);
 assert.match(derived,/client.requestRaw\("\/api\/ai\/exports\/staging-pdf"/);
 assert.match(derived,/shellVisible\(\)&&global.location.origin==="https:\/\/dock-staging.thebedesk.com"/);
 assert.match(derived,/meta\[name="thebe-ai-staging-pdf-download-enabled"\]/);
});
