/* Employee work & approvals: never blocks core workspace startup. */
(()=>{
  "use strict";
  let loading=false;
  let mounted=false;
  async function mountWhenReady(){
    if(loading||mounted)return;
    const candidates=[document.getElementById("peopleops"),document.getElementById("employees")].filter(Boolean);
    const people=candidates.find(node=>!node.hidden&&node.getClientRects().length>0);
    if(!people||people.hasAttribute("data-lazy-view")||!people.isConnected)return;
    const visible=!people.hidden&&people.getAttribute("aria-hidden")!=="true"&&people.getClientRects().length>0;
    if(!visible)return;
    loading=true;
    const startedAt=performance.now();
    try{
      const csrf={value:""};
      const client=window.BW?.api?.createClient?.({getCsrfToken:()=>csrf.value});
      if(!client)return;
      const identity=await client.request("/api/auth/me");
      csrf.value=String(identity?.csrfToken||"");
      if(!identity?.user||!["owner","manager"].includes(String(identity.user.role||""))||
         identity.landingPath||csrf.value.length<12||csrf.value.length>4096)return;
      try{
        const staffHost=document.createElement("section");
        staffHost.id="employee-self-service-manager";
        const {mountStaffManager}=await import("/js/employee-self-service-manager.js");
        if(people.isConnected&&!people.hidden&&people.getClientRects().length){
          const attached=await mountStaffManager(staffHost,{client});
          if(attached&&people.isConnected&&!people.hidden&&people.getClientRects().length)people.appendChild(staffHost);
        }
      }catch{
        // A disabled or inaccessible staff portal must not disrupt the People workspace.
      }
      mounted=true;
    }catch{
      // Optional enhancement must never break the existing People page.
    }finally{
      loading=false;
      const durationMs=Math.round(performance.now()-startedAt);
      if(durationMs>=1500)console.warn("employee_staff_manager_slow_mount",{durationMs});
    }
  }
  document.addEventListener("click",()=>queueMicrotask(mountWhenReady),{passive:true});
  document.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" ")queueMicrotask(mountWhenReady);},{passive:true});
  window.addEventListener("thebe:workspace-view-change",mountWhenReady);
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mountWhenReady,{once:true});
  else mountWhenReady();
})();