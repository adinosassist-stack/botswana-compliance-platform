(()=>{
"use strict";
let reporterToken="";
let verifyingAccess=false;
const attachmentState=[];
let attachmentQueue=Promise.resolve();
let pendingSelections=0;
let submitting=false,expectedRevision=null,loadedReportDate=null;
const MAX_ATTACHMENTS=3;
const MAX_FILE_BYTES=3*1024*1024;
const MAX_TOTAL_BYTES=6*1024*1024;
const MAX_IMAGE_EDGE=1920;
const IMAGE_QUALITY=.82;
const ALLOWED_DIRECT_TYPES=new Set(["image/jpeg","image/png","image/webp","application/pdf"]);
const byId=id=>document.getElementById(id);
function setMessage(id,text,show=true){const el=byId(id);if(!el)return;el.textContent=String(text||"");el.hidden=!show}
function networkStatus(){const el=byId("reporterDraftStatus");if(!el)return;el.textContent=navigator.onLine?"Entries stay on this page until sent. Sensitive report text is not saved in browser storage.":"Offline — keep this page open. Your entries remain here; retry when connectivity returns."}
function errorMessage(error){
  const code=String(error?.code||"");
  if(code==="reporting_link_invalid_or_expired")return "This reporting link is invalid, expired or has been replaced. Ask your manager for a fresh reporting link.";
  if(code==="daily_reporting_not_in_active_plan")return "Employee reporting is currently unavailable for this company. Ask your manager to review the workspace plan.";
  if(["daily_report_changed_during_submit","daily_report_created_concurrently"].includes(code))return "Another report version was saved. Your entries are retained. Save an encrypted draft before reopening the link to review the latest version; do not overwrite it blindly.";
  if(code==="report_attachment_type_not_allowed")return "One of the attachments is not an accepted image or PDF.";
  if(code==="report_attachment_too_large")return "One of the attachments is too large. Keep each file under 3 MB.";
  if(code==="report_attachments_too_large")return "The selected attachments are too large together. Keep the total under 6 MB.";
  if(code==="report_attachment_grant_invalid")return "The attachment upload window expired. Submit the report again to get a fresh upload window.";
  if(error?.name==="AbortError")return "The connection took too long. Check your network and reopen the reporting link.";
  return String(error?.message||"The reporting link could not be verified. Check your connection and try again.");
}
const reporterApiClient=globalThis.BW?.api?.createClient?.({timeoutMs:45000,retries:1})||null;
const attachmentApiClient=globalThis.BW?.api?.createClient?.({timeoutMs:60000,retries:0})||null;
async function request(path,options={}){
  if(!reporterApiClient)throw new Error("The reporting service could not start. Reload the private reporting link.");
  return reporterApiClient.request(path,{...options,cache:"no-store",referrerPolicy:"no-referrer"});
}
async function attachmentRequest(path,options={}){
  if(!attachmentApiClient)throw new Error("The attachment service could not start. Reload the private reporting link.");
  return attachmentApiClient.request(path,{...options,cache:"no-store",referrerPolicy:"no-referrer"});
}
function readToken(){
  const hash=String(location.hash||"");
  if(!hash.startsWith("#report="))return "";
  try{return decodeURIComponent(hash.slice("#report=".length)).trim()}catch{return ""}
}
function humanBytes(bytes){
  const n=Number(bytes)||0;
  if(n<1024)return `${n} B`;
  if(n<1024*1024)return `${(n/1024).toFixed(1)} KB`;
  return `${(n/(1024*1024)).toFixed(1)} MB`;
}
function attachmentTotalBytes(){return attachmentState.reduce((sum,item)=>sum+Number(item.file?.size||0),0)}
function setAttachmentStatus(text,isError=false){
  const el=byId("reportAttachmentStatus");
  if(!el)return;
  el.textContent=String(text||"");
  el.classList.toggle("is-error",Boolean(isError));
}
function revokeItem(item){if(item?.previewUrl){try{URL.revokeObjectURL(item.previewUrl)}catch{}}}
function clearAttachments(){attachmentState.splice(0).forEach(revokeItem);renderAttachments()}
function removeAttachment(index){
  if(submitting)return;
  if(index<0||index>=attachmentState.length)return;
  revokeItem(attachmentState[index]);attachmentState.splice(index,1);renderAttachments();
}
function renderAttachments(){
  const list=byId("reportAttachmentList");if(!list)return;list.replaceChildren();
  attachmentState.forEach((item,index)=>{
    const row=document.createElement("div");row.className="report-attachment-item";
    const media=document.createElement("div");media.className="report-attachment-thumb";
    if(item.previewUrl){const img=document.createElement("img");img.src=item.previewUrl;img.alt="Selected attachment preview";media.appendChild(img)}
    else{const badge=document.createElement("span");badge.textContent="PDF";media.appendChild(badge)}
    const meta=document.createElement("div");meta.className="report-attachment-meta";
    const name=document.createElement("strong");name.textContent=item.file.name||"Attachment";
    const detail=document.createElement("small");detail.textContent=`${item.source==="camera"?"Camera photo":"File"} · ${humanBytes(item.file.size)}`;
    meta.append(name,detail);
    const remove=document.createElement("button");remove.type="button";remove.className="report-attachment-remove";remove.textContent="Remove";remove.setAttribute("aria-label",`Remove ${item.file.name||"attachment"}`);remove.addEventListener("click",()=>removeAttachment(index));
    row.append(media,meta,remove);list.appendChild(row);
  });
  if(!attachmentState.length)setAttachmentStatus("No attachments selected.");
  else setAttachmentStatus(`${attachmentState.length} of ${MAX_ATTACHMENTS} selected · ${humanBytes(attachmentTotalBytes())} total`);
}
function jpegName(name){
  const base=String(name||"photo").replace(/\.[^.]+$/,"" ).replace(/[^a-zA-Z0-9._ -]+/g,"-").trim().slice(0,90)||"photo";
  return `${base}.jpg`;
}
async function decodeImage(file){
  if("createImageBitmap" in globalThis){
    const bitmap=await createImageBitmap(file);
    return {width:bitmap.width,height:bitmap.height,draw:(ctx,w,h)=>ctx.drawImage(bitmap,0,0,w,h),close:()=>bitmap.close?.()};
  }
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise((resolve,reject)=>{const node=new Image();node.onload=()=>resolve(node);node.onerror=()=>reject(new Error("This photo format could not be opened on this device."));node.src=url});
    return {width:img.naturalWidth,height:img.naturalHeight,draw:(ctx,w,h)=>ctx.drawImage(img,0,0,w,h),close:()=>{}};
  }finally{URL.revokeObjectURL(url)}
}
async function optimizeImage(file){
  const decoded=await decodeImage(file);
  try{
    const scale=Math.min(1,MAX_IMAGE_EDGE/Math.max(decoded.width,decoded.height));
    const width=Math.max(1,Math.round(decoded.width*scale));
    const height=Math.max(1,Math.round(decoded.height*scale));
    const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext("2d",{alpha:false});if(!ctx)throw new Error("Photo processing is unavailable on this device.");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);decoded.draw(ctx,width,height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",IMAGE_QUALITY));
    if(!blob)throw new Error("The photo could not be prepared for upload.");
    return new File([blob],jpegName(file.name),{type:"image/jpeg",lastModified:Date.now()});
  }finally{decoded.close()}
}
async function prepareAttachment(file,source){
  if(!(file instanceof File))throw new Error("The selected attachment could not be read.");
  let prepared=file;
  if(String(file.type||"").startsWith("image/")){
    try{prepared=await optimizeImage(file)}catch(err){if(ALLOWED_DIRECT_TYPES.has(file.type)&&file.size<=MAX_FILE_BYTES)prepared=file;else throw err}
  }else if(file.type!=="application/pdf")throw new Error("Only photos, images and PDF files are accepted.");
  if(!ALLOWED_DIRECT_TYPES.has(prepared.type))throw new Error("Only JPEG, PNG, WebP and PDF files are accepted.");
  if(prepared.size>MAX_FILE_BYTES)throw new Error("This attachment is larger than 3 MB after preparation.");
  const previewUrl=prepared.type.startsWith("image/")?URL.createObjectURL(prepared):"";
  return {file:prepared,source:source==="camera"?"camera":"file",previewUrl};
}
function addFiles(files,source){
  if(submitting)return Promise.resolve();
  const incoming=Array.from(files||[]);
  if(!incoming.length)return Promise.resolve();
  pendingSelections++;
  updateAttachmentControls();
  const task=attachmentQueue.then(()=>prepareFiles(incoming,source));
  attachmentQueue=task.catch(()=>{});
  return task.finally(()=>{pendingSelections--;updateAttachmentControls()});
}
function updateAttachmentControls(){
  const busy=submitting||pendingSelections>0;
  const button=byId("reporterSubmitBtn");if(button)button.disabled=busy;
  for(const id of ["reportCameraInput","reportFileInput"]){const input=byId(id);if(input)input.disabled=submitting}
  byId("reportAttachmentList")?.querySelectorAll?.("button").forEach(button=>{button.disabled=submitting});
}
async function prepareFiles(files,source){
  const incoming=Array.from(files||[]);if(!incoming.length)return;
  if(attachmentState.length>=MAX_ATTACHMENTS){setAttachmentStatus(`Maximum ${MAX_ATTACHMENTS} attachments per submission.`,true);return}
  setAttachmentStatus(source==="camera"?"Preparing camera photo…":"Preparing attachment…");
  for(const file of incoming){
    if(attachmentState.length>=MAX_ATTACHMENTS){setAttachmentStatus(`Maximum ${MAX_ATTACHMENTS} attachments per submission.`,true);break}
    try{
      const item=await prepareAttachment(file,source);
      if(attachmentTotalBytes()+item.file.size>MAX_TOTAL_BYTES){revokeItem(item);setAttachmentStatus("Attachments exceed the 6 MB total limit. Remove a file or choose a smaller one.",true);break}
      attachmentState.push(item);renderAttachments();
    }catch(err){setAttachmentStatus(String(err?.message||"This attachment could not be added."),true)}
  }
}
function bytesToBase64(buffer){
  const bytes=new Uint8Array(buffer);let binary="";const chunk=0x8000;
  for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+chunk,bytes.length)));
  return btoa(binary);
}
async function serializeAttachments(){
  const result=[];
  for(const item of attachmentState){const buffer=await item.file.arrayBuffer();result.push({name:item.file.name,type:item.file.type,size:item.file.size,source:item.source,data:bytesToBase64(buffer)})}
  return result;
}
const MAX_REPORT_JOBS=8;
function jobRows(){return Array.from(byId("reporterJobs")?.querySelectorAll(".thebe-delivery-job")||[])}
function createJobRow(){
  const row=document.createElement("div");row.className="thebe-delivery-job";
  const heading=document.createElement("div");heading.className="thebe-delivery-job-heading";
  const name=document.createElement("strong");name.textContent="Additional job";
  const remove=document.createElement("button");remove.type="button";remove.textContent="Remove job";remove.className="thebe-remove-job";
  remove.addEventListener("click",()=>{row.remove();updateJobCount()});
  heading.append(name,remove);row.append(heading);
  const grid=document.createElement("div");grid.className="thebe-delivery-grid";
  function field(key,title,kind,options=[]){
    const box=document.createElement("div");box.className="field";
    const label=document.createElement("label");label.textContent=title;
    const input=document.createElement(kind==="select"?"select":"input");input.dataset.jobField=key;
    if(kind==="select"){for(const [value,text] of options){const option=document.createElement("option");option.value=value;option.textContent=text;input.append(option)}}
    else{input.type=kind; if(key==="jobReference"){input.maxLength=80;input.autocomplete="off";input.placeholder="e.g. LT-1025"}}
    if(key==="siteLatitude"||key==="siteLongitude")input.inputMode="decimal";
    label.append(input);box.append(label);grid.append(box);
  }
  field("jobReference","Order / job reference","text");
  field("jobType","Work type","select",[["","Select type"],["delivery","Delivery"],["installation","Installation"]]);
  field("scheduledDate","Scheduled delivery / installation date","date");
  field("jobStatus","Job status","select",[["scheduled","Scheduled"],["completed","Completed"],["cancelled","Cancelled"]]);
  field("siteLatitude","Installation site latitude (decimal degrees)","text");
  field("siteLongitude","Installation site longitude (decimal degrees)","text");
  field("startTime","Start time (Botswana)","time");
  field("endTime","End time (Botswana)","time");
  field("readiness","Job readiness","select",[["","Unconfirmed"],["ready","Ready"],["blocked","Blocked"]]);
  row.append(grid);return row;
}
function updateJobCount(){
  const n=jobRows().length,add=byId("reporterAddJob");
  if(add)add.disabled=n>=MAX_REPORT_JOBS;
  const status=byId("reporterJobCount");
  if(status)status.textContent=`${n} of ${MAX_REPORT_JOBS} job entries available. Leave an entry blank when there is no job to report.`;
}
function collectReportJobs(){
  const jobs=[],seen=new Set();
  for(const row of jobRows()){
    const val=key=>String(row.querySelector(`[data-job-field="${key}"]`)?.value||"").trim();
    const jobReference=val("jobReference"),jobType=val("jobType"),scheduledDate=val("scheduledDate"),jobStatus=val("jobStatus")||"scheduled";
    const lat=val("siteLatitude"),lon=val("siteLongitude"),startTime=val("startTime"),endTime=val("endTime"),readiness=val("readiness");
    if(!jobReference&&!jobType&&!scheduledDate&&jobStatus==="scheduled"&&!lat&&!lon&&!startTime&&!endTime&&!readiness)continue;
    if((lat||lon)&&(!lat||!lon||jobType!=="installation"||!/^[-+]?\d+(?:\.\d+)?$/.test(lat)||!/^[-+]?\d+(?:\.\d+)?$/.test(lon)||Math.abs(Number(lat))>90||Math.abs(Number(lon))>180))
      return {error:"Enter both decimal coordinates for the actual installation site."};
    if((startTime||endTime)&&(!startTime||!endTime||startTime>=endTime))
      return {error:"Enter a job start and end time. The end must be after the start."};
    if(!jobReference||!jobType||!scheduledDate)return {error:"For each delivery or installation, enter a job reference, work type and scheduled date."};
    const key=jobType+"|"+jobReference.toLocaleLowerCase("en");
    if(seen.has(key))return {error:"This job reference and work type is entered twice. Keep only one update per job."};
    seen.add(key);
    jobs.push({jobReference,jobType,scheduledDate,jobStatus,
      ...(lat?{site:{latitude:Number(lat),longitude:Number(lon)}}:{}),
      ...(startTime?{startTime,endTime}:{}),...(readiness?{readiness}:{})});
  }
  return {jobs};
}
function fillJobRow(row,job){
  const values={...job,siteLatitude:job?.site?.latitude,siteLongitude:job?.site?.longitude};
  for(const field of ["jobReference","jobType","scheduledDate","jobStatus","siteLatitude","siteLongitude","startTime","endTime","readiness"]){
    const node=row.querySelector(`[data-job-field="${field}"]`);
    if(node)node.value=String(values[field]?? (field==="jobStatus"?"scheduled":""));
  }
}
function restoreTodayDraft(draft){
  if(!draft||typeof draft!=="object")return;
  const fields={
    reporterWorkSummary:draft.workSummary,reporterWins:draft.wins,reporterBlockers:draft.blockers,
    reporterIncidents:draft.incidents,reporterNextPlan:draft.nextPlan,
    reporterTasks:draft.kpis?.tasksCompleted,reporterCustomers:draft.kpis?.customersHandled,
    reporterRevenue:draft.kpis?.revenueBwp,reporterIncidentCount:draft.kpis?.incidentsCount,
    reporterCustomLabel:draft.kpis?.customLabel,reporterCustomValue:draft.kpis?.customValue
  };
  for(const [id,value] of Object.entries(fields)){
    const input=byId(id);if(input&&value!==null&&value!==undefined)input.value=String(value);
  }
  const attention=byId("reporterNeedsAttention");if(attention)attention.checked=Boolean(draft.needsAttention);
  if(Number(draft.revisionCount)>=7)setMessage("reporterPortalError","This day's report has nearly reached its correction limit. Review all entries carefully before another submission.");
  updateQualityGuide();
}
function restoreCurrentJobs(jobs){
  if(!Array.isArray(jobs)||!jobs.length)return;
  for(let i=0;i<Math.min(jobs.length,MAX_REPORT_JOBS);i++){
    const row=i===0?jobRows()[0]:createJobRow();
    if(!row)continue;
    if(i>0)byId("reporterJobs")?.append(row);
    fillJobRow(row,jobs[i]);
  }
  updateJobCount();
}
function selectReminderJob(item){
  const rows=jobRows();
  const key=String(item.jobReference||"").trim().toLocaleLowerCase("en");
  let row=rows.find(candidate=>
    String(candidate.querySelector('[data-job-field="jobReference"]')?.value||"").trim().toLocaleLowerCase("en")===key&&
    candidate.querySelector('[data-job-field="jobType"]')?.value===item.jobType
  );
  if(!row)row=rows.find(candidate=>{
    const ref=candidate.querySelector('[data-job-field="jobReference"]')?.value||"";
    return !String(ref).trim();
  });
  if(!row&&rows.length<MAX_REPORT_JOBS){row=createJobRow();byId("reporterJobs")?.append(row)}
  if(!row){setMessage("reporterPortalError","The report already has eight job entries. Remove an unused entry before updating this job.");return}
  fillJobRow(row,{...item,jobStatus:"scheduled"});
  updateJobCount();
  row.querySelector('[data-job-field="jobStatus"]')?.focus();
  row.scrollIntoView({block:"center",behavior:"smooth"});
}
function updateQualityGuide(){
  const summary=String(byId("reporterWorkSummary")?.value||"").trim();
  const next=String(byId("reporterNextPlan")?.value||"").trim();
  const blockers=String(byId("reporterBlockers")?.value||"").trim();
  const incidents=String(byId("reporterIncidents")?.value||"").trim();
  const count=[summary.length>=20,next.length>=12,Boolean(blockers||incidents)].filter(Boolean).length;
  const guide=byId("reporterQualityGuide");
  if(!guide)return;
  const remaining=[];
  if(summary.length<20)remaining.push("explain completed work");
  if(next.length<12)remaining.push("state the next action");
  if(!blockers&&!incidents)remaining.push("state blockers or write 'None' when applicable");
  guide.textContent=count===3?"Report guide complete — check that the details are accurate.":`Reporting guide ${count}/3: ${remaining.join("; ")}.`;
}
function bindJobsAndQuality(){
  byId("reporterAddJob")?.addEventListener("click",()=>{
    const parent=byId("reporterJobs");if(!parent||jobRows().length>=MAX_REPORT_JOBS)return;
    const row=createJobRow();parent.append(row);updateJobCount();row.querySelector("[data-job-field=jobReference]")?.focus();
  });
  for(const id of ["reporterWorkSummary","reporterNextPlan","reporterBlockers","reporterIncidents"]){
    byId(id)?.addEventListener("input",updateQualityGuide);
  }
  updateJobCount();updateQualityGuide();
}
function renderDeliveryReminders(items){
  const target=byId("reporterDeliveryReminders");if(!target)return;
  target.replaceChildren();
  for(const item of (Array.isArray(items)?items:[]).slice(0,10)){
    const line=document.createElement("div");line.className="thebe-delivery-reminder";
    line.dataset.urgent=String(item.daysUntil<=1);
    const copy=document.createElement("div");
    const heading=document.createElement("strong");
    const day=item.daysUntil<0?`Overdue by ${Math.abs(item.daysUntil)} day${item.daysUntil===-1?"":"s"}`:item.daysUntil===0?"Due today":item.daysUntil===1?"Due tomorrow":`Due in ${item.daysUntil} days`;
    heading.textContent=`${item.jobType==="installation"?"Installation":"Delivery"} · ${day}`;
    const details=document.createElement("small");
    details.textContent=`${item.jobReference||"Job"} · ${item.scheduledDate||""} · ${item.locationName||"Assigned location"}`;
    copy.append(heading,details);
    const update=document.createElement("button");update.type="button";update.className="thebe-reminder-update";update.textContent="Update";update.setAttribute("aria-label",`Update ${item.jobReference||"job"} status in today's report`);
    update.addEventListener("click",()=>selectReminderJob(item));
    const dismiss=document.createElement("button");dismiss.type="button";dismiss.textContent="×";dismiss.setAttribute("aria-label","Dismiss this reminder");
    dismiss.addEventListener("click",()=>{line.remove();if(!target.children.length)target.hidden=true});
    line.append(copy,update,dismiss);target.appendChild(line);
  }
  target.hidden=!target.children.length;
}
async function refreshDeliveryReminders(){
  if(!reporterToken||document.visibilityState==="hidden")return;
  try{
    const data=await request("/public/daily-reporting/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token:reporterToken})});
    renderDeliveryReminders(data.deliveryReminders);
  }catch(error){if([402,404,410].includes(Number(error?.status))){linkCashSession=null;const cash=byId("reporterCashSection"),open=byId("reporterOpenCash");if(cash)cash.hidden=true;if(open){open.hidden=true;open.setAttribute("aria-expanded","false");}}}
}

let linkCashSession=null,linkCashScope="",cashData=null,cashPending=null;
const cashFields=[["reporterCashReceived","receipt","cash","Cash received"],["reporterBankReceived","receipt","bank","Bank transfers received"],["reporterMobileReceived","receipt","mobile","Mobile money received"],["reporterCashExpenses","expense","cash","Company cash expenses"],["reporterCashHandover","handover","cash","Cash handed over"]];
function cashMinor(id){const raw=byId(id).value.trim();if(!raw)return 0;if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(raw))throw Error("Enter valid cash amounts with up to two decimal places.");const [a,b=""]=raw.split(".");return Number(a)*100+Number(b.padEnd(2,"0"));}
async function reporterCashRequest(method="GET",body){
 if(!linkCashScope||linkCashScope!==reporterToken||linkCashScope!==readToken())throw Error("Reopen your reporting link.");
 return request("/public/employee/cash/daily",{method,headers:{"content-type":"application/json","x-reporting-link":linkCashScope},...(body?{body:JSON.stringify(body)}:{})});
}
function updateCashTotals(){
 try{if(!cashData)return;const r=cashData.reconciliation,expected=r.openingMinor+r.advancesMinor-r.legacyExpensesMinor+cashMinor("reporterCashReceived")-cashMinor("reporterCashExpenses")-cashMinor("reporterCashHandover");const fmt=n=>"P"+(n/100).toFixed(2);byId("reporterCashTotals").textContent="Expected cash: "+fmt(expected)+" · Cash variance: "+(byId("reporterCashCount").value?fmt(cashMinor("reporterCashCount")-expected):"Enter actual cash");}catch{byId("reporterCashTotals").textContent="Check cash amounts.";}
}
async function showReporterCash(){
 const section=byId("reporterCashSection"),status=byId("reporterCashStatus");linkCashScope=reporterToken;cashData=null;cashPending=null;section.hidden=false;
 const include=byId("reporterIncludeCash");include.checked=false;include.disabled=true;byId("reporterCashHost").hidden=true;status.textContent="Loading cash reporting…";
 try{const data=await reporterCashRequest();if(linkCashScope!==readToken())return;cashData=data;
 if(data.report){status.textContent="A cash report already exists for today. To preserve its transaction details, corrections must be reviewed by your owner.";return;}
 if(data.assignedLocations?.length!==1||data.reportDate!==loadedReportDate)throw Error("Cash reporting location unavailable.");
 for(const [id] of cashFields)byId(id).value="";byId("reporterCashCount").value="";byId("reporterCashNote").value="";include.disabled=false;status.textContent="";updateCashTotals();
 }catch(e){status.textContent="Cash reporting is unavailable. You can still send your work report.";}
}
function buildCashPayload(){
 if(!byId("reporterIncludeCash").checked)return null;
 if(!cashData||cashData.report||!byId("reporterCashCount").value.trim())throw Error("Enter actual cash on hand before submitting.");
 const entries=cashFields.map(([id,kind,method,purpose])=>({id:crypto.randomUUID(),kind,method,purpose,amountMinor:cashMinor(id),reference:"",jobReference:"",paidBy:"company",category:kind==="expense"?"other":kind})).filter(r=>r.amountMinor>0);
 const payload={reportDate:loadedReportDate,locationId:cashData.assignedLocations[0].id,workSummary:byId("reporterWorkSummary").value.trim(),note:byId("reporterCashNote").value.trim(),countedMinor:cashMinor("reporterCashCount"),entries,expectedRevision:0,requestKey:crypto.randomUUID()};
 const signature=JSON.stringify({...payload,requestKey:null,entries:entries.map(({id,...row})=>row)});
 if(cashPending){if(cashPending.signature!==signature)throw Error("A cash submission may already have been saved. Reopen the reporting link before changing its amounts.");return cashPending.payload;}
 cashPending={signature,payload};return payload;
}
async function initialize(){
  if(verifyingAccess)return;
  verifyingAccess=true;
  const retry=byId("reporterRetryAccess");
  if(retry){retry.hidden=true;retry.disabled=true}
  byId("reporterDailyForm").hidden=true;
  if(byId("reporterCashSection"))byId("reporterCashSection").hidden=true;
  if(byId("reporterOpenCash")){byId("reporterOpenCash").hidden=true;byId("reporterOpenCash").setAttribute("aria-expanded","false");}
  setMessage("reporterPortalError","",false);
  for(const [id,label] of [["reporterEmployeeName","employee"],["reporterLocationName","location"],["reporterCompanyName","company"]])byId(id).textContent=`Checking ${label}…`;
  function failed(message,canRetry=false){
    byId("reporterEmployeeName").textContent="Employee not verified";
    byId("reporterLocationName").textContent="Location not verified";
    byId("reporterCompanyName").textContent="Company not verified";
    setMessage("reporterPortalError",message);
    if(retry)retry.hidden=!canRetry;
  }
  reporterToken=readToken();networkStatus();renderAttachments();
  try{
    if(reporterToken.length<32||reporterToken.length>128){failed("This reporting link is incomplete. Open the full private link sent by your manager.");return}
    const data=await request("/public/daily-reporting/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token:reporterToken})});
    byId("reporterEmployeeName").textContent=(data.employee?.name||"Employee")+(data.employee?.roleTitle?" · "+data.employee.roleTitle:"");
    byId("reporterLocationName").textContent=(data.location?.name||"Location")+(data.location?.town?" · "+data.location.town:"");
    byId("reporterCompanyName").textContent=data.companyName||"Company";byId("reporterDate").value=data.reportDate||"";byId("reporterDailyForm").hidden=false;expectedRevision=data.currentReportDraft?Number(data.currentReportDraft.revisionCount):null;loadedReportDate=data.reportDate;restoreTodayDraft(data.currentReportDraft);restoreCurrentJobs(data.currentReportJobs);renderDeliveryReminders(data.deliveryReminders);showReporterCash();
  }catch(error){
    const status=Number(error?.status)||0;
    failed(errorMessage(error),status===0||status===408||status===429||status>=500);
  }finally{verifyingAccess=false;if(retry)retry.disabled=false}
}
async function submit(event){
  event.preventDefault();
  if(submitting)return;
  if(navigator.onLine===false){setMessage("reporterPortalError","Offline. Nothing was sent. Keep this page open or save an encrypted draft; retry manually after reconnecting.");return}
  if(!loadedReportDate||byId("reporterDate").value!==loadedReportDate){setMessage("reporterPortalError","Reopen the reporting link to verify the report date before sending.");return}

  if(pendingSelections){setAttachmentStatus("Please wait while your photos and files are prepared, then send the report.");return}
  const error=byId("reporterPortalError"),success=byId("reporterPortalSuccess"),button=byId("reporterSubmitBtn");error.hidden=true;success.hidden=true;
  const payload={
    token:reporterToken,expectedRevision,reportDate:byId("reporterDate").value,workSummary:byId("reporterWorkSummary").value,wins:byId("reporterWins").value,blockers:byId("reporterBlockers").value,incidents:byId("reporterIncidents").value,nextPlan:byId("reporterNextPlan").value,needsAttention:byId("reporterNeedsAttention").checked,
    kpis:{tasksCompleted:byId("reporterTasks").value,customersHandled:byId("reporterCustomers").value,revenueBwp:byId("reporterRevenue").value,incidentsCount:byId("reporterIncidentCount").value,customLabel:byId("reporterCustomLabel").value,customValue:byId("reporterCustomValue").value}
  };
  const scheduled=collectReportJobs();
  if(scheduled.error){setMessage("reporterPortalError",scheduled.error);return}
  if(scheduled.jobs.length===1)Object.assign(payload.kpis,scheduled.jobs[0]);
  else if(scheduled.jobs.length>1)payload.kpis.jobs=scheduled.jobs;
  if(![payload.workSummary,payload.wins,payload.blockers,payload.incidents,payload.nextPlan].some(value=>String(value||"").trim())){setMessage("reporterPortalError","Add at least one report note before sending.");return}
  let cashPayload;try{cashPayload=buildCashPayload();}catch(e){setMessage("reporterPortalError",e.message);return;}
  const hasAttachments=attachmentState.length>0;submitting=true;updateAttachmentControls();button.textContent="Sending report…";
  try{
    const headers={"content-type":"application/json"};if(hasAttachments)headers["x-thebe-report-attachments"]="1";
    const data=await request("/public/daily-reporting/submit",{method:"POST",headers,body:JSON.stringify(payload)});
    expectedRevision=Number(data.revision);
    let message=(data.message||"Daily report submitted.")+" You can update the same reporting date if you need to correct something.";
    let attachmentsStored=!hasAttachments;
    if(hasAttachments){
      const grant=String(data.attachmentUploadGrant||"");
      if(data.attachmentsStored===false||!grant){
        message+=" The report was saved, but attachment upload could not start. Your selected files are still on this page.";
        setAttachmentStatus("Report saved, but attachment upload is unavailable. Keep these files selected and submit again to retry.",true);
      }else{
        button.textContent="Preparing attachments…";
        try{
          const attachments=await serializeAttachments();button.textContent="Uploading attachments…";
          const uploaded=await attachmentRequest("/public/daily-reporting/attachments",{method:"POST",headers:{"content-type":"application/json","x-report-attachment-grant":grant},body:JSON.stringify({attachments})});
          const added=Number(uploaded.attachmentsAdded||0),skipped=Number(uploaded.attachmentsSkipped||0);
          message+=` ${added} attachment${added===1?"":"s"} saved${skipped?`; ${skipped} duplicate${skipped===1?"":"s"} skipped`:""}.`;
          attachmentsStored=true;clearAttachments();
        }catch(uploadError){
          message+=" The report was saved, but its attachments were not. Your selected files are still on this page so you can retry.";
          setAttachmentStatus(errorMessage(uploadError),true);
        }
      }
    }
    if(cashPayload){try{await reporterCashRequest("POST",cashPayload);cashPending=null;byId("reporterIncludeCash").checked=false;byId("reporterIncludeCash").disabled=true;byId("reporterCashHost").hidden=true;byId("reporterCashStatus").textContent="Cash report submitted for owner review.";message+=" Cash report submitted.";}catch(e){message+=" Work report saved, but cash submission was not confirmed. Retry without changing cash amounts.";setMessage("reporterPortalError","Cash submission was not confirmed: "+errorMessage(e));}}
    setMessage("reporterPortalSuccess",message);
    refreshDeliveryReminders();
    window.dispatchEvent(new CustomEvent("thebe:daily-report-submitted",{detail:{reportDate:payload.reportDate,reportId:data.reportId||data.id||null,attachmentsStored}}));
    window.scrollTo({top:0,behavior:"smooth"});
  }catch(err){setMessage("reporterPortalError",errorMessage(err))}
  finally{submitting=false;updateAttachmentControls();button.textContent="Submit report"}
}
// Explicit encrypted export; no plaintext browser storage, no saved key or token.
const draftFields=["reporterWorkSummary","reporterWins","reporterBlockers","reporterIncidents","reporterNextPlan","reporterTasks","reporterCustomers","reporterRevenue","reporterIncidentCount","reporterCustomLabel","reporterCustomValue"];
const bytesToHex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const hexToBytes=value=>{if(typeof value!=="string"||value.length%2||!/^[a-f0-9]+$/.test(value))throw Error("Invalid encrypted draft.");return Uint8Array.from(value.match(/../g),x=>parseInt(x,16))};
async function draftScope(){return bytesToHex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(reporterToken)))}
async function draftKey(passphrase,salt){
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(passphrase),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:600000},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function exportEncryptedDraft(){
  if(submitting||!loadedReportDate)return;
  try{
    const passphrase=window.prompt("Choose a private draft passphrase (at least 16 characters). Keep it safe; Thebe cannot recover it.");
    if(!passphrase)return;
    if(passphrase.length<16)throw Error("Use at least 16 characters.");
    const scheduled=collectReportJobs();if(scheduled.error)throw Error(scheduled.error);
    const draft={scope:await draftScope(),date:loadedReportDate,revision:expectedRevision,fields:Object.fromEntries(draftFields.map(id=>[id,byId(id).value])),attention:byId("reporterNeedsAttention").checked,jobs:scheduled.jobs};
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},await draftKey(passphrase,salt),new TextEncoder().encode(JSON.stringify(draft)));
    const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,salt:bytesToHex(salt),iv:bytesToHex(iv),ciphertext:bytesToHex(ciphertext)})],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="thebe-encrypted-report.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    setMessage("reporterPortalSuccess","Encrypted draft exported. Attachments are not included. Keep the file and passphrase separate.");
  }catch(error){setMessage("reporterPortalError",errorMessage(error))}
}
async function importEncryptedDraft(file){
  if(submitting||!loadedReportDate||!file)return;
  try{
    if(file.size>200000)throw Error("Encrypted draft is too large.");
    const envelope=JSON.parse(await file.text());
    if(envelope.version!==1||envelope.salt?.length!==32||envelope.iv?.length!==24)throw Error("Invalid encrypted draft format.");
    const passphrase=window.prompt("Enter your encrypted draft passphrase.");if(!passphrase)return;
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:hexToBytes(envelope.iv)},await draftKey(passphrase,hexToBytes(envelope.salt)),hexToBytes(envelope.ciphertext));
    const draft=JSON.parse(new TextDecoder().decode(plain));
    if(draft.scope!==await draftScope()||draft.date!==loadedReportDate)throw Error("This draft belongs to a different reporting link or date.");
    if(draft.revision!==expectedRevision)throw Error("The saved report has changed since this draft. Do not overwrite the newer version.");
    if(!window.confirm("Replace the entries currently on this page with the encrypted draft?"))return;
    for(const id of draftFields)byId(id).value=String(draft.fields?.[id]??"");
    byId("reporterNeedsAttention").checked=draft.attention===true;
    const rows=jobRows();for(const row of rows.slice(1))row.remove();if(rows[0])fillJobRow(rows[0],{});
    restoreCurrentJobs(draft.jobs);updateQualityGuide();updateJobCount();
    setMessage("reporterPortalSuccess","Draft restored. Review it, reselect attachments and send manually.");
  }catch{setMessage("reporterPortalError","Draft could not be restored. Check the passphrase, original link, date and report revision. Current entries are retained.")}
}
function bindAttachments(){
  byId("reporterExportDraft")?.addEventListener("click",exportEncryptedDraft);
  byId("reporterImportDraft")?.addEventListener("change",async event=>{const input=event.currentTarget;await importEncryptedDraft(input.files?.[0]);input.value=""});

  byId("reportCameraInput")?.addEventListener("change",async event=>{const input=event.currentTarget;await addFiles(input.files,"camera");input.value=""});
  byId("reportFileInput")?.addEventListener("change",async event=>{const input=event.currentTarget;await addFiles(input.files,"file");input.value=""});
}
window.addEventListener("online",networkStatus);window.addEventListener("offline",networkStatus);window.addEventListener("pagehide",event=>{if(!event.persisted)attachmentState.forEach(revokeItem)});
window.addEventListener("hashchange",()=>{linkCashSession=null;const cash=byId("reporterCashSection"),open=byId("reporterOpenCash");if(cash)cash.hidden=true;if(open){open.hidden=true;open.setAttribute("aria-expanded","false");}});
document.addEventListener("DOMContentLoaded",()=>{byId("reporterIncludeCash")?.addEventListener("change",()=>{byId("reporterCashHost").hidden=!byId("reporterIncludeCash").checked;updateCashTotals()});for(const id of [...cashFields.map(x=>x[0]),"reporterCashCount"])byId(id)?.addEventListener("input",updateCashTotals);byId("reporterDailyForm")?.addEventListener("submit",submit);byId("reporterRetryAccess")?.addEventListener("click",initialize);bindAttachments();bindJobsAndQuality();initialize();if(typeof setInterval==="function")setInterval(refreshDeliveryReminders,60*60*1000);document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshDeliveryReminders()})});
})();
