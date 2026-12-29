(()=>{
  "use strict";

  const RELEASE="20261226-workspace-shortcuts-v336";
  const STARTER_ATTR="data-thebe-context-starter-v336";
  const suggestions=[
    ["Plan my day","next_actions","Give me a concise, prioritised daily business briefing. Check authorised records for overdue invoices, low stock, upcoming renewals and open tasks. Distinguish confirmed facts from unavailable data. Group repeated reminders for the same record and link to workspace views when available. Do not execute payments, change records, file or approve obligations, assign work or send communications."],
    ["Draft an invoice follow-up","ask","Draft an invoice follow-up message for my review. Ask which invoice if it is unclear. Use only authorised records. Do not alter records, send or publish anything."],
    ["Review reminders","next_actions","Summarise confirmed overdue invoices, low stock and upcoming renewals from authorised workspace records. Group duplicate reminders and say which sources are unavailable. Show dates or quantities only when confirmed. Do not change records or send reminders."],
    ["Follow up on tasks","next_actions","Summarise open and overdue tasks from authorised workspace records. Show confirmed owners and dates. Ask for clarification when needed. Suggest next actions for my review without assigning, completing or updating tasks."],
    ["Upcoming renewals","ask","Show my upcoming renewals from authorised workspace records. Include confirmed due dates and what to check next. Say if information is missing. Do not renew, submit or change any records."]
  ];
  let group=null,scheduled=false;

  function starterButton([label,mode,question]){
    const button=document.createElement("button");
    button.type="button";
    button.setAttribute(STARTER_ATTR,"1");
    button.textContent=label;
    const svgNS="http://www.w3.org/2000/svg";
    const arrow=document.createElementNS(svgNS,"svg");
    const path=document.createElementNS(svgNS,"path");
    arrow.setAttribute("viewBox","0 0 24 24");
    arrow.setAttribute("aria-hidden","true");
    path.setAttribute("d","M5 12h14m-6-6 6 6-6 6");
    path.setAttribute("fill","none");
    path.setAttribute("stroke","currentColor");
    path.setAttribute("stroke-width","1.5");
    arrow.append(path);
    button.append(arrow);
    button.addEventListener("click",()=>{
      if(button.disabled)return;
      const api=window.ThebeAiDock;
      const state=api?.state?.();
      if(typeof api?.ask!=="function"||!state?.workspaceVisible||state.textBusy||state.assistantMode==="goal_plan")return;
      void api.ask(question,mode);
    });
    return button;
  }

  function apply(){
    scheduled=false;
    const api=window.ThebeAiDock;
    const state=window.ThebeAiDock?.state?.();
    if(!group)return;
    group.hidden=typeof api?.ask!=="function"||state?.workspaceVisible!==true||state.assistantMode==="goal_plan";
    for(const button of group.children)button.disabled=Boolean(state?.textBusy);
  }

  function schedule(){
    if(scheduled)return;
    scheduled=true;
    requestAnimationFrame(apply);
  }

  function bind(){
    const dock=document.getElementById("thebeAiDock");
    const welcome=dock?.querySelector(".thebe-ai-chat-welcome");
    if(!welcome)return false;
    group=document.createElement("div");
    group.className="thebe-workspace-starters";
    group.dataset.release=RELEASE;
    group.setAttribute("role","group");
    group.setAttribute("aria-label","Suggested Naledi actions");
    group.append(...suggestions.map(starterButton));
    welcome.append(group);
    apply();
    if(typeof MutationObserver==="function"){
      const observer=new MutationObserver(schedule);
      observer.observe(dock,{attributes:true,attributeFilter:["data-busy","data-home","data-surface","hidden"]});
      const modes=dock.querySelector(".thebe-ai-mode-rail");
      if(modes)observer.observe(modes,{subtree:true,attributes:true,attributeFilter:["aria-pressed"]});
    }
    window.addEventListener("thebe:workspace-view-change",schedule);
    return true;
  }

  function boot(){
    if(bind())return;
    let attempts=0;
    const timer=setInterval(()=>{if(bind()||++attempts>=80)clearInterval(timer)},250);
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot,{once:true});
  else boot();
})();
