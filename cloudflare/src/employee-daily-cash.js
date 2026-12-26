import {normalizeDailyReport,dailyReportTotals,reportWarnings,reportDate,reportingToday,REPORT_METHODS,transactionSignature} from '../../public/js/employee-daily-report-model.mjs';

// Extends the existing Employee cash routes. Manager activation is neither required nor granted.
export const employeeDailyReportingEnabled=env=>env?.THEBE_EMPLOYEE_CASH_ENABLED==='true'&&env?.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED==='true';
const KEY=/^[A-Za-z0-9_-]{16,80}$/,UUID=/^[a-f0-9-]{36}$/i;
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const money=n=>Number.isSafeInteger(n)?n:0;
const decode=r=>r?{...r,payload:JSON.parse(r.payload_json),totals:JSON.parse(r.totals_json),warnings:JSON.parse(r.warnings_json),varianceMinor:r.counted_minor-r.expected_minor}:null;
const offset=(date,days)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const writableDate=date=>date&&date<=reportingToday()&&date>=offset(reportingToday(),-31);
const reply=(json,body,status=200)=>json(body,status,{'cache-control':'no-store'});
const csrf=(request,auth)=>{const a=String(auth?.csrf_token||''),b=request.headers.get('x-csrf-token')||'';if(!a||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
const historySnapshot=r=>JSON.stringify({payload:JSON.parse(r.payload_json),totals:JSON.parse(r.totals_json),warnings:JSON.parse(r.warnings_json),status:r.status,openingMinor:r.opening_minor,expectedMinor:r.expected_minor,countedMinor:r.counted_minor,openingProvisional:!!r.opening_provisional,reviewNote:r.review_note});


const LINK_CASH_GUARD="EXISTS (SELECT 1 FROM employee_reporting_access a JOIN employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id JOIN operating_locations l ON l.id=a.location_id AND l.tenant_id=a.tenant_id JOIN employee_portal_accounts p ON p.tenant_id=a.tenant_id AND p.employee_id=a.employee_id JOIN employee_portal_sessions s ON s.account_id=p.id WHERE a.id=? AND a.tenant_id=? AND a.employee_id=? AND a.location_id=? AND a.status='active' AND a.expires_at>CURRENT_TIMESTAMP AND lower(trim(coalesce(e.status,'')))='active' AND l.active=1 AND p.id=? AND p.status='active' AND s.token_hash=? AND s.expires_at>CURRENT_TIMESTAMP)";
const linkCashArgs=staff=>[staff.reporting_link.id,staff.tenant_id,staff.employee_id,staff.reporting_link.location_id,staff.account_id,staff.token_hash];
const linkCashCurrent=async(db,staff)=>!staff?.reporting_link||!!await first(db,"SELECT 1 valid WHERE "+cashGuard(staff),...cashGuardArgs(staff));
// Direct reporting links are scoped to today's submission and never inherit account privileges.
const DIRECT_LINK_GUARD="EXISTS (SELECT 1 FROM employee_reporting_access a JOIN employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id JOIN operating_locations l ON l.id=a.location_id AND l.tenant_id=a.tenant_id WHERE a.id=? AND a.tenant_id=? AND a.employee_id=? AND a.location_id=? AND a.token_hash=? AND a.status='active' AND a.expires_at>CURRENT_TIMESTAMP AND lower(trim(coalesce(e.status,'')))='active' AND l.active=1)";
const cashGuard=staff=>staff.reporting_link?.direct?DIRECT_LINK_GUARD:LINK_CASH_GUARD;
const cashGuardArgs=staff=>staff.reporting_link?.direct?[staff.reporting_link.id,staff.tenant_id,staff.employee_id,staff.reporting_link.location_id,staff.reporting_link.token_hash]:linkCashArgs(staff);

export async function dailyReconciliation(db,tenantId,employeeId,date){
 const source=await first(db,'SELECT version FROM employee_daily_cash_state WHERE tenant_id=?',tenantId);
 const sourceVersion=source?.version||0;
 const anchor=await first(db,"SELECT report_date,counted_minor FROM (SELECT report_date,counted_minor FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date<? AND status='approved' UNION ALL SELECT report_date,counted_minor FROM employee_cash_counts WHERE tenant_id=? AND employee_id=? AND report_date<? AND status='approved') ORDER BY report_date DESC LIMIT 1",tenantId,employeeId,date,tenantId,employeeId,date);
 const since=anchor?.report_date||'0000-00-00';
 const legacy=await rows(db,"SELECT occurred_on,kind,amount_minor,status FROM employee_cash_entries WHERE tenant_id=? AND employee_id=? AND occurred_on>? AND occurred_on<=?",tenantId,employeeId,since,date);
 const interim=await rows(db,"SELECT report_date,status,totals_json FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date>? AND report_date<? ORDER BY report_date",tenantId,employeeId,since,date);
 let openingMinor=money(anchor?.counted_minor),advancesMinor=0,legacyExpensesMinor=0;
 for(const r of legacy){const delta=r.kind==='advance'?(r.status==='approved'?r.amount_minor:0):-r.amount_minor;if(r.occurred_on<date)openingMinor+=delta;else if(r.kind==='advance')advancesMinor+=delta;else legacyExpensesMinor+=r.amount_minor;}
 for(const r of interim)openingMinor+=money(JSON.parse(r.totals_json).netCashMinor);
 return {sourceVersion,openingMinor,advancesMinor,legacyExpensesMinor,openingProvisional:!anchor||anchor.report_date!==offset(date,-1)||interim.some(r=>r.status!=='approved'),anchorDate:anchor?.report_date||null};
}
export async function dailyCashPeriodLocked(db,tenant,employee,date){
 return !!await first(db,"SELECT report_date FROM (SELECT report_date FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND status='approved' UNION ALL SELECT report_date FROM employee_cash_counts WHERE tenant_id=? AND employee_id=? AND status='approved') WHERE report_date>=? LIMIT 1",tenant,employee,tenant,employee,date);
}
async function duplicateEvidence(db,tenant,employee,date){
 // No other employee names, amounts or report contents are returned to staff.
 const reports=await rows(db,"SELECT report_date,payload_json FROM employee_daily_cash_reports WHERE tenant_id=? AND NOT(employee_id=? AND report_date=?) AND report_date>=? AND report_date<=?",tenant,employee,date,offset(date,-31),offset(date,31));
 const refs=[],transactions=[];for(const r of reports)for(const line of JSON.parse(r.payload_json).entries){if(line.reference)refs.push(line.reference.toUpperCase());if(r.report_date===date)transactions.push(transactionSignature(line));}
 const legacy=await rows(db,"SELECT receipt_reference FROM employee_cash_entries WHERE tenant_id=? AND occurred_on>=? AND occurred_on<=? AND receipt_reference<>''",tenant,offset(date,-31),offset(date,31));
 for(const r of legacy)refs.push(r.receipt_reference.toUpperCase());
 return {references:[...new Set(refs)],transactions:[...new Set(transactions)]};
}
async function locations(db,tenant,employee){
 return rows(db,"SELECT l.id,l.name FROM employee_reporting_access a JOIN operating_locations l ON l.id=a.location_id AND l.tenant_id=a.tenant_id WHERE a.tenant_id=? AND a.employee_id=? AND a.status='active' AND a.expires_at>CURRENT_TIMESTAMP AND l.active=1 ORDER BY l.name,l.id",tenant,employee);
}
async function replay(db,tenant,employee,key,requestJson){
 const old=await first(db,'SELECT report_id,revision,request_json FROM employee_daily_cash_history WHERE tenant_id=? AND employee_id=? AND request_key=?',tenant,employee,key);
 if(!old)return null;
 if(old.request_json!==requestJson)return {error:'request_key_conflict',status:409};
 const current=decode(await first(db,'SELECT * FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND id=?',tenant,employee,old.report_id));
 return {status:200,body:{ok:true,replayed:true,id:old.report_id,revision:current.revision,status:current.status,savedRevision:old.revision,postedToFinance:false}};
}
async function saveReport({env,staff,b,id}){
 let input;try{input=normalizeDailyReport(b)}catch(e){return {status:400,error:e.message};}
 if((staff.reporting_link?.direct&&input.reportDate!==reportingToday())||!writableDate(input.reportDate)||!KEY.test(b.requestKey||'')||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)return {status:400,error:'invalid_daily_report_revision_or_date'};
 const db=env.DB,tenant=staff.tenant_id,employee=staff.employee_id,requestJson=JSON.stringify({input,expectedRevision:b.expectedRevision});
 if(staff.reporting_link&&input.locationId!==staff.reporting_link.location_id)return {status:403,error:'assigned_branch_required'};
 if(!await linkCashCurrent(db,staff))return {status:403,error:'report_cash_verification_required'};
 const prior=await replay(db,tenant,employee,b.requestKey,requestJson);if(prior)return prior;
 const rec=await dailyReconciliation(db,tenant,employee,input.reportDate);
 const active=await first(db,"SELECT id FROM employees WHERE tenant_id=? AND id=? AND lower(trim(status))='active'",tenant,employee);
 if(!active)return {status:403,error:'active_employee_required'};
 const assigned=await locations(db,tenant,employee);
 if((assigned.length&&!input.locationId)||(input.locationId&&!assigned.some(l=>l.id===input.locationId)))return {status:403,error:'assigned_branch_required'};
 if(await dailyCashPeriodLocked(db,tenant,employee,input.reportDate))return {status:409,error:'approved_cash_period_locked'};
 const totals=dailyReportTotals(input);
 totals.cashAdvancesMinor=rec.advancesMinor;totals.previouslyReportedExpensesMinor=rec.legacyExpensesMinor;totals.expensesMinor+=rec.legacyExpensesMinor;
 const evidence=await duplicateEvidence(db,tenant,employee,input.reportDate);
 const warnings=reportWarnings(input,evidence.references,evidence.transactions);
 const expected=rec.openingMinor+rec.advancesMinor-rec.legacyExpensesMinor+totals.netCashMinor;
 if(!Number.isSafeInteger(expected)||Math.abs(expected)>1000000000)return {status:400,error:'cash_balance_out_of_range'};
 const reportId=id(),eventId=id(),nextRevision=b.expectedRevision+1;
 const payload=JSON.stringify(input),totalJson=JSON.stringify(totals),warningJson=JSON.stringify(warnings);
 const scoped=!!staff.reporting_link,guardSql=scoped?" AND "+cashGuard(staff):"",guardArgs=scoped?cashGuardArgs(staff):[];
 const insert=db.prepare("INSERT INTO employee_daily_cash_reports(id,tenant_id,employee_id,location_id,report_date,revision,status,payload_json,totals_json,warnings_json,opening_minor,expected_minor,counted_minor,opening_provisional,last_event_id) SELECT ?,?,?,?,?,?,'submitted',?,?,?,?,?,?,?,? WHERE ?=0 AND COALESCE((SELECT version FROM employee_daily_cash_state WHERE tenant_id=?),0)=?"+guardSql+" ON CONFLICT(tenant_id,employee_id,report_date) DO NOTHING")
  .bind(reportId,tenant,employee,input.locationId,input.reportDate,nextRevision,payload,totalJson,warningJson,rec.openingMinor,expected,input.countedMinor,Number(rec.openingProvisional),eventId,b.expectedRevision,tenant,rec.sourceVersion,...guardArgs);
 const update=db.prepare("UPDATE employee_daily_cash_reports SET location_id=?,revision=revision+1,status='submitted',payload_json=?,totals_json=?,warnings_json=?,opening_minor=?,expected_minor=?,counted_minor=?,opening_provisional=?,last_event_id=?,updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? AND employee_id=? AND report_date=? AND revision=? AND status IN ('submitted','returned') AND COALESCE((SELECT version FROM employee_daily_cash_state WHERE tenant_id=?),0)=?"+(scoped?" AND location_id=?":"")+guardSql)
  .bind(input.locationId,payload,totalJson,warningJson,rec.openingMinor,expected,input.countedMinor,Number(rec.openingProvisional),eventId,tenant,employee,input.reportDate,b.expectedRevision,tenant,rec.sourceVersion,...(scoped?[staff.reporting_link.location_id]:[]),...guardArgs);
 const snapshot=JSON.stringify({payload:input,totals,warnings,status:'submitted',openingMinor:rec.openingMinor,expectedMinor:expected,countedMinor:input.countedMinor,openingProvisional:rec.openingProvisional});
 const audit=db.prepare("INSERT INTO employee_daily_cash_history(id,report_id,tenant_id,employee_id,revision,action,actor_kind,actor_id,request_key,request_json,snapshot_json) SELECT ?,id,tenant_id,employee_id,revision,?,'employee',?,?,?,? FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date=? AND last_event_id=?")
  .bind(eventId,b.expectedRevision===0?'submit':'correct',(staff.reporting_link?.direct?staff.employee_id:staff.account_id),b.requestKey,requestJson,snapshot,tenant,employee,input.reportDate,eventId);
 const result=await db.batch([b.expectedRevision===0?insert:update,audit]);
 // D1 can count reconciliation trigger writes in addition to the report row.
 if(!(Number(result[0]?.meta?.changes)>0)){if(!await linkCashCurrent(db,staff))return {status:403,error:'report_cash_verification_required'};const retry=await replay(db,tenant,employee,b.requestKey,requestJson);return retry||{status:409,error:'daily_report_changed_reload_required'};}
 if(Number(result[1]?.meta?.changes)!==1)throw Error('daily_report_audit_failed');
 const saved=await first(db,'SELECT id,revision FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date=?',tenant,employee,input.reportDate);
 return {status:b.expectedRevision===0?201:200,body:{ok:true,id:saved.id,revision:saved.revision,status:'submitted',warnings,postedToFinance:false}};
}
async function reviewReport({env,auth,b,recordId,id}){
 if(!['approve','return'].includes(b?.decision)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<1||typeof b.note!=='string'||b.note.trim().length>500||(b.decision==='return'&&b.note.trim().length<5))return {status:400,error:'invalid_daily_report_review'};
 const db=env.DB,r=await first(db,'SELECT * FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?',auth.tenant_id,recordId);
 if(!r)return {status:404,error:'daily_report_not_found'};
 if(r.revision!==b.expectedRevision||r.status!=='submitted')return {status:409,error:'daily_report_changed_reload_required'};
 const rec=await dailyReconciliation(db,auth.tenant_id,r.employee_id,r.report_date),expected=rec.openingMinor+rec.advancesMinor-rec.legacyExpensesMinor+JSON.parse(r.totals_json).netCashMinor;
 const evidence=await duplicateEvidence(db,auth.tenant_id,r.employee_id,r.report_date);
 const warnings=reportWarnings(JSON.parse(r.payload_json),evidence.references,evidence.transactions);
 if(b.decision==='approve'&&(expected!==r.expected_minor||rec.openingMinor!==r.opening_minor||Number(rec.openingProvisional)!==r.opening_provisional||JSON.stringify(warnings)!==r.warnings_json))return {status:409,error:'cash_reconciliation_changed_return_for_correction'};
 if(b.decision==='approve'&&(r.counted_minor!==expected||warnings.length||rec.openingProvisional)&&b.note.trim().length<5)return {status:400,error:'cash_exception_explanation_required'};
 const status=b.decision==='approve'?'approved':'returned',eventId=id();
 const change=db.prepare("UPDATE employee_daily_cash_reports SET status=?,revision=revision+1,review_note=?,last_event_id=?,updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? AND id=? AND revision=? AND status='submitted' AND COALESCE((SELECT version FROM employee_daily_cash_state WHERE tenant_id=?),0)=?").bind(status,b.note.trim(),eventId,auth.tenant_id,recordId,b.expectedRevision,auth.tenant_id,rec.sourceVersion);
 const snapshot=historySnapshot({...r,status,review_note:b.note.trim()});
 const audit=db.prepare("INSERT INTO employee_daily_cash_history(id,report_id,tenant_id,employee_id,revision,action,actor_kind,actor_id,snapshot_json) SELECT ?,id,tenant_id,employee_id,revision,?,'owner',?,? FROM employee_daily_cash_reports WHERE tenant_id=? AND id=? AND last_event_id=?")
  .bind(eventId,b.decision,auth.user_id,snapshot,auth.tenant_id,recordId,eventId);
 const result=await db.batch([change,audit]);
 if(!(Number(result[0]?.meta?.changes)>0))return {status:409,error:'daily_report_changed_reload_required'};
 if(Number(result[1]?.meta?.changes)!==1)throw Error('daily_report_audit_failed');
 return {status:200,body:{ok:true,id:recordId,revision:b.expectedRevision+1,status,postedToFinance:false}};
}
async function recordReimbursement({env,auth,b,recordId,id}){
 if(b?.paid!==true||!KEY.test(b.requestKey||'')||typeof b.expenseId!=='string'||!REPORT_METHODS.includes(b.method)||!writableDate(reportDate(b.paidOn))||typeof b.reference!=='string'||b.reference.trim().length<3||b.reference.trim().length>160)return {status:400,error:'invalid_reimbursement_record'};
 const r=await first(env.DB,"SELECT employee_id,payload_json,status,report_date FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?",auth.tenant_id,recordId);
 if(!r||r.status!=='approved')return {status:409,error:'approved_report_required'};
 if(b.paidOn<r.report_date)return {status:400,error:'invalid_reimbursement_date'};
 const expense=JSON.parse(r.payload_json).entries.find(e=>e.id===b.expenseId&&e.kind==='expense'&&e.paidBy==='personal');
 if(!expense||expense.amountMinor!==b.amountMinor)return {status:400,error:'invalid_reimbursement_expense'};
 const out=await env.DB.prepare("INSERT OR IGNORE INTO employee_daily_reimbursements(id,tenant_id,employee_id,report_id,expense_id,amount_minor,payment_method,payment_reference,paid_on,recorded_by,request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(id(),auth.tenant_id,r.employee_id,recordId,b.expenseId,b.amountMinor,b.method,b.reference.trim(),b.paidOn,auth.user_id,b.requestKey).run();
 const saved=await first(env.DB,'SELECT * FROM employee_daily_reimbursements WHERE tenant_id=? AND (request_key=? OR (report_id=? AND expense_id=?)) ORDER BY created_at,id LIMIT 1',auth.tenant_id,b.requestKey,recordId,b.expenseId);
 if(!saved||saved.request_key!==b.requestKey||saved.report_id!==recordId||saved.expense_id!==b.expenseId||saved.amount_minor!==b.amountMinor||saved.payment_method!==b.method||saved.payment_reference!==b.reference.trim()||saved.paid_on!==b.paidOn)return {status:409,error:'reimbursement_already_recorded_or_key_conflict'};
 return {status:Number(out.meta?.changes)===1?201:200,body:{ok:true,id:saved.id,replayed:Number(out.meta?.changes)!==1,postedToFinance:false,fundsTransferred:false}};
}
async function reimbursements(db,tenant,reportId){return reportId?rows(db,'SELECT id,expense_id,amount_minor,payment_method,payment_reference,paid_on,created_at FROM employee_daily_reimbursements WHERE tenant_id=? AND report_id=? ORDER BY created_at,id',tenant,reportId):[];}
export async function handleEmployeeDailyCash({request,url,env,staff,auth,json,readJson,id,isCsrfValid}){
 const staffBase='/public/employee/cash/daily',ownerBase='/api/employee-self-service/cash/daily';
 const staffRoute=url.pathname===staffBase||url.pathname.startsWith(staffBase+'/'),ownerRoute=url.pathname===ownerBase||url.pathname.startsWith(ownerBase+'/');
 if(!staffRoute&&!ownerRoute)return null;
 if(!employeeDailyReportingEnabled(env))return reply(json,{error:'not_found'},404);
 if(staffRoute&&(!staff?.tenant_id||!staff.employee_id||(!staff.account_id&&!staff.reporting_link?.direct)))return reply(json,{error:'unauthenticated'},401);
 if(ownerRoute&&(!auth||auth.role!=='owner'||!auth.tenant_id||!auth.user_id))return reply(json,{error:'owner_access_required'},403);
 if(request.method==='POST'&&(staffRoute?!isCsrfValid?.(request,staff):!csrf(request,auth)))return reply(json,{error:'csrf_failed'},403);
 const db=env.DB,tenant=staffRoute?staff.tenant_id:auth.tenant_id;
 try{
  if(request.method==='GET'&&url.pathname===staffBase){
   if(!await linkCashCurrent(db,staff))return reply(json,{error:'report_cash_verification_required'},403);
   const date=reportDate(url.searchParams.get('date')||reportingToday());if(!date||staff.reporting_link?.direct&&date!==reportingToday())return reply(json,{error:'invalid_report_date'},400);
   const r=await first(db,'SELECT * FROM employee_daily_cash_reports WHERE tenant_id=? AND employee_id=? AND report_date=?',tenant,staff.employee_id,date);
   if(staff.reporting_link&&r&&r.location_id!==staff.reporting_link.location_id)return reply(json,{error:'assigned_branch_required'},403);
   const history=r?await rows(db,'SELECT revision,action,actor_kind,snapshot_json,created_at FROM employee_daily_cash_history WHERE tenant_id=? AND employee_id=? AND report_id=? ORDER BY revision DESC LIMIT 100',tenant,staff.employee_id,r.id):[];
   const assigned=await locations(db,tenant,staff.employee_id),result={report:decode(r),history:staff.reporting_link?history.filter(h=>JSON.parse(h.snapshot_json).payload?.locationId===staff.reporting_link.location_id):history,reimbursements:await reimbursements(db,tenant,r?.id),reconciliation:await dailyReconciliation(db,tenant,staff.employee_id,date),assignedLocations:staff.reporting_link?assigned.filter(l=>l.id===staff.reporting_link.location_id):assigned,reportDate:date,today:reportingToday()};
   if(!await linkCashCurrent(db,staff))return reply(json,{error:'report_cash_verification_required'},403);
   if(staff.reporting_link?.direct){result.history=[];result.reimbursements=[];}
   return reply(json,result);
  }
  if(request.method==='GET'&&url.pathname===ownerBase){
   const date=reportDate(url.searchParams.get('date')||reportingToday()),after=url.searchParams.get('after')||'';
   if(!date||(after&&!UUID.test(after)))return reply(json,{error:'invalid_report_filter'},400);
   if(url.searchParams.get('summary')==='latest'){
    const report=await first(db,'SELECT counted_minor,status FROM employee_daily_cash_reports WHERE tenant_id=? AND report_date=? ORDER BY updated_at DESC,id DESC LIMIT 1',tenant,date);
    return reply(json,{date,report:report?{countedMinor:report.counted_minor,status:report.status}:null});
   }
   const roster=await rows(db,"SELECT r.*,e.id employee_id,e.full_name employee_name,l.name location_name,(SELECT GROUP_CONCAT(x.name,char(10)) FROM employee_reporting_access a JOIN operating_locations x ON x.id=a.location_id AND x.tenant_id=a.tenant_id WHERE a.tenant_id=e.tenant_id AND a.employee_id=e.id AND a.status='active' AND a.expires_at>CURRENT_TIMESTAMP AND x.active=1) assigned_branches FROM employees e LEFT JOIN employee_daily_cash_reports r ON r.tenant_id=e.tenant_id AND r.employee_id=e.id AND r.report_date=? LEFT JOIN operating_locations l ON l.id=r.location_id AND l.tenant_id=r.tenant_id WHERE e.tenant_id=? AND e.id>? AND (lower(trim(e.status))='active' OR r.id IS NOT NULL) ORDER BY e.id LIMIT 26",date,tenant,after);
   const page=roster.slice(0,25);return reply(json,{date,items:page.map(r=>({...(r.id?decode(r):{employee_id:r.employee_id,employee_name:r.employee_name,status:'missing',report_date:date}),assignedBranches:r.assigned_branches?.split('\n')||[]})),next:roster.length>25?page.at(-1).employee_id:null,postedToFinance:false});
  }
  if(request.method==='GET'&&url.pathname===ownerBase+'/export'){
   const from=reportDate(url.searchParams.get('from')),to=reportDate(url.searchParams.get('to')),after=url.searchParams.get('after')||'';
   if(!from||!to||from>to||to>offset(from,31)||(after&&!UUID.test(after)))return reply(json,{error:'invalid_export_range'},400);
   const reports=await rows(db,'SELECT r.*,(SELECT COALESCE(SUM(amount_minor),0) FROM employee_daily_reimbursements p WHERE p.tenant_id=r.tenant_id AND p.report_id=r.id) reimbursed_minor,e.full_name employee_name,l.name location_name FROM employee_daily_cash_reports r JOIN employees e ON e.id=r.employee_id AND e.tenant_id=r.tenant_id LEFT JOIN operating_locations l ON l.id=r.location_id AND l.tenant_id=r.tenant_id WHERE r.tenant_id=? AND r.report_date BETWEEN ? AND ? AND r.id>? ORDER BY r.id LIMIT 201',tenant,from,to,after);
   const page=reports.slice(0,200);return reply(json,{items:page.map(decode),next:reports.length>200?page.at(-1).id:null});
  }
  const detail=url.pathname.match(/^\/api\/employee-self-service\/cash\/daily\/([a-f0-9-]{36})$/i);
  if(request.method==='GET'&&detail){
   const r=await first(db,'SELECT * FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?',tenant,detail[1]);if(!r)return reply(json,{error:'daily_report_not_found'},404);
   return reply(json,{report:decode(r),reimbursements:await reimbursements(db,tenant,r.id),history:await rows(db,'SELECT revision,action,actor_kind,snapshot_json,created_at FROM employee_daily_cash_history WHERE tenant_id=? AND report_id=? ORDER BY revision DESC LIMIT 100',tenant,r.id),reconciliation:await dailyReconciliation(db,tenant,r.employee_id,r.report_date)});
  }
  if(request.method==='POST'){
   let b;try{b=await readJson(request,{maxBytes:65536})}catch{return reply(json,{error:'invalid_daily_report'},400);}
   if(staffRoute&&url.pathname===staffBase){const r=await saveReport({env,staff,b,id});return reply(json,r.body||{error:r.error},r.status);}
   const reimbursement=url.pathname.match(/^\/api\/employee-self-service\/cash\/daily\/([a-f0-9-]{36})\/reimbursements$/i);
   if(ownerRoute&&reimbursement){const r=await recordReimbursement({env,auth,b,recordId:reimbursement[1],id});return reply(json,r.body||{error:r.error},r.status);}
   const match=url.pathname.match(/^\/api\/employee-self-service\/cash\/daily\/([a-f0-9-]{36})\/review$/i);
   if(ownerRoute&&match){const r=await reviewReport({env,auth,b,recordId:match[1],id});return reply(json,r.body||{error:r.error},r.status);}
  }
  return reply(json,{error:'not_found'},404);
 }catch{return reply(json,{error:'daily_report_storage_unavailable'},503);}
}
