// Shared reporting rules. All amounts are integer thebe; these reports never post payments.
export const REPORT_METHODS=['cash','bank','mobile'];
export const EXPENSE_CATEGORIES=['transport','materials','fuel','meals','accommodation','supplies','site','other'];
export const reportDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value?value:null;
export const reportingToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Gaborone',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const text=(value,max)=>typeof value==='string'&&value.trim().length<=max?value.trim():null;
const amount=(value,zero=false)=>Number.isSafeInteger(value)&&value<=(zero?100000000:10000000)&&value>=(zero?0:1);
export function normalizeDailyReport(raw){
 const date=reportDate(raw?.reportDate),workSummary=text(raw?.workSummary??'',2000),note=text(raw?.note??'',500);
 const locationId=raw?.locationId||null;
 if(!date||workSummary===null||note===null||!amount(raw?.countedMinor,true)||!Array.isArray(raw?.entries)||raw.entries.length>50||
  (locationId!==null&&!/^[a-f0-9-]{36}$/i.test(locationId)))throw Error('invalid_daily_report');
 const ids=new Set();
 const entries=raw.entries.map(row=>{
  const id=text(row?.id,80),kind=row?.kind,purpose=text(row?.purpose,500),reference=text(row?.reference??'',160),jobReference=text(row?.jobReference??'',120);
  const method=row?.method,paidBy=kind==='expense'?(row?.paidBy||'company'):'company',category=kind==='expense'?row?.category:kind;
  if(!id||!/^[A-Za-z0-9_-]{8,80}$/.test(id)||ids.has(id)||!['receipt','expense','handover'].includes(kind)||!amount(row?.amountMinor)||
   !purpose||purpose.length<3||reference===null||jobReference===null||!REPORT_METHODS.includes(method)||
   (kind==='handover'&&method!=='cash')||!['company','personal'].includes(paidBy)||(kind==='expense'&&!EXPENSE_CATEGORIES.includes(category)))throw Error('invalid_report_transaction');
  ids.add(id);return {id,kind,amountMinor:row.amountMinor,purpose,reference,jobReference,method,paidBy,category};
 });
 return {reportDate:date,locationId,workSummary,note,countedMinor:raw.countedMinor,entries};
}
export function dailyReportTotals(report){
 const totals={fundsReceivedMinor:0,cashReceivedMinor:0,bankReceivedMinor:0,mobileReceivedMinor:0,expensesMinor:0,cashExpensesMinor:0,personalExpensesMinor:0,handoversMinor:0};
 for(const row of report.entries){
  if(row.kind==='receipt'){totals.fundsReceivedMinor+=row.amountMinor;totals[row.method+'ReceivedMinor']+=row.amountMinor;}
  if(row.kind==='expense'){totals.expensesMinor+=row.amountMinor;if(row.paidBy==='personal')totals.personalExpensesMinor+=row.amountMinor;else if(row.method==='cash')totals.cashExpensesMinor+=row.amountMinor;}
  if(row.kind==='handover')totals.handoversMinor+=row.amountMinor;
 }
 totals.netCashMinor=totals.cashReceivedMinor-totals.cashExpensesMinor-totals.handoversMinor;
 return totals;
}
export const transactionSignature=row=>[row.kind,row.amountMinor,row.method,row.purpose.trim().toLowerCase(),row.jobReference.trim().toLowerCase()].join('|');
export function reportWarnings(report,duplicateReferences=[],duplicateTransactions=[]){
 const warnings=[];const seen=new Set(),transactions=new Set();
 for(const row of report.entries){
  const signature=transactionSignature(row);if(transactions.has(signature)||duplicateTransactions.includes(signature))warnings.push('possible_duplicate_transaction');transactions.add(signature);
  if(!row.reference&&row.kind==='expense')warnings.push('missing_receipt');
  if(!row.reference&&row.kind==='receipt')warnings.push('missing_payment_reference');
  const ref=row.reference.toUpperCase();
  if(ref&&(seen.has(ref)||duplicateReferences.includes(ref)))warnings.push('duplicate_reference');
  if(ref)seen.add(ref);
 }
 return [...new Set(warnings)];
}
export const reportStatusLabel=status=>({missing:'Not submitted',submitted:'Submitted',returned:'Returned for correction',approved:'Approved'})[status]||status;
export function reportCsv(rows){
 const cell=value=>{let s=String(value??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 const headers=['Report date','Employee','Branch','Status','Report number','Revision','Funds received (BWP)','Expenses (BWP)','Cash on hand (BWP)','Expected closing balance (BWP)','Cash variance (BWP)','Personal expenses (BWP)','Reimbursements recorded (BWP)','Reimbursement claims outstanding (BWP)'];
 const money=value=>(Number(value||0)/100).toFixed(2);
 return '\uFEFF'+[headers,...rows.map(r=>[r.report_date,r.employee_name,r.location_name,reportStatusLabel(r.status),r.id,r.revision,money(r.totals?.fundsReceivedMinor),money(r.totals?.expensesMinor),money(r.counted_minor),money(r.expected_minor),money(r.counted_minor-r.expected_minor),money(r.totals?.personalExpensesMinor),money(r.reimbursed_minor),money(Math.max(0,(r.totals?.personalExpensesMinor||0)-(r.reimbursed_minor||0)))])].map(row=>row.map(cell).join(',')).join('\r\n');
}
