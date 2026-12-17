/** Optional private staging backend entry. Existing Worker name and auth DB are reused.
 * Never select this entry in production or the ordinary staging profile.
 */
import general, {readDockResearchFixture} from "./general-ai-staging-entry.js";
import {handleStagingDraftPdf} from "../../server/ai-export-staging-draft-download.js";
const reply=status=>new Response(null,{status,headers:{"cache-control":"no-store"}});
export default {
 async fetch(request,env){
  if(env?.APP_ENV!=="staging"||env.THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED!=="true"||
     env.THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED!=="true"||env.THEBE_GENERAL_AI_ENABLED!=="true"||
     new URL(request.url).origin!=="https://ai-staging.thebedesk.com")return reply(404);
  const path=new URL(request.url).pathname;
  if(path==="/api/ai/exports/staging-pdf")return handleStagingDraftPdf({request,env,authenticate:readDockResearchFixture});
  if(path!=="/api/ai/general")return reply(404);
  return general.fetch(request,env);
 }
};
