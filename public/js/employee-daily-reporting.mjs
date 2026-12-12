import {dailyReportTotals,reportCsv,reportingToday,reportStatusLabel,EXPENSE_CATEGORIES} from './employee-daily-report-model.mjs';
const mounts=new WeakMap();
const money=n=>(Number(n||0)<0?'-':'')+'P'+(Math.abs(Number(n||0))/100).toLocaleString('en-BW',{minimumFractionDigits:2,maximumFractionDigits:2});
const minor=value=>{const m=/^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(String(value||'').trim());return m?Number(m[1])*100+Number((m[2]||'').padEnd(2,'0')):NaN;};
const key=()=>crypto.randomUUID();
const labels={receipt:'Funds received',expense:'Expense',handover:'Cash handover'};
const warningLabels={possible_duplicate_transaction:'Possible duplicate transaction — verify amount and source',missing_receipt:'Missing expense receipt reference',missing_payment_reference:'Missing payment reference',duplicate_reference:'Possible duplicate reference'};
export async function mountEmployeeDailyReporting(host,{api,mode='employee'}={}){
 if(!host||typeof api!=='function')return false;
 const base=mode==='owner'?'/api/employee-self-service/cash/daily':'/public/employee/cash/daily';
 let initial;try{initial=await api(base)}catch{return false;}
 mounts.get(host)?.();
 const doc=host.ownerDocument;
 const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
 const css='/assets/employee-daily-reporting.css';if(!doc.querySelector('link[href="'+css+'"]')){const link=el('link');link.rel='stylesheet';link.href=css;doc.head.append(link);}
 const root=el('section',undefined,'employee-daily-reporting'),message=el('p','', 'edr-status');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 root.append(el('h3',mode==='owner'?'Employee reports — Owner review':'Daily work and money report'),el('p','Funds received are reported for reconciliation. Check the customer or invoice payment in Money before recording a new payment.'),message);
 host.replaceChildren(root);host.hidden=false;
 let disposed=false,busy=false,dirty=false,sequence=0;
 const alive=()=>!disposed&&host.contains(root);
 const leave=e=>{if(alive()&&dirty){e.preventDefault();e.returnValue='';}};
 const dispose=()=>{disposed=true;sequence++;window.removeEventListener('beforeunload',leave);};mounts.set(host,dispose);window.addEventListener('beforeunload',leave);
 const field=(name,n)=>{const l=el('label');l.append(el('span',name),n);n.setAttribute('aria-label',name);return l;};
 const input=(type='text',value='')=>{const n=el('input');n.type=type;n.value=value;return n;};
 const select=options=>{const s=el('select');for(const [value,label] of options){const o=el('option',label);o.value=value;s.append(o);}return s;};
 const button=(text,fn,primary=false)=>{const b=el('button',text,primary?'edr-primary':undefined);b.type='button';if(fn)b.addEventListener('click',fn);return b;};
 const summary=(parent,values)=>{parent.replaceChildren();for(const [label,value] of values){const line=el('div');line.append(el('dt',label),el('dd',value));parent.append(line);}};
 const notice=error=>({invalid_report_transaction:'Check each transaction: enter a description and a positive amount up to P100,000.',invalid_daily_report:'Enter a valid report date, closing cash count and transaction details.',invalid_daily_report_revision_or_date:'Choose a report date within the last 31 days. Reload if the report revision has changed.',invalid_export_range:'Choose an export period of up to 31 days.',invalid_reimbursement_record:'Confirm the reimbursement was paid and enter its payment date, method and reference.',request_key_conflict:'This submission reference was already used with different figures. Reload the saved report before correcting it.',daily_report_changed_reload_required:'The report changed. Your entries remain here. Reload and review the latest revision before submitting a correction.',approved_cash_period_locked:'This cash period has been approved and is locked.',cash_exception_explanation_required:'Enter an explanation for the cash variance or reporting exceptions.',cash_reconciliation_changed_return_for_correction:'The reconciliation changed. Return the report for correction before approving it.',assigned_branch_required:'Select your assigned branch.'})[error?.code||error?.message]||'The action was not confirmed. Your entries have been retained. Check your connection and retry.';
 function history(parent,items){
  if(!items?.length)return;
  const detail=el('details',undefined,'edr-history');detail.append(el('summary','Report history'));const list=el('ol');
  for(const item of items){const li=el('li'),snapshot=JSON.parse(item.snapshot_json);li.append(el('strong','Revision '+item.revision+' · '+({submit:'Submitted',correct:'Corrected',approve:'Approved',return:'Returned for correction'})[item.action]),el('p',item.created_at+' · '+(item.actor_kind==='owner'?'Owner':'Employee')));
   li.append(el('p','Cash on hand: '+money(snapshot.countedMinor)+' · Expected closing balance: '+money(snapshot.expectedMinor)));
   if(snapshot.reviewNote)li.append(el('p',snapshot.reviewNote,'edr-note'));const transactionList=el('ul');
   for(const r of snapshot.payload?.entries||[])transactionList.append(el('li',labels[r.kind]+' · '+r.purpose+' · '+money(r.amountMinor)+' · '+r.method+(r.reference?' · '+r.reference:'')));li.append(transactionList);list.append(li);
  }detail.append(list);parent.append(detail);
 }
 function reportDetail(parent,r,details){
  parent.replaceChildren();parent.append(el('p',r.payload.workSummary||'No work summary supplied.','edr-note'));
  const amounts=el('dl',undefined,'edr-summary');summary(amounts,[['Opening balance',money(r.opening_minor)],['Cash advances',money(r.totals.cashAdvancesMinor)],['Previously reported expenses',money(r.totals.previouslyReportedExpensesMinor)],['Funds received',money(r.totals.fundsReceivedMinor)],['Expenses',money(r.totals.expensesMinor)],['Expected closing balance',money(r.expected_minor)],['Cash on hand',money(r.counted_minor)],['Cash variance',money(r.varianceMinor)],['Personal expenses submitted',money(r.totals.personalExpensesMinor)]]);parent.append(amounts);
  if(r.opening_provisional)parent.append(el('p','Opening balance requires reconciliation with the last approved cash count.','edr-notice'));
  if(r.warnings.length)parent.append(el('p',r.warnings.map(w=>warningLabels[w]||w).join(' · '),'edr-notice'));
  const list=el('ul');for(const line of r.payload.entries)list.append(el('li',labels[line.kind]+' · '+line.purpose+' · '+money(line.amountMinor)+' · '+line.method+(line.paidBy==='personal'?' · Paid by employee':'')+(line.reference?' · Reference '+line.reference:'')+(line.jobReference?' · Customer/job '+line.jobReference:'')));parent.append(list);
  if(r.review_note)parent.append(el('p','Owner review: '+r.review_note,'edr-note'));history(parent,details.history);
  for(const paid of details.reimbursements||[])parent.append(el('p','Reimbursement recorded: '+money(paid.amount_minor)+' · '+paid.paid_on+' · '+paid.payment_reference));
 }
 if(mode==='employee'){
  let data=initial,lines=[],revision=0,requestKey=null,loading=false,refreshRequired=false;
  const form=el('form'),date=input('date',initial.reportDate),branch=select([]),work=el('textarea'),note=el('textarea'),counted=input('text');
  work.rows=3;work.maxLength=2000;note.rows=2;note.maxLength=500;counted.inputMode='decimal';counted.required=true;counted.placeholder='0.00';date.required=true;date.max=initial.today;
  const fields=el('div',undefined,'edr-fields');fields.append(field('Report date',date),field('Branch',branch));
  const amounts=el('dl',undefined,'edr-summary'),lineHost=el('div',undefined,'edr-lines'),add=el('div',undefined,'edr-buttons'),savedInfo=el('p','', 'edr-notice'),historyHost=el('div');
  for(const kind of ['receipt','expense','handover'])add.append(button(kind==='receipt'?'Add funds received':kind==='expense'?'Add expense':'Record cash handover',()=>{if(busy||loading)return;lines.push(newLine(kind));dirty=true;requestKey=null;renderLines();updateTotals();}));
  const submit=el('button','Submit report','edr-primary');submit.type='submit';
  form.append(fields,field('Work completed',work),lineHost,add,field('Cash on hand — closing physical count (BWP)',counted),field('Cash variance or handover note',note),amounts,savedInfo,submit);root.append(form,historyHost);
  function newLine(kind){return {id:key(),kind,amountMinor:0,purpose:'',reference:'',jobReference:'',method:'cash',paidBy:'company',category:kind==='expense'?'other':kind};}
  function updateTotals(){const reimbursed=(data.reimbursements||[]).reduce((n,r)=>n+r.amount_minor,0);const t=dailyReportTotals({entries:lines}),rec=data.reconciliation,expected=rec.openingMinor+rec.advancesMinor-rec.legacyExpensesMinor+t.netCashMinor,count=minor(counted.value);
   summary(amounts,[['Opening balance',money(rec.openingMinor)],['Cash advances',money(rec.advancesMinor)],['Funds received',money(t.fundsReceivedMinor)],['Cash receipts',money(t.cashReceivedMinor)],['Bank/mobile receipts',money(t.bankReceivedMinor+t.mobileReceivedMinor)],['Expenses',money(t.expensesMinor+rec.legacyExpensesMinor)],['Personal expenses submitted',money(t.personalExpensesMinor)],['Reimbursements recorded',money(reimbursed)],['Reimbursement claims outstanding',money(Math.max(0,t.personalExpensesMinor-reimbursed))],['Cash handovers',money(t.handoversMinor)],['Expected closing balance',money(expected)],['Cash variance',Number.isFinite(count)?money(count-expected):'Enter closing cash count']]);
  }
  function renderLines(){lineHost.replaceChildren();for(const [i,row] of lines.entries()){
   const line=el('section',undefined,'edr-line');line.append(el('h4',labels[row.kind]+' '+(i+1)));
   const purpose=input('text',row.purpose),amount=input('text',row.amountMinor?(row.amountMinor/100).toFixed(2):''),reference=input('text',row.reference),job=input('text',row.jobReference);
   purpose.required=true;purpose.minLength=3;purpose.maxLength=500;amount.required=true;amount.inputMode='decimal';amount.placeholder='0.00';reference.maxLength=160;job.maxLength=120;
   line.append(field(row.kind==='receipt'?'Customer / source':'Description',purpose),field('Amount (BWP)',amount));
   purpose.addEventListener('input',()=>row.purpose=purpose.value);amount.addEventListener('input',()=>{row.amountMinor=minor(amount.value);updateTotals();});reference.addEventListener('input',()=>row.reference=reference.value);job.addEventListener('input',()=>row.jobReference=job.value);
   if(row.kind!=='handover'){const method=select([['cash','Cash'],['bank','Bank transfer'],['mobile','Mobile money']]);method.value=row.method;method.addEventListener('change',()=>{row.method=method.value;updateTotals();});line.append(field('Payment method',method));}
   if(row.kind==='expense'){const category=select(EXPENSE_CATEGORIES.map(x=>[x,x[0].toUpperCase()+x.slice(1)])),paidBy=select([['company','Company'],['personal','Employee — reimbursement claim']]);category.value=row.category;paidBy.value=row.paidBy;category.addEventListener('change',()=>row.category=category.value);paidBy.addEventListener('change',()=>{row.paidBy=paidBy.value;updateTotals();});line.append(field('Expense category',category),field('Paid by',paidBy));}
   line.append(field(row.kind==='expense'?'Receipt reference':'Payment / handover reference',reference),field('Customer / invoice / job reference',job),button('Remove transaction',()=>{if(busy||loading)return;lines=lines.filter(x=>x.id!==row.id);dirty=true;requestKey=null;renderLines();updateTotals();}));lineHost.append(line);
  }}
  function apply(next){data=next;revision=next.report?.revision||0;lines=structuredClone(next.report?.payload.entries||[]);work.value=next.report?.payload.workSummary||'';note.value=next.report?.payload.note||'';counted.value=next.report?(next.report.counted_minor/100).toFixed(2):'';
   branch.replaceChildren();for(const item of next.assignedLocations){const option=el('option',item.name);option.value=item.id;branch.append(option);}branch.value=next.report?.location_id||next.assignedLocations[0]?.id||'';branch.required=next.assignedLocations.length>0;branch.parentElement.hidden=!next.assignedLocations.length;
   dirty=false;requestKey=null;refreshRequired=false;renderLines();updateTotals();historyHost.replaceChildren();history(historyHost,next.history);
   savedInfo.textContent=next.report?reportStatusLabel(next.report.status)+' · Report '+next.report.id+' · Revision '+revision+(next.report.review_note?' · Owner review: '+next.report.review_note:''):'No report submitted for this date.';
   if(next.reconciliation.openingProvisional)savedInfo.append(el('p','Opening balance is provisional until reconciled by the owner.'));
   const locked=next.report?.status==='approved';for(const n of form.querySelectorAll('input,select,textarea,button'))n.disabled=locked;date.disabled=false;
   submit.textContent=revision?'Submit correction':'Submit report';if(locked)submit.textContent='Report approved';
  }
  form.addEventListener('input',e=>{if(loading||e.target===date)return;dirty=true;requestKey=null;});form.addEventListener('change',e=>{if(e.target!==date){dirty=true;requestKey=null;}});counted.addEventListener('input',updateTotals);
  date.addEventListener('change',async()=>{
   if(busy){date.value=data.reportDate;return;}
   if(dirty&&!window.confirm('Discard the unsaved changes and open another report date?')){date.value=data.reportDate;return;}
   const seq=++sequence;loading=true;
   for(const n of form.querySelectorAll('input,select,textarea,button'))n.disabled=true;
   try{const next=await api(base+'?date='+encodeURIComponent(date.value));if(alive()&&seq===sequence){message.textContent='';apply(next);}}
   catch(e){if(alive()&&seq===sequence){date.value=data.reportDate;message.textContent=notice(e);}}
   finally{if(alive()&&seq===sequence){loading=false;for(const n of form.querySelectorAll('input,select,textarea,button'))n.disabled=refreshRequired||data.report?.status==='approved';date.disabled=false;}}
  });
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(busy||loading||refreshRequired||data.report?.status==='approved')return;busy=true;submit.disabled=true;date.disabled=true;requestKey=requestKey||key();
   const payload={reportDate:date.value,locationId:branch.value||null,workSummary:work.value,note:note.value,countedMinor:minor(counted.value),entries:structuredClone(lines),expectedRevision:revision,requestKey};
   for(const n of form.querySelectorAll('input,select,textarea,button'))n.disabled=true;message.textContent='Submitting report…';
   try{const saved=await api(base,{method:'POST',csrf:true,body:payload});if(!alive())return;revision=saved.revision;dirty=false;requestKey=null;message.textContent='Report submitted. Reference '+saved.id+' · Revision '+saved.revision;
    try{const next=await api(base+'?date='+payload.reportDate);if(alive()){apply(next);message.textContent='Report submitted. Reference '+saved.id+' · Revision '+saved.revision;}}
    catch{refreshRequired=true;if(alive())message.textContent='Report submitted. Reference '+saved.id+'. History could not reload; reload before making a correction.';}
   }catch(error){if(alive())message.textContent=notice(error);}
   finally{busy=false;if(alive()){for(const n of form.querySelectorAll('input,select,textarea,button'))n.disabled=refreshRequired||data.report?.status==='approved';date.disabled=false;}}
  });
  apply(initial);
 }else{
  let data=initial,all=[...initial.items],currentDate=initial.date,loading=false;
  const filters=el('div',undefined,'edr-fields'),date=input('date',currentDate),query=input('search'),status=select([['all','All statuses'],['missing','Not submitted'],['submitted','Submitted'],['returned','Returned for correction'],['approved','Approved']]),branch=select([['','All branches']]),exceptions=input('checkbox');
  query.placeholder='Employee or branch';query.setAttribute('aria-label','Search employee reports');const check=field('Exceptions only',exceptions);check.className='edr-filter-check';
  filters.append(field('Report date',date),field('Search',query),field('Status',status),field('Branch',branch),check);const amounts=el('dl',undefined,'edr-summary'),queue=el('div',undefined,'edr-queue'),more=button('Load more employees',async()=>{if(loading||!data.next)return;await load(true);}),refresh=button('Refresh reports',()=>load(false));
  root.append(filters,refresh,amounts,queue,more);
  const advanceForm=el('form'),advanceEmployee=select(all.map(r=>[r.employee_id,r.employee_name])),advanceAmount=input('text'),advancePurpose=input('text'),advanceDate=input('date',currentDate),advanceSubmit=el('button','Record cash advance');advanceSubmit.type='submit';advanceAmount.inputMode='decimal';advanceAmount.required=true;advancePurpose.required=true;advancePurpose.minLength=3;advancePurpose.maxLength=500;
  const advanceFields=el('div',undefined,'edr-fields');advanceFields.append(field('Employee',advanceEmployee),field('Cash advance (BWP)',advanceAmount),field('Purpose / handover reference',advancePurpose),field('Date issued',advanceDate));advanceForm.append(el('h4','Cash advances'),el('p','Record company cash issued to an employee. Customer receipts are reported separately.'),advanceFields,advanceSubmit);root.append(advanceForm);let advanceKey=null;
  advanceForm.addEventListener('input',()=>advanceKey=null);
  advanceForm.addEventListener('submit',async event=>{event.preventDefault();if(advanceSubmit.disabled)return;const amountMinor=minor(advanceAmount.value);if(!Number.isSafeInteger(amountMinor)||amountMinor<=0||amountMinor>10000000){message.textContent='Enter a positive cash advance up to P100,000.';return;}advanceKey=advanceKey||key();for(const n of advanceForm.querySelectorAll('input,select,button'))n.disabled=true;
   try{await api('/api/employee-self-service/cash/advances',{method:'POST',body:{employeeId:advanceEmployee.value,amountMinor,purpose:advancePurpose.value,occurredOn:advanceDate.value,requestKey:advanceKey}});if(!alive())return;advanceKey=null;advanceAmount.value='';advancePurpose.value='';message.textContent='Cash advance recorded.';await load(false);}
   catch(e){if(alive())message.textContent=notice(e);}finally{if(alive())for(const n of advanceForm.querySelectorAll('input,select,button'))n.disabled=false;}
  });

  const exportFields=el('div',undefined,'edr-fields'),from=input('date',currentDate),to=input('date',currentDate),download=button('Export reports (CSV)',async()=>{
   download.disabled=true;try{let after='',records=[];do{const page=await api(base+'/export?from='+from.value+'&to='+to.value+(after?'&after='+after:''));if(!alive())return;records.push(...page.items);after=page.next||'';}while(after);
    records.sort((a,b)=>a.report_date.localeCompare(b.report_date)||a.employee_name.localeCompare(b.employee_name));const url=URL.createObjectURL(new Blob([reportCsv(records)],{type:'text/csv;charset=utf-8'})),a=el('a');a.href=url;a.download='Employee_Reports_'+from.value+'_'+to.value+'.csv';doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);message.textContent=records.length+' reports exported.';
   }catch(e){if(alive())message.textContent=notice(e);}finally{if(alive())download.disabled=false;}
  });exportFields.append(field('Export from',from),field('Export to',to),download);root.append(exportFields);
  async function load(append=false){const seq=++sequence;loading=true;more.disabled=true;refresh.disabled=true;
   try{const next=await api(base+'?date='+date.value+(append&&data.next?'&after='+data.next:''));if(!alive()||seq!==sequence)return;data=next;all=append?[...all,...next.items]:[...next.items];currentDate=next.date;render();message.textContent='Reports loaded.';}
   catch(e){if(alive())message.textContent=notice(e);}finally{if(alive()){loading=false;more.disabled=false;refresh.disabled=false;}}
  }
  root.addEventListener('thebe:focus-owner-attention-record',async event=>{
   const record=event.detail;
   if(record?.source!=='employee_daily_cash_reports'||!record.id||!record.reportDate)return;
   date.value=record.reportDate;query.value='';status.value='all';branch.value='';exceptions.checked=false;
   await load(false);
   if(!alive()||date.value!==record.reportDate)return;
   const target=[...queue.querySelectorAll('details.edr-report')].find(row=>row.dataset.reportId===record.id);
   if(target){target.open=true;target.querySelector('summary')?.focus();target.scrollIntoView({block:'nearest'});}
   else{date.focus();message.textContent='The selected report is outside the records shown. Load more employees to review it.';}
  });
  function render(){
   const names=[...new Set(all.flatMap(r=>r.location_name?[r.location_name]:(r.assignedBranches||[])).filter(Boolean))].sort(),selected=branch.value;branch.replaceChildren();for(const [value,label] of [['','All branches'],...names.map(n=>[n,n])]){const o=el('option',label);o.value=value;branch.append(o);}branch.value=names.includes(selected)?selected:'';
   const isException=r=>r.status==='missing'||r.status==='returned'||r.varianceMinor!==0||r.warnings?.length||r.opening_provisional;
   const visible=all.filter(r=>(status.value==='all'||r.status===status.value)&&(!branch.value||(r.location_name===branch.value||r.assignedBranches?.includes(branch.value)))&&(!query.value.trim()||(r.employee_name+' '+(r.location_name||r.assignedBranches?.join(' ')||'')).toLowerCase().includes(query.value.trim().toLowerCase()))&&(!exceptions.checked||isException(r)));
   visible.sort((a,b)=>Number(!!isException(b))-Number(!!isException(a))||a.employee_name.localeCompare(b.employee_name));
   const sum=key=>visible.reduce((n,r)=>n+(r.totals?.[key]||0),0);summary(amounts,[['Employees shown',String(visible.length)],['Not submitted',String(visible.filter(r=>r.status==='missing').length)],['Funds received — shown reports',money(sum('fundsReceivedMinor'))],['Expenses — shown reports',money(sum('expensesMinor'))],['Cash on hand — shown reports',money(visible.reduce((n,r)=>n+(r.counted_minor||0),0))]]);
   const selectedEmployee=advanceEmployee.value;advanceEmployee.replaceChildren();for(const r of all){const o=el('option',r.employee_name);o.value=r.employee_id;advanceEmployee.append(o);}if(all.some(r=>r.employee_id===selectedEmployee))advanceEmployee.value=selectedEmployee;more.hidden=!data.next;queue.replaceChildren();if(!visible.length)queue.append(el('p','No reports match these filters.'));
   for(const r of visible){
    const article=el('details',undefined,'edr-report');if(r.id)article.dataset.reportId=r.id;article.append(el('summary',r.employee_name+' · '+(r.location_name||r.assignedBranches?.join(', ')||'Branch not assigned')+' · '+reportStatusLabel(r.status)+(r.id?' · Cash on hand '+money(r.counted_minor):'')));const detail=el('div',undefined,'edr-detail');article.append(detail);queue.append(article);
    if(!r.id){detail.append(el('p','Daily report has not been submitted.'));continue;}
    let loaded=false;article.addEventListener('toggle',async()=>{if(!article.open||loaded)return;loaded=true;detail.textContent='Loading report…';
     try{const response=await api(base+'/'+r.id);if(!alive()||!article.isConnected)return;const current=response.report;reportDetail(detail,current,response);
      if(current.status==='approved')for(const expense of current.payload.entries.filter(e=>e.kind==='expense'&&e.paidBy==='personal'&&!(response.reimbursements||[]).some(p=>p.expense_id===e.id))){
       const form=el('form'),method=select([['cash','Cash'],['bank','Bank transfer'],['mobile','Mobile money']]),reference=input('text'),paidOn=input('date',reportingToday()),paid=input('checkbox'),save=el('button','Record reimbursement paid');save.type='submit';reference.required=true;reference.minLength=3;reference.maxLength=160;paid.required=true;
       form.append(el('h4','Reimbursement: '+expense.purpose+' · '+money(expense.amountMinor)),field('Payment method',method),field('Payment reference',reference),field('Date paid',paidOn),field('I have paid this reimbursement outside Thebe Desk',paid),save);let reimbursementKey=null;form.addEventListener('input',()=>reimbursementKey=null);
       form.addEventListener('submit',async event=>{event.preventDefault();if(save.disabled)return;reimbursementKey=reimbursementKey||key();for(const n of form.querySelectorAll('input,select,button'))n.disabled=true;
        try{await api(base+'/'+current.id+'/reimbursements',{method:'POST',body:{expenseId:expense.id,amountMinor:expense.amountMinor,method:method.value,reference:reference.value,paidOn:paidOn.value,paid:paid.checked,requestKey:reimbursementKey}});if(alive()){message.textContent='Reimbursement recorded. No payment was initiated.';form.replaceChildren(el('p','Reimbursement recorded: '+money(expense.amountMinor)));}}
        catch(e){if(alive()){message.textContent=notice(e);for(const n of form.querySelectorAll('input,select,button'))n.disabled=false;}}
       });detail.append(form);
      }
      if(current.status==='submitted'){
       const note=el('textarea');note.rows=2;note.maxLength=500;note.placeholder='Reason for correction or explanation of cash variance';note.setAttribute('aria-label','Owner review note');detail.append(field('Owner review note',note));const actions=el('div',undefined,'edr-buttons'),buttons=[];let reviewing=false;
       for(const [decision,label] of [['approve','Approve report'],['return','Return for correction']]){const b=button(label,async()=>{if(reviewing)return;reviewing=true;buttons.forEach(n=>n.disabled=true);let confirmed=false;
        try{await api(base+'/'+r.id+'/review',{method:'POST',body:{decision,expectedRevision:current.revision,note:note.value}});if(!alive())return;confirmed=true;message.textContent=decision==='approve'?'Report approved.':'Report returned for correction.';const savedText=message.textContent;await load(false);if(alive())message.textContent=savedText;}
        catch(e){if(alive())message.textContent=confirmed?'Owner review saved. Reload to see the updated report.':notice(e);}
        finally{if(alive()&&!confirmed){reviewing=false;buttons.forEach(n=>n.disabled=false);}}
       },decision==='approve');buttons.push(b);actions.append(b);}detail.append(actions);
      }
     }catch(e){if(alive()){loaded=false;detail.textContent=notice(e);}}
    });
   }
  }
  date.addEventListener('change',()=>load(false));for(const n of [query,status,branch,exceptions])n.addEventListener(n===query?'input':'change',render);render();
 }
 return true;
}
