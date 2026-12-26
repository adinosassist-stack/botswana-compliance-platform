/* Present the confirmed owner brief without additional requests or persistence. */
const NS="http://www.w3.org/2000/svg";
const SOURCE_IDS=["homeActionCount","homeHighPriorityCount","homeOpsCoverage","homeReceivablesDetail","homeMoneyOwed","ownerBriefStatus","ownerBriefFreshness"];
const clean=value=>String(value??"").replace(/\s+/g," ").trim();
function count(value){
  const s=clean(value);
  if(!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(s))return null;
  const n=Number(s.replaceAll(",",""));return Number.isSafeInteger(n)&&n>=0?n:null;
}
function ratio(part,total){
  if(part===null||total===null||part>total)return null;
  return {part,total,percent:total?part/total*100:null};
}
export function deriveOwnerRings(values){
  const status=clean(values.ownerBriefStatus);
  const unavailable=/unavailable/i.test(status);
  const stale=/stale/i.test(status);
  if(unavailable||!/\b(?:live|partial|stale)\b/i.test(status))return {status:"Unavailable",invoices:null,work:null,reporting:null};
  const receivables=values.receivables;
  const balances=ratio(count(receivables?.overdueMinor),count(receivables?.outstandingMinor));
  const overdueCount=count(receivables?.overdueInvoiceCount),invoiceCount=count(receivables?.outstandingInvoiceCount);
  const invoices=balances&&overdueCount!==null&&invoiceCount!==null&&overdueCount<=invoiceCount
    ? {...balances,overdueCount,invoiceCount} : null;
  const work=ratio(count(values.homeHighPriorityCount),count(values.homeActionCount));
  const coverage=clean(values.homeOpsCoverage).match(/^(\d{1,3})%$/);
  const reporting=coverage&&Number(coverage[1])<=100?Number(coverage[1]):null;
  return {status:stale?"Last confirmed":/partial/i.test(status)?"Partial":"Current",invoices,work,reporting};
}
function element(doc,tag,cls,txt){
  const el=doc.createElement(tag);if(cls)el.className=cls;if(txt!==undefined)el.textContent=txt;return el;
}
function arc(doc,cls,offset,amount){
  const el=doc.createElementNS(NS,"circle");
  for(const [k,v] of Object.entries({cx:60,cy:60,r:47,pathLength:100,class:cls,"stroke-dasharray":amount+" "+(100-amount),"stroke-dashoffset":-offset}))el.setAttribute(k,String(v));
  return el;
}
function ring(doc,{heading,center,caption,percent,primary,secondary,warning}){
  const card=element(doc,"article","owner-v3-ring-card");
  card.append(element(doc,"h3","owner-v3-ring-title",heading));
  const body=element(doc,"div","owner-v3-ring-body"),graphic=element(doc,"div","owner-v3-ring-graphic");
  graphic.setAttribute("role","img");graphic.setAttribute("aria-label",heading+": "+center+" "+caption+". "+primary+". "+secondary);
  const svg=doc.createElementNS(NS,"svg");svg.setAttribute("viewBox","0 0 120 120");svg.setAttribute("aria-hidden","true");
  const group=doc.createElementNS(NS,"g");group.setAttribute("transform","rotate(-90 60 60)");
  group.append(arc(doc,"owner-v3-ring-track",0,100));
  if(percent!==null&&Number.isFinite(percent)){
    group.append(arc(doc,"owner-v3-ring-primary"+(warning?" owner-v3-ring-warn":""),0,percent));
    group.append(arc(doc,"owner-v3-ring-secondary",percent,100-percent));
  }
  svg.append(group);graphic.append(svg);
  const label=element(doc,"div","owner-v3-ring-label");label.append(element(doc,"b","",center),element(doc,"span","",caption));graphic.append(label);
  const labels=element(doc,"div","owner-v3-ring-legend");
  for(const [cls,txt] of [[warning?"warn":"primary",primary],["secondary",secondary]]){
    const row=element(doc,"div","owner-v3-legend-row");row.append(element(doc,"i","owner-v3-legend-dot "+cls),element(doc,"span","",txt));labels.append(row);
  }
  body.append(graphic,labels);card.append(body);return card;
}
const formatMoney=minor=>"P"+(minor/100).toLocaleString("en-BW",{minimumFractionDigits:2,maximumFractionDigits:2});
const roundedPercent=percent=>percent>0&&percent<1?"<1%":percent>99&&percent<100?">99%":Math.round(percent)+"%";
const invoiceLabel=count=>count+" invoice"+(count===1?"":"s");
function invoiceCard(doc,invoice){
  return ring(doc,{
    heading:"Invoice balances",
    center:invoice?.total?roundedPercent(invoice.percent):invoice?"P0.00":"—",
    caption:invoice?.total?"balance overdue":invoice?"outstanding":"Unavailable",
    percent:invoice?.percent??null,
    primary:invoice?"Overdue · "+invoiceLabel(invoice.overdueCount)+" · "+formatMoney(invoice.part):"Balances unavailable",
    secondary:invoice?"Not yet due · "+invoiceLabel(invoice.invoiceCount-invoice.overdueCount)+" · "+formatMoney(invoice.total-invoice.part):"See Money",
    warning:true
  });
}
function collectionCard(doc,days){
  const card=element(doc,"article","owner-v3-ring-card");
  const valid=Array.isArray(days)&&days.length===4&&days.every(day=>/^\d{4}-\d{2}-\d{2}$/.test(day?.date)&&count(day.amountMinor)!==null);
  if(!valid){
    card.append(element(doc,"h3","owner-v3-ring-title","Collections"),element(doc,"p","muted small","Collections unavailable"));
    return card;
  }
  const total=days.reduce((amount,day)=>amount+day.amountMinor,0);
  card.classList.add("owner-today-collections");
  card.append(element(doc,"h3","owner-v3-ring-title","Collections"),element(doc,"p","owner-today-collected",formatMoney(total)+" collected over 4 days"));
  const body=element(doc,"div","owner-v3-ring-body");
  const graphic=element(doc,"div","owner-v3-ring-graphic");
  graphic.setAttribute("aria-hidden","true");
  const svg=doc.createElementNS(NS,"svg");
  svg.setAttribute("viewBox","0 0 120 120");
  const group=doc.createElementNS(NS,"g");
  group.setAttribute("transform","rotate(-90 60 60)");
  group.append(arc(doc,"owner-v3-ring-track",0,100));
  let offset=0;
  for(const [index,day] of days.entries()){
    const share=total?day.amountMinor/total*100:0;
    if(share>0)group.append(arc(doc,"owner-v3-collection-"+index,offset,share));
    offset+=share;
  }
  svg.append(group);graphic.append(svg);
  const label=element(doc,"div","owner-v3-ring-label");
  label.append(element(doc,"b","","4"),element(doc,"span","","days"));
  graphic.append(label);
  const list=element(doc,"ul","owner-v3-ring-legend");
  const date=new Intl.DateTimeFormat("en-BW",{timeZone:"UTC",weekday:"short",day:"numeric",month:"short"});
  for(const [index,day] of days.entries()){
    const row=element(doc,"li","owner-v3-legend-row");
    row.append(element(doc,"i","owner-v3-legend-dot owner-v3-collection-"+index),element(doc,"span","",date.format(new Date(day.date+"T00:00:00Z"))),element(doc,"b","",formatMoney(day.amountMinor)));
    list.append(row);
  }
  body.append(graphic,list);card.append(body);
  return card;
}
function readMetric(root,key){
  try{return JSON.parse(root.querySelector("#homeDecisionCenter")?.dataset[key]||"null")}catch{return null}
}
export function attachOwnerV3Rings(doc=globalThis.document,win=globalThis.window){
  if(!doc||!win)return null;
  let observer=null,root=null,node=null,queued=false,previous="",waiting=false;
  function clear(){previous="";if(node){node.replaceChildren();node.hidden=true}}
  function visible(el){return !!el&&!el.hidden&&el.getClientRects().length>0&&win.getComputedStyle(el).visibility!=="hidden"}
  function filterInbox(){
    const input=doc.getElementById("homeTodayQueueFilter");
    const query=clean(input?.value).toLowerCase();
    const picked=doc.getElementById("homeTodayQueuePeriod")?.value||"all";
    const inbox=doc.getElementById("unifiedNextActions");
    const today=inbox?.dataset?.businessDate;
    const cutoff=Date.parse(today+"T00:00:00Z")+7*86400000;
    for(const row of inbox?.querySelectorAll(".home-action-row")||[]){
      const due=row.dataset.due.slice(0,10);
      const group=due&&due<=today?"today":Date.parse(due)<=cutoff?"week":"later";
      row.hidden=!clean(row.textContent).toLowerCase().includes(query)||(picked!=="all"&&picked!==group);
    }
  }
  function snapshot(){
    const result={};
    for(const id of SOURCE_IDS){const el=doc.getElementById(id);const statusMarker=id==="ownerBriefStatus"||id==="ownerBriefFreshness";result[id]=el&&root.contains(el)&&(statusMarker||visible(el))?el.textContent:""}
    result.receivables=readMetric(root,"receivables");
    return result;
  }
  function render(){
    queued=false;
    if(!root||!root.classList.contains("active")||!visible(root)||waiting){clear();return}
    const money=root.querySelector("#ownerTodayMoney");
    if(!visible(money)){clear();return}
    const data=deriveOwnerRings(snapshot());
    const days=data.status==="Unavailable"?null:readMetric(root,"collections");
    const signature=JSON.stringify([data,days]);
    const workload=doc.getElementById("homeTodayWorkload");
    if(workload)workload.textContent=data.work?data.work.total+" open · "+data.work.part+" urgent":"Workload unavailable";
    if(!node||!node.isConnected){
      node=element(doc,"details","owner-v3-insights");
      node.open=true;
      node.id="ownerV3CircularInsights";
      node.setAttribute("aria-label","Money insights");
      money.after(node);
    }
    if(previous===signature&&!node.hidden)return;
    previous=signature;
    const header=element(doc,"summary","owner-v3-insights-head");
    header.append(element(doc,"b","","Insights"),element(doc,"span","",data.status));
    const cards=element(doc,"div","owner-v3-rings");
    cards.append(collectionCard(doc,days),invoiceCard(doc,data.invoices));
    node.replaceChildren(header,cards);node.hidden=false;
  }
  function schedule(){if(queued)return;queued=true;win.requestAnimationFrame(render)}
  function bind(){
    const candidate=doc.getElementById("dashboard");
    if(!candidate||!candidate.classList.contains("active")){clear();observer?.disconnect();return}
    root=candidate;observer?.disconnect();
    const fallback=root.querySelector(".home-thebe-agent");
    if(fallback&&!fallback.firstElementChild&&"safeHTML" in fallback){
      fallback.safeHTML=`<div><div class="section-eyebrow">Thebe Super Agent</div><h3>Ask the business, not the menus.</h3><p class="muted small">Thebe answers from the tenant-scoped workspace context available to it and keeps consequential actions behind the existing approval controls.</p></div>
        <div>
          <div class="home-thebe-agent-compose"><input id="homeThebeQuestion" type="text" maxlength="1000" autocomplete="off" placeholder="Ask: What needs management attention today?" aria-label="Question for Thebe"><button class="btn" type="button" data-bw-onclick="askThebeFromHome()">Ask Thebe</button></div>
          <div class="home-thebe-agent-quick" aria-label="Quick questions"><button class="btn soft" type="button" data-bw-onclick="askThebeFromHome('What needs management attention today?')">Today’s priorities</button><button class="btn soft" type="button" data-bw-onclick="askThebeFromHome('Explain our current cash position and collection risk.')">Cash & collections</button><button class="btn soft" type="button" data-bw-onclick="askThebeFromHome('Which reports or reviews need follow-up?')">Follow-up</button></div>
          <small class="home-thebe-agent-note">A submitted question uses the same governed Thebe AI workspace advisor; AI credits apply when the configured model runs.</small>
        </div>`;
    }
    filterInbox();
    if(typeof win.MutationObserver==="function"){
      observer=new win.MutationObserver(entries=>{
        // Newly rendered source fields, not the generated chart, unlock an
        // invalidated view after company selection changes.
        if(waiting&&entries.some(x=>{const marker=doc.getElementById("ownerBriefStatus");return marker&&root.contains(marker)&&marker.contains(x.target)&&/\b(?:live|partial)\b/i.test(marker.textContent)}))waiting=false;
        schedule();
      });
      for(const id of [...SOURCE_IDS,"homeNextDeadline"]){
        const el=doc.getElementById(id);if(el&&root.contains(el))observer.observe(el,{childList:true,characterData:true,subtree:true});
      }
    }
    schedule();
  }
  doc.addEventListener("input",event=>{if(event.target?.id==="homeTodayQueueFilter")filterInbox()});
  doc.addEventListener("thebe:today-queue-updated",filterInbox);
  doc.addEventListener("change",event=>{
    if(event.target?.id==="homeTodayQueuePeriod"){filterInbox();return}
    if(event.target?.id!=="companySelect")return;
    const period=doc.getElementById("homeTodayQueuePeriod");
    if(period)period.value="all";
    waiting=true;clear();
    const input=doc.getElementById("homeTodayQueueFilter");
    if(input)input.value="";
    for(const id of ["homeTodayWorkload","homeUpcomingDeadline"]){
      const el=doc.getElementById(id);if(el)el.textContent="";
    }
  },{capture:true});
  win.addEventListener("thebe:workspace-view-change",bind);
  bind();
  return {render,disconnect(){observer?.disconnect();clear()}};
}

let ownerBriefEpoch=0,ownerBriefCompany=null,ownerBriefRole=null,ownerBriefLastGoodAt=null;
export async function renderOwnerBrief({
  apiJson,getCompany,getRole,homeActionMeta,homeDueLabel,homeMoneyMinor,ownerBriefDateLabel,
  ownerBriefUpdatedLabel,setOwnerBriefNotice,setFirstAction,escapeHtml,safeId,browserGaboroneDate,recentlyRemovedEmployeeIds
}){
  const box=document.getElementById("unifiedNextActions"),changesBox=document.getElementById("homeChangesList");if(!box||!changesBox)return;
  const set=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value};
  const role=getRole(),company=getCompany();
  const epoch=++ownerBriefEpoch;
  const current=()=>epoch===ownerBriefEpoch&&company===getCompany()&&role===getRole();
  const center=document.getElementById("homeDecisionCenter");
  const upcoming=document.getElementById("homeUpcomingDeadline");
  const clearMetrics=()=>{delete center.dataset.receivables;delete center.dataset.collections;
    for(const id of ["homeReceived","homeOverdue","homeReportedCash"])set(id,"—");
    for(const id of ["homeReceivedDetail","homeOverdueDetail","homeReportedCashDetail"])set(id,"");
  };
  if(ownerBriefCompany!==company||ownerBriefRole!==role){
    ownerBriefCompany=company;ownerBriefRole=role;ownerBriefLastGoodAt=null;
    clearMetrics();set("ownerBriefStatus","Loading Thebe Brief");
    for(const id of ["homeMoneyOwed","homeCashPosition","homeActionCount","homeHighPriorityCount","homeReviewCount","homeChangesCount","homeNextDeadline","homeOpsCoverage","homeEmployeeCount","homeOpsCardValue","homeReviewCardValue","homeProofHealth","homeNextDeadlineCard","homeActionCountCard"])set(id,"—");
    for(const id of ["homeReceivablesDetail","homeCashDetail","homeEmployeeDetail","homeComplianceDetail","homeAttentionDetail","homeProofDetail","homeOpsDetail","homeReviewDetail","homeActionDueHint"])set(id,"");
    set("homeDecisionTitle","Checking today’s priorities");
    box.safeHTML="Checking priorities…";changesBox.safeHTML="Checking recent activity…";
    if(upcoming)upcoming.replaceChildren();
    setOwnerBriefNotice("");
  }
  const renderAction=x=>{const meta=homeActionMeta(x.source),due=homeDueLabel(x.dueAt),priority=Number(x.priority)===1?"High":Number(x.priority)===2?"Normal":"Low",proofMissing=Number(x.proofMissing||0),proofDirect=x.source==="regulatory"&&proofMissing>0;return `<div class="home-action-row" data-due="${escapeHtml(x.dueAt||"")}"><div class="home-action-copy"><b>${escapeHtml(x.title)}</b><div class="home-action-meta"><span>${escapeHtml(priority)} priority</span><span>${escapeHtml(x.status||"Open")}</span>${due?`<span>Due ${escapeHtml(due)}</span>`:""}${proofDirect?`<span class="home-proof-flag">${proofMissing} proof gap${proofMissing===1?"":"s"}</span>`:""}</div></div><div class="home-action-actions">${x.source==="regulatory"?`<button class="btn" type="button" data-bw-onclick="openActionProof('regulatory','${safeId(x.id)}')">${proofDirect?"Add proof":"Work action"}</button>`:""}<button class="btn ${Number(x.priority)===1&&!proofDirect?"":"soft"}" type="button" data-bw-onclick="showView('${meta.target}')">${escapeHtml(meta.label)}</button></div></div>`};
  try{
    const [dailyR,financeR,employeesR,collectionsR,cashR]=await Promise.allSettled([
      apiJson("/api/daily-brief"),
      apiJson("/api/finance/summary"),
      apiJson("/api/employees"),
      apiJson("/api/finance/collections/today?window=4"),
      role==="owner"?apiJson("/api/employee-self-service/cash/daily?summary=latest"):null
    ]);
    if(!current())return;
    if(dailyR.status!=="fulfilled")throw dailyR.reason||new Error("daily_brief_unavailable");
    const d=dailyR.value||{},status=d.status||{},actions=(d.priorityInbox||d.topActions||[]).slice(0,30),changes=(d.changes||[]).slice(0,6),reviews=d.reviews||{},ops=d.operations||{},e=d.evidenceHealth||{};
    const urgent=Number(status.urgent||0),reviewTotal=Number(reviews.total||status.waitingReview||0),openWork=Number(status.openWork||0);
    set("ownerBriefDate",ownerBriefDateLabel());set("ownerBriefFreshness",`${ownerBriefUpdatedLabel(d.generatedAt)} · ${Number(d.windowHours||24)}h operating window`);
    set("homeActionCount",openWork);set("homeHighPriorityCount",urgent);set("homeReviewCount",reviewTotal);set("homeChangesCount",Number(status.changes??changes.length));set("homeChangesBadge",`${Number(d.windowHours||24)}h`);
    set("homeNextDeadline",status.nextDeadline?homeDueLabel(status.nextDeadline):"None set");
    set("homeComplianceDetail",status.nextDeadline?"Next tracked deadline · open Calendar for the source record":"No future tracked deadline is currently returned; this is not a compliance all-clear.");
    const coverage=Number(ops.coverage??status.reportingCoverage),coverageText=Number.isFinite(coverage)?`${Math.round(coverage)}%`:"—";set("homeOpsCoverage",coverageText);set("homeOpsCardValue",coverageText);
    const missing=Number(ops.missing||0),attention=Number(ops.attention||0),incidents=Number(ops.incidents||0),locations=Number(ops.locationsReporting||0);set("homeOpsDetail",`${locations} location${locations===1?"":"s"} reported${missing?` · ${missing} expected report${missing===1?"":"s"} missing`:" · no expected report currently missing"}${attention?` · ${attention} manager-attention flag${attention===1?"":"s"}`:""}${incidents?` · ${incidents} incident flag${incidents===1?"":"s"}`:""}. Missing reports are not proof of absence or poor performance.`);
    const reviewParts=[];if(Number(reviews.obligations||0))reviewParts.push(`${reviews.obligations} compliance`);if(Number(reviews.company||0))reviewParts.push(`${reviews.company} company`);if(Number(reviews.hr||0))reviewParts.push(`${reviews.hr} HR`);if(Number(reviews.tenders||0))reviewParts.push(`${reviews.tenders} tender`);set("homeReviewCardValue",reviewTotal);set("homeReviewDetail",reviewParts.length?`${reviewParts.join(" · ")} item${reviewTotal===1?"":"s"} waiting for a recorded review decision.`:"No workflow is currently returned at a review stage.");
    set("homeAttentionDetail",`${urgent} urgent · ${reviewTotal} waiting review`);
    const score=Number(e.healthScore),proofIssues=Number(e.missingRequired||0)+Number(e.expired||0)+Number(e.expiring||0)+Number(e.quarantined||0);set("homeProofHealth",Number.isFinite(score)?`${Math.max(0,Math.min(100,Math.round(score)))}%`:"Not established");set("homeProofDetail",proofIssues?`${Number(e.missingRequired||0)} required missing · ${Number(e.expired||0)} expired · ${Number(e.expiring||0)} expiring · ${Number(e.quarantined||0)} awaiting clean approval.`:"No current evidence-health issue is returned by the server snapshot.");

    clearMetrics();
    if(collectionsR.status==="fulfilled"){
      const days=collectionsR.value?.days;
      const today=days?.at(-1);
      if(Number.isSafeInteger(today?.amountMinor)&&today.amountMinor>=0){
        center.dataset.collections=JSON.stringify(days);
        set("homeReceived",homeMoneyMinor(today.amountMinor));set("homeReceivedDetail","Allocated invoice payments today");
      }
    }
    const cash=cashR.status==="fulfilled"?cashR.value?.report:null;
    if(Number.isSafeInteger(cash?.countedMinor)&&cash.countedMinor>=0){
      set("homeReportedCash",homeMoneyMinor(cash.countedMinor));
      const label={approved:"Approved",submitted:"Pending review",returned:"Returned for correction"}[cash.status];
      set("homeReportedCashDetail",label ? "Latest count · "+label : "Latest count for today");
    }else set("homeReportedCashDetail",role!=="owner"?"Owner access required":cashR.status==="fulfilled"?"No count reported today":"Cash report unavailable");

    if(financeR.status==="fulfilled"){
      const f=financeR.value||{},receivables=f.receivables||{},accounts=Array.isArray(f.accounts)?f.accounts:[],recon=f.reconciliation||{};
      set("homeCashPosition",homeMoneyMinor(f.cashPositionMinor));
      set("homeCashDetail",`Canonical Finance Core · ${accounts.length} active account${accounts.length===1?"":"s"}${Number(recon.unresolvedCount||0)?` · ${Number(recon.unresolvedCount)} reconciliation exception${Number(recon.unresolvedCount)===1?"":"s"}`:""}`);
      set("homeMoneyOwed",homeMoneyMinor(receivables.outstandingMinor));
      if(Number.isSafeInteger(receivables.outstandingMinor)&&Number.isSafeInteger(receivables.overdueMinor)){
        center.dataset.receivables=JSON.stringify(receivables);
        set("homeOverdue",homeMoneyMinor(receivables.overdueMinor));
        const count=Number(receivables.overdueInvoiceCount)||0;
        set("homeOverdueDetail",count+" overdue invoice"+(count===1?"":"s"));
      }
      set("homeReceivablesDetail",`${Number(receivables.outstandingInvoiceCount||0)} outstanding invoice${Number(receivables.outstandingInvoiceCount||0)===1?"":"s"} · ${Number(receivables.overdueInvoiceCount||0)} overdue`);
    }else{
      set("homeCashPosition","Unavailable");set("homeCashDetail","Finance Core could not be confirmed. Open Thebe Finance before relying on a cash figure.");set("homeMoneyOwed","Unavailable");set("homeReceivablesDetail","Receivables could not be confirmed from the canonical invoice ledger.");
    }

    if(employeesR.status==="fulfilled"){
      const rows=Array.isArray(employeesR.value?.items)?employeesR.value.items:[],active=rows.filter(x=>String(x.status||"active").trim().toLowerCase()==="active"&&!recentlyRemovedEmployeeIds.has(String(x.id)));
      set("homeEmployeeCount",active.length);set("homeEmployeeDetail",`${active.length} active employee${active.length===1?"":"s"} · ${coverageText} reporting today`);
    }else{
      set("homeEmployeeCount","Unavailable");set("homeEmployeeDetail",`Employee register unavailable · ${coverageText} reporting coverage`);
    }

    const partial=financeR.status!=="fulfilled"||employeesR.status!=="fulfilled";set("ownerBriefStatus",partial?"Thebe Brief · partial":"Thebe Brief · live");
    setOwnerBriefNotice(partial?"Some live sources could not be confirmed. Cards marked Unavailable are not zero balances or all-clear signals.":"");
    setFirstAction(actions.length?homeActionMeta(actions[0].source).target:"workhub");
    box.dataset.businessDate=d.date||browserGaboroneDate();
    if(upcoming){
      const next=Array.isArray(d.upcoming)?d.upcoming.slice(0,3):[];
      upcoming.safeHTML=next.length?next.map(x=>`<li><span>${escapeHtml(x.title)}</span><time datetime="${escapeHtml(x.dueAt)}">${escapeHtml(homeDueLabel(x.dueAt))}</time></li>`).join(""):"<li>No upcoming deadlines returned.</li>";
    }
    box.safeHTML=actions.length?actions.map(renderAction).join(""):'<div class="home-action-empty"><b>No open actions returned.</b><div class="small" style="margin-top:3px">Keep deadlines and source changes under review. This is not a legal all-clear.</div></div>';
    changesBox.safeHTML=changes.length?changes.map(x=>`<div class="daily-change-item ${escapeHtml(String(x.severity||"info").toLowerCase())}"><span class="daily-change-dot" aria-hidden="true"></span><div class="daily-change-copy"><b>${escapeHtml(x.title||"Workspace change")}</b><small>${escapeHtml(x.kind==="operations"?"Operations signal":x.kind==="completed"?"Completed work":"Business / protection change")}</small></div></div>`).join(""):'<div class="muted small">No material system, operating or completion change is recorded in the last 24 hours.</div>';
    set("homeDecisionTitle",urgent?`${urgent} ${urgent===1?"priority":"priorities"} today`:reviewTotal?`${reviewTotal} waiting for review`:"No urgent priorities returned");
    document.dispatchEvent(new Event("thebe:today-queue-updated"));
    ownerBriefLastGoodAt=d.generatedAt||new Date().toISOString();
  }catch(e){
    if(!current())return;
    if(ownerBriefLastGoodAt){
      set("ownerBriefDate",ownerBriefDateLabel());set("ownerBriefFreshness",`${ownerBriefUpdatedLabel(ownerBriefLastGoodAt)} · last confirmed; refresh failed`);set("ownerBriefStatus","Thebe Brief · stale");
      setOwnerBriefNotice("Refresh failed. The last confirmed operating brief remains visible. Verify source records before acting on time-sensitive figures, deadlines or queues.");
      return;
    }
    ["homeActionCount","homeHighPriorityCount","homeReviewCount","homeChangesCount","homeNextDeadline","homeOpsCoverage","homeOpsCardValue","homeReviewCardValue","homeProofHealth","homeCashPosition","homeMoneyOwed","homeEmployeeCount"].forEach(id=>set(id,"Unavailable"));setFirstAction("workhub");
    set("ownerBriefDate",ownerBriefDateLabel());set("ownerBriefFreshness","Live business brief unavailable");set("ownerBriefStatus","Thebe Brief · unavailable");setOwnerBriefNotice("No confirmed operating brief is available yet. Retry or open the source workspaces before making a time-sensitive decision.");set("homeCashDetail","Finance status could not be confirmed.");set("homeReceivablesDetail","Receivables status could not be confirmed.");set("homeEmployeeDetail","Employee status could not be confirmed.");set("homeComplianceDetail","Deadline status could not be confirmed.");set("homeAttentionDetail","Open Work & deadlines to verify current items.");
    box.safeHTML='<div class="notice bad"><b>Daily operating brief unavailable</b><div class="small">The server-backed brief could not be confirmed. Do not interpret missing cards or an empty queue as all clear. Open Work & deadlines and Daily reports before acting.</div><button class="btn alt" style="margin-top:8px" data-bw-onclick="renderDailyOperatingBrief()">Retry brief</button></div>';
    if(upcoming)upcoming.textContent="Deadlines unavailable";
    changesBox.safeHTML='<div class="notice bad small">Recent changes could not be confirmed.</div>';set("homeOpsDetail","Daily reporting could not be confirmed. Review source reports before making an operational or employment decision.");set("homeReviewDetail","Review status could not be confirmed. Open Work & deadlines before relying on this summary.");set("homeProofDetail","Evidence health could not be confirmed. Open Documents & proof for the underlying records.");
  }
}
