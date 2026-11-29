(()=> {
"use strict";
const panels=()=>Array.from(document.querySelectorAll("[data-staff-panel]"));
const sectionButtons=()=>Array.from(document.querySelectorAll("[data-staff-section]"));
const quickButtons=()=>Array.from(document.querySelectorAll("[data-staff-quick]"));
let active="overview",cashAvailable=false;
function setActive(section){
 const panel=panels().find(item=>item.dataset.staffPanel===section);
 if(!panel||(section==="cash"&&!cashAvailable))return false;
 active=section;
 for(const item of panels())item.hidden=item!==panel;
 for(const button of sectionButtons()){
  if(button.dataset.staffSection===section)button.setAttribute("aria-current","page");
  else button.removeAttribute("aria-current");
 }
 return true;
}
function setCashAvailable(available){
 cashAvailable=available===true;
 for(const button of sectionButtons())if(button.dataset.staffSection==="cash")button.hidden=!cashAvailable;
 for(const button of quickButtons())if(button.dataset.staffQuick==="cash")button.hidden=!cashAvailable;
 const panel=panels().find(item=>item.dataset.staffPanel==="cash");
 if(panel)panel.hidden=!cashAvailable||active!=="cash";
 if(!cashAvailable&&active==="cash")setActive("overview");
}
function bind(){
 for(const button of sectionButtons())button.addEventListener("click",()=>setActive(button.dataset.staffSection));
 for(const button of quickButtons())button.addEventListener("click",()=>setActive(button.dataset.staffQuick));
}
document.addEventListener("DOMContentLoaded",bind,{once:true});
globalThis.ThebeStaffWorkflowNavigation=Object.freeze({setActive,setCashAvailable});
})();