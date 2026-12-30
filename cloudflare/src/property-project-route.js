// Source-only edge adapter: default off and restricted to one configured pilot tenant.
import {createPropertyProjectRepository} from './property-project-repository.js';
import {createPropertyProject} from './property-project-service.js';
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const root='/api/property/projects';
const errors=new Map([['invalid_evidence_reference',400],['invalid_quote_reference',400],['invalid_cursor',400],['forbidden',403],['quote_not_found',404],['issued_quote_required',409],['quote_snapshot_conflict',409],['accepted_quote_required',409],['acceptance_conflict',409],['project_conflict',409],['project_not_found',404],['invalid_project_id',400],['invalid_project_transition',400],['invalid_schedule',400],['invalid_diary',400],['project_revision_conflict',409],['schedule_revision_conflict',409],['diary_conflict',409],['invalid_estimate',400],['estimate_not_found',404],['estimate_revision_conflict',409],['estimate_quote_mismatch',409],['estimate_link_conflict',409]]);
async function body(req,fields,limit=4096){
 if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw Error('json_required');
 const reader=req.body?.getReader();if(!reader)throw Error('invalid_json');
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('body_too_large');chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const bytes=new Uint8Array(size);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length;}
 let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw Error('invalid_json');}
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==fields.length||!fields.every(k=>Object.hasOwn(data,k)))throw Error('invalid_fields');
 return data;
}
export async function handlePropertyProjectRoute({request,logicalPath,env,fetchSession}={}){
 const url=new URL(request.url),path=logicalPath||url.pathname;
 const query=url.pathname==='/'&&url.searchParams.get('__thebe_api_path')===path?new URLSearchParams(url.searchParams.get('__thebe_api_query')??''):url.searchParams;
 const operation=path.match(/^\/api\/property\/projects\/([A-Za-z0-9_-]{1,90})\/(schedule|diary|status)$/);
 const estimateRoot='/api/property/estimates',estimate=path.match(/^\/api\/property\/estimates\/([A-Za-z0-9_-]{1,90})(?:\/(link))?$/);
 if(path!==root&&path!==root+'/acceptance'&&!operation&&path!==estimateRoot&&!estimate)return null;
 if(env?.PROPERTY_PROJECTS_ENABLED!=='true'||env?.QUOTATION_COMMERCIAL_ENABLED!=='true')return json({error:'property_projects_disabled'},404);
 if(!request.headers.get('cookie')?.trim()||typeof fetchSession!=='function')return json({error:'unauthenticated'},401);
 try{
  const headers=new Headers();for(const key of ['cookie','origin']){const value=request.headers.get(key);if(value!==null)headers.set(key,value)}
  const session=await fetchSession(new Request(new URL('/__thebe_api/auth/me',url),{headers}));
  if(!session.ok)return json({error:'unauthenticated'},401);
  const identity=await session.json(),user=identity?.user;
  if(!user?.id||!user?.tenantId)return json({error:'unauthenticated'},401);
  if(user.role!=='owner'||user.onboardingComplete!==true||identity.landingPath||!env.THEBE_PROPERTY_PREVIEW_TENANT_ID||user.tenantId!==env.THEBE_PROPERTY_PREVIEW_TENANT_ID)return json({error:'forbidden'},403);
  if(request.method!=='POST'&&!(request.method==='GET'&&(path===root||operation&&operation[2]!=='status'||path===estimateRoot||estimate&&!estimate[2])))return json({error:'method_not_allowed'},405);
  if(request.method==='POST'&&(request.headers.get('origin')!==url.origin||!identity.csrfToken||request.headers.get('x-csrf-token')!==identity.csrfToken))return json({error:'mutation_denied'},403);
  const auth={tenant_id:user.tenantId,user_id:user.id,role:user.role},repository=createPropertyProjectRepository(env,auth);
  if(path===estimateRoot){if(request.method!=='GET')return json({error:'method_not_allowed'},405);return json({ok:true,...await repository.listEstimates(query.get('after')??'')});}
  if(estimate){
   const [,estimateId,action]=estimate;
   if(request.method==='GET'){
    const rev=query.get('revision');
    return json({ok:true,estimate:await repository.readEstimate(estimateId,rev===null?null:/^[1-9][0-9]{0,9}$/.test(rev)?Number(rev):NaN)});
   }
   if(action==='link')return json({ok:true,link:await repository.linkEstimate(estimateId,await body(request,['revision','quoteId','quoteRevision','totalMinor']))});
   const {revision,content}=await body(request,['revision','content'],65536);
   return json({ok:true,estimate:await repository.saveEstimate(estimateId,revision,content)});
  }
  if(operation){
   const [,projectId,kind]=operation;
   if(request.method==='GET')return json({ok:true,...(kind==='schedule'?await repository.readSchedule(projectId):await repository.listDiary(projectId,query.get('after')??''))});
   if(kind==='schedule')return json({ok:true,schedule:await repository.saveSchedule(projectId,await body(request,['revision','projectRevision','tasks'],65536))});
   if(kind==='diary')return json({ok:true,entry:await repository.addDiary(projectId,await body(request,['entryId','projectRevision','date','progress','notes'],20000))});
   return json({ok:true,project:await repository.transitionProject(projectId,await body(request,['revision','status','reason']))});
  }
  if(request.method==='GET')return json({ok:true,...await repository.listProjects(query.get('after')??'')});
  const fields=['quoteId','revision','totalMinor'];
  if(path===root+'/acceptance'){
   const data=await body(request,[...fields,'evidenceRef']);
   return json({ok:true,...await repository.recordAcceptance(data,data.evidenceRef)});
  }
  const reference=await body(request,fields);
  return json({ok:true,project:await createPropertyProject({auth,reference,repository})});
 }catch(e){
  const message=e?.message;
  const status=errors.get(message)||new Map([['json_required',415],['invalid_json',400],['invalid_fields',400],['body_too_large',413]]).get(message);
  return status?json({error:message},status):json({error:'property_storage_unavailable'},503);
 }
}
