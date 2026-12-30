/* V3 owner visual summary. Presentation of the already-visible owner brief only.
 * No extra API requests, inferred financial amounts, data persistence or actions. */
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
  const match=clean(values.homeReceivablesDetail).match(/^([\d,]+) outstanding invoices? · ([\d,]+) overdue$/);
  // The current owner brief surfaces invoice counts and total balance, not
  // a daily collection series or overdue amount. The ring is explicitly a count.
  const cashValue=clean(values.homeMoneyOwed);
  const invoices=match&&/^P\s*[\d,.]+$/.test(cashValue)?ratio(count(match[2]),count(match[1])):null;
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
  const label=element(doc,"div","owner-v3-ring-label");label.append(element(doc,"b","",center));graphic.append(label);
  const figure=element(doc,"div","owner-v3-ring-figure");
  const description=element(doc,"span","owner-v3-ring-caption",caption);
  description.setAttribute("aria-hidden","true");
  figure.append(graphic,description);
  const labels=element(doc,"div","owner-v3-ring-legend");
  for(const [cls,txt] of [[warning?"warn":"primary",primary],["secondary",secondary]]){
    const row=element(doc,"div","owner-v3-legend-row");row.append(element(doc,"i","owner-v3-legend-dot "+cls),element(doc,"span","",txt));labels.append(row);
  }
  body.append(figure,labels);card.append(body);return card;
}
function specs(data){
  const invoice=data.invoices,work=data.work,coverage=data.reporting;
  return [
    {heading:"Invoice balances",center:invoice&&invoice.total?Math.round(invoice.percent)+"%":invoice?"0":"—",caption:invoice&&invoice.total?"overdue by count":invoice?"open invoices":"Unavailable",percent:invoice?.percent??null,primary:invoice?invoice.part+" overdue":"Invoice counts unavailable",secondary:invoice?(invoice.total-invoice.part)+" not overdue":"See Money",warning:true},
    {heading:"Workload",center:work?String(work.total):"—",caption:work?"open actions":"Unavailable",percent:work?.percent??null,primary:work?work.part+" urgent":"Work status unavailable",secondary:work?(work.total-work.part)+" other open":"See Work"},
    {heading:"Reporting",center:coverage===null?"—":coverage+"%",caption:coverage===null?"Unavailable":"coverage",percent:coverage,primary:coverage===null?"Coverage unavailable":coverage+"% reported",secondary:coverage===null?"See Daily reports":(100-coverage)+"% remaining"}
  ];
}
// Reuse the live fields and their existing handlers instead of copying values
// from the design preview. The same nodes receive every refresh and reset.
export function arrangeOwnerToday(doc, root) {
  const brief=root.querySelector("#homeDecisionCenter");
  const grid=brief?.querySelector(".owner-today-grid");
  if(!grid||brief.querySelector("#ownerTodayMoney"))return;
  const cash=brief.querySelector("#homeCashPosition")?.closest(".owner-today-card");
  const outstanding=brief.querySelector("#homeMoneyOwed")?.closest(".owner-today-card");
  if(!cash||!outstanding||cash.parentElement!==grid||outstanding.parentElement!==grid)return;

  const money=element(doc,"section","owner-today-money");
  money.id="ownerTodayMoney";
  money.setAttribute("aria-labelledby","ownerTodayMoneyTitle");
  const title=element(doc,"h3","owner-today-section-title","Money");
  title.id="ownerTodayMoneyTitle";
  const cards=element(doc,"div","owner-today-grid owner-today-money-grid");
  cards.setAttribute("aria-label","Confirmed finance overview");
  money.append(title,cards);
  grid.before(money);
  cards.append(cash,outstanding);
  const outstandingLabel=outstanding.querySelector(".owner-today-label");
  if(outstandingLabel)outstandingLabel.textContent="Outstanding";

  const inbox=brief.querySelector(".home-queue-head h3");
  if(inbox)inbox.textContent="Priority inbox";
  const viewAll=brief.querySelector(".home-queue-head button");
  if(viewAll)viewAll.textContent="View all work";
  if(viewAll?.parentElement){
    const followUps=element(doc,"button","btn btn-secondary","Naledi follow-ups");
    followUps.type="button";
    followUps.addEventListener("click",()=>{
      const dock=doc.defaultView?.ThebeAiDock;
      if(dock?.state?.()?.workspaceVisible!==true)return;
      const suggestions=doc.getElementById("ownerProactiveAttention");
      if(suggestions&&!suggestions.hidden&&suggestions.childElementCount){
        suggestions.tabIndex=-1;
        suggestions.scrollIntoView({block:"start"});
        suggestions.focus({preventScroll:true});
      }else dock.openCommandCentre?.();
    });
    viewAll.after(followUps);
  }
}
export function attachOwnerV3Rings(doc=globalThis.document,win=globalThis.window){
  if(!doc||!win)return null;
  let observer=null,root=null,node=null,queued=false,previous="",waiting=false;
  function clear(){previous="";if(node){node.replaceChildren();node.hidden=true}}
  function visible(el){return !!el&&!el.hidden&&el.getClientRects().length>0&&win.getComputedStyle(el).visibility!=="hidden"}
  function snapshot(){
    const result={};
    for(const id of SOURCE_IDS){const el=doc.getElementById(id);const statusMarker=id==="ownerBriefStatus"||id==="ownerBriefFreshness";result[id]=el&&root.contains(el)&&(statusMarker||visible(el))?el.textContent:""}
    return result;
  }
  function render(){
    queued=false;
    if(!root||!root.classList.contains("active")||!visible(root)||waiting){clear();return}
    const grid=root.querySelector(".owner-today-grid");if(!grid||!visible(grid)){clear();return}
    const data=deriveOwnerRings(snapshot()),signature=JSON.stringify(data);
    if(!node||!node.isConnected){
      node=element(doc,"section","owner-v3-insights");
      node.id="ownerV3CircularInsights";node.setAttribute("aria-label","Owner brief circular insights");
      grid.after(node);previous="";
    }
    if(previous===signature&&!node.hidden)return;
    previous=signature;const header=element(doc,"div","owner-v3-insights-head");header.append(element(doc,"h2","","Business overview"),element(doc,"span","",data.status));
    const cards=element(doc,"div","owner-v3-rings");for(const spec of specs(data))cards.append(ring(doc,spec));
    node.replaceChildren(header,cards);node.hidden=false;
  }
  function schedule(){if(queued)return;queued=true;win.requestAnimationFrame(render)}
  function bind(){
    const candidate=doc.getElementById("dashboard");
    if(!candidate||!candidate.classList.contains("active")){clear();observer?.disconnect();return}
    root=candidate;observer?.disconnect();
    arrangeOwnerToday(doc,root);
    if(typeof win.MutationObserver==="function"){
      observer=new win.MutationObserver(entries=>{
        // Newly rendered source fields, not the generated chart, unlock an
        // invalidated view after company selection changes.
        if(waiting&&entries.some(x=>{const marker=doc.getElementById("ownerBriefStatus");return marker&&root.contains(marker)&&marker.contains(x.target)&&/\b(?:live|partial)\b/i.test(marker.textContent)}))waiting=false;
        schedule();
      });
      for(const id of SOURCE_IDS){
        const el=doc.getElementById(id);if(el&&root.contains(el))observer.observe(el,{childList:true,characterData:true,subtree:true});
      }
    }
    schedule();
  }
  doc.addEventListener("change",event=>{if(event.target?.id==="companySelect"){waiting=true;clear()}},{capture:true});
  win.addEventListener("thebe:workspace-view-change",bind);
  bind();
  return {render,disconnect(){observer?.disconnect();clear()}};
}
