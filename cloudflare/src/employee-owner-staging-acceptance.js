import {businessClock} from './owner-proactive-attention.js';

const origin='https://employee-cash-staging.internal';
const staffPath='/public/employee/cash/daily',ownerPath='/api/employee-self-service/cash/daily',attention='/api/ai/operator/attention';
const uuid=/^[a-f0-9-]{36}$/i;
function check(value,step){if(!value)throw Error('Employee Cash staging check failed: '+step);}

// A new mode of the existing private Employee runner; no Manager session or AI-provider call.
export async function runEmployeeOwnerStagingAcceptance(service,{owner,otherOwner,employee,reportLocation,date=businessClock().date,enrollmentOnly=false}){
 for(const item of enrollmentOnly?[owner,employee]:[owner,otherOwner,employee])check(item?.email?.endsWith('@example.test')&&uuid.test(item.tenantId)&&typeof item.password==='string'&&item.password.length>=12,'synthetic owner fixture');
 check(owner.tenantId===employee.tenantId&&owner.tenantId!==otherOwner.tenantId&&uuid.test(employee.id)&&uuid.test(reportLocation),'owner fixture isolation');
 check(/^\d{4}-\d{2}-\d{2}$/.test(date),'daily report date');
 const sessions=[];
 async function call(method,path,expected,session,payload){
  const headers=new Headers({origin,accept:'application/json'});if(session){headers.set('cookie',session.cookie);headers.set(session.csrfHeader,session.csrf);}if(payload)headers.set('content-type','application/json');
  const response=await service.fetch(new Request(origin+path,{method,headers,...(payload?{body:JSON.stringify(payload)}:{})}));
  check([expected].flat().includes(response.status),'owner daily endpoint HTTP '+response.status+' for '+method+' '+path.replace(/[a-f0-9-]{36}/gi,'id').split('?')[0]+' expected '+[expected].flat().join(' or '));
  return {body:await response.json(),headers:response.headers,status:response.status};
 }
 async function login(account,staff=false){
  const r=await call('POST',staff?'/public/employee/login':'/api/auth/login',200,null,{email:account.email,password:account.password,tenantId:account.tenantId});
  const cookie=r.headers.get('set-cookie')?.split(';')[0],name=staff?'__Host-thebe_staff_session':'__Host-bw_session';
  check(cookie?.startsWith(name+'=')&&r.body.csrfToken,'owner daily session and CSRF');
  if(!staff)check(r.body.user?.role==='owner'&&r.body.user.tenantId===account.tenantId,'owner role');
  const s={cookie,csrf:r.body.csrfToken,csrfHeader:staff?'x-staff-csrf':'x-csrf-token',staff};sessions.push(s);return s;
 }
 try{
  const a=await login(owner),b=enrollmentOnly?null:await login(otherOwner);
  const invitation=await call('POST','/api/employee-self-service/invitations',201,a,{employeeId:employee.id,email:employee.email});
  const link=new URL(invitation.body.link),token=new URLSearchParams(link.hash.slice(1)).get('invite');check(link.origin===origin&&/^[a-f0-9]{64}$/.test(token||''),'owner invitation');
  await call('POST','/public/employee/accept',200,null,{token,password:employee.password});const staff=await login(employee,true);
  if(enrollmentOnly)return;
  const settings={enabled:true,scheduleEnabled:true,tradingDays:[0,1,2,3,4,5,6],closingTime:'00:00',reportDeadline:'00:00',quietStart:'00:00',quietEnd:'00:00',quoteFollowUpDays:7,topics:['cash_variance','missing_report','closing_reminder']};
  const initial=await call('GET',attention,200,a);check(initial.body.settings.enabled===false,'suggestions default off');
  await call('POST',attention+'/settings',403,{...a,csrf:'invalid'},{expectedSettingsId:null,settings});
  await call('POST',attention+'/settings',200,a,{expectedSettingsId:null,settings});
  const missing=await call('POST',attention+'/refresh',200,a,{});check(missing.body.items.some(x=>x.kind==='missing_report'&&x.facts.employeeId===employee.id),'missing report suggestion');check(missing.body.items.some(x=>x.kind==='closing_reminder'&&x.facts.date===date),'closing reminder suggestion');
  const entry=(kind,amountMinor,extra={})=>({id:crypto.randomUUID(),kind,amountMinor,method:'cash',purpose:'Synthetic daily reporting',reference:crypto.randomUUID(),...(kind==='expense'?{paidBy:'company',category:'transport'}:{}),...extra});
  const input={reportDate:date,locationId:reportLocation,workSummary:'Synthetic owner daily acceptance',countedMinor:7500,entries:[entry('receipt',10000),entry('receipt',5000,{method:'bank'}),entry('expense',2000),entry('expense',500,{paidBy:'personal'})],expectedRevision:0,requestKey:crypto.randomUUID()};
  await call('POST',staffPath,403,{...staff,csrf:'invalid'},input);const saved=await call('POST',staffPath,201,staff,input);
  check(saved.body.postedToFinance===false&&uuid.test(saved.body.id),'daily report ledger isolation');
  const replay=await call('POST',staffPath,200,staff,input);check(replay.body.replayed===true&&replay.body.id===saved.body.id,'daily report safe retry');
  const second=await login(employee,true),persisted=await call('GET',staffPath,200,second);
  check(persisted.body.report?.id===saved.body.id&&persisted.body.report.expected_minor===8000&&persisted.body.report.varianceMinor===-500&&persisted.body.report.totals.fundsReceivedMinor===15000,'daily report persistence and cash reconciliation');
  const alerts=await call('POST',attention+'/refresh',200,a,{}),variance=alerts.body.items.find(x=>x.kind==='cash_variance');
  check(alerts.body.items.some(x=>x.kind==='missing_report'&&x.state==='resolved'),'missing report resolved from submission');
  check(variance?.facts.varianceMinor===-500&&variance.executionAllowed===false,'recorded cash variance suggestion');
  const repeated=await call('POST',attention+'/refresh',200,a,{});check(repeated.body.items.filter(x=>x.kind==='cash_variance').length===1&&repeated.body.items.find(x=>x.kind==='cash_variance').id===variance.id,'one continuing suggestion');
  const foreign=await call('GET',attention,200,b);check(foreign.body.items.length===0,'owner suggestion tenant isolation');await call('GET',ownerPath+'/'+saved.body.id,404,b);
  const current=repeated.body.items.find(x=>x.id===variance.id);await call('POST',attention+'/'+current.id+'/snooze',200,a,{expectedRevision:current.revision,until:new Date(Date.now()+3600000).toISOString()});
  const snoozed=await call('GET',attention,200,a);check(snoozed.body.items.find(x=>x.id===current.id)?.state==='snoozed','snooze persistence');
  await call('POST',ownerPath+'/'+saved.body.id+'/review',200,a,{decision:'return',expectedRevision:1,note:'Recount closing physical cash'});
  const edits=await Promise.all([staff,second].map((s,i)=>call('POST',staffPath,[200,409],s,{...input,countedMinor:7600+i*100,expectedRevision:2,requestKey:crypto.randomUUID()})));
  check(edits.filter(x=>x.status===200).length===1&&edits.filter(x=>x.status===409).length===1,'one daily correction and one conflict');
  await call('POST',ownerPath+'/'+saved.body.id+'/review',409,a,{decision:'approve',expectedRevision:1,note:'Stale review must not replace correction'});
  await call('POST',ownerPath+'/'+saved.body.id+'/review',200,a,{decision:'approve',expectedRevision:3,note:'Synthetic opening balance and variance reviewed'});
  const final=await call('POST',attention+'/refresh',200,a,{});check(final.body.items.find(x=>x.id===variance.id)?.state==='resolved','cash review resolution from source');
  const closing=final.body.items.find(x=>x.kind==='closing_reminder');await call('POST',attention+'/'+closing.id+'/resolve',200,a,{expectedRevision:closing.revision});
  const acknowledged=await call('GET',attention,200,a);check(acknowledged.body.items.find(x=>x.id===closing.id)?.state==='done','owner closing acknowledgement');
  const report=await call('GET',ownerPath+'/'+saved.body.id,200,a);check(report.body.report.status==='approved'&&report.body.history.length===4,'daily review history');
  const exported=await call('GET',ownerPath+'/export?from='+date+'&to='+date,200,a);check(exported.body.items.length===1,'daily report export');
  check(final.body.externalDeliveryEnabled===false&&final.body.executionAllowed===false,'in app suggestions without execution');
  return {result:'PASS',ownerSession:true,employeeSession:true,managerSession:false,dailyReportPersistence:true,dailyReportConcurrency:true,ownerReview:true,closingReview:true,ownerSuggestions:true,tenantIsolation:true,testedTopics:settings.topics,externalDelivery:false,aiProviderInvoked:false};
 }finally{
  for(const session of sessions)await call('POST',session.staff?'/public/employee/logout':'/api/auth/logout',200,session);
 }
}
