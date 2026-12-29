// Proactive Owner attention extends the existing business-memory and notification outbox.
// It never sends external messages, posts Finance entries or executes agent actions.
import {confirmBusinessMemory} from './business-memory.js';
import {financeReceivablesSummary} from './finance-receivables.js';
import {forecastForJob,installationForecasts,ownerScheduledJobs} from './owner-installation-intelligence.js';
export const PROACTIVE_TEMPLATE='owner_attention_v1';
export const PROACTIVE_TOPICS=['cash_variance','missing_report','overdue_invoice','low_stock','quote_followup','closing_reminder','daily_briefing','installation_weather','job_readiness','schedule_conflict'];
const path='/api/ai/operator/attention',prefix='proactive_alerts_';
const enabled=env=>env?.THEBE_PROACTIVE_ALERTS_ENABLED==='true';
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const json=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const money=n=>(n<0?'-':'')+'P'+(Math.abs(n)/100).toFixed(2);
const parse=value=>{try{return JSON.parse(value)}catch{return null;}};
const keyFor=user=>prefix+user;
export function businessClock(now=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Gaborone',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute,weekday:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.weekday)};
}
const defaults=()=>({enabled:false,scheduleEnabled:false,tradingDays:[1,2,3,4,5,6],closingTime:'18:00',reportDeadline:'18:30',quietStart:'20:00',quietEnd:'06:00',quoteFollowUpDays:7,topics:PROACTIVE_TOPICS.filter(topic=>topic!=='low_stock'),enabledAt:null});
export function validateAttentionSettings(raw,old=defaults(),now=new Date()){
 const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
 if(typeof raw?.enabled!=='boolean'||typeof raw.scheduleEnabled!=='boolean'||!Array.isArray(raw.tradingDays)||!raw.tradingDays.length||raw.tradingDays.length>7||raw.tradingDays.some(n=>!Number.isInteger(n)||n<0||n>6)||!Array.isArray(raw.topics)||raw.topics.some(x=>!PROACTIVE_TOPICS.includes(x))||raw.topics.length>PROACTIVE_TOPICS.length||!Number.isInteger(raw.quoteFollowUpDays)||raw.quoteFollowUpDays<1||raw.quoteFollowUpDays>90||!['closingTime','reportDeadline','quietStart','quietEnd'].every(k=>time(raw[k]))||raw.reportDeadline<raw.closingTime)throw Error('invalid_attention_settings');
 return {enabled:raw.enabled,scheduleEnabled:raw.scheduleEnabled,tradingDays:[...new Set(raw.tradingDays)].sort(),closingTime:raw.closingTime,reportDeadline:raw.reportDeadline,quietStart:raw.quietStart,quietEnd:raw.quietEnd,quoteFollowUpDays:raw.quoteFollowUpDays,topics:[...new Set(raw.topics)].sort(),enabledAt:raw.enabled?(old.enabledAt||now.toISOString()):null};
}
export function quietAt(settings,time){const {quietStart:a,quietEnd:b}=settings;return a===b?false:a<b?time>=a&&time<b:time>=a||time<b;}
async function settingsFor(env,auth){
 const row=await first(env.DB,"SELECT id,value_json FROM business_memory_items WHERE tenant_id=? AND namespace='operations' AND memory_key=? AND status='active'",auth.tenant_id,keyFor(auth.user_id));
 if(!row)return {id:null,value:defaults()};
 const saved=parse(row.value_json);if(!saved)throw Error('attention_settings_unavailable');
 return {id:row.id,value:validateAttentionSettings(saved,saved,new Date())};
}
function signal(kind,key,title,detail,facts,evidence,actionRoute,actionLabel){return {kind,key,title,detail,facts,evidence,actionRoute,actionLabel,authority:'recorded_information',executionAllowed:false};}
export async function collectOwnerAttention(env,auth,settings,{now=new Date(),refreshWeather=false}={}){
 const clock=businessClock(now),signals=[],sources={};
 const read=async(name,fn)=>{try{const result=await fn();sources[name]={available:true,complete:true};return result;}catch{sources[name]={available:false,complete:false};return null;}};
 const today=clock.date,started=businessClock(new Date(settings.enabledAt||now)).date;
 const wants=topic=>settings.enabled&&settings.topics.includes(topic);
 if(wants('cash_variance')){
  if(env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED!=='true'||env.THEBE_EMPLOYEE_CASH_ENABLED!=='true')sources.cash_variance={available:false,complete:false,reason:'employee_reporting_disabled'};
  else{const reports=await read('cash_variance',()=>all(env.DB,"SELECT id,employee_id,report_date,revision,status,counted_minor,expected_minor,updated_at FROM employee_daily_cash_reports WHERE tenant_id=? AND report_date>=? AND report_date<=? AND status IN ('submitted','returned') AND counted_minor<>expected_minor ORDER BY report_date DESC,id LIMIT 101",auth.tenant_id,started,today));
   if(reports){sources.cash_variance.complete=reports.length<=100;for(const r of reports.slice(0,100)){const variance=r.counted_minor-r.expected_minor;signals.push(signal('cash_variance','cash:'+r.id,'Review cash variance',`Cash on hand is ${money(Math.abs(variance))} ${variance<0?'below':'above'} the expected closing balance for ${r.report_date}.`,{countedMinor:r.counted_minor,expectedMinor:r.expected_minor,varianceMinor:variance,revision:r.revision,reportDate:r.report_date},[{source:'employee_daily_cash_reports',id:r.id,updatedAt:r.updated_at,reportDate:r.report_date,employeeId:r.employee_id}], 'people','Review employee report'));}}
  }
 }
 if(wants('missing_report')){
  if(!settings.scheduleEnabled||env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED!=='true'||env.THEBE_EMPLOYEE_CASH_ENABLED!=='true')sources.missing_report={available:false,complete:false,reason:'reporting_schedule_unavailable'};
  else{const employees=await read('missing_report',()=>all(env.DB,"SELECT DISTINCT e.id FROM employees e JOIN employee_portal_accounts p ON p.employee_id=e.id AND p.tenant_id=e.tenant_id WHERE e.tenant_id=? AND lower(trim(e.status))='active' AND p.status='active' ORDER BY e.id LIMIT 101",auth.tenant_id));
   if(employees){const scanStart=new Date(today+'T10:00:00Z');scanStart.setUTCDate(scanStart.getUTCDate()-6);const since=businessClock(scanStart).date>started?businessClock(scanStart).date:started;const employeeIds=employees.slice(0,96).map(e=>e.id);const submitted=employeeIds.length?await read('missing_report',()=>all(env.DB,'SELECT employee_id,report_date FROM employee_daily_cash_reports WHERE tenant_id=? AND report_date>=? AND report_date<=? AND employee_id IN ('+employeeIds.map(()=>'?').join(',')+')',auth.tenant_id,since,today,...employeeIds)):[];
    if(submitted){sources.missing_report.complete=employees.length<=96;const seen=new Set(submitted.map(r=>r.employee_id+':'+r.report_date));let day=new Date(today+'T10:00:00Z');
     for(let n=0;n<7;n++,day.setUTCDate(day.getUTCDate()-1)){const c=businessClock(day);if(c.date<started||!settings.tradingDays.includes(c.weekday)||(c.date===today&&clock.time<settings.reportDeadline))continue;
      for(const e of employees.slice(0,96))if(!seen.has(e.id+':'+c.date))signals.push(signal('missing_report','missing:'+e.id+':'+c.date,'Employee report not submitted',`The daily report for ${c.date} has not been submitted against your ${settings.reportDeadline} reporting deadline.`,{employeeId:e.id,reportDate:c.date,deadline:settings.reportDeadline},[{source:'employees',id:e.id},{source:'employee_reporting_schedule',id:auth.user_id,updatedAt:settings.enabledAt}],'people','Review missing reports'));
     }
    }
   }
  }
 }
 if(wants('overdue_invoice')){
  const summary=await read('overdue_invoice',()=>financeReceivablesSummary(env,auth.tenant_id,{businessDate:today,invoiceLimit:20,customerLimit:5}));
  if(summary&&summary.overdueMinor>0)signals.push(signal('overdue_invoice','overdue:invoices','Follow up overdue customer balances',`${money(summary.overdueMinor)} remains outstanding across ${summary.overdueInvoiceCount} overdue issued invoice(s).`,{overdueMinor:summary.overdueMinor,count:summary.overdueInvoiceCount},summary.invoices.filter(r=>r.overdue).map(r=>({source:'finance_invoices',id:r.id,number:r.invoiceNumber,dueOn:r.dueOn,outstandingMinor:r.outstandingMinor})), 'moneyhub','Review unpaid invoices'));
 }
 if(wants('low_stock')){
  if(env.THEBE_VENDOR_MODE_ENABLED!=='true')sources.low_stock={available:false,complete:false,reason:'vendor_mode_disabled'};
  else{
   const products=await read('low_stock',()=>all(env.DB,"SELECT p.location_id,p.sku,p.name,p.available_milli,p.reorder_milli,p.revision,l.name AS location_name FROM vendor_retail_products p JOIN operating_locations l ON l.tenant_id=p.tenant_id AND l.id=p.location_id WHERE p.tenant_id=? AND l.active=1 AND p.reorder_milli>0 AND p.available_milli<=p.reorder_milli ORDER BY p.location_id,p.sku LIMIT 101",auth.tenant_id));
   if(products){sources.low_stock.complete=products.length<=100;for(const p of products.slice(0,100))signals.push(signal('low_stock','stock:'+p.location_id+':'+p.sku,'Low stock: '+p.name,p.name+' is at or below its recorded reorder threshold at '+p.location_name+' ('+(p.available_milli/1000)+' available; reorder at '+(p.reorder_milli/1000)+').',{locationId:p.location_id,locationName:p.location_name,sku:p.sku,availableMilli:p.available_milli,reorderMilli:p.reorder_milli,revision:p.revision},[{source:'vendor_retail_products',id:p.location_id+':'+p.sku,locationId:p.location_id,sku:p.sku}],'vendorretail','Review stock'));}
  }
 }
 if(wants('quote_followup')){
  if(env.QUOTATION_COMMERCIAL_ENABLED!=='true')sources.quote_followup={available:false,complete:false,reason:'quotation_source_disabled'};
  else{const cutoff=new Date(now.getTime()-settings.quoteFollowUpDays*86400000).toISOString();
   const query=" FROM quotation_commercial_documents q WHERE q.tenant_id=? AND q.kind='quote' AND q.status='issued' AND datetime(q.updated_at)<=datetime(?) AND NOT EXISTS(SELECT 1 FROM quotation_commercial_documents i WHERE i.tenant_id=q.tenant_id AND i.source_quote_id=q.id AND i.kind='invoice')";
   const totals=await read('quote_followup',()=>first(env.DB,'SELECT COUNT(*) count'+query,auth.tenant_id,cutoff));
   if(totals?.count){const quotes=await read('quote_followup',()=>all(env.DB,'SELECT q.id,q.number,q.updated_at'+query+' ORDER BY q.updated_at,q.id LIMIT 10',auth.tenant_id,cutoff));
    if(quotes)signals.push(signal('quote_followup','followup:quotes','Review quotations for follow-up',`${totals.count} issued quotation(s) have not been converted to an invoice after at least ${settings.quoteFollowUpDays} days. Check recorded customer contact before following up.`,{count:totals.count,days:settings.quoteFollowUpDays,ids:quotes.map(r=>r.id)},quotes.map(r=>({source:'quotation_commercial_documents',id:r.id,number:r.number,updatedAt:r.updated_at})), 'quotations','Review quotations'));
   }
  }
 }
 const jobTopics=['installation_weather','job_readiness','schedule_conflict'].filter(wants);
 if(jobTopics.length){
  const schedule=await read('job_schedule',()=>ownerScheduledJobs(env,auth.tenant_id,today));
  for(const topic of jobTopics)sources[topic]={available:!!schedule,complete:schedule?.complete===true};
  if(schedule){
   const {jobs}=schedule;
   const evidence=job=>({source:'daily_employee_reports',id:job.sourceReportId,jobReference:job.jobReference,
    jobType:job.jobType,employeeId:job.employeeId,locationId:job.locationId,scheduledDate:job.scheduledDate});
   const installations=jobs.filter(job=>job.jobType==='installation');
   const forecasts=wants('installation_weather')&&installations.length
    ?await installationForecasts(env,auth.tenant_id,installations,today,now,refreshWeather).catch(()=>({})):{};
   for(const job of jobs){
    const label=job.jobReference+' · '+job.scheduledDate;
    if(wants('installation_weather')&&job.jobType==='installation'){
     const forecast=forecastForJob(job,forecasts);
     const detail=forecast
      ?`Weather Data Provided by Visual Crossing. Forecast for the installation site. Precipitation probability ${forecast.rain}%. Gusts up to ${Math.round(forecast.gust)} km/h.${forecast.thunderstorm?' Thunderstorms possible.':''} ${forecast.review?'Review site conditions and timing before confirming the job.':'Check conditions before work begins.'}`
      :job.site?'Forecast unavailable for the recorded installation site. Check local conditions before confirming the job.':'Forecast unavailable. Add the actual installation site coordinates to the job record.';
     signals.push({...signal('installation_weather','weather:'+job.key,label,detail,
      {scheduledDate:job.scheduledDate,forecast},[evidence(job)],'dailyreports','Review installation'),
      authority:forecast?'forecast':'unavailable'});
    }
    if(wants('job_readiness')&&job.readiness!=='ready'){
     signals.push({...signal('job_readiness','readiness:'+job.key,label,
      job.readiness==='blocked'?'The job was reported blocked. Review the report and clear the blocker before confirming the job.':'Job readiness is unconfirmed. Check the crew, site access and materials before confirming.',
      {readiness:job.readiness||null,scheduledDate:job.scheduledDate},[evidence(job)],'dailyreports','Review job readiness'),
      authority:job.readiness?'recorded_information':'unavailable'});
    }
   }
   if(wants('schedule_conflict')){
    const groups=new Map();
    for(const job of jobs){
     const key=JSON.stringify([job.employeeId,job.scheduledDate]);
     const group=groups.get(key)||[];group.push(job);groups.set(key,group);
    }
    for(const [key,group] of groups){
     const overlaps=group.filter(job=>group.some(other=>other!==job&&other.jobReference.toLowerCase()!==job.jobReference.toLowerCase()&&job.startTime&&other.startTime&&job.startTime<other.endTime&&other.startTime<job.endTime));
     const unknown=group.length>1&&group.some(job=>!job.startTime);
     if(!overlaps.length&&!unknown)continue;
     const selected=overlaps.length?overlaps:group;
     signals.push({...signal('schedule_conflict','conflict:'+key,overlaps.length?'Overlapping job times':'Confirm job times',
      overlaps.length?'Recorded job time windows overlap for the same assigned employee. Review the schedule before dispatch.':'Multiple jobs are scheduled for this employee on the same day. Add job times to check for overlap.',
      {date:selected[0].scheduledDate,jobCount:selected.length},selected.slice(0,5).map(evidence),'dailyreports','Review scheduled jobs'),
      authority:overlaps.length?'recorded_information':'unavailable'});
    }
   }
  }
 }
 if(wants('closing_reminder')){
  sources.closing_reminder={available:true,complete:true};
  if(settings.scheduleEnabled&&settings.tradingDays.includes(clock.weekday)&&clock.time>=settings.closingTime)signals.push(signal('closing_reminder','closing:'+today,'Close your trading day',`Review funds received, expenses and cash on hand against your ${settings.closingTime} closing time.`,{date:today,closingTime:settings.closingTime},[{source:'owner_confirmed_business_memory',id:keyFor(auth.user_id),updatedAt:settings.enabledAt}],'moneyhub','Review daily cash'));
 }
 if(wants('daily_briefing')){
  sources.daily_briefing={available:true,complete:true};
  if(clock.time>='06:00'&&!quietAt(settings,clock.time)){
   const counts={};
   for(const item of signals){
    if(item.kind==='installation_weather'&&!item.facts.forecast?.review)continue;
    if(item.kind==='closing_reminder')continue;
    counts[item.kind]=(counts[item.kind]||0)+(item.facts.count||1);
   }
   const unavailable=Object.entries(sources).filter(([topic,value])=>topic!=='job_schedule'&&(!value.available||!value.complete)).map(([topic])=>topic);
   const forecastUnavailable=signals.filter(item=>item.kind==='installation_weather'&&item.authority==='unavailable').length;
   signals.unshift(signal('daily_briefing','briefing:'+today,'Daily business briefing',
    'Your '+today+' briefing uses the business records and topics you selected.',{date:today,counts,unavailable,forecastUnavailable},[],'',''));
  }
 }
 return {signals,sources,observedAt:now.toISOString(),businessDate:today};
}
const fingerprint=item=>{
 const facts=item.kind==='installation_weather'
  ?{date:item.facts.scheduledDate,risk:item.facts.forecast?.review??null}
  :item.facts;
 return JSON.stringify([item.kind,item.key,facts,item.evidence]);
};
const isDaily=item=>['closing_reminder','daily_briefing'].includes(item.kind);
function draftText(item,recordId){
 const evidence=item?.evidence.find(record=>record.id===recordId);
 if(!evidence)return null;
 if(item.kind==='quote_followup')return `Hello, I’m following up on quotation ${evidence.number||'(please add reference)'}. Please let us know if you have any questions or would like to discuss next steps. Thank you.`;
 if(item.kind==='overdue_invoice')return `Hello, a reminder that invoice ${evidence.number||'(please add reference)'} was due on ${evidence.dueOn}. Our records show ${money(evidence.outstandingMinor)} outstanding. If you’ve already paid, please send us your payment reference. Thank you.`;
 return null;
}
// Store private, unsent drafts in the same owner-scoped row as the evidence.
function prepareFollowUpDrafts(item){
 if(item.kind!=='overdue_invoice'&&item.kind!=='quote_followup')return [];
 return item.evidence.flatMap(record=>{
  const text=draftText(item,record.id);
  return text?[{recordId:record.id,text}]:[];
 });
}
const event=(type,at)=>({type,at});
async function ownedRows(env,auth){return all(env.DB,"SELECT id,payload_json FROM notification_outbox WHERE tenant_id=? AND recipient_ref=? AND channel='in_app' AND template_key=? ORDER BY CASE WHEN json_extract(payload_json,'$.state') IN ('open','snoozed') THEN 0 ELSE 1 END,created_at DESC LIMIT 1000",auth.tenant_id,auth.user_id,PROACTIVE_TEMPLATE);}
async function replacePayload(env,auth,row,next){
 const result=await env.DB.prepare("UPDATE notification_outbox SET subject=?,payload_json=? WHERE id=? AND tenant_id=? AND recipient_ref=? AND channel='in_app' AND template_key=? AND payload_json=? AND EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=notification_outbox.tenant_id AND m.user_id=notification_outbox.recipient_ref AND m.role='owner' AND m.status='active')").bind(next.title,JSON.stringify(next),row.id,auth.tenant_id,auth.user_id,PROACTIVE_TEMPLATE,row.payload_json).run();
 return Number(result.meta?.changes)===1;
}
async function recordCheck(env,auth,payload){
 await env.DB.prepare("INSERT INTO notification_outbox(id,tenant_id,recipient_ref,channel,template_key,subject,payload_json,status,dedupe_key) VALUES(?,?,?,'in_app','owner_attention_check_v1',NULL,?,'sent','owner-attention:check') ON CONFLICT(tenant_id,channel,recipient_ref,dedupe_key) WHERE dedupe_key IS NOT NULL AND recipient_ref IS NOT NULL DO UPDATE SET payload_json=excluded.payload_json").bind(crypto.randomUUID(),auth.tenant_id,auth.user_id,JSON.stringify(payload)).run();
}
export async function refreshOwnerAttention(env,auth,settings,{now=new Date()}={}){
 if(!enabled(env)||!settings.enabled)return {checked:false};
 const collected=await collectOwnerAttention(env,auth,settings,{now,refreshWeather:true}),known=await ownedRows(env,auth),map=new Map(known.map(r=>[parse(r.payload_json)?.key,r])),active=new Set();
 for(const item of collected.signals){
  active.add(item.key);const row=map.get(item.key),old=row?parse(row.payload_json):null,changed=old?.fingerprint!==fingerprint(item);
  const reopen=item.kind!=='installation_weather'
   ?changed:item.facts.scheduledDate!==old?.facts.scheduledDate||item.facts.forecast?.review===true;
  const state=old?.state==='done'&&isDaily(item)?'done':old?.state==='dismissed'&&!(changed&&reopen)?'dismissed':old?.state==='snoozed'&&Date.parse(old.snoozedUntil)>now.getTime()?'snoozed':'open';
  if(old?.state!=='expired'&&old&&isDaily(item))continue;
  const preparedDrafts=state==='open'?prepareFollowUpDrafts(item):[];
  if(old&&!changed&&state===old.state&&JSON.stringify(item.facts)===JSON.stringify(old.facts)&&JSON.stringify(old.preparedDrafts||[])===JSON.stringify(preparedDrafts))continue;
  const next={...item,preparedDrafts,approvedDrafts:changed?{}:old?.approvedDrafts||{},state,fingerprint:fingerprint(item),revision:(old?.revision||0)+1,detectedAt:old?.detectedAt||collected.observedAt,observedAt:collected.observedAt,snoozedUntil:state==='snoozed'?old.snoozedUntil:null,history:[...(old?.history||[]),...(!old||changed||state!==old.state?[event(!old?'detected':changed?'evidence_changed':state,collected.observedAt)]:[])].slice(-20)};
  if(row){await replacePayload(env,auth,row,next);}else{await env.DB.prepare("INSERT OR IGNORE INTO notification_outbox(id,tenant_id,recipient_ref,channel,template_key,subject,payload_json,status,dedupe_key) SELECT ?,?,?,'in_app',?,?,?,'sent',? WHERE EXISTS(SELECT 1 FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active')").bind(crypto.randomUUID(),auth.tenant_id,auth.user_id,PROACTIVE_TEMPLATE,item.title,JSON.stringify(next),'owner-attention:'+item.key,auth.tenant_id,auth.user_id).run();}
 }
 for(const row of known){const old=parse(row.payload_json);if(!old||active.has(old.key)||!settings.topics.includes(old.kind)||!collected.sources[old.kind]?.available||!collected.sources[old.kind]?.complete||['resolved','done','expired'].includes(old.state))continue;
  if(old.kind==='daily_briefing'&&old.facts.date===collected.businessDate)continue;
  if(old.kind==='cash_variance'){const r=await first(env.DB,'SELECT status,counted_minor,expected_minor FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?',auth.tenant_id,old.evidence[0].id);if(!r||(r.status!=='approved'&&r.counted_minor!==r.expected_minor))continue;}
  // Missing reports older than the bounded scan remain open until an exact lookup confirms receipt.
  if(old.kind==='missing_report'){const found=await first(env.DB,'SELECT id FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date=?',auth.tenant_id,old.facts.employeeId,old.facts.reportDate);if(!found)continue;}
  await replacePayload(env,auth,row,{...old,preparedDrafts:[],approvedDrafts:{},state:isDaily(old)?'expired':'resolved',revision:old.revision+1,observedAt:collected.observedAt,history:[...old.history,event(isDaily(old)?'expired':'resolved',collected.observedAt)].slice(-20)});
 }
 await recordCheck(env,auth,{checkedAt:collected.observedAt,sourceAvailability:collected.sources});
 return {checked:true,...collected};
}
function safeItem(row,settings,sources,now,current){
 const p=parse(row.payload_json);if(!p||p.executionAllowed!==false||!PROACTIVE_TOPICS.includes(p.kind))return null;
 const live=current.get(p.key);
 const {approvedDrafts,preparedDrafts,...safe}=p;
 const drafts=live&&p.state==='open'&&fingerprint(live)===p.fingerprint
  ?live.evidence.flatMap(record=>{
   const currentText=draftText(live,record.id);
   // Legacy alerts can still be read before the next sweep backfills their drafts.
   const text=Array.isArray(preparedDrafts)?preparedDrafts.find(d=>d.recordId===record.id)?.text:currentText;
   return text&&text===currentText?[{recordId:record.id,label:record.number||'Customer record',text,approvedText:approvedDrafts?.[record.id]?.text||null}]:[];
  }):[];
 return {...safe,drafts,id:row.id,paused:!settings.enabled||!settings.topics.includes(p.kind),stale:sources?.[p.kind]?.available===false||sources?.[p.kind]?.complete===false,visible:p.state==='open'||(p.state==='snoozed'&&Date.parse(p.snoozedUntil)<=now.getTime())};
}
export async function readOwnerAttention(env,auth,{now=new Date()}={}){
 const prefs=await settingsFor(env,auth);
 const collected=prefs.value.enabled?await collectOwnerAttention(env,auth,prefs.value,{now}):null;
 const sources=collected?.sources||{};
 delete sources.job_schedule;
 const current=new Map((collected?.signals||[]).map(item=>[item.key,item]));
 const items=(await ownedRows(env,auth)).map(r=>safeItem(r,prefs.value,sources,now,current)).filter(Boolean);
 for(const item of items){
  if(item.kind==='installation_weather'){
   const live=current.get(item.key);
   item.authority=live?.authority||'unavailable';
   item.detail=live?.detail||'Current forecast unavailable. Check the installation record.';
   item.facts={scheduledDate:item.facts.scheduledDate,forecast:live?.facts.forecast||null};
  }
 }
 return {settings:prefs.value,settingsId:prefs.id,items,sourceAvailability:sources,observedAt:now.toISOString(),quietHours:quietAt(prefs.value,businessClock(now).time),delivery:'in_app',externalDeliveryEnabled:false,executionAllowed:false};
}
// Read-only server context: model explanations never rely on client-supplied alert facts.
export async function buildOwnerAttentionContext(env,auth,{now=new Date()}={}){
 if(!enabled(env)||auth?.role!=='owner'||!auth?.tenant_id||!auth?.user_id)return null;
 try{
  const member=await first(env.DB,"SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",auth.tenant_id,auth.user_id);
  if(!member)return null;
  const prefs=await settingsFor(env,auth);if(!prefs.value.enabled)return null;
  const current=await collectOwnerAttention(env,auth,prefs.value,{now});
  const seen=new Set(),ordered=[];current.signals=current.signals.filter(item=>item.authority==='recorded_information'&&item.kind!=='daily_briefing');for(const item of current.signals)if(!seen.has(item.kind)){seen.add(item.kind);ordered.push(item);}for(const item of current.signals)if(!ordered.includes(item))ordered.push(item);
  return {available:true,observedAt:current.observedAt,businessDate:current.businessDate,sourceAvailability:current.sources,totalSignals:current.signals.length,omittedSignals:Math.max(0,current.signals.length-10),executionAllowed:false,
   provenanceRule:'Recorded facts checked on this request. Unavailable or incomplete sources cannot establish that an issue is resolved. Prepare suggestions only; never send messages or change money records.',
   items:ordered.slice(0,10).map((s,i)=>({ref:'ATTN-'+(i+1),kind:s.kind,title:s.title,detail:s.detail,facts:s.facts,evidence:s.evidence.slice(0,3),executionAllowed:false}))};
 }catch{return {available:false,reason:'attention_sources_unavailable',executionAllowed:false,items:[]};}
}
export async function handleOwnerProactiveAttention(request,{env,auth,now=new Date()}={}){
 const url=new URL(request.url);if(!(url.pathname===path||url.pathname.startsWith(path+'/')))return null;
 if(!enabled(env))return json({error:'not_found'},404);
 if(!auth?.tenant_id||!auth?.user_id)return json({error:'unauthenticated'},401);
 if(auth.role!=='owner')return json({error:'owner_access_required'},403);
 if(request.method!=='GET'&&(request.headers.get('origin')!==url.origin||!auth.csrf_token||request.headers.get('x-csrf-token')!==auth.csrf_token))return json({error:'csrf_failed'},403);
 try{
  if(request.method==='GET'&&url.pathname===path)return json(await readOwnerAttention(env,auth,{now}));
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const declared=Number(request.headers.get('content-length')||0);if(declared>8192)return json({error:'request_too_large'},413);const text=await request.text();if(new TextEncoder().encode(text).length>8192)return json({error:'request_too_large'},413);const b=parse(text);if(!b||Array.isArray(b))return json({error:'invalid_json'},400);
  const prefs=await settingsFor(env,auth);
  if(url.pathname===path+'/settings'){
   if((b.expectedSettingsId||null)!==prefs.id)return json({error:'settings_changed_reload_required'},409);
   const value=validateAttentionSettings(b.settings,prefs.value,now);const r=await confirmBusinessMemory({env,tenantId:auth.tenant_id,userId:auth.user_id,namespace:'operations',key:keyFor(auth.user_id),value,expectedItemId:prefs.id});
   if(!r.ok)return json({error:r.error},r.error==='business_memory_changed'?409:503);return json({ok:true,settings:value,settingsId:r.itemId});
  }
  if(url.pathname===path+'/refresh'){await refreshOwnerAttention(env,auth,prefs.value,{now});return json(await readOwnerAttention(env,auth,{now}));}
  const match=url.pathname.match(/^\/api\/ai\/operator\/attention\/([a-f0-9-]{36})\/(snooze|dismiss|resolve|approve-draft)$/i);
  if(!match)return json({error:'not_found'},404);
  const row=await first(env.DB,"SELECT id,payload_json FROM notification_outbox WHERE id=? AND tenant_id=? AND recipient_ref=? AND channel='in_app' AND template_key=?",match[1],auth.tenant_id,auth.user_id,PROACTIVE_TEMPLATE);
  const old=parse(row?.payload_json);if(!old)return json({error:'attention_item_not_found'},404);
  if(!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision!==old.revision)return json({error:'attention_changed_reload_required'},409);
  const action=match[2];
  if(action==='approve-draft'){
   const current=await collectOwnerAttention(env,auth,prefs.value,{now});
   const live=current.signals.find(item=>item.key===old.key);
   const generated=draftText(live,b.recordId);
   if(old.state!=='open'||!generated||fingerprint(live)!==old.fingerprint)
    return json({error:'attention_changed_reload_required'},409);
   const text=typeof b.text==='string'?b.text.trim():'';
   if(!text||text.length>1500)return json({error:'invalid_customer_draft'},400);
   const next={...old,revision:old.revision+1,approvedDrafts:{...old.approvedDrafts,
    [b.recordId]:{text,approvedAt:now.toISOString()}},
    history:[...old.history,event('customer_draft_approved',now.toISOString())].slice(-20)};
   if(!await replacePayload(env,auth,row,next))return json({error:'attention_changed_reload_required'},409);
   return json({ok:true,revision:next.revision,approvedText:text});
  }
  let state=action==='dismiss'?'dismissed':action==='snooze'?'snoozed':'done',snoozedUntil=null;
  if(action==='snooze'){const until=Date.parse(b.until);if(!Number.isFinite(until)||until<=now.getTime()||until>now.getTime()+7*86400000)return json({error:'invalid_snooze_time'},400);snoozedUntil=new Date(until).toISOString();}
  if(action==='resolve'&&!isDaily(old)){
   const current=await collectOwnerAttention(env,auth,prefs.value,{now});if(!current.sources[old.kind]?.available||!current.sources[old.kind]?.complete)return json({error:'source_unavailable'},409);
   if(current.signals.some(x=>x.key===old.key))return json({error:'condition_still_active'},409);
   if(old.kind==='cash_variance'){const r=await first(env.DB,'SELECT status,counted_minor,expected_minor FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?',auth.tenant_id,old.evidence[0].id);if(!r||(r.status!=='approved'&&r.counted_minor!==r.expected_minor))return json({error:'condition_still_active'},409);}
   if(old.kind==='missing_report'&&!await first(env.DB,'SELECT id FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date=?',auth.tenant_id,old.facts.employeeId,old.facts.reportDate))return json({error:'condition_still_active'},409);
   state='resolved';
  }
  const next={...old,...(state==='resolved'?{preparedDrafts:[],approvedDrafts:{}}:{}),state,snoozedUntil,revision:old.revision+1,history:[...old.history,event(state,now.toISOString())].slice(-20)};
  if(!await replacePayload(env,auth,row,next))return json({error:'attention_changed_reload_required'},409);
  return json({ok:true,id:row.id,state,revision:next.revision});
 }catch(e){if(e.message==='invalid_attention_settings')return json({error:e.message},400);return json({error:'attention_source_or_storage_unavailable'},503);}
}
export async function runOwnerAttentionSweep(env,{now=new Date(),limit=25}={}){
 if(!enabled(env))return {enabled:false,checked:0};
 // Existing cron and owner-confirmed preferences; no new scheduler or external delivery.
 const owners=await all(env.DB,"SELECT m.tenant_id,m.user_id,b.value_json,b.id FROM memberships m JOIN business_memory_items b ON b.tenant_id=m.tenant_id AND b.memory_key=?||m.user_id AND b.namespace='operations' AND b.status='active' WHERE m.role='owner' AND m.status='active' AND json_extract(b.value_json,'$.enabled')=1 ORDER BY COALESCE((SELECT json_extract(n.payload_json,'$.checkedAt') FROM notification_outbox n WHERE n.tenant_id=m.tenant_id AND n.recipient_ref=m.user_id AND n.template_key=? AND n.dedupe_key='owner-attention:check'),'') ASC,m.tenant_id,m.user_id LIMIT ?",prefix,'owner_attention_check_v1',Math.min(100,Math.max(1,limit)));
 let checked=0,failed=0;for(const auth of owners){try{const settings=validateAttentionSettings(parse(auth.value_json),parse(auth.value_json),now);await refreshOwnerAttention(env,auth,settings,{now});checked++;}catch{failed++;await recordCheck(env,auth,{checkedAt:now.toISOString(),failed:true}).catch(()=>{});}}
 return {enabled:true,checked,failed};
}
