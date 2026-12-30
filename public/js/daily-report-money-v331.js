(()=>{
  "use strict";
  const RELEASE="20261011-report-money-v331";
  const money=(value)=>new Intl.NumberFormat("en-BW",{style:"currency",currency:"BWP",maximumFractionDigits:2}).format(Number(value||0));
  const el=(tag,attrs={},text="")=>{
    const node=document.createElement(tag);
    for(const [k,v] of Object.entries(attrs)){
      if(k==="class")node.className=v;
      else if(k.startsWith("data-"))node.setAttribute(k,v);
      else node[k]=v;
    }
    if(text)node.textContent=text;
    return node;
  };

  const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Gaborone",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const companyContext=()=>typeof store!=="undefined"?store.activeCompanyId:null;
  const roleContext=()=>typeof currentWorkspaceRole==="function"?currentWorkspaceRole():null;
  const context=()=>({company:companyContext(),role:roleContext(),date:document.getElementById("opsReportDate")?.value||today(),location:document.getElementById("opsLocationFilter")?.value||""});
  const sameContext=(a,b)=>a.company===b.company&&a.role===b.role&&a.date===b.date&&a.location===b.location;
  const active=panel=>panel.isConnected&&document.getElementById("dailyreports")?.classList.contains("active");

  // Bound UI settlement even when an API adapter does not honour cancellation.
  async function readApi(path,parentSignal,timeoutMs){
    if(typeof window.apiJson!=="function")throw new Error("Workspace API unavailable. Refresh to retry.");
    const controller=new AbortController();
    let timer,onAbort,onParent;
    const deadline=new Promise((_,reject)=>{
      onAbort=()=>reject(new Error(parentSignal.aborted?"Revenue request cancelled.":"Reporting request timed out. Refresh to retry."));
      controller.signal.addEventListener("abort",onAbort,{once:true});
      onParent=()=>controller.abort();
      if(parentSignal.aborted)onParent();else parentSignal.addEventListener("abort",onParent,{once:true});
      timer=setTimeout(()=>controller.abort(),timeoutMs);
    });
    try{return await Promise.race([Promise.resolve().then(()=>{
      if(controller.signal.aborted)throw new Error("Revenue request cancelled.");
      return window.apiJson(path,{signal:controller.signal,timeoutMs});
    }),deadline]);}
    finally{clearTimeout(timer);parentSignal.removeEventListener("abort",onParent);controller.signal.removeEventListener("abort",onAbort);}
  }
  function getDashboard(scope,signal){
    return readApi(`/api/daily-reporting/dashboard?date=${encodeURIComponent(scope.date)}${scope.location?"&locationId="+encodeURIComponent(scope.location):""}`,signal,12000);
  }
  function getFinanceConnections(signal){return readApi("/api/finance/connections",signal,8000);}

  function metricCard(label,value,note,valueAttr,noteAttr="",valueSize="28px"){
    const card=el("div",{class:"metricmini"});
    const labelNode=el("div",{class:"kpi"},label);
    const valueNode=el("div",{class:"score"},value);
    valueNode.style.fontSize=valueSize;
    valueNode.setAttribute(valueAttr,"1");
    const noteNode=el("div",{class:"small muted"},note);
    if(noteAttr)noteNode.setAttribute(noteAttr,"1");
    card.append(labelNode,valueNode,noteNode);
    return card;
  }

  function ensurePanel(){
    const view=document.getElementById("dailyreports");
    if(!view)return null;
    let panel=view.querySelector('[data-report-money-v331="1"]');
    if(panel)return panel;

    panel=el("section",{class:"card report-money-v331"});
    panel.dataset.reportMoneyV331="1";

    const header=el("div",{class:"row between"});
    header.style.alignItems="flex-start";
    header.style.gap="16px";
    const headerCopy=el("div");
    headerCopy.append(
      el("div",{class:"kpi"},"Money from daily reports"),
      el("h2",{},"Revenue overview"),
      el("div",{class:"muted small"},"Reported revenue is reported operational data from employee daily reports. Bank matching and verification remain separate.")
    );
    headerCopy.querySelector("h2").style.margin="0";
    const refresh=el("button",{class:"btn alt",type:"button","data-report-money-refresh":"1"},"Refresh");
    header.append(headerCopy,refresh);

    const metrics=el("div",{class:"grid g3"});
    metrics.style.marginTop="14px";
    metrics.append(
      metricCard("Overall reported revenue","—","","data-report-money-total","data-report-money-date"),
      metricCard("Branches reporting","—","Location roll-up from submitted reports","data-report-money-branches"),
      metricCard("FNB company account","Checking…","Read-only connection; Thebe stores no bank password, PIN or OTP.","data-report-money-fnb","data-report-money-fnb-note","18px")
    );

    const branchSection=el("div");
    branchSection.style.marginTop="14px";
    branchSection.append(
      el("div",{class:"kpi"},"Revenue by branch"),
      el("div",{class:"grid g2","data-report-money-list":"1"})
    );

    const notice=el("div",{class:"notice"},"Reported revenue is not automatically treated as verified accounting revenue. FNB transactions, receipts and reconciliation evidence should confirm it before verification.");
    notice.style.marginTop="14px";
    const reviews=el("section",{"data-report-review-overview":"1",hidden:true});
    panel.append(header,metrics,branchSection,notice,reviews);

    const anchor=view.querySelector(".hero,.card");
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(panel,anchor.nextSibling);else view.prepend(panel);
    refresh.addEventListener("click",()=>render(panel));
    return panel;
  }

  function renderBranches(panel,branches,total){
    const host=panel.querySelector("[data-report-money-list]");
    if(!host)return;
    host.replaceChildren();
    const rows=[...(branches||[])].sort((a,b)=>Number(b.revenue||0)-Number(a.revenue||0));
    if(!rows.length){
      host.appendChild(el("div",{class:"muted small"},"No branch revenue has been reported for this date."));
      return;
    }
    for(const branch of rows){
      const revenue=Number(branch.revenue||0);
      const share=total>0?Math.round(revenue/total*100):0;
      const trend=Number(branch?.trend?.revenue||0);
      const card=el("div",{class:"metricmini"});
      const top=el("div",{class:"row between"});
      top.append(
        el("strong",{},branch.name||"Location"),
        el("span",{class:"badge info"},`${share}% of total`)
      );
      const amount=el("div",{},money(revenue));
      amount.style.fontSize="24px";
      amount.style.fontWeight="800";
      amount.style.marginTop="8px";
      const meta=el("div",{class:"small muted"},`${branch.submitted||0} report${Number(branch.submitted||0)===1?"":"s"} · ${trend===0?"No day-on-day change":`${trend>0?"+":""}${money(trend)} vs previous day`}`);
      meta.style.marginTop="5px";
      const progress=el("div",{class:"progress"});
      const fill=el("span");
      fill.style.width=`${Math.max(0,Math.min(100,share))}%`;
      progress.appendChild(fill);
      card.append(top,amount,meta,progress);
      host.appendChild(card);
    }
  }

  function renderReviewOverview(panel,overview){
    const host=panel.querySelector("[data-report-review-overview]");
    host.replaceChildren();host.hidden=true;
    if(!overview)return;
    host.hidden=false;host.append(el("h2",{},"Manager review oversight"));
    if(overview.available!==true){host.append(el("p",{class:"muted small"},"Review oversight unavailable. Reporting records are unchanged."));return}
    const labels={pending:"Pending",acknowledged:"Acknowledged",approved:"Approved",correction_requested:"Correction requested"};
    const counts=el("div",{class:"grid g2"});
    for(const [key,label] of Object.entries(labels))counts.append(metricCard(label,String(Number(overview.counts?.[key]||0)),"Current report revision","data-report-review-"+key));
    host.append(counts,el("h3",{},"By branch"));
    for(const branch of overview.branches||[]){
      const row=el("div",{class:"item"});row.append(el("strong",{},branch.name||"Location"),el("p",{class:"small muted"},Object.entries(labels).map(([key,label])=>label+": "+Number(branch[key]||0)).join(" · ")));host.append(row);
    }
    host.append(el("h3",{},"Report review details"));
    for(const r of overview.items||[]){
      const row=el("div",{class:"item"});row.append(el("strong",{},String(r.employee_name||"Employee")+" · "+String(r.location_name||"Location")),el("p",{class:"small"},(labels[r.review_status]||"Unknown")+" · Revision "+Number(r.revision_count||0)));
      if(r.review_note)row.append(el("p",{class:"small"},"Correction reason: "+r.review_note));
      host.append(row);
    }
    if(!overview.total)host.append(el("p",{class:"muted small"},"No submitted reports on the selected date."));
    if(overview.truncated)host.append(el("p",{class:"muted small"},"Showing the first 100 report details; totals include every matching report."));
  }
  let renderEpoch=0,activeController=null;
  async function render(panel=ensurePanel()){
    if(!panel||!active(panel))return;
    activeController?.abort();
    const controller=new AbortController();activeController=controller;
    const epoch=++renderEpoch,scope=context();
    const current=()=>epoch===renderEpoch&&active(panel)&&sameContext(scope,context());
    const accept=()=>{
      if(current())return true;
      // Hydration or a workspace/filter change must not strand the loading UI.
      // A newer render owns its DOM; only the still-current render may restart.
      if(epoch===renderEpoch&&active(panel))void render(panel);
      return false;
    };
    panel.setAttribute("aria-busy","true");
    for(const key of ["total","branches","date"])panel.querySelector("[data-report-money-"+key+"]").textContent="—";
    panel.querySelector("[data-report-money-fnb]").textContent="Checking…";
    panel.querySelector("[data-report-money-list]").textContent="Loading reported revenue…";
    renderReviewOverview(panel,null);
    const dashboard=getDashboard(scope,controller.signal).then(ops=>{
      if(!accept())return;
      if(!Array.isArray(ops?.branches)||typeof ops?.totals?.revenue!=="number"||!Number.isFinite(ops.totals.revenue)||!Number.isSafeInteger(ops.locationsReporting))throw Error("Reporting data unavailable. Refresh to retry.");
      const total=ops.totals.revenue;
      panel.querySelector("[data-report-money-total]").textContent=money(total);
      panel.querySelector("[data-report-money-date]").textContent=`Reported for ${ops?.date||scope.date}`;
      panel.querySelector("[data-report-money-branches]").textContent=String(ops.locationsReporting);
      renderBranches(panel,ops.branches,total);
      if(scope.role==="owner")renderReviewOverview(panel,ops.reviewOverview);
    }).catch(()=>{
      if(!accept())return;
      panel.querySelector("[data-report-money-total]").textContent="Unavailable";
      panel.querySelector("[data-report-money-list]").textContent="Reported revenue could not load. Refresh to retry. Reporting records are unchanged.";
    }).finally(()=>{if(current())panel.setAttribute("aria-busy","false");});
    // The optional read-only bank status must never delay reporting totals.
    const finance=getFinanceConnections(controller.signal).then(connections=>{
      if(!accept())return;
      const provider=connections?.providers?.find?.(p=>p.key==="fnb_bw_business");
      const connection=connections?.items?.find?.(c=>c.providerKey==="fnb_bw_business"||c.provider_key==="fnb_bw_business");
      panel.querySelector("[data-report-money-fnb]").textContent=connection?String(connection.status||"Registered").replaceAll("_"," "):provider?"Ready to connect":connections===null?"Unavailable":"Not configured";
    }).catch(()=>{if(accept())panel.querySelector("[data-report-money-fnb]").textContent="Unavailable";});
    await Promise.all([dashboard,finance]);
  }

  function mount(){
    const view=document.getElementById("dailyreports");
    if(!view?.classList.contains("active"))return;
    const panel=ensurePanel();
    if(panel)render(panel);
  }
  document.addEventListener("change",event=>{
    if(["opsReportDate","opsLocationFilter"].includes(event.target?.id))mount();
  });
  window.addEventListener("thebe:workspace-view-change",event=>{
    if(event.detail?.id==="dailyreports")mount();
    else{++renderEpoch;activeController?.abort();}
  });
  if(typeof window.whenThebeWorkspaceReady==="function")window.whenThebeWorkspaceReady(mount);else if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount,{once:true});else mount();
  window.ThebeReportMoney=Object.freeze({release:RELEASE,refresh:()=>render(ensurePanel())});
})();
