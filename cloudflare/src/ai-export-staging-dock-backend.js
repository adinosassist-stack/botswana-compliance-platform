/** Optional private staging backend entry. Existing Worker name and auth DB are reused.
 * Never select this entry in production or the ordinary staging profile.
 */
import general, {readDockResearchFixture} from "./general-ai-staging-entry.js";
import {compatibleStagingPdfRequested} from "./ai-export-compatible-staging-context.js";
import {handleCompatibleStagingDraftPdf} from "../../server/ai-export-production-draft-download.js";
import {handleStagingDraftPdf} from "../../server/ai-export-staging-draft-download.js";
import {hostedDocumentWindowOpen} from "./general-ai-dock-staging-relay.js";
const reply=status=>new Response(null,{status,headers:{"cache-control":"no-store"}});
export default {
 async fetch(request,env){
  if(env?.APP_ENV!=="staging"||env.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED!=="true"||
     env.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED!=="true"||env.THEBE_GENERAL_AI_ENABLED!=="true"||
     new URL(request.url).origin!=="https://ai-staging.thebedesk.com")return reply(404);
  const hosted=env.DOCK_STAGING_PROVIDER==="openai-document";
  if(hosted&&!hostedDocumentWindowOpen(env))return reply(404);
  const path=new URL(request.url).pathname;
  if(path!=="/api/ai/general"&&path!=="/api/ai/exports/staging-pdf")return reply(404);
  if(hosted){
    // Do not rely solely on the workspace relay. A private service-binding
    // request still needs the exact, live synthetic fixture and its CSRF proof.
    const fixture=await readDockResearchFixture(request,env).catch(()=>null);
    if(!fixture||fixture.role!=="owner"||!fixture.csrf_token||
       request.headers.get("x-csrf-token")!==fixture.csrf_token)return reply(403);
    if(!hostedDocumentWindowOpen(env))return reply(404);
  }
  const download=compatibleStagingPdfRequested(env)?handleCompatibleStagingDraftPdf:handleStagingDraftPdf;
  const response=path==="/api/ai/exports/staging-pdf"
    ?await download({request,env,authenticate:readDockResearchFixture})
    :await general.fetch(request,env);
  if(hosted&&!hostedDocumentWindowOpen(env)){
    await response.body?.cancel().catch(()=>{});
    return reply(404);
  }
  return response;
 }
};
