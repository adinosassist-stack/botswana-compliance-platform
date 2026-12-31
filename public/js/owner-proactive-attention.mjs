const mounts=new WeakMap();
const BASE='/api/ai/operator/attention';
const topicNames={cash_variance:'Cash variance',missing_report:'Missing employee reports',overdue_invoice:'Overdue customer balances',low_stock:'Low stock',quote_followup:'Quotation follow-ups',closing_reminder:'Closing reminder',daily_briefing:'Daily business briefing',installation_weather:'Installation weather',job_readiness:'Job readiness',schedule_conflict:'Scheduling conflicts'};
const dayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const stateName={open:'Needs attention',snoozed:'Snoozed',dismissed:'Dismissed',resolved:'Resolved',done:'Completed by owner',expired:'Reminder period ended'};
export async function mountOwnerProactiveAttention(host,{request,askThebe,navigate,getScope=()=>''}={}){
 if(!host||typeof request!=='function')return false;
 // Missing/disabled server capability is expected in default-off releases.
 // Do not call the guarded API or turn its deliberate 404 into a global outage.
 if(host.ownerDocument?.querySelector?.('meta[name="thebe-owner-attention-enabled"]')?.content!=='true'){
  mounts.delete(host);host.replaceChildren();host.hidden=true;return false;
 }
 const scope=getScope();
 const existing=mounts.get(host);if(existing?.scope===scope){await existing.refresh();return true;}if(existing){host.replaceChildren();mounts.delete(host);}
 let data;try{data=await request(BASE);}catch(e){if(e?.status===404||e?.code==='not_found'){host.hidden=true;return false;}host.textContent='Thebe suggestions are unavailable. Refresh to retry.';return false;}
 if(getScope()!==scope)return false;
 const doc=host.ownerDocument,el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;};
 const root=el('section'),message=el('p'),items=el('div'),settings=el('details'),showAll=el('input'),refresh=el('button','Check business records');
 root.className='owner-proactive-attention';items.className='owner-attention-list';message.setAttribute('role','status');message.setAttribute('aria-live','polite');refresh.type='button';
 const alive=()=>host.contains(root)&&getScope()===scope;let busy=false,seq=0,limit=8,readbackRequired=false,invoiceOnly=false;
 const field=(name,n)=>{const label=el('label');label.append(el('span',name),n);n.setAttribute('aria-label',name);return label;};
 const input=(type,value)=>{const n=el('input');n.type=type;if(value!==undefined)n.value=value;return n;};
 const button=(label,fn)=>{const n=el('button',label);n.type='button';n.addEventListener('click',fn);return n;};
 const post=(path,body)=>request(path,{method:'POST',body:JSON.stringify(body)});
 const failure=e=>({attention_changed_reload_required:'This suggestion changed. Refresh its supporting records before trying again.',settings_changed_reload_required:'Your settings changed. Reload them before saving.',business_memory_changed:'Your settings changed. Reload them before saving.',condition_still_active:'The recorded issue is still active. Review the records, snooze it or dismiss the suggestion.',source_unavailable:'The supporting records could not be verified. The issue remains open.',invalid_attention_settings:'Check trading days, times and follow-up days. The reporting deadline must be at or after closing time.'})[e?.code||e?.message]||'The action was not confirmed. Refresh and retry.';
 const invoiceFilter=button('Show overdue invoices',()=>{
  if(!alive())return;
  invoiceOnly=!invoiceOnly;
  invoiceFilter.setAttribute('aria-pressed',String(invoiceOnly));
  render();
 });
 invoiceFilter.setAttribute('aria-pressed','false');
 root.append(el('h4','Naledi suggestions'),message,refresh,invoiceFilter);
 settings.append(el('summary','Suggestion settings'));
 const form=el('form'),enabled=input('checkbox'),schedule=input('checkbox'),closing=input('time'),deadline=input('time'),quietStart=input('time'),quietEnd=input('time'),quoteDays=input('number'),days=el('fieldset'),topics=el('fieldset'),save=el('button','Save suggestion settings');save.type='submit';quoteDays.min=1;quoteDays.max=90;
 days.append(el('legend','Trading days'));topics.append(el('legend','Topics'));
 const dayInputs=dayNames.map((name,i)=>{const n=input('checkbox');days.append(field(name,n));return n;});
 const topicInputs=Object.entries(topicNames).map(([key,label])=>{const n=input('checkbox');topics.append(field(label,n));return {key,n};});
 form.append(field('Enable proactive suggestions',enabled),field('Use these trading times for reminders',schedule),field('Closing time',closing),field('Employee reporting deadline',deadline),field('Quiet hours start',quietStart),field('Quiet hours end',quietEnd),field('Quotation follow-up after days',quoteDays),days,topics,el('p','Times use Africa/Gaborone. This release delivers suggestions inside Thebe; Android push and external messages are not enabled.'),save);settings.append(form);root.append(settings);
 const historyLabel=field('Show snoozed and past suggestions',showAll);showAll.type='checkbox';root.append(historyLabel,items);host.replaceChildren(root);host.hidden=false;
 function applySettings(){const p=data.settings;enabled.checked=p.enabled;schedule.checked=p.scheduleEnabled;closing.value=p.closingTime;deadline.value=p.reportDeadline;quietStart.value=p.quietStart;quietEnd.value=p.quietEnd;quoteDays.value=p.quoteFollowUpDays;dayInputs.forEach((n,i)=>n.checked=p.tradingDays.includes(i));topicInputs.forEach(({key,n})=>n.checked=p.topics.includes(key));}
 function render(){
  items.replaceChildren();if(readbackRequired){items.append(el('p','Refresh business records before taking another suggestion action.'));return;}if(!data.settings.enabled){items.append(el('p','Enable suggestions and choose which records Thebe should check.'));return;}
  const unknown=Object.entries(data.sourceAvailability||{}).filter(([,s])=>!s.available||!s.complete).map(([k])=>topicNames[k]||k);if(unknown.length)items.append(el('p','Information unavailable or incomplete: '+unknown.join(', ')+'. Existing issues have not been treated as resolved.'));
  const visible=data.items.filter(x=>(!invoiceOnly||x.kind==='overdue_invoice')&&!x.paused&&(showAll.checked||x.visible)&&
   (x.kind!=='daily_briefing'||showAll.checked||!data.quietHours));
  visible.sort((a,b)=>Number(b.kind==='daily_briefing')-Number(a.kind==='daily_briefing')||
   Number(!!b.facts?.forecast?.review)-Number(!!a.facts?.forecast?.review));if(!visible.length)items.append(el('p',unknown.length?'No current suggestions are available from the sources checked.':invoiceOnly?'No overdue invoice suggestions in the records checked.':'No issues require attention in the records checked.'));
  for(const item of visible.slice(0,limit)){
   const card=el('article');card.className='owner-attention-item';
   card.append(el('h5',item.title),el('p',item.detail));
   if(item.kind==='daily_briefing'){
    const counts=Object.entries(item.facts.counts);
    const priorities=el('ul');
    for(const [topic,count] of counts){
     const entry=el('li');
     entry.textContent=topicNames[topic]+' · '+count;
     priorities.append(entry);
    }
    if(counts.length)card.append(priorities);
    else card.append(el('p','No priorities were flagged in the available sources.'));
    if(item.facts.unavailable.length)card.append(el('p','Information unavailable or incomplete: '+item.facts.unavailable.map(t=>topicNames[t]).join(', ')+'.'));
    if(item.facts.forecastUnavailable)card.append(el('p',item.facts.forecastUnavailable+' installation forecast(s) unavailable.'));
    items.append(card);
    continue;
   }
   const provenance={forecast:'Forecast',unavailable:'Information unavailable',recorded_information:'Recorded business facts'};
   card.append(el('small',(provenance[item.authority]||'Recorded business facts')+' · '+(stateName[item.state]||item.state)+
    ' · Last checked '+(item.facts?.forecast?.checkedAt||item.observedAt)+(item.stale?' · Source currently unavailable':'')));
   const why=el('details');why.append(el('summary','Why am I seeing this?'));
   for(const e of item.evidence||[]){
    why.append(el('p',[e.source,e.number||e.jobReference||e.id,e.updatedAt||e.dueOn||e.scheduledDate||'',
     e.outstandingMinor!==undefined?'Outstanding BWP '+(e.outstandingMinor/100).toFixed(2):''].filter(Boolean).join(' · ')));
    if(['daily_employee_reports','quotation_commercial_documents','finance_invoices','employee_daily_cash_reports'].includes(e.source))
     why.append(button('Open '+(e.number||e.jobReference||'record'),()=>alive()&&navigate?.(item.actionRoute,e)));
   }
   card.append(why);
   const actions=el('div');actions.className='owner-proactive-actions';
   const record=item.evidence?.length===1&&['daily_employee_reports','employee_daily_cash_reports'].includes(item.evidence[0].source)?item.evidence[0]:null;
   actions.append(button(item.actionLabel,()=>{if(alive())navigate?.(item.actionRoute,record);}));
   if(item.authority==='recorded_information'&&typeof askThebe==='function')actions.append(button('Discuss with Thebe',()=>alive()&&askThebe('Help me review this recorded business issue. Suggest a next step without executing it: '+JSON.stringify({title:item.title,facts:item.facts,observedAt:item.observedAt,sourceRefs:item.evidence?.slice(0,3)}).slice(0,850))));
   if(item.drafts?.length){
    const drafts=el('details');drafts.append(el('summary','Customer communication drafts'));
    for(const draft of item.drafts){
     const preview=el('textarea');preview.rows=3;preview.maxLength=1500;
     preview.value=draft.approvedText||draft.text;
     const copy=button('Copy approved draft',async()=>{
      if(!alive()||busy||preview.value!==draft.approvedText)return;
      try{
       const latest=await request(BASE);
       const current=latest.items.find(row=>row.id===item.id)?.drafts.find(row=>row.recordId===draft.recordId);
       if(!alive())return;
       if(current?.approvedText!==preview.value){message.textContent='The supporting record changed. Refresh the draft.';return;}
       await doc.defaultView.navigator.clipboard.writeText(current.approvedText);
       message.textContent='Approved draft copied.';
      }catch(e){if(alive())message.textContent=failure(e);}
     });
     const approve=button(draft.approvedText?'Approve changes':'Approve draft',async()=>{
      if(busy||!alive())return;
      busy=true;approve.disabled=true;
      try{
       const approved=await post(BASE+'/'+item.id+'/approve-draft',{expectedRevision:item.revision,recordId:draft.recordId,text:preview.value});
       if(!alive())return;
       item.revision=approved.revision;draft.approvedText=approved.approvedText;preview.value=approved.approvedText;
       message.textContent='Draft approved for copying. You can send it from your own messaging app.';
       updateDraftButtons();
      }catch(e){if(alive())message.textContent=failure(e);}
      finally{busy=false;if(alive())updateDraftButtons();}
     });
     function updateDraftButtons(){
      copy.disabled=!draft.approvedText||preview.value!==draft.approvedText;
      approve.disabled=!preview.value.trim()||preview.value===draft.approvedText;
     }
     preview.addEventListener('input',updateDraftButtons);updateDraftButtons();
     const section=el('div');section.append(field('Draft for '+draft.label,preview),approve,copy);drafts.append(section);
    }
    card.append(drafts);
   }
   if(['open','snoozed'].includes(item.state)){
    const control=(label,action,body={})=>{const n=button(label,async()=>{if(busy||!alive())return;busy=true;for(const b of actions.querySelectorAll('button'))b.disabled=true;let confirmed=false;
     try{await post(BASE+'/'+item.id+'/'+action,{expectedRevision:item.revision,...body});if(!alive())return;confirmed=true;await load(false,'Suggestion updated.');}
     catch(e){if(alive())message.textContent=failure(e);}finally{busy=false;if(alive()&&!confirmed)for(const b of actions.querySelectorAll('button'))b.disabled=false;}
    });actions.append(n);};
    control('Snooze 1 hour','snooze',{until:new Date(Date.parse(data.observedAt)+3600000).toISOString()});control('Dismiss suggestion','dismiss');control(item.kind==='closing_reminder'?'Mark closing review complete':'Check resolution','resolve');
   }
   const timeline=el('details');timeline.append(el('summary','Suggestion history'));for(const h of item.history||[])timeline.append(el('p',h.type.replaceAll('_',' ')+' · '+h.at));card.append(actions,timeline);items.append(card);
  }
  if(visible.length>limit)items.append(button('Show more suggestions',()=>{limit+=8;render();}));
 }
 async function load(check=false,confirmedMessage=''){
  const version=++seq;
  if(confirmedMessage){readbackRequired=true;render();message.textContent=confirmedMessage;}
  try{
   const next=check?await post(BASE+'/refresh',{}):await request(BASE);
   if(!alive()||version!==seq)return false;
   data=next;readbackRequired=false;render();
   message.textContent=confirmedMessage||'Business records refreshed.';return true;
  }catch(e){if(alive()&&version===seq)message.textContent=confirmedMessage?confirmedMessage+' Readback unavailable. Refresh to reload the list.':failure(e);return false;}
 }
 refresh.addEventListener('click',async()=>{if(busy||!alive())return;busy=true;refresh.disabled=true;await load(true);if(alive()){refresh.disabled=false;busy=false;}});
 showAll.addEventListener('change',render);
 form.addEventListener('submit',async e=>{e.preventDefault();if(busy||!alive())return;busy=true;save.disabled=true;
  const next={enabled:enabled.checked,scheduleEnabled:schedule.checked,closingTime:closing.value,reportDeadline:deadline.value,quietStart:quietStart.value,quietEnd:quietEnd.value,quoteFollowUpDays:Number(quoteDays.value),tradingDays:dayInputs.flatMap((n,i)=>n.checked?[i]:[]),topics:topicInputs.filter(x=>x.n.checked).map(x=>x.key)};
  try{const saved=await post(BASE+'/settings',{expectedSettingsId:data.settingsId,settings:next});if(!alive())return;data.settings=saved.settings;data.settingsId=saved.settingsId;await load(true,'Suggestion preferences saved.');}
  catch(e){if(alive())message.textContent=failure(e);}finally{busy=false;if(alive())save.disabled=false;}
 });
 applySettings();render();mounts.set(host,{scope,refresh:()=>busy?Promise.resolve(false):load(false)});if(data.settings.enabled)await load(true);return true;
}
