(function(global){
  "use strict";
  const RELEASE="20261010-property-construction-v311";
  const STORAGE_KEY="thebe:property-construction:v311";
  const PROPERTY_ID="propertyintelligence";
  const MARKET_ID="industryintel";

  function numberValue(value){
    const parsed=Number(String(value??"").replace(/[^0-9.-]/g,""));
    return Number.isFinite(parsed)?Math.max(0,parsed):0;
  }

  function money(value){
    if(!Number.isFinite(value))return "—";
    try{return new Intl.NumberFormat("en-BW",{style:"currency",currency:"BWP",maximumFractionDigits:0}).format(value)}
    catch(_error){return `P${Math.round(value).toLocaleString()}`}
  }

  function signedMoney(value){
    if(!Number.isFinite(value))return "—";
    const prefix=value>0?"+":"";
    return `${prefix}${money(value)}`;
  }

  function loadStyles(){
    if(document.querySelector('link[data-thebe-property-construction-v311="true"]'))return;
    const link=document.createElement("link");
    link.rel="stylesheet";
    link.href="/assets/property-construction-v311.css";
    link.dataset.thebePropertyConstructionV311="true";
    document.head.append(link);
  }

  function readState(){
    try{return JSON.parse(sessionStorage.getItem(STORAGE_KEY)||"{}")||{}}
    catch(_error){return {}}
  }

  function writeState(state){
    try{sessionStorage.setItem(STORAGE_KEY,JSON.stringify(state||{}))}catch(_error){}
  }

  function makeField({id,label,type="number",placeholder="",step="any",min="0",helper=""}){
    const wrap=document.createElement("label");
    wrap.className="construction-field-v311";
    const caption=document.createElement("span");
    caption.className="construction-field-label-v311";
    caption.textContent=label;
    const input=document.createElement("input");
    input.id=id;
    input.type=type;
    input.placeholder=placeholder;
    if(type==="number"){
      input.step=step;
      input.min=min;
      input.inputMode="decimal";
    }
    wrap.append(caption,input);
    if(helper){
      const note=document.createElement("small");
      note.textContent=helper;
      wrap.append(note);
    }
    return wrap;
  }

  function makeSelect(id,label,options){
    const wrap=document.createElement("label");
    wrap.className="construction-field-v311";
    const caption=document.createElement("span");
    caption.className="construction-field-label-v311";
    caption.textContent=label;
    const select=document.createElement("select");
    select.id=id;
    for(const [value,text] of options){
      const option=document.createElement("option");
      option.value=value;
      option.textContent=text;
      select.append(option);
    }
    wrap.append(caption,select);
    return wrap;
  }

  function metric(label,className,helper=""){
    const item=document.createElement("div");
    item.className="construction-metric-v311";
    const caption=document.createElement("span");caption.textContent=label;
    const value=document.createElement("strong");value.className=className;value.textContent="—";
    item.append(caption,value);
    if(helper){const note=document.createElement("small");note.textContent=helper;item.append(note)}
    return item;
  }

  function values(){
    const get=id=>document.getElementById(id);
    return {
      name:String(get("constructionProjectNameV311")?.value||"").trim(),
      type:String(get("constructionProjectTypeV311")?.value||"residential"),
      area:numberValue(get("constructionAreaV311")?.value),
      rate:numberValue(get("constructionRateV311")?.value),
      prelim:numberValue(get("constructionPrelimV311")?.value)/100,
      fees:numberValue(get("constructionFeesV311")?.value)/100,
      contingency:numberValue(get("constructionContingencyV311")?.value)/100,
      tax:numberValue(get("constructionTaxV311")?.value)/100,
      land:numberValue(get("constructionLandV311")?.value),
      budget:numberValue(get("constructionBudgetV311")?.value),
      lineItems:[...document.querySelectorAll("#constructionEstimateLinesV311 tbody tr")].map(row=>({
        description:String(row.querySelector("[data-estimate-description]")?.value||"").trim(),
        quantity:numberValue(row.querySelector("[data-estimate-quantity]")?.value),
        unit:String(row.querySelector("[data-estimate-unit]")?.value||"unit"),
        rate:numberValue(row.querySelector("[data-estimate-rate]")?.value)
      })).filter(item=>item.description&&item.quantity>0&&item.rate>0),
      clientName:String(document.getElementById("constructionClientNameV311")?.value||"").trim(),
      clientContact:String(document.getElementById("constructionClientContactV311")?.value||"").trim(),
      projectLocation:String(document.getElementById("constructionProjectLocationV311")?.value||"").trim(),
      proposalValidity:String(document.getElementById("constructionProposalValidityV311")?.value||"14"),
      scopeNotes:String(document.getElementById("constructionScopeNotesV311")?.value||"").trim(),
      approvalName:String(document.getElementById("constructionApprovalNameV311")?.value||"").trim(),
      approvalDate:String(document.getElementById("constructionApprovalDateV311")?.value||""),
      approvalStatus:String(document.getElementById("constructionApprovalStatusV311")?.value||"pending"),
      projectStatus:String(document.getElementById("constructionProjectStatusV311")?.value||"not-created"),
      actualCost:numberValue(document.getElementById("constructionActualCostV311")?.value),
      milestones:[...document.querySelectorAll("#constructionMilestonesV311 tbody tr")].map(row=>({
        name:String(row.querySelector("[data-milestone-name]")?.value||"").trim(),
        percent:numberValue(row.querySelector("[data-milestone-percent]")?.value),
        paid:numberValue(row.querySelector("[data-milestone-paid]")?.value)
      })).filter(item=>item.name)
    };
  }

  function estimate(input){
    const hasItems=Array.isArray(input.lineItems)&&input.lineItems.length>0;
    if(!hasItems&&(!input.area||!input.rate))return null;
    const calc=(rate,multiplier=1)=>{
      const works=hasItems
        ? input.lineItems.reduce((sum,item)=>sum+item.quantity*item.rate*multiplier,0)
        : input.area*rate;
      const prelim=works*input.prelim;
      const fees=works*input.fees;
      const beforeContingency=works+prelim+fees;
      const contingency=beforeContingency*input.contingency;
      const taxable=beforeContingency+contingency;
      const tax=taxable*input.tax;
      const projectTotal=taxable+tax;
      const allIn=projectTotal+input.land;
      return {works,prelim,fees,contingency,tax,projectTotal,allIn};
    };
    const base=calc(input.rate);
    const stress=calc(input.rate*1.10,1.10);
    return {
      ...base,
      stressAllIn:stress.allIn,
      estimateBasis:input.lineItems?.length?"itemised":"area-rate",
      itemCount:input.lineItems?.length||0,
      costPerSqm:input.area>0?base.projectTotal/input.area:0,
      headroom:input.budget>0?input.budget-base.allIn:null
    };
  }

  function setText(root,selector,text){
    const node=root.querySelector(selector);
    if(node)node.textContent=text;
  }

  function renderEstimate(section){
    const input=values();
    const result=estimate(input);
    section.querySelectorAll("#constructionEstimateLinesV311 tbody tr").forEach(row=>{
      const qty=numberValue(row.querySelector("[data-estimate-quantity]")?.value);
      const rate=numberValue(row.querySelector("[data-estimate-rate]")?.value);
      const total=row.querySelector(".construction-line-total-v311");
      if(total)total.textContent=money(qty*rate);
    });
    const readiness=result?100:0;
    const ready=section.querySelector(".construction-readiness-value-v311");
    const ring=section.querySelector(".construction-readiness-ring-v311");
    if(ready)ready.textContent=`${readiness}%`;
    if(ring){
      ring.style.setProperty("--construction-angle",`${readiness*3.6}deg`);
      ring.setAttribute("aria-label",`Estimate readiness ${readiness} percent`);
    }
    const status=section.querySelector(".construction-status-v311");
    if(status)status.textContent=result?(input.lineItems?.length?"Itemised estimate ready":"Area-rate estimate ready"):"Add floor area and confirmed rate, or complete itemised estimate lines";

    if(!result){
      for(const selector of [".construction-works-v311",".construction-prelim-v311",".construction-fees-v311",".construction-contingency-v311",".construction-tax-v311",".construction-total-v311",".construction-allin-v311",".construction-psm-v311",".construction-stress-v311",".construction-headroom-v311"]){
        setText(section,selector,"—");
      }
    }else{
      setText(section,".construction-works-v311",money(result.works));
      setText(section,".construction-prelim-v311",money(result.prelim));
      setText(section,".construction-fees-v311",money(result.fees));
      setText(section,".construction-contingency-v311",money(result.contingency));
      setText(section,".construction-tax-v311",money(result.tax));
      setText(section,".construction-total-v311",money(result.projectTotal));
      setText(section,".construction-allin-v311",money(result.allIn));
      setText(section,".construction-psm-v311",money(result.costPerSqm));
      setText(section,".construction-stress-v311",money(result.stressAllIn));
      setText(section,".construction-headroom-v311",result.headroom==null?"Add budget":signedMoney(result.headroom));
      const headroomNode=section.querySelector(".construction-headroom-v311");
      if(headroomNode){
        headroomNode.dataset.band=result.headroom==null?"neutral":result.headroom>=0?"good":"warn";
      }
    }
    writeState(input);
  }

  function restore(section){
    const state=readState();
    const map={
      constructionProjectNameV311:state.name,
      constructionProjectTypeV311:state.type,
      constructionAreaV311:state.area,
      constructionRateV311:state.rate,
      constructionPrelimV311:state.prelim!=null?state.prelim*100:null,
      constructionFeesV311:state.fees!=null?state.fees*100:null,
      constructionContingencyV311:state.contingency!=null?state.contingency*100:null,
      constructionTaxV311:state.tax!=null?state.tax*100:null,
      constructionLandV311:state.land,
      constructionBudgetV311:state.budget,
      constructionClientNameV311:state.clientName,
      constructionClientContactV311:state.clientContact,
      constructionProjectLocationV311:state.projectLocation,
      constructionProposalValidityV311:state.proposalValidity,
      constructionScopeNotesV311:state.scopeNotes,
      constructionApprovalNameV311:state.approvalName,
      constructionApprovalDateV311:state.approvalDate,
      constructionApprovalStatusV311:state.approvalStatus,
      constructionProjectStatusV311:state.projectStatus,
      constructionActualCostV311:state.actualCost
    };
    for(const [id,value] of Object.entries(map)){
      const input=section.querySelector(`#${id}`);
      if(input&&value!=null&&value!=="")input.value=String(value);
    }
    const tbody=section.querySelector("#constructionEstimateLinesV311 tbody");
    if(tbody&&Array.isArray(state.lineItems)&&state.lineItems.length){
      tbody.replaceChildren();
      for(const item of state.lineItems){
        const row=document.createElement("tr");
        const addCell=control=>{const td=document.createElement("td");td.append(control);row.append(td)};
        const desc=document.createElement("input");desc.type="text";desc.value=String(item.description||"");desc.dataset.estimateDescription="true";desc.setAttribute("aria-label","Estimate item description");
        const qty=document.createElement("input");qty.type="number";qty.min="0";qty.step="0.01";qty.value=String(item.quantity??1);qty.dataset.estimateQuantity="true";
        const unit=document.createElement("select");for(const value of ["unit","m²","m³","m","kg","bag","hour","day","lot"]){const option=document.createElement("option");option.value=value;option.textContent=value;unit.append(option)}unit.value=item.unit||"unit";unit.dataset.estimateUnit="true";
        const rate=document.createElement("input");rate.type="number";rate.min="0";rate.step="0.01";rate.value=String(item.rate??0);rate.dataset.estimateRate="true";
        const total=document.createElement("strong");total.className="construction-line-total-v311";total.textContent="P0";
        const remove=document.createElement("button");remove.type="button";remove.className="construction-button-v311 ghost";remove.textContent="Remove";remove.addEventListener("click",()=>{row.remove();renderEstimate(section)});
        addCell(desc);addCell(qty);addCell(unit);addCell(rate);addCell(total);addCell(remove);tbody.append(row);
      }
    }
    const milestoneRows=[...section.querySelectorAll("#constructionMilestonesV311 tbody tr")];
    if(Array.isArray(state.milestones)){
      state.milestones.forEach((item,index)=>{
        const row=milestoneRows[index];if(!row)return;
        const name=row.querySelector("[data-milestone-name]");
        const percent=row.querySelector("[data-milestone-percent]");
        const paid=row.querySelector("[data-milestone-paid]");
        if(name)name.value=String(item.name||"");
        if(percent)percent.value=String(item.percent??0);
        if(paid)paid.value=String(item.paid??0);
      });
    }
    renderEstimate(section);
  }

  function askThebe(section){
    const input=values();
    const result=estimate(input);
    if(!result){
      const status=section.querySelector(".construction-status-v311");
      if(status)status.textContent="Add floor area and a confirmed construction rate, or complete an itemised estimate.";
      section.querySelector("#constructionAreaV311")?.focus();
      return;
    }
    const prompt=`Refine this construction estimate using only the assumptions supplied here. Do not invent market rates, supplier prices, taxes, professional fees or quantities. Project ${input.name||"unnamed"}; type ${input.type}; floor area ${input.area} m²; confirmed construction rate ${money(input.rate)} per m²; preliminaries ${(input.prelim*100).toFixed(1)}%; professional fees ${(input.fees*100).toFixed(1)}%; contingency ${(input.contingency*100).toFixed(1)}%; tax/VAT assumption ${(input.tax*100).toFixed(1)}%; land or existing property cost ${money(input.land)}; budget ceiling ${input.budget?money(input.budget):"not supplied"}. Calculated project cost ${money(result.projectTotal)} and all-in development cost ${money(result.allIn)}. A 10% construction-rate stress produces ${money(result.stressAllIn)} all-in. Explain the cost drivers, identify missing assumptions, suggest a practical bill-of-quantities structure, and separate confirmed inputs from items that still need quotations or professional verification.`;
    if(typeof global.openThebeFromHome==="function"){
      global.openThebeFromHome(prompt,false);
      return;
    }
    const status=section.querySelector(".construction-status-v311");
    if(status)status.textContent="Estimate calculated. Thebe AI handoff will be available when the assistant runtime is active.";
  }

  function pullPropertyPrice(section){
    const source=document.getElementById("propertyPurchasePrice");
    const target=section.querySelector("#constructionLandV311");
    if(!source||!target)return;
    const amount=numberValue(source.value);
    if(!amount){
      const status=section.querySelector(".construction-status-v311");
      if(status)status.textContent="No purchase price is entered in the property deal calculator yet.";
      return;
    }
    target.value=String(amount);
    renderEstimate(section);
  }

  function reset(section){
    try{sessionStorage.removeItem(STORAGE_KEY)}catch(_error){}
    section.querySelectorAll("input").forEach(input=>input.value="");
    section.querySelectorAll("textarea").forEach(input=>input.value="");
    const type=section.querySelector("#constructionProjectTypeV311");
    if(type)type.value="residential";
    const approval=section.querySelector("#constructionApprovalStatusV311");
    if(approval)approval.value="pending";
    const project=section.querySelector("#constructionProjectStatusV311");
    if(project)project.value="not-created";
    const estimateRows=section.querySelector("#constructionEstimateLinesV311 tbody");
    if(estimateRows){estimateRows.replaceChildren();section.querySelector(".construction-estimate-schedule-v311 .construction-schedule-head-v311 button:last-child")?.click()}
    const takeoffRows=section.querySelector("#constructionTakeoffLinesV311 tbody");
    if(takeoffRows){takeoffRows.replaceChildren();section.querySelector(".construction-takeoff-actions-v311 button")?.click()}
    const proposal=section.querySelector(".construction-proposal-preview-v311");
    if(proposal)proposal.hidden=true;
    renderEstimate(section);
  }

  // Canonical pilot is intentionally separate from the session-only estimator.
  // No commercial mutations occur on mount, opening, quotation selection or reload.
  function mountProjectPilot(parent){
    const panel=document.createElement("details");panel.className="construction-breakdown-v311";
    const heading=document.createElement("summary");heading.textContent="Saved projects (private pilot)";
    const note=document.createElement("p");note.textContent="Use an issued quotation and an existing customer acceptance evidence reference. Owner recording is not a verified customer signature.";
    const actions=document.createElement("div");actions.className="construction-actions-v311";
    const button=label=>{const b=document.createElement("button");b.type="button";b.className="construction-button-v311";b.textContent=label;return b};
    const reload=button("Load issued quotations and projects");
    const fields=document.createElement("div");fields.className="construction-fields-v311";
    const quoteWrap=document.createElement("label");quoteWrap.className="construction-field-v311";
    const quoteLabel=document.createElement("span");quoteLabel.textContent="Issued quotation";
    const select=document.createElement("select");quoteWrap.append(quoteLabel,select);
    const evidenceWrap=document.createElement("label");evidenceWrap.className="construction-field-v311";
    const evidenceLabel=document.createElement("span");evidenceLabel.textContent="Acceptance evidence reference";
    const evidence=document.createElement("input");evidence.type="text";evidence.maxLength=90;evidence.autocomplete="off";evidenceWrap.append(evidenceLabel,evidence);
    const confirmWrap=document.createElement("label");
    const confirm=document.createElement("input");confirm.type="checkbox";
    const confirmLabel=document.createElement("span");confirmLabel.textContent="I confirm the customer accepted this exact issued quotation and I hold supporting evidence.";
    confirmWrap.append(confirm,confirmLabel);
    const record=button("Record acceptance"),create=button("Create saved project");
    const status=document.createElement("p");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
    const list=document.createElement("ul");
    fields.append(quoteWrap,evidenceWrap,confirmWrap);actions.append(reload,record,create);panel.append(heading,note,fields,actions,status,list);parent.append(panel);
    let generation=0,scope=null,quotes=[],busy=false,accepted=null;
    const operations=document.createElement("div");operations.className="construction-project-conversion-v311";operations.hidden=true;
    const operationsTitle=document.createElement("h5");operationsTitle.textContent="Manage a saved project";
    function opsField(label,control){
      const wrap=document.createElement("label");wrap.className="construction-field-v311";
      const caption=document.createElement("span");caption.textContent=label;wrap.append(caption,control);return wrap;
    }
    const projectSelect=document.createElement("select"),openProject=button("Open project");
    const currentStatus=document.createElement("p");currentStatus.setAttribute("aria-live","polite");
    const reason=document.createElement("input");reason.type="text";reason.maxLength=400;
    const changeStatus=button("Start / resume / pause");
    const scheduleTitle=document.createElement("h5");scheduleTitle.textContent="Schedule";
    const taskList=document.createElement("ul");
    const taskTitle=document.createElement("input");taskTitle.type="text";taskTitle.maxLength=160;
    const taskStart=document.createElement("input");taskStart.type="date";
    const taskEnd=document.createElement("input");taskEnd.type="date";
    const taskAfter=document.createElement("select");
    const addTask=button("Add scheduled task");
    const diaryTitle=document.createElement("h5");diaryTitle.textContent="Site diary";
    const diaryList=document.createElement("ul");
    const diaryDate=document.createElement("input");diaryDate.type="date";
    const diaryProgress=document.createElement("input");diaryProgress.type="number";diaryProgress.min="0";diaryProgress.max="100";diaryProgress.step="1";
    const diaryNotes=document.createElement("textarea");diaryNotes.maxLength=4000;
    const addEntry=button("Save diary entry");
    const scheduleFields=document.createElement("div");scheduleFields.className="construction-fields-v311";scheduleFields.append(opsField("Task name",taskTitle),opsField("Start date",taskStart),opsField("End date",taskEnd),opsField("After task (optional)",taskAfter));
    const diaryFields=document.createElement("div");diaryFields.className="construction-fields-v311";diaryFields.append(opsField("Report date",diaryDate),opsField("Progress (%)",diaryProgress),opsField("Site notes",diaryNotes));
    operations.append(operationsTitle,opsField("Saved project",projectSelect),openProject,currentStatus,opsField("Reason for status change",reason),changeStatus,scheduleTitle,taskList,scheduleFields,addTask,diaryTitle,diaryList,diaryFields,addEntry);panel.append(operations);
    let savedProjects=[],activeProject=null,currentSchedule=null;
    const option=(value,label)=>{const o=document.createElement("option");o.value=value;o.textContent=label;return o};
    function clearOperations(all=false){
      activeProject=null;currentSchedule=null;currentStatus.textContent="";
      reason.value="";taskTitle.value="";taskStart.value="";taskEnd.value="";taskAfter.replaceChildren();taskList.replaceChildren();
      diaryDate.value="";diaryProgress.value="";diaryNotes.value="";diaryList.replaceChildren();
      if(all){savedProjects=[];projectSelect.replaceChildren();operations.hidden=true;}
    }
    function refreshOperations(){
      const valid=!!activeProject&&!!scope&&!busy;
      projectSelect.disabled=!scope||busy;openProject.disabled=!scope||busy||!savedProjects.some(p=>p.id===projectSelect.value);
      reason.disabled=!valid;changeStatus.disabled=!valid||!reason.value.trim()||!["planned","active","on_hold"].includes(activeProject?.status);
      changeStatus.textContent=activeProject?.status==="active"?"Pause project":activeProject?.status==="on_hold"?"Resume project":"Start project";
      for(const field of [taskTitle,taskStart,taskEnd,taskAfter])field.disabled=!valid||!currentSchedule;
      addTask.disabled=!valid||!currentSchedule||!taskTitle.value.trim()||!taskStart.value||!taskEnd.value||taskStart.value>taskEnd.value||currentSchedule.tasks.length>=100;
      const diaryAllowed=valid&&["active","on_hold"].includes(activeProject?.status);
      for(const field of [diaryDate,diaryProgress,diaryNotes])field.disabled=!diaryAllowed;
      addEntry.disabled=!diaryAllowed||!diaryDate.value||diaryProgress.value===""||!Number.isInteger(Number(diaryProgress.value))||Number(diaryProgress.value)<0||Number(diaryProgress.value)>100||!diaryNotes.value.trim();
    }
    function renderOperations(schedule,diary,projectId){
      if(schedule.ok!==true||diary.ok!==true||schedule.project?.id!==projectId||diary.project?.id!==projectId||schedule.project.revision!==diary.project.revision||schedule.project.status!==diary.project.status||!Array.isArray(schedule.schedule?.tasks)||!Array.isArray(diary.items))throw Error("Project details changed. Reload and review.");
      activeProject=schedule.project;currentSchedule=schedule.schedule;
      currentStatus.textContent="Status: "+String(activeProject.status).replaceAll("_"," ")+" · project revision "+activeProject.revision;
      taskList.replaceChildren();taskAfter.replaceChildren(option("","No dependency"));
      for(const t of currentSchedule.tasks){const li=document.createElement("li");li.textContent=t.title+" · "+t.start+" to "+t.end;taskList.append(li);taskAfter.append(option(t.id,t.title));}
      taskAfter.value="";if(!currentSchedule.tasks.length){const li=document.createElement("li");li.textContent="No scheduled tasks.";taskList.append(li);}
      diaryList.replaceChildren();for(const d of diary.items){const li=document.createElement("li");li.textContent=d.date+" · "+d.progress+"% · "+d.notes;diaryList.append(li);}
      if(!diary.items.length){const li=document.createElement("li");li.textContent="No diary entries.";diaryList.append(li);}
      if(diary.nextCursor){const li=document.createElement("li");li.textContent="Showing first 50 diary entries.";diaryList.append(li);}
    }
    async function projectOperation(kind,payload){
      const projectId=projectSelect.value,g=generation;if(busy||!scope||!savedProjects.some(p=>p.id===projectId))return;
      busy=true;refresh();
      try{
        const me=await session(scope);if(g!==generation||!panel.open)return;
        const base="/api/property/projects/"+encodeURIComponent(projectId);
        if(kind){
          const result=await get(base+"/"+kind,{method:"POST",headers:{"content-type":"application/json","x-csrf-token":me.csrf},body:JSON.stringify(payload)});
          if(result.ok!==true)throw Error("Project operation not confirmed.");
        }
        const schedule=await get(base+"/schedule"),diary=await get(base+"/diary");await session(me.key);
        if(g!==generation||!panel.open||projectSelect.value!==projectId)return;
        renderOperations(schedule,diary,projectId);
        if(kind==="status")reason.value="";
        if(kind==="schedule"){taskTitle.value="";taskStart.value="";taskEnd.value="";}
        if(kind==="diary"){diaryDate.value="";diaryProgress.value="";diaryNotes.value="";}
        status.textContent=kind?"Project update confirmed by the server.":"Saved project loaded.";
      }catch(e){fail(e,g)}finally{if(g===generation){busy=false;refresh();}}
    }
    projectSelect.addEventListener("change",()=>{clearOperations();refresh()});
    openProject.addEventListener("click",()=>projectOperation());
    for(const field of [reason,taskTitle,taskStart,taskEnd,taskAfter,diaryDate,diaryProgress,diaryNotes]){field.addEventListener("input",refresh);field.addEventListener("change",refresh);}
    changeStatus.addEventListener("click",()=>{if(changeStatus.disabled)return;return projectOperation("status",{revision:activeProject.revision,status:activeProject.status==="active"?"on_hold":"active",reason:reason.value.trim()});});
    addTask.addEventListener("click",()=>{if(addTask.disabled)return;const task={id:global.crypto.randomUUID(),title:taskTitle.value.trim(),start:taskStart.value,end:taskEnd.value,dependencies:taskAfter.value?[taskAfter.value]:[]};return projectOperation("schedule",{revision:currentSchedule.revision,projectRevision:activeProject.revision,tasks:[...currentSchedule.tasks,task]});});
    addEntry.addEventListener("click",()=>{if(addEntry.disabled)return;return projectOperation("diary",{entryId:global.crypto.randomUUID(),projectRevision:activeProject.revision,date:diaryDate.value,progress:Number(diaryProgress.value),notes:diaryNotes.value.trim()});});

    const estimatePanel=document.createElement("div");estimatePanel.className="construction-project-conversion-v311";estimatePanel.hidden=true;
    const estimateHeading=document.createElement("h5");estimateHeading.textContent="Working estimates";
    const estimateSelect=document.createElement("select"),loadEstimates=button("Load working estimates"),openEstimate=button("Open estimate"),newEstimate=button("New estimate");
    const historyRevision=document.createElement("input");historyRevision.type="number";historyRevision.min="1";historyRevision.step="1";
    const viewHistory=button("View historical revision"),returnLatest=button("Return to latest revision"),discardEstimate=button("Discard unsaved estimate changes");
    const estimateName=document.createElement("input");estimateName.type="text";estimateName.maxLength=120;
    const estimateScope=document.createElement("textarea");estimateScope.maxLength=4000;
    const estimateExclusions=document.createElement("textarea");estimateExclusions.maxLength=2000;
    const estimateAssumptions=document.createElement("textarea");estimateAssumptions.maxLength=2000;
    const discount=document.createElement("input");discount.type="text";discount.inputMode="decimal";discount.value="0";
    const tax=document.createElement("input");tax.type="text";tax.inputMode="decimal";tax.value="0";
    const estimateFields=document.createElement("div");estimateFields.className="construction-fields-v311";
    estimateFields.append(opsField("Estimate name",estimateName),opsField("Scope of work",estimateScope),opsField("Exclusions",estimateExclusions),opsField("Assumptions",estimateAssumptions),opsField("Discount (P)",discount),opsField("Tax rate (%)",tax));
    const lineList=document.createElement("ul");
    const lineKind=document.createElement("select");lineKind.append(option("material","Material"),option("labour","Labour"),option("other","Other"));lineKind.value="material";
    const lineDescription=document.createElement("input");lineDescription.type="text";lineDescription.maxLength=240;
    const lineUnit=document.createElement("input");lineUnit.type="text";lineUnit.maxLength=20;
    const lineQuantity=document.createElement("input");lineQuantity.type="text";lineQuantity.inputMode="decimal";
    const lineRate=document.createElement("input");lineRate.type="text";lineRate.inputMode="decimal";
    const lineFields=document.createElement("div");lineFields.className="construction-fields-v311";lineFields.append(opsField("Cost type",lineKind),opsField("Line description",lineDescription),opsField("Unit (e.g. m2)",lineUnit),opsField("Quantity",lineQuantity),opsField("Rate (P)",lineRate));
    const addLine=button("Add estimate line"),saveEstimate=button("Save estimate revision"),linkQuote=button("Link selected issued quotation");
    const estimateResult=document.createElement("p");estimateResult.setAttribute("role","status");
    estimatePanel.append(estimateHeading,loadEstimates,opsField("Saved estimate",estimateSelect),openEstimate,newEstimate,opsField("Historical revision number",historyRevision),viewHistory,returnLatest,estimateFields,lineList,lineFields,addLine,saveEstimate,discardEstimate,linkQuote,estimateResult);panel.append(estimatePanel);
    let savedEstimates=[],activeEstimate=null,draftLines=[],estimateDirty=false,historical=false,latestRevision=0;
    const pendingLine=()=>[lineDescription,lineUnit,lineQuantity,lineRate].some(f=>f.value.trim());
    const unsaved=()=>estimateDirty||pendingLine();
    const scaled=(raw,places)=>{
      const v=String(raw).trim(),pattern=new RegExp("^(0|[1-9][0-9]*)(?:\\.[0-9]{1,"+places+"})?$");
      if(!pattern.test(v))return null;const [whole,fraction=""]=v.split(".");
      const value=Number(whole)*10**places+Number(fraction.padEnd(places,"0"));
      return Number.isSafeInteger(value)?value:null;
    };
    const cents=v=>(v/100).toFixed(2);
    function clearEstimateEditor(){
      activeEstimate=null;draftLines=[];estimateDirty=false;historical=false;latestRevision=0;historyRevision.value="";estimateName.value="";estimateScope.value="";estimateExclusions.value="";estimateAssumptions.value="";discount.value="0";tax.value="0";
      lineDescription.value="";lineUnit.value="";lineQuantity.value="";lineRate.value="";lineList.replaceChildren();estimateResult.textContent="";
    }
    function clearEstimates(){
      clearEstimateEditor();savedEstimates=[];estimateSelect.replaceChildren();estimatePanel.hidden=true;
    }
    function dirtyEstimate(){estimateDirty=true;estimateResult.textContent="Unsaved changes – save a new revision.";refresh();}
    function lineValid(){const q=scaled(lineQuantity.value,3),r=scaled(lineRate.value,2);return !!lineDescription.value.trim()&&!!lineUnit.value.trim()&&q!==null&&q>0&&r!==null;}
    function refreshEstimates(){
      estimatePanel.hidden=!scope;const available=!!scope&&!busy,edit=available&&!!activeEstimate&&!historical;
      const blocked=unsaved();
      historyRevision.disabled=!available||blocked||latestRevision<2;historyRevision.max=String(Math.max(1,latestRevision-1));
      viewHistory.disabled=historyRevision.disabled||!(/^[1-9][0-9]*$/.test(historyRevision.value))||Number(historyRevision.value)>=latestRevision;
      returnLatest.disabled=!available||blocked||!historical;discardEstimate.disabled=!available||!blocked;
      loadEstimates.disabled=!available||blocked;newEstimate.disabled=!available||blocked;estimateSelect.disabled=!available||blocked;openEstimate.disabled=!available||blocked||!savedEstimates.some(e=>e.estimate_id===estimateSelect.value);
      for(const field of [estimateName,estimateScope,estimateExclusions,estimateAssumptions,discount,tax,lineKind,lineDescription,lineUnit,lineQuantity,lineRate])field.disabled=!edit;
      addLine.disabled=!edit||!lineValid()||draftLines.length>=100;
      const d=scaled(discount.value,2),t=scaled(tax.value,2);
      saveEstimate.disabled=!edit||pendingLine()||!estimateDirty||!estimateName.value.trim()||!estimateScope.value.trim()||!draftLines.length||d===null||t===null||t>10000;
      const quote=quotes[Number(select.value)];linkQuote.disabled=!edit||blocked||!activeEstimate?.revision||!quote||quote.total_minor!==activeEstimate.totalMinor;
    }
    function displayLines(){
      lineList.replaceChildren();
      draftLines.forEach((l,index)=>{const li=document.createElement("li");li.textContent=l.description+" · "+l.quantityMilli/1000+" "+l.unit+" × "+cents(l.rateMinor)+" BWP";const remove=button("Remove line");remove.addEventListener("click",()=>{if(busy||!activeEstimate||historical)return;draftLines.splice(index,1);displayLines();dirtyEstimate();});if(!historical)li.append(remove);lineList.append(li);});
    }
    function showEstimateList(data){
      if(data.ok!==true||!Array.isArray(data.items))throw Error("Estimate list unavailable.");
      savedEstimates=data.items.filter(e=>typeof e.estimate_id==="string"&&typeof e.name==="string"&&Number.isSafeInteger(e.revision));
      estimateSelect.replaceChildren(option("","Choose estimate"));for(const e of savedEstimates)estimateSelect.append(option(e.estimate_id,e.name+" · revision "+e.revision));estimateSelect.value="";
    }
    function showEstimate(e,id,history=false){
      if(e?.estimateId!==id||!Number.isSafeInteger(e.revision)||!Array.isArray(e.lines)||!Number.isSafeInteger(e.totalMinor))throw Error("Estimate response could not be verified.");
      activeEstimate=e;estimateDirty=false;historical=history;if(!history){latestRevision=e.revision;historyRevision.value="";}
      lineDescription.value="";lineUnit.value="";lineQuantity.value="";lineRate.value="";estimateName.value=e.name;estimateScope.value=e.scope;
      estimateExclusions.value=e.exclusions;estimateAssumptions.value=e.assumptions;discount.value=cents(e.discountMinor);tax.value=cents(e.taxRateBasisPoints);
      draftLines=e.lines.map(l=>({kind:l.kind,description:l.description,unit:l.unit,quantityMilli:l.quantityMilli,rateMinor:l.rateMinor}));displayLines();
      estimateResult.textContent=(history?"Read-only historical revision ":"Saved revision ")+e.revision+" · total "+cents(e.totalMinor)+" BWP.";
    }
    async function estimateAction(action){
      if(busy||!scope)return;const g=generation;busy=true;refresh();
      try{
        const me=await session(scope);if(g!==generation||!panel.open)return;
        let result,id=activeEstimate?.estimateId;const requestedRevision=Number(historyRevision.value);
        if(action==="list"){result=await get("/api/property/estimates");}
        if(action==="open"){id=estimateSelect.value;result=await get("/api/property/estimates/"+encodeURIComponent(id));}
        if(action==="history"||action==="latest"){result=await get("/api/property/estimates/"+encodeURIComponent(id)+(action==="history"?"?revision="+requestedRevision:""));}
        if(action==="save"){
          const content={name:estimateName.value.trim(),scope:estimateScope.value.trim(),exclusions:estimateExclusions.value.trim(),assumptions:estimateAssumptions.value.trim(),lines:draftLines,discountMinor:scaled(discount.value,2),taxRateBasisPoints:scaled(tax.value,2)};
          result=await get("/api/property/estimates/"+encodeURIComponent(id),{method:"POST",headers:{"content-type":"application/json","x-csrf-token":me.csrf},body:JSON.stringify({revision:activeEstimate.revision,content})});
        }
        if(action==="link"){
          const q=quotes[Number(select.value)];
          result=await get("/api/property/estimates/"+encodeURIComponent(id)+"/link",{method:"POST",headers:{"content-type":"application/json","x-csrf-token":me.csrf},body:JSON.stringify({revision:activeEstimate.revision,quoteId:q.id,quoteRevision:q.revision,totalMinor:q.total_minor})});
          if(result?.link?.estimateId!==id||result.link.quoteId!==q.id||result.link.revision!==activeEstimate.revision||result.link.quoteRevision!==q.revision||result.link.status!=="linked_not_accepted")throw Error("Quotation link could not be verified.");
        }
        await session(me.key);if(g!==generation||!panel.open)return;
        if(result?.ok!==true)throw Error("Estimate operation not confirmed.");
        if(action==="list"){showEstimateList(result);estimateResult.textContent="Estimate list loaded.";}
        if(action==="save"&&result.estimate?.revision!==activeEstimate.revision+1)throw Error("Estimate revision could not be verified.");
        if(action==="history"){if(result.estimate?.revision!==requestedRevision)throw Error("Historical revision could not be verified.");showEstimate(result.estimate,id,true);}
        if(action==="open"||action==="save"||action==="latest")showEstimate(result.estimate,id);
        if(action==="link")estimateResult.textContent="Exact issued quotation linked. Customer acceptance remains a separate step.";
      }catch(e){fail(e,g)}finally{if(g===generation){busy=false;refresh();}}
    }
    loadEstimates.addEventListener("click",()=>{if(!loadEstimates.disabled)return estimateAction("list");});
    historyRevision.addEventListener("input",refresh);
    viewHistory.addEventListener("click",()=>{if(!viewHistory.disabled)return estimateAction("history");});
    returnLatest.addEventListener("click",()=>{if(!returnLatest.disabled)return estimateAction("latest");});
    discardEstimate.addEventListener("click",()=>{if(discardEstimate.disabled)return;clearEstimateEditor();estimateResult.textContent="Unsaved changes discarded. Open a saved estimate to continue.";refresh();});
    heading.addEventListener("click",event=>{if(panel.open&&unsaved()){event.preventDefault();estimateResult.textContent="Save or discard unsaved changes before closing.";}});
    estimateSelect.addEventListener("change",refresh);
    openEstimate.addEventListener("click",()=>{if(!openEstimate.disabled)return estimateAction("open");});
    newEstimate.addEventListener("click",()=>{if(newEstimate.disabled)return;clearEstimateEditor();activeEstimate={estimateId:global.crypto.randomUUID(),revision:0};estimateDirty=true;estimateResult.textContent="New working estimate – not yet saved.";refresh();});
    for(const field of [estimateName,estimateScope,estimateExclusions,estimateAssumptions,discount,tax])field.addEventListener("input",dirtyEstimate);
    for(const field of [lineKind,lineDescription,lineUnit,lineQuantity,lineRate])field.addEventListener("input",refresh);
    addLine.addEventListener("click",()=>{if(addLine.disabled)return;draftLines.push({kind:lineKind.value,description:lineDescription.value.trim(),unit:lineUnit.value.trim(),quantityMilli:scaled(lineQuantity.value,3),rateMinor:scaled(lineRate.value,2)});lineDescription.value="";lineUnit.value="";lineQuantity.value="";lineRate.value="";displayLines();dirtyEstimate();});
    saveEstimate.addEventListener("click",()=>{if(!saveEstimate.disabled)return estimateAction("save");});
    linkQuote.addEventListener("click",()=>{if(!linkQuote.disabled)return estimateAction("link");});

    function clear(){
      generation++;scope=null;quotes=[];accepted=null;busy=false;
      select.replaceChildren();evidence.value="";confirm.checked=false;list.replaceChildren();status.textContent="";clearOperations(true);clearEstimates();
      refresh();
    }
    function refresh(){
      const selected=quotes[Number(select.value)];const valid=!!selected&&scope!==null;
      reload.disabled=busy||unsaved();select.disabled=busy||!scope;evidence.disabled=busy||!valid;confirm.disabled=busy||!valid;
      record.disabled=busy||!valid||!confirm.checked||!/^[A-Za-z0-9_-]{1,90}$/.test(evidence.value);
      create.disabled=busy||!valid||accepted!==selected;refreshOperations();refreshEstimates();
    }
    const exactScope=me=>me?.user?.id&&me?.user?.tenantId&&me.user.role==="owner"&&me.user.onboardingComplete===true&&!me.landingPath&&me.csrfToken?JSON.stringify([me.user.tenantId,me.user.id]):null;
    let propertyApi=null;
    async function get(path,options={}){
      if(!propertyApi){
        if(typeof global.BW?.api?.createClient!=="function")throw Error("Project service is not available. Reload the workspace.");
        propertyApi=global.BW.api.createClient({retries:0});
      }
      try{return await propertyApi.request(path,{cache:"no-store",...options});}
      catch(error){
        throw Error(error?.status===404||error?.code==="api_transport_unavailable"?"Private project pilot is not available.":error?.status===409?"The record changed or cannot be updated. Reload and review it.":error?.status===403||error?.status===401?"Session or permission changed. Reload.":"Project service unavailable. Reload and verify records before submitting again.");
      }
    }
    async function session(expected){
      const me=await get("/api/auth/me"),key=exactScope(me);
      if(!key||(expected&&key!==expected))throw Error("Session or permission changed. Reload.");
      return {key,csrf:me.csrfToken};
    }
    function showProjects(data){
      if(!Array.isArray(data.items))throw Error("Project list unavailable.");
      list.replaceChildren();clearOperations(true);projectSelect.append(option("","Choose a saved project"));
      for(const p of data.items){
        if(typeof p.id!=="string"||typeof p.quote_id!=="string"||!Number.isSafeInteger(p.total_minor))continue;
        const reference=quotes.find(q=>q?.id===p.quote_id)?.number||p.quote_id;
        savedProjects.push(p);projectSelect.append(option(p.id,reference+" · "+String(p.status).replaceAll("_"," ")));
        const li=document.createElement("li");li.textContent=reference+" · "+(p.total_minor/100).toFixed(2)+" BWP · "+String(p.status);list.append(li);
      }
      operations.hidden=savedProjects.length===0;projectSelect.value="";
      if(!data.items.length){const li=document.createElement("li");li.textContent="No saved projects.";list.append(li);}
      if(data.nextCursor){const li=document.createElement("li");li.textContent="Showing first 50 saved projects.";list.append(li);}
    }
    function fail(e,g){if(g!==generation)return;clear();status.textContent=e instanceof Error?e.message:"Project service unavailable.";}
    reload.addEventListener("click",async()=>{
      if(reload.disabled)return;clear();const g=generation;busy=true;refresh();status.textContent="Loading private project records…";
      try{
        const me=await session(),projects=await get("/api/property/projects"),documents=await get("/api/quotation/documents");
        await session(me.key);if(g!==generation||!panel.open)return;
        if(!Array.isArray(documents.items))throw Error("Issued quotations unavailable.");
        quotes=documents.items.filter(q=>q.kind==="quote"&&q.status==="issued"&&typeof q.id==="string"&&typeof q.number==="string"&&Number.isSafeInteger(q.revision)&&q.revision>0&&Number.isSafeInteger(q.total_minor)&&q.total_minor>0);
        scope=me.key;const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Choose issued quotation";select.append(placeholder);
        quotes.forEach((q,i)=>{const option=document.createElement("option");option.value=String(i+1);option.textContent=q.number+" · "+(q.total_minor/100).toFixed(2)+" BWP · revision "+q.revision;select.append(option)});
        // Index zero is intentionally not selectable until a quotation is chosen.
        quotes.unshift(null);select.value="";showProjects(projects);status.textContent=quotes.length>1?"Choose the exact issued quotation.":"No issued quotations found in the recent quotation list.";
      }catch(e){fail(e,g)}finally{if(g===generation){busy=false;refresh();}}
    });
    select.addEventListener("change",()=>{accepted=null;confirm.checked=false;evidence.value="";refresh()});
    evidence.addEventListener("input",()=>{accepted=null;refresh()});confirm.addEventListener("change",refresh);
    async function mutate(accept){
      const selected=quotes[Number(select.value)],g=generation;
      if(busy||!scope||!selected||(accept?!confirm.checked||!/^[A-Za-z0-9_-]{1,90}$/.test(evidence.value):accepted!==selected))return;
      busy=true;refresh();
      const ref={quoteId:selected.id,revision:selected.revision,totalMinor:selected.total_minor};
      if(accept)ref.evidenceRef=evidence.value;
      try{
        const me=await session(scope);if(g!==generation||!panel.open)return;
        const result=await get("/api/property/projects"+(accept?"/acceptance":""),{method:"POST",headers:{"content-type":"application/json","x-csrf-token":me.csrf},body:JSON.stringify(ref)});
        await session(me.key);if(g!==generation||!panel.open)return;
        if(result.ok!==true)throw Error("Project operation not confirmed.");
        if(accept){if(result.quoteId!==selected.id||result.quoteRevision!==selected.revision||result.totalMinor!==selected.total_minor||result.status!=="accepted"||result.attestation!=="owner_recorded")throw Error("Acceptance response could not be verified.");accepted=selected;status.textContent="Owner acceptance recorded. Create the saved project when ready.";}
        else{
          if(!result.project||result.project.quote_id!==selected.id||result.project.quote_revision!==selected.revision||result.project.total_minor!==selected.total_minor)throw Error("Project response could not be verified.");
          const projects=await get("/api/property/projects");await session(me.key);
          if(g!==generation||!panel.open)return;showProjects(projects);status.textContent="Saved project confirmed by the server.";accepted=null;
        }
      }catch(e){fail(e,g)}finally{if(g===generation){busy=false;refresh();}}
    }
    record.addEventListener("click",()=>mutate(true));create.addEventListener("click",()=>mutate(false));
    panel.addEventListener("toggle",()=>{if(!panel.open)clear()});
    clear();
  }

  function mountProperty(){
    const view=document.getElementById(PROPERTY_ID);
    if(!view)return false;
    if(view.querySelector(".property-construction-v311"))return true;
    loadStyles();

    const section=document.createElement("section");
    section.className="property-construction-v311";
    section.dataset.propertyConstructionRelease=RELEASE;
    section.setAttribute("aria-label","Construction and development estimator");

    const head=document.createElement("div");
    head.className="construction-head-v311";
    const copy=document.createElement("div");
    const eyebrow=document.createElement("span");eyebrow.className="construction-eyebrow-v311";eyebrow.textContent="PROPERTY · CONSTRUCTION";
    const title=document.createElement("h3");title.textContent="Estimate a build before you commit";
    const intro=document.createElement("p");intro.textContent="Turn confirmed area and cost assumptions into a development budget, stress case and Thebe review. No market rate is invented for you.";
    copy.append(eyebrow,title,intro);
    const badge=document.createElement("span");badge.className="construction-badge-v311";badge.textContent="Assumption-based";
    head.append(copy,badge);

    const layout=document.createElement("div");layout.className="construction-layout-v311";
    const form=document.createElement("div");form.className="construction-form-v311";
    const fields=document.createElement("div");fields.className="construction-fields-v311";
    fields.append(
      makeField({id:"constructionProjectNameV311",label:"Project name",type:"text",placeholder:"e.g. Matsiloje house"}),
      makeSelect("constructionProjectTypeV311","Project type",[["residential","Residential build"],["extension","Extension"],["renovation","Renovation"],["commercial","Commercial / fit-out"]]),
      makeField({id:"constructionAreaV311",label:"Floor area (m²)",placeholder:"e.g. 310",step:"0.1"}),
      makeField({id:"constructionRateV311",label:"Confirmed construction rate (P/m²)",placeholder:"Enter your rate",helper:"Use a quote, QS rate or your own verified benchmark."}),
      makeField({id:"constructionPrelimV311",label:"Preliminaries (%)",placeholder:"0",step:"0.1"}),
      makeField({id:"constructionFeesV311",label:"Professional fees (%)",placeholder:"0",step:"0.1"}),
      makeField({id:"constructionContingencyV311",label:"Contingency (%)",placeholder:"0",step:"0.1"}),
      makeField({id:"constructionTaxV311",label:"VAT / tax assumption (%)",placeholder:"0",step:"0.1",helper:"Enter only a rate you have confirmed applies."}),
      makeField({id:"constructionLandV311",label:"Land / existing property cost (P)",placeholder:"Optional"}),
      makeField({id:"constructionBudgetV311",label:"Budget ceiling (P)",placeholder:"Optional"})
    );
    const actions=document.createElement("div");actions.className="construction-actions-v311";
    const pull=document.createElement("button");pull.type="button";pull.className="construction-button-v311 alt";pull.textContent="Use property purchase price";pull.addEventListener("click",()=>pullPropertyPrice(section));
    const clear=document.createElement("button");clear.type="button";clear.className="construction-button-v311 ghost";clear.textContent="Reset";clear.addEventListener("click",()=>reset(section));
    actions.append(pull,clear);
    form.append(fields,actions);

    const takeoff=document.createElement("div");takeoff.className="construction-takeoff-v311";
    const takeoffTitle=document.createElement("b");takeoffTitle.textContent="Measurement takeoff";
    const takeoffHelp=document.createElement("p");takeoffHelp.textContent="Enter measured length × width × quantity and a waste allowance. The calculated area can be added to the estimate as an m² line. Check site dimensions before ordering.";
    const takeoffTable=document.createElement("table");takeoffTable.id="constructionTakeoffLinesV311";
    const takeoffHead=document.createElement("thead"),takeoffHeader=document.createElement("tr");
    for(const label of ["Measurement / room","Length (m)","Width (m)","Qty","Waste %","Net + waste (m²)",""]){const th=document.createElement("th");th.textContent=label;takeoffHeader.append(th)}takeoffHead.append(takeoffHeader);
    const takeoffBody=document.createElement("tbody");takeoffTable.append(takeoffHead,takeoffBody);
    const addTakeoffRow=(item={})=>{
      const row=document.createElement("tr");
      const cell=control=>{const td=document.createElement("td");td.append(control);row.append(td)};
      const field=(label,value,type="number")=>{const input=document.createElement("input");input.type=type;input.value=String(value??(type==="number"?0:""));input.setAttribute("aria-label",label);if(type==="number"){input.min="0";input.step="0.01"}return input};
      const name=field("Measurement name",item.name||"","text");
      const length=field("Length in metres",item.length);
      const width=field("Width in metres",item.width);
      const quantity=field("Quantity",item.quantity??1);
      const waste=field("Waste percentage",item.waste??10);
      const total=document.createElement("strong");total.className="construction-takeoff-total-v311";total.textContent="0.00";
      const remove=document.createElement("button");remove.type="button";remove.className="construction-button-v311 ghost";remove.textContent="Remove";remove.addEventListener("click",()=>{row.remove();renderTakeoff()});
      cell(name);cell(length);cell(width);cell(quantity);cell(waste);cell(total);cell(remove);takeoffBody.append(row);
      [length,width,quantity,waste].forEach(input=>input.addEventListener("input",renderTakeoff));
      return row;
    };
    const takeoffActions=document.createElement("div");takeoffActions.className="construction-takeoff-actions-v311";
    const addTakeoff=document.createElement("button");addTakeoff.type="button";addTakeoff.className="construction-button-v311 alt";addTakeoff.textContent="＋ Add measurement";
    const transferTakeoff=document.createElement("button");transferTakeoff.type="button";transferTakeoff.className="construction-button-v311 alt";transferTakeoff.textContent="Add measured areas to estimate";
    const renderTakeoff=()=>{
      takeoffBody.querySelectorAll("tr").forEach(row=>{
        const inputs=row.querySelectorAll("input");
        const area=numberValue(inputs[1]?.value)*numberValue(inputs[2]?.value)*numberValue(inputs[3]?.value);
        const waste=Math.min(100,numberValue(inputs[4]?.value))/100;
        const total=row.querySelector(".construction-takeoff-total-v311");
        if(total)total.textContent=(area*(1+waste)).toFixed(2);
      });
    };
    addTakeoff.addEventListener("click",()=>{addTakeoffRow();renderTakeoff()});
    transferTakeoff.addEventListener("click",()=>{
      const lines=[...takeoffBody.querySelectorAll("tr")].map(row=>{
        const inputs=row.querySelectorAll("input");
        const area=numberValue(inputs[1]?.value)*numberValue(inputs[2]?.value)*numberValue(inputs[3]?.value);
        const waste=Math.min(100,numberValue(inputs[4]?.value))/100;
        return {description:String(inputs[0]?.value||"Measured area").trim(),quantity:area*(1+waste),unit:"m²",rate:0};
      }).filter(line=>line.description&&line.quantity>0);
      lines.forEach(line=>appendLine(line));
      renderEstimate(section);
    });
    takeoffActions.append(addTakeoff,transferTakeoff);takeoff.append(takeoffTitle,takeoffHelp,takeoffTable,takeoffActions);
    addTakeoffRow();
    const schedule=document.createElement("div");schedule.className="construction-estimate-schedule-v311";
    const scheduleHead=document.createElement("div");scheduleHead.className="construction-schedule-head-v311";
    const scheduleTitle=document.createElement("b");scheduleTitle.textContent="Itemised estimate / bill of quantities";
    const scheduleNote=document.createElement("p");scheduleNote.textContent="Enter measured quantities and verified unit rates. If itemised lines are added, their subtotal replaces the area × rate base to avoid double-counting.";
    const template=document.createElement("select");template.className="construction-template-v311";template.setAttribute("aria-label","Load estimate template");
    for(const [value,label] of [["","Choose estimate template"],["renovation","Renovation starter"],["maintenance","Maintenance starter"],["fitout","Commercial fit-out starter"]]){const option=document.createElement("option");option.value=value;option.textContent=label;template.append(option)}
    template.addEventListener("change",()=>{
      const presets={
        renovation:[["Site protection and preparation",1,"lot",0],["Strip-out and disposal",1,"lot",0],["Surface repairs",1,"lot",0],["Floor and wall finishes",1,"lot",0],["Painting",1,"lot",0],["Electrical and plumbing adjustments",1,"lot",0],["Final cleaning and handover",1,"lot",0]],
        maintenance:[["Inspection and diagnosis",1,"lot",0],["Materials and replacement parts",1,"lot",0],["Repair labour",1,"day",0],["Testing and sign-off",1,"lot",0]],
        fitout:[["Partitions and doors",1,"lot",0],["Floor finishes",1,"m²",0],["Ceiling and lighting",1,"lot",0],["Electrical and data",1,"lot",0],["Painting and finishes",1,"lot",0],["Testing and handover",1,"lot",0]]
      };
      const rows=presets[template.value];if(!rows)return;
      tbody.replaceChildren();
      for(const [description,quantity,unit,rate] of rows)appendLine({description,quantity,unit,rate});
      renderEstimate(section);
    });
    const addLine=document.createElement("button");addLine.type="button";addLine.className="construction-button-v311 alt";addLine.textContent="＋ Add estimate line";
    const table=document.createElement("table");table.id="constructionEstimateLinesV311";
    const thead=document.createElement("thead"),header=document.createElement("tr");
    for(const label of ["Description","Qty","Unit","Unit rate (P)","Line total",""]){const th=document.createElement("th");th.textContent=label;header.append(th)}thead.append(header);
    const tbody=document.createElement("tbody");table.append(thead,tbody);
    const appendLine=(item={})=>{
      const row=document.createElement("tr");
      const cell=control=>{const td=document.createElement("td");td.append(control);row.append(td)};
      const textInput=(label,value)=>{const input=document.createElement("input");input.type="text";input.value=String(value??"");input.dataset.estimateDescription="true";input.setAttribute("aria-label",label);return input};
      const numberInput=(label,value)=>{const input=document.createElement("input");input.type="number";input.min="0";input.step="0.01";input.value=String(value??0);input.setAttribute("aria-label",label);return input};
      const description=textInput("Estimate item description",item.description||"");
      const quantity=numberInput("Estimate quantity",item.quantity??1);quantity.dataset.estimateQuantity="true";
      const unit=document.createElement("select");
      for(const value of ["unit","m²","m³","m","kg","bag","hour","day","lot"]){const option=document.createElement("option");option.value=value;option.textContent=value;unit.append(option)}
      unit.value=item.unit||"unit";unit.dataset.estimateUnit="true";unit.setAttribute("aria-label","Estimate unit");
      const rate=numberInput("Estimate unit rate in pula",item.rate??0);rate.dataset.estimateRate="true";
      const total=document.createElement("strong");total.className="construction-line-total-v311";total.textContent=money(numberValue(quantity.value)*numberValue(rate.value));
      const remove=document.createElement("button");remove.type="button";remove.className="construction-button-v311 ghost";remove.textContent="Remove";remove.setAttribute("aria-label","Remove estimate line");remove.addEventListener("click",()=>{row.remove();renderEstimate(section)});
      cell(description);cell(quantity);cell(unit);cell(rate);cell(total);cell(remove);tbody.append(row);
      return row;
    };
    appendLine();
    addLine.addEventListener("click",()=>{appendLine();renderEstimate(section)});
    scheduleHead.append(scheduleTitle,template,addLine);schedule.append(scheduleHead,scheduleNote,table);
    const workflow=document.createElement("div");workflow.className="construction-workflow-v311";
    const workflowTitle=document.createElement("h4");workflowTitle.textContent="Client proposal & project control";
    const workflowIntro=document.createElement("p");workflowIntro.textContent="Prepare a client proposal, record a decision, then create a local project plan with payment milestones and cost tracking. This planning preview stores workflow data in this browser session. Saved projects use the separate issued-quotation pilot below.";
    const proposalGrid=document.createElement("div");proposalGrid.className="construction-workflow-grid-v311";
    const addWorkflowField=(id,label,type,placeholder)=>{const wrap=document.createElement("label");wrap.className="construction-workflow-field-v311";const caption=document.createElement("span");caption.textContent=label;const input=document.createElement("input");input.id=id;input.type=type||"text";input.placeholder=placeholder||"";wrap.append(caption,input);proposalGrid.append(wrap);return input};
    addWorkflowField("constructionClientNameV311","Client / organisation","text","Client name");
    addWorkflowField("constructionClientContactV311","Client contact","text","Email or phone");
    addWorkflowField("constructionProjectLocationV311","Project location","text","Town / site");
    const validity=addWorkflowField("constructionProposalValidityV311","Proposal validity (days)","number","14");validity.value="14";validity.min="1";validity.max="365";
    const scopeWrap=document.createElement("label");scopeWrap.className="construction-workflow-field-v311 construction-scope-field-v311";const scopeLabel=document.createElement("span");scopeLabel.textContent="Scope, exclusions and assumptions";const scope=document.createElement("textarea");scope.id="constructionScopeNotesV311";scope.rows=3;scope.placeholder="Describe inclusions, exclusions, site access, client-supplied materials and required approvals.";scopeWrap.append(scopeLabel,scope);proposalGrid.append(scopeWrap);
    const proposalActions=document.createElement("div");proposalActions.className="construction-takeoff-actions-v311";
    const proposalButton=document.createElement("button");proposalButton.type="button";proposalButton.className="construction-button-v311 alt";proposalButton.textContent="Prepare client proposal";
    const proposalStatus=document.createElement("span");proposalStatus.className="construction-workflow-status-v311";proposalStatus.textContent="Proposal not generated";
    const preview=document.createElement("article");preview.className="construction-proposal-preview-v311";preview.hidden=true;
    const pHead=document.createElement("div");pHead.className="construction-proposal-head-v311";const pBrand=document.createElement("b");pBrand.textContent="THEBE DESK · PROPERTY PROPOSAL";const pTotal=document.createElement("strong");pTotal.dataset.proposalTotal="";pHead.append(pBrand,pTotal);
    const pClient=document.createElement("p");pClient.append(document.createTextNode("Prepared for: "));const pClientValue=document.createElement("b");pClientValue.dataset.proposalClient="";pClient.append(pClientValue);
    const pProject=document.createElement("p");pProject.append(document.createTextNode("Project: "));const pProjectValue=document.createElement("b");pProjectValue.dataset.proposalProject="";pProject.append(pProjectValue);
    const pLocation=document.createElement("p");pLocation.append(document.createTextNode("Location: "));const pLocationValue=document.createElement("span");pLocationValue.dataset.proposalLocation="";pLocation.append(pLocationValue);
    const pContact=document.createElement("p");pContact.append(document.createTextNode("Contact: "));const pContactValue=document.createElement("span");pContactValue.dataset.proposalContact="";pContact.append(pContactValue);
    const pScopeTitle=document.createElement("b");pScopeTitle.textContent="Scope, exclusions and assumptions";const pScope=document.createElement("p");pScope.dataset.proposalScope="";
    const pValidity=document.createElement("p");pValidity.append(document.createTextNode("Proposal validity: "));const pValidityValue=document.createElement("b");pValidityValue.dataset.proposalValidity="";pValidity.append(pValidityValue);preview.append(pHead,pClient,pProject,pLocation,pContact,pScopeTitle,pScope,pValidity);
    // Session-only guard: approval must bind to the exact prepared estimate and proposal fields.
    let preparedSnapshot=null, recordedDecision=null, convertedSnapshot=null;
    const snapshot=current=>JSON.stringify([current.name,current.type,current.area,current.rate,current.prelim,current.fees,current.contingency,current.tax,current.land,current.lineItems,current.clientName,current.clientContact,current.projectLocation,current.proposalValidity,current.scopeNotes]);
    proposalButton.addEventListener("click",()=>{const current=values(),result=estimate(current);if(!result){proposalStatus.textContent="Complete an itemised estimate or enter floor area and a confirmed rate first.";return}if(!current.clientName){proposalStatus.textContent="Enter the client name first.";document.getElementById("constructionClientNameV311")?.focus();return}if(preparedSnapshot!==snapshot(current)){recordedDecision=null;convertedSnapshot=null;}preparedSnapshot=snapshot(current);preview.hidden=false;preview.querySelector("[data-proposal-client]").textContent=current.clientName;preview.querySelector("[data-proposal-location]").textContent=current.projectLocation||"Not specified";preview.querySelector("[data-proposal-contact]").textContent=current.clientContact||"Not specified";preview.querySelector("[data-proposal-project]").textContent=current.name||"Property works";preview.querySelector("[data-proposal-total]").textContent=money(result.allIn);preview.querySelector("[data-proposal-validity]").textContent=(Math.max(1,numberValue(current.proposalValidity)||14))+" days";preview.querySelector("[data-proposal-scope]").textContent=current.scopeNotes||"Scope to be confirmed in the attached estimate and agreed project documents.";proposalStatus.textContent="Proposal preview prepared. Review terms and figures before sharing.";});
    const printProposal=document.createElement("button");printProposal.type="button";printProposal.className="construction-button-v311 ghost";printProposal.textContent="Print / save proposal";printProposal.addEventListener("click",()=>{if(preview.hidden||preparedSnapshot!==snapshot(values())){proposalStatus.textContent="Prepare an updated proposal preview first.";return}global.print()});proposalActions.append(proposalButton,printProposal,proposalStatus);
    const approval=document.createElement("div");approval.className="construction-approval-row-v311";const approvalTitle=document.createElement("h5");approvalTitle.textContent="Client approval record";
    const approvalFields=document.createElement("div");approvalFields.className="construction-workflow-grid-v311";
    const approvalNameWrap=document.createElement("label");approvalNameWrap.className="construction-workflow-field-v311";const approvalNameLabel=document.createElement("span");approvalNameLabel.textContent="Client representative";const approvalName=document.createElement("input");approvalName.id="constructionApprovalNameV311";approvalName.placeholder="Full name";approvalNameWrap.append(approvalNameLabel,approvalName);approvalFields.append(approvalNameWrap);
    const approvalDateWrap=document.createElement("label");approvalDateWrap.className="construction-workflow-field-v311";const approvalDateLabel=document.createElement("span");approvalDateLabel.textContent="Decision date";const approvalDate=document.createElement("input");approvalDate.id="constructionApprovalDateV311";approvalDate.type="date";approvalDateWrap.append(approvalDateLabel,approvalDate);approvalFields.append(approvalDateWrap);
    const approvalStatusWrap=makeSelect("constructionApprovalStatusV311","Decision",[["pending","Pending"],["approved","Approved"],["declined","Declined"]]);approvalFields.append(approvalStatusWrap);
    const approvalButton=document.createElement("button");approvalButton.type="button";approvalButton.className="construction-button-v311 alt";approvalButton.textContent="Record client decision";const approvalStatus=document.createElement("span");approvalStatus.className="construction-workflow-status-v311";approvalStatus.textContent="No decision recorded";
    approvalButton.addEventListener("click",()=>{const name=approvalName.value.trim(),date=approvalDate.value,status=document.getElementById("constructionApprovalStatusV311").value;if(!preparedSnapshot||preparedSnapshot!==snapshot(values())){approvalStatus.textContent="Prepare the current proposal before recording a decision.";return}if(status==="pending"){approvalStatus.textContent="Select Approved or Declined first.";return}if(status==="approved"&&(!name||!date)){approvalStatus.textContent="Enter the client representative and decision date.";return}recordedDecision={snapshot:preparedSnapshot,name,date,status};approvalStatus.textContent=(status==="approved"?"Approval":"Decline")+" recorded locally for "+(name||"client")+" on "+(date||"date not supplied")+". This is not a verified electronic signature.";renderEstimate(section)});
    approval.append(approvalTitle,approvalFields,approvalButton,approvalStatus);
    const project=document.createElement("div");project.className="construction-project-conversion-v311";const projectTitle=document.createElement("h5");projectTitle.textContent="Project plan & contractor payments";const projectNote=document.createElement("p");projectNote.textContent="Convert an approved estimate into a local project plan draft. Set payment milestones and compare actual costs. No payment is initiated."; 
    const projectStatusWrap=makeSelect("constructionProjectStatusV311","Project status",[["not-created","Not created"],["draft","Project draft created"],["active","Active project"],["on-hold","On hold"],["completed","Completed"]]);
    const convert=document.createElement("button");convert.type="button";convert.className="construction-button-v311";convert.textContent="Create project plan from approved estimate";const projectMessage=document.createElement("span");projectMessage.className="construction-workflow-status-v311";projectMessage.textContent="Project not created";
    const milestoneTable=document.createElement("table");milestoneTable.id="constructionMilestonesV311";const mHead=document.createElement("thead"),mRow=document.createElement("tr");for(const label of ["Milestone","Share (%)","Payment amount (P)","Paid (P)"]){const th=document.createElement("th");th.textContent=label;mRow.append(th)}mHead.append(mRow);const mBody=document.createElement("tbody");milestoneTable.append(mHead,mBody);
    const addMilestone=(name,percent)=>{const row=document.createElement("tr");const nameInput=document.createElement("input");nameInput.type="text";nameInput.value=name;nameInput.dataset.milestoneName="";const percentInput=document.createElement("input");percentInput.type="number";percentInput.min="0";percentInput.step="0.01";percentInput.value=String(percent);percentInput.dataset.milestonePercent="";const paidInput=document.createElement("input");paidInput.type="number";paidInput.min="0";paidInput.step="0.01";paidInput.value="0";paidInput.dataset.milestonePaid="";for(const input of [nameInput,percentInput]){const td=document.createElement("td");td.append(input);row.append(td)}const amount=document.createElement("td");amount.className="construction-milestone-amount-v311";amount.textContent="—";row.append(amount);const paid=document.createElement("td");paid.append(paidInput);row.append(paid);mBody.append(row)};
    addMilestone("Deposit / mobilisation",20);addMilestone("Materials / procurement",40);addMilestone("Work progress",30);addMilestone("Practical completion",10);
    const paymentSummary=document.createElement("div");paymentSummary.className="construction-payment-summary-v311";const paymentTotal=document.createElement("b");const paymentNote=document.createElement("span");paymentNote.textContent="Milestone shares should total 100%; confirm actual terms with the client.";paymentSummary.append(paymentTotal,paymentNote);
    const actualWrap=document.createElement("label");actualWrap.className="construction-workflow-field-v311";const actualLabel=document.createElement("span");actualLabel.textContent="Actual costs incurred to date (P)";const actual=document.createElement("input");actual.id="constructionActualCostV311";actual.type="number";actual.min="0";actual.step="0.01";actual.value="0";actualWrap.append(actualLabel,actual);
    const variance=document.createElement("div");variance.className="construction-payment-summary-v311";const varianceText=document.createElement("b");const varianceHelp=document.createElement("span");varianceHelp.textContent="Positive variance means under estimate; negative means over estimate.";variance.append(varianceText,varianceHelp);
    const renderCommercial=()=>{const current=values(),result=estimate(current);let allocation=0;mBody.querySelectorAll("tr").forEach(row=>{const percent=numberValue(row.querySelector("[data-milestone-percent]")?.value);allocation+=percent;const amount=row.querySelector(".construction-milestone-amount-v311");if(amount)amount.textContent=money((result?.allIn||0)*percent/100)});paymentTotal.textContent="Milestone allocation: "+allocation.toFixed(1)+"%";paymentTotal.dataset.valid=Math.abs(allocation-100)<0.01?"true":"false";varianceText.textContent=result?"Cost variance: "+signedMoney(result.allIn-current.actualCost):"Cost variance: add estimate first";};
    mBody.addEventListener("input",renderCommercial);actual.addEventListener("input",renderCommercial);
    convert.addEventListener("click",()=>{const current=values(),result=estimate(current);if(!result){projectMessage.textContent="Complete an estimate first.";return}if(!recordedDecision||recordedDecision.snapshot!==snapshot(current)||recordedDecision.status!=="approved"||current.approvalStatus!=="approved"||recordedDecision.name!==current.approvalName||recordedDecision.date!==current.approvalDate){projectMessage.textContent="Record client approval with representative name and date first.";return}if(convertedSnapshot===recordedDecision.snapshot){projectMessage.textContent="A local project plan already exists for this proposal.";return}convertedSnapshot=recordedDecision.snapshot;document.getElementById("constructionProjectStatusV311").value="draft";projectMessage.textContent="Local project plan draft created. Confirm dates, contractor, scope and payment terms before work starts.";renderCommercial();renderEstimate(section)});
    project.append(projectTitle,projectNote,projectStatusWrap,convert,projectMessage,milestoneTable,paymentSummary,actualWrap,variance);
    workflow.append(workflowTitle,workflowIntro,proposalGrid,proposalActions,preview,approval,project);
    mountProjectPilot(workflow);
    const results=document.createElement("div");results.className="construction-results-v311";
    const resultHead=document.createElement("div");resultHead.className="construction-result-head-v311";
    const ring=document.createElement("div");ring.className="construction-readiness-ring-v311";ring.setAttribute("role","img");
    const ringValue=document.createElement("strong");ringValue.className="construction-readiness-value-v311";ringValue.textContent="0%";ring.append(ringValue);
    const resultCopy=document.createElement("div");
    const resultTitle=document.createElement("b");resultTitle.textContent="Estimate readiness";
    const status=document.createElement("span");status.className="construction-status-v311";status.textContent="Add area and a confirmed rate per m²";
    resultCopy.append(resultTitle,status);
    resultHead.append(ring,resultCopy);

    const primary=document.createElement("div");primary.className="construction-primary-v311";
    primary.append(metric("Project cost","construction-total-v311","Before land / existing property cost"),metric("All-in development cost","construction-allin-v311","Project cost plus land / existing property cost"),metric("Cost per m²","construction-psm-v311","Project cost ÷ floor area"),metric("+10% rate stress","construction-stress-v311","All-in cost if the construction rate rises 10%"));

    const breakdown=document.createElement("details");breakdown.className="construction-breakdown-v311";
    const summary=document.createElement("summary");summary.textContent="Cost breakdown";
    const grid=document.createElement("div");grid.className="construction-breakdown-grid-v311";
    grid.append(metric("Base works","construction-works-v311"),metric("Preliminaries","construction-prelim-v311"),metric("Professional fees","construction-fees-v311"),metric("Contingency","construction-contingency-v311"),metric("VAT / tax assumption","construction-tax-v311"),metric("Budget headroom","construction-headroom-v311"));
    breakdown.append(summary,grid);

    const ai=document.createElement("button");ai.type="button";ai.className="construction-ai-v311";ai.textContent="Refine estimate with Thebe";ai.addEventListener("click",()=>askThebe(section));
    const caution=document.createElement("p");caution.className="construction-caution-v311";caution.textContent="Planning estimate only. Quantities, rates, taxes, fees and professional scopes remain subject to confirmed quotations and professional review.";
    results.append(resultHead,primary,breakdown,ai,caution);
    layout.append(form,results);
    section.append(head,takeoff,schedule,workflow,layout);

    const valuation=view.querySelector("#propertyValuationServicePanel");
    const portfolio=view.querySelector("#propertyPortfolioWorkspace");
    if(valuation)valuation.insertAdjacentElement("beforebegin",section);
    else if(portfolio)portfolio.insertAdjacentElement("afterend",section);
    else view.append(section);

    section.addEventListener("input",()=>{renderEstimate(section);renderCommercial()});
    section.addEventListener("change",()=>{renderEstimate(section);renderCommercial()});
    restore(section);
    renderCommercial();
    return true;
  }

  function regionalPrompt(){
    const prompt="Help me assess Thebe Desk regional expansion from Botswana into Namibia and then other African markets. Use only verified or connected market, regulatory, property, construction, labour and procurement information. Separate live coverage from planned coverage, identify the highest-value datasets to add next, and do not present unsourced market estimates as facts.";
    if(typeof global.openThebeFromHome==="function")global.openThebeFromHome(prompt,false);
  }

  function mountMarket(){
    const view=document.getElementById(MARKET_ID);
    if(!view)return false;
    if(view.querySelector(".africa-market-foundation-v311"))return true;
    loadStyles();
    const section=document.createElement("section");
    section.className="africa-market-foundation-v311";
    section.dataset.africaMarketRelease=RELEASE;
    const head=document.createElement("div");head.className="africa-market-head-v311";
    const copy=document.createElement("div");
    const eyebrow=document.createElement("span");eyebrow.className="construction-eyebrow-v311";eyebrow.textContent="MARKET · AFRICA EXPANSION";
    const title=document.createElement("h3");title.textContent="Grow the intelligence layer without another top-level module";
    const intro=document.createElement("p");intro.textContent="Botswana remains the live proof market, Namibia is next, and broader African coverage can expand country by country as governed sources are connected.";
    copy.append(eyebrow,title,intro);
    const ask=document.createElement("button");ask.type="button";ask.className="construction-button-v311";ask.textContent="Plan regional coverage with Thebe";ask.addEventListener("click",regionalPrompt);
    head.append(copy,ask);
    const cards=document.createElement("div");cards.className="africa-market-cards-v311";
    const data=[
      ["Botswana","Live foundation","Compliance, business and property context remain the operating baseline."],
      ["Namibia","Next rollout","Reuse the same source-governed model before activating country-specific intelligence."],
      ["Africa","Expand by evidence","Add regulatory, property, construction, labour and procurement sources country by country."]
    ];
    for(const [name,status,detail] of data){
      const card=document.createElement("div");card.className="africa-market-card-v311";
      const label=document.createElement("span");label.textContent=status;
      const heading=document.createElement("b");heading.textContent=name;
      const text=document.createElement("p");text.textContent=detail;
      card.append(label,heading,text);
      cards.append(card);
    }
    const note=document.createElement("p");note.className="construction-caution-v311";note.textContent="This is the product coverage foundation, not a claim that full Africa-wide live intelligence is already available.";
    section.append(head,cards,note);
    view.prepend(section);
    return true;
  }

  function mountAll(){
    const property=mountProperty();
    const market=mountMarket();
    return property&&market;
  }

  function install(){
    loadStyles();
    mountAll();
    if(typeof MutationObserver!=="function")return;
    const root=document.getElementById("mainContent")||document.body||document.documentElement;
    if(!root)return;
    const observer=new MutationObserver(()=>mountAll());
    observer.observe(root,{childList:true,subtree:true});
  }

  if(typeof global.whenThebeWorkspaceReady==="function")global.whenThebeWorkspaceReady(install);
  else if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",install,{once:true});
  else install();
})(window);
