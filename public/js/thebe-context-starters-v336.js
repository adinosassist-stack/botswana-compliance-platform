(()=>{
  "use strict";

  const RELEASE="20261224-context-starters-v336";
  const STARTER_ATTR="data-thebe-context-starter-v336";
  let quickObserver=null,pageObserver=null,retryTimer=null,scheduled=false;

  function currentState(){
    try{return window.ThebeAiDock?.state?.()||null}catch{return null}
  }

  // Workspace navigation must not change the visible AI starter suggestions.
  // The canonical Dock continues to enforce its own scope and action boundaries.
  function suggestionSet(){
    return [
      ["Plan my day","","next_actions","Give me a concise, prioritised business plan for today from the records you are authorised to use. Distinguish confirmed facts from missing information. Do not execute payments, change records, file or approve obligations, create valuations, assign work or send communications."],
      ["Draft a document","","ask","Help me prepare a business document. Ask what I need before drafting. Do not alter records, send or publish anything."],
      ["Ask Thebe","","ask","Ask me what I would like to work on. Do not assume the current workspace tab is my request."]
    ];
  }

  function starterButton([label,detail,mode,question],busy=false){
    const button=document.createElement("button");
    button.type="button";
    button.disabled=Boolean(busy);
    button.setAttribute(STARTER_ATTR,"1");
    button.textContent=label;
    if(detail){
      const small=document.createElement("small");
      small.textContent=detail;
      button.append(small);
    }
    button.addEventListener("click",()=>{
      if(button.disabled)return;
      const api=window.ThebeAiDock;
      if(typeof api?.ask!=="function")return;
      void api.ask(question,mode);
    });
    return button;
  }

  function apply(){
    scheduled=false;
    const api=window.ThebeAiDock;
    const state=currentState();
    const quick=document.querySelector("#thebeAiDock .thebe-ai-quick");
    if(!api||typeof api.ask!=="function"||!state||!quick)return false;
    if(state.workspaceVisible!==true||state.assistantMode==="goal_plan")return true;

    const signature=[RELEASE,state.assistantMode||"ask",state.textBusy?"busy":"ready"].join("|");
    const existing=quick.querySelectorAll(`[${STARTER_ATTR}]`).length;
    if(quick.dataset.contextStartersV336===signature&&existing===3)return true;

    const buttons=suggestionSet().map(item=>starterButton(item,state.textBusy===true));
    quick.replaceChildren(...buttons);
    quick.dataset.contextStartersV336=signature;
    quick.setAttribute("aria-label","Suggested Thebe actions");
    return true;
  }

  function schedule(){
    if(scheduled)return;
    scheduled=true;
    requestAnimationFrame(()=>apply());
  }

  function bind(){
    const quick=document.querySelector("#thebeAiDock .thebe-ai-quick");
    if(!quick)return false;
    apply();

    if(typeof MutationObserver==="function"&&!quickObserver){
      quickObserver=new MutationObserver(schedule);
      quickObserver.observe(quick,{childList:true});
    }

    const pageTitle=document.getElementById("pageTitle");
    if(pageTitle&&typeof MutationObserver==="function"&&!pageObserver){
      pageObserver=new MutationObserver(schedule);
      pageObserver.observe(pageTitle,{childList:true,characterData:true,subtree:true});
    }

    window.addEventListener("thebe:workspace-view-change",schedule);
    return true;
  }

  function boot(){
    if(bind())return;
    let attempts=0;
    retryTimer=setInterval(()=>{
      attempts+=1;
      if(bind()||attempts>=80){clearInterval(retryTimer);retryTimer=null}
    },250);
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot,{once:true});
  else boot();
})();
