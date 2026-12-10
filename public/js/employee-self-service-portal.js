(()=>{
"use strict";
const byId=id=>document.getElementById(id);
// All browser transport stays in the shared Thebe API client. The employee-only
// page opts out of canonical production redirect for private staging acceptance;
// the main workspace retains its normal production-canonical policy.
const STAFF_PATH=/^\/public\/employee\/(?:accept|login|logout|me|reports|tasks(?:\/[a-f0-9-]{32,36}\/progress)?|cash(?:\/(?:expenses|counts|daily))?)$/i;
const client=globalThis.BW?.api?.createClient?.({timeoutMs:30000,retries:0});
let dailyCashReporting=false;
let staffCsrf="",sessionVersion=0,reportEdit=null,reportToday="",reportSubmission=null;
const reportFields={workSummary:"staffReportWork",wins:"staffReportWins",blockers:"staffReportBlockers",incidents:"staffReportIncidents",nextPlan:"staffReportPlan"};
const api=async(path,{method="GET",body=null,csrf=false}={})=>{
 if(!client)throw Error("Unable to load the employee service.");
 const current=new URL(location.href),url=new URL(path,current.origin);
 if(!STAFF_PATH.test(url.pathname))throw Error("Unsupported employee service route.");
 if(url.search&&(url.pathname!=="/public/employee/cash/daily"||method!=="GET"||[...url.searchParams.keys()].some(key=>key!=="date")))throw Error("Unsupported employee service query.");
 if(url.origin!==current.origin)throw Error("Cross-origin employee access is blocked.");
 if(current.protocol!=="https:"&&!["localhost","127.0.0.1","::1"].includes(current.hostname.toLowerCase()))throw Error("Employee sign-in requires a secure connection.");
 const headers={"accept":"application/json"};
 if(body!==null)headers["content-type"]="application/json";
 if(csrf)headers["x-staff-csrf"]=staffCsrf;
 const version=sessionVersion;
 const response=await client.request(url.pathname+url.search,{method,headers,credentials:"same-origin",cache:"no-store",referrerPolicy:"no-referrer",...(body!==null?{body:JSON.stringify(body)}:{})});
 if(version!==sessionVersion)throw Error("Your employee session changed. Please sign in again.");
 return response;
};
const element=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=String(text);return el};
const message=text=>{const n=byId("staffGlobalMessage");n.textContent=String(text||"");n.hidden=!text};
const panel=which=>{for(const id of ["staffInvite","staffLogin","staffDashboard"])byId(id).hidden=id!==which};
const setBusy=(form,busy)=>{for(const button of form.querySelectorAll("button"))button.disabled=busy};
const failure=error=>["invalid_credentials","unauthenticated"].includes(error?.code)?"Check your details and sign in again.":String(error?.message||"This action could not be completed. Please retry.");
function renderTask(item){
 const task=element("article","thebe-staff-task");
 const top=element("div","thebe-staff-task__top"),heading=element("h2",null,item.title||"Assigned task");
 const status=element("span","thebe-staff-pill",String(item.status||"assigned").replaceAll("_"," "));
 top.append(heading,status);task.append(top);
 if(item.detail)task.append(element("p",null,item.detail));
 if(item.latest_note)task.append(element("p","thebe-staff-task__note",(item.latest_note_actor==="manager"?"Manager note: ":"Progress note: ")+String(item.latest_note)));
 const meta=element("div","thebe-staff-task__meta",(item.due_date?"Due "+item.due_date+" · ":"")+"Priority "+String(item.priority||2));
 task.append(meta);
 if(item.status==="assigned"||item.status==="in_progress"){
  const actions=element("div","thebe-staff-task__actions");
  const action=item.status==="assigned"?"start":"submit",button=element("button",null,item.status==="assigned"?"Start task":"Submit for review");
  button.type="button";
  const note=element("textarea");note.maxLength=500;note.rows=2;note.placeholder="Progress or handover note (optional)";
  actions.append(note,button);
  button.addEventListener("click",async()=>{
   button.disabled=true;message("");
   try{await api("/public/employee/tasks/"+encodeURIComponent(item.id)+"/progress",{method:"POST",csrf:true,body:{action,note:note.value}});
       message(action==="submit"?"Task submitted for manager review.":"Task started.");await refreshTasks();
   }catch(error){message(failure(error));button.disabled=false;}
  });
  task.append(actions);
 }else if(item.status==="submitted")task.append(element("p",null,"Waiting for your manager to review this work."));
 else if(item.status==="completed")task.append(element("p",null,"Approved and completed."));
 if(item.history?.length){
  const details=element("details"),summary=element("summary",null,"Submission and approval history"),list=element("ol");
  for(const event of item.history){
   const row=element("li",null,String(event.created_at||"")+" · "+(event.actor_kind==="manager"?"Manager":"You")+" · "+String(event.action||"").replaceAll("_"," "));
   if(event.note)row.append(element("p","thebe-staff-task__note",event.note));
   list.append(row);
  }
  details.append(summary,list);task.append(details);
 }
 return task;
}
async function refreshTasks(){
 const list=byId("staffTasksList");list.replaceChildren();byId("staffTasksStatus").textContent="Loading assigned tasks…";
 try{
  const response=await api("/public/employee/tasks");const items=Array.isArray(response?.items)?response.items:[];
  let open=0,pending=0,done=0;
  for(const item of items){
   if(item.status==="submitted")pending++;else if(item.status==="completed")done++;else open++;
   list.append(renderTask({...item,history:(response.history||[]).filter(event=>event.task_id===item.id)}));
  }
  byId("staffOpenCount").textContent=String(open);
  byId("staffPendingCount").textContent=String(pending);
  byId("staffCompletedCount").textContent=String(done);
  byId("staffTasksStatus").textContent=items.length?"": "No work has been assigned yet.";
 }catch(error){byId("staffTasksStatus").textContent=failure(error)}
}
function releaseReportSubmission(){
 if(!reportSubmission)return;
 for(const [control,disabled] of reportSubmission.controls)control.disabled=disabled;
 reportSubmission=null;
}
function resetReportForm(){
 byId("staffReportForm").reset();reportEdit=null;byId("staffReportDate").value=reportToday;
 byId("staffReportFormHeading").textContent="Submit daily work report";byId("staffReportResult").textContent="";
}
function editStaffReport(item){
 const form=byId("staffReportForm"),location=byId("staffReportLocation");
 if(dailyCashReporting&&item?.id)form.hidden=false;
 if(reportSubmission||form.hidden||![...location.options].some(x=>x.value===item.location_id))return;
 reportEdit={locationId:item.location_id,reportDate:item.report_date,revision:Number(item.revision_count||0)};
 location.value=item.location_id;byId("staffReportDate").value=item.report_date;
 for(const [id,value] of [["staffReportWork",item.work_summary],["staffReportWins",item.wins],["staffReportBlockers",item.blockers],["staffReportIncidents",item.incidents],["staffReportPlan",item.next_plan]])byId(id).value=value||"";
 byId("staffReportAttention").checked=!!item.needs_attention;
 byId("staffReportFormHeading").textContent="Correct daily work report";byId("staffReportResult").textContent="";
 byId("staffReportWork").focus();
}
async function refreshReports(){
 const list=byId("staffReportsList"),status=byId("staffReportsStatus"),reminders=byId("staffDeliveryReminders"),scheduleStatus=byId("staffScheduleStatus");
 reminders.replaceChildren();if(scheduleStatus)scheduleStatus.textContent="Loading upcoming assignments…";
 list.replaceChildren();status.textContent="Loading your daily reports…";
 try{
  const response=await api("/public/employee/reports");
  const location=byId("staffReportLocation"),previous=location.value;reportToday=response.reportDate||"";const dates=byId("staffReportDate");dates.max=reportToday;const oldest=new Date(reportToday+"T00:00:00Z");oldest.setUTCDate(oldest.getUTCDate()-3);dates.min=oldest.toISOString().slice(0,10);if(!dates.value)dates.value=reportToday;
  location.replaceChildren();for(const branch of response.assignedLocations||[]){const option=element("option",null,branch.name);option.value=branch.id;location.append(option)}if([...location.options].some(x=>x.value===previous))location.value=previous;byId("staffReportForm").hidden=dailyCashReporting||!location.options.length;
  const upcoming=response.deliveryReminders||[];
  for(const item of upcoming){
   const card=element("article","thebe-staff-task"),when=item.daysUntil<0?"Overdue":item.daysUntil===0?"Due today":item.daysUntil===1?"Tomorrow":"In "+item.daysUntil+" days";
   card.append(element("h3",null,when+" · "+(item.jobType==="installation"?"Installation":"Delivery")),element("p",null,item.jobReference+" · "+item.scheduledDate+" · "+item.locationName),element("p",null,"Submit your employee report on the delivery or installation day."));
   reminders.append(card);
  }
  if(scheduleStatus)scheduleStatus.textContent=upcoming.length?upcoming.length+" upcoming assignment"+(upcoming.length===1?"":"s")+".":"No upcoming delivery or installation reminders.";
  for(const item of response.items||[]){
   const card=element("article","thebe-staff-task");
   card.append(element("h3",null,item.report_date+" · "+item.location_name));
   for(const [label,value] of [["Work completed",item.work_summary],["Wins",item.wins],["Blockers",item.blockers],["Incidents",item.incidents],["Next plan",item.next_plan]]){
    if(value){card.append(element("h4",null,label),element("p","thebe-staff-task__note",value));}
   }
   for(const job of item.jobs||[])card.append(element("p",null,(job.jobType==="installation"?"Installation":"Delivery")+" · "+job.jobReference+" · "+job.scheduledDate+" · "+job.jobStatus));
   card.append(element("p",null,"Submitted"+(item.needs_attention?" · Manager attention requested":"")+" · Corrections: "+Number(item.revision_count||0)));
   const notices=(response.reviewNotices||[]).filter(n=>n.report_id===item.id&&Number(n.revision_no)===Number(item.revision_count||0));
   const decision=notices.find(n=>n.action==="approve"||n.action==="return")||notices.find(n=>n.action==="acknowledge");
   if(decision){card.append(element("strong",null,decision.action==="approve"?"Manager approved":decision.action==="return"?"Manager requested correction":"Manager acknowledged"));if(decision.note)card.append(element("p","thebe-staff-task__note",decision.note));}

   if((response.assignedLocations||[]).some(x=>x.id===item.location_id)&&item.report_date>=dates.min&&item.report_date<=dates.max){const edit=element("button","thebe-staff-secondary","Correct report");edit.type="button";if(dailyCashReporting)edit.textContent="Correct historical work report";edit.addEventListener("click",()=>editStaffReport(item));card.append(edit)}
   list.append(card);
  }
  status.textContent=list.children.length?"Latest 30 reports.":"No daily reports yet. If no branch is assigned, contact your manager.";
 }catch{byId("staffReportForm").hidden=true;status.textContent="Your report history could not load. Try Refresh reports.";if(scheduleStatus)scheduleStatus.textContent="Schedule reminders could not load.";}
}
async function showDashboard(){
 const info=await api("/public/employee/me");staffCsrf=String(info.csrfToken||"");
 if(!staffCsrf)throw Error("Your session cannot be verified.");
 byId("staffWelcome").textContent="Hello, "+String(info.employee?.name||"employee");
 byId("staffCompany").textContent=String(info.companyName||"")+" · Personal employee workspace";
 byId("staffProfile").textContent=String(info.employee?.name||"")+" · "+String(info.employee?.email||"");
 panel("staffDashboard");globalThis.ThebeStaffWorkflowNavigation?.setActive?.("overview");
 await Promise.all([refreshTasks(),refreshReports()]);
 const cashAvailable=await globalThis.ThebeEmployeeCash?.mount?.({api});
 globalThis.ThebeStaffWorkflowNavigation?.setCashAvailable?.(cashAvailable===true);
 dailyCashReporting=byId("staffCash").dataset.dailyReporting==="true";
 if(dailyCashReporting)byId("staffReportForm").hidden=true;
 const names={cash:dailyCashReporting?"Daily reporting":"Cash & expenses",reports:dailyCashReporting?"Work report history":"Daily reports"};
 for(const name of ["cash","reports"]){
  const nav=document.querySelector('[data-staff-section="'+name+'"]');if(nav)nav.textContent=names[name];
  const quick=document.querySelector('[data-staff-quick="'+name+'"] strong');if(quick)quick.textContent=names[name];
 }
 const hint=document.querySelector('[data-staff-quick="cash"] small');if(hint)hint.textContent=dailyCashReporting?"Submit funds received, expenses and cash on hand for owner review.":"Report an expense or count cash held.";

}
async function bootstrap(){
 const url=new URL(location.href);
 const tenant=url.searchParams.get("tenant")||"";
 if(tenant)byId("staffTenantId").value=tenant;
 const invite=location.hash.startsWith("#invite=")?location.hash.slice(8):"";
 if(invite){panel("staffInvite");return;}
 try{await showDashboard()}catch{panel("staffLogin")}
}
document.addEventListener("DOMContentLoaded",()=>{
 const reportForm=byId("staffReportForm");
 byId("staffReportReset").addEventListener("click",resetReportForm);
 for(const id of ["staffReportLocation","staffReportDate"])byId(id).addEventListener("change",()=>{if(reportEdit){const branch=byId("staffReportLocation").value,date=byId("staffReportDate").value;resetReportForm();byId("staffReportLocation").value=branch;byId("staffReportDate").value=date}});
 reportForm.addEventListener("submit",async event=>{
  event.preventDefault();if(reportForm.hidden||reportSubmission)return;
  const version=sessionVersion,locationId=byId("staffReportLocation").value,reportDate=byId("staffReportDate").value,result=byId("staffReportResult");
  const expectedRevision=reportEdit?.locationId===locationId&&reportEdit?.reportDate===reportDate?reportEdit.revision:null;
  const body={locationId,reportDate,expectedRevision,needsAttention:byId("staffReportAttention").checked};
  for(const [field,id] of Object.entries(reportFields))body[field]=byId(id).value;
  const submission={controls:[...reportForm.querySelectorAll("input,select,textarea,button")].map(control=>[control,control.disabled])};
  reportSubmission=submission;for(const [control] of submission.controls)control.disabled=true;result.textContent="Saving report…";
  try{await api("/public/employee/reports",{method:"POST",csrf:true,body});if(version!==sessionVersion)return;resetReportForm();await refreshReports();if(version===sessionVersion)result.textContent="Report saved."}
  catch(error){if(version===sessionVersion)result.textContent=failure(error)+" Your draft has been retained. Refresh and select the existing report to correct a conflicting revision."}
  finally{if(reportSubmission===submission)releaseReportSubmission()}
 });
 byId("staffRefreshReports").addEventListener("click",async event=>{if(reportSubmission)return;event.currentTarget.disabled=true;try{await refreshReports()}finally{byId("staffRefreshReports").disabled=false}});
 const form=byId("staffInviteForm");
 form.addEventListener("submit",async event=>{
  event.preventDefault();message("");
  const password=byId("staffInvitePassword").value,confirm=byId("staffInviteConfirm").value;
  if(password!==confirm){message("Passwords do not match.");return;}
  const token=location.hash.startsWith("#invite=")?location.hash.slice(8):"";
  if(!/^[a-f0-9]{64}$/.test(token)){message("This invitation link is incomplete.");return;}
  setBusy(form,true);
  try{
   const response=await api("/public/employee/accept",{method:"POST",body:{token,password}});
   byId("staffTenantId").value=String(response.tenantId||"");
   byId("staffEmail").value=String(response.email||"");
   form.reset();history.replaceState(null,"",location.pathname+"?tenant="+encodeURIComponent(response.tenantId||""));
   panel("staffLogin");message("Account activated. Sign in using your new password.");
  }catch(error){message(failure(error))}
  finally{setBusy(form,false)}
 });
 const loginForm=byId("staffLoginForm");
 loginForm.addEventListener("submit",async event=>{
  event.preventDefault();setBusy(loginForm,true);message("");
  try{
   const tenantId=byId("staffTenantId").value.trim(),email=byId("staffEmail").value.trim(),password=byId("staffPassword").value;
   await api("/public/employee/login",{method:"POST",body:{tenantId,email,password}});
   byId("staffPassword").value="";
   history.replaceState(null,"",location.pathname+"?tenant="+encodeURIComponent(tenantId));
   await showDashboard();
  }catch(error){message(failure(error))}
  finally{setBusy(loginForm,false)}
 });
 byId("staffSignOut").addEventListener("click",async()=>{
  const button=byId("staffSignOut");button.disabled=true;message("");
  try{
   await api("/public/employee/logout",{method:"POST",csrf:true});
   sessionVersion++;dailyCashReporting=false;releaseReportSubmission();staffCsrf="";reportToday="";resetReportForm();byId("staffReportLocation").replaceChildren();byId("staffReportForm").hidden=true;byId("staffTasksList").replaceChildren();byId("staffReportsList").replaceChildren();byId("staffDeliveryReminders").replaceChildren();byId("staffCash").replaceChildren();byId("staffProfile").textContent="";panel("staffLogin");message("Signed out.");
  }catch(error){message("Sign-out could not be confirmed. Your session may still be active; please retry.")}
  finally{button.disabled=false}
 });
 bootstrap();
});
})();
