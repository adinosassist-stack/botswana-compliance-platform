/**
 * Private, source-only Lovely quotation customization / print preview.
 * No route is mounted, no network requests, no customer issuance, no storage.
 * The original SHA-pinned two-page contract PDF remains untouched.
 */
import {prepareDocumentPdf,sharePreparedDocumentPdf} from "./essentials-document-share.mjs";
import {
 QUOTATION_CUSTOM_DEFAULT_COPY,QUOTATION_CUSTOM_MAX_ITEMS,
 quotationCustomSample,quotationCustomFormatMoney,quotationDraftAmounts,quotationCustomerRows,validateQuotationCustomPage
} from "./quotation-customizable-page-model.mjs?v=quotation-combined-717";

const css=[
 ".qcp-shell{display:grid;grid-template-columns:minmax(265px,340px) minmax(0,1fr);gap:16px;font:13px/1.45 system-ui,sans-serif;color:#192634;background:#f0f2f5;padding:14px}",
 ".qcp-shell *{box-sizing:border-box}",
 ".qcp-sidebar{background:#fff;border:1px solid #d9dfe6;border-radius:12px;padding:16px;display:grid;align-content:start;gap:11px;max-height:calc(100vh - 28px);overflow-y:auto}",
 ".qcp-sidebar h2{font-size:18px;margin:0}",
 ".qcp-sidebar p{margin:0;color:#526274}",
 ".qcp-sidebar details{border:1px solid #dce1e7;border-radius:8px;padding:10px}",
 ".qcp-sidebar summary{font-weight:700;cursor:pointer}",
 ".qcp-editor-grid{display:grid;gap:8px;margin-top:10px}",
 ".qcp-editor-grid label{display:grid;gap:3px;font-weight:600;font-size:12px}",
 ".qcp-editor-grid input,.qcp-editor-grid textarea{width:100%;min-width:0;font:inherit;color:#152335;border:1px solid #9eadbd;border-radius:6px;padding:7px 8px;background:#fff}",
 ".qcp-editor-grid textarea{resize:vertical;min-height:140px}",
 ".qcp-line-row{display:grid;grid-template-columns:1fr 58px 87px 31px;gap:5px;align-items:end;border-bottom:1px solid #e1e5e9;padding-bottom:7px}",
 ".qcp-commercial-editor{grid-template-columns:minmax(0,1fr);background:#fff;padding:0;container-type:inline-size}",
 ".qcp-commercial-editor .qcp-sidebar{border:0;border-radius:0;max-height:none;min-width:0;padding:0;container:quotation-editor / inline-size}",
 ".qcp-commercial-editor[data-mode=terms] .qcp-terms-section textarea{min-height:280px;line-height:1.55}",
 "#quotations .qcp-commercial-editor[data-mode=terms] .qcp-terms-section textarea{min-height:280px!important}",
 ".qcp-commercial-editor .qcp-sidebar details{border:0;border-radius:0;border-top:1px solid #e3e6e9;padding:12px 0}",
 ".qcp-commercial-editor :is(.qcp-line-row,.qcp-line-head){grid-template-columns:minmax(72px,1fr) minmax(64px,1fr) minmax(100px,2fr) 48px 52px 76px 78px 85px 36px}",
 ".qcp-commercial-editor .qcp-line-row select{border:1px solid #9eadbd;background:#fff;color:#152335;font:inherit;padding:7px 4px;width:100%}",
 ".qcp-commercial-editor .qcp-line-row :is(input,select,button){border-radius:2px;min-height:36px}",
 ".qcp-commercial-editor [hidden]{display:none}",
 ".qcp-commercial-editor[data-mode=edit] .qcp-terms-section,.qcp-commercial-editor[data-mode=terms] .qcp-sidebar>:not(.qcp-terms-section){display:none}",
 ".qcp-commercial-editor .qcp-line-head{display:grid;gap:5px;padding:7px 0;border-bottom:1px solid #c9cdd1;font-weight:650;color:#444b50}",
 ".qcp-commercial-editor .qcp-items-grid{gap:3px}",
 ".qcp-commercial-editor .qcp-line-row{align-items:center;padding-bottom:4px}",
 ".qcp-group-totals{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0;padding:8px 0;border-top:1px solid #dce1e7}.qcp-group-totals div{display:flex;gap:6px}.qcp-group-totals dd{margin:0;font-weight:650}",
 ".qcp-line-amount{font-variant-numeric:tabular-nums;text-align:right;overflow-wrap:anywhere}",
 ".qcp-commercial-editor .qcp-line-row label{position:relative;margin:0}",
 ".qcp-commercial-editor .qcp-line-row label>span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
 ".qcp-commercial-editor .qcp-basic .qcp-editor-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 16px}",
 ".qcp-commercial-editor .qcp-basic summary,.qcp-commercial-editor .qcp-items summary{font-size:16px;color:#192634}",
 ".qcp-commercial-editor .qcp-basic input{min-height:44px}",
 "@container(max-width:420px){.qcp-commercial-editor .qcp-basic .qcp-editor-grid label:first-of-type{grid-column:1/-1}}",
 "@container(max-width:620px){.qcp-commercial-editor .qcp-basic .qcp-editor-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}",
 ".qcp-mode{padding:10px 16px;background:#282d32}",
 ".qcp-mode button[aria-pressed=true]{box-shadow:inset 0 0 0 1px #fff}",
 ".qcp-mode button[aria-pressed=true]{border-color:#282d32;background:#282d32;color:#fff}",
 ".qcp-mode button:last-child:not([aria-pressed]){margin-left:auto;background:#a91d28;border-color:#a91d28;color:#fff}",
 ".qcp-commercial-editor .qcp-mode{background:#fff;border-bottom:1px solid #e3e6e9;padding:0;gap:8px}",
 ".qcp-commercial-editor .qcp-mode button[aria-pressed]{flex:0 1 auto;min-height:44px;border:0;border-bottom:2px solid transparent;border-radius:0;background:#fff;padding:8px 12px;color:#50575d}",
 ".qcp-commercial-editor .qcp-mode button[aria-pressed=true]{border-bottom-color:#2563eb;color:#174c9d;font-weight:700;box-shadow:none}",
 ".qcp-commercial-editor .qcp-mode button:focus-visible{outline:2px solid #2563eb;outline-offset:-2px}",
 ".qcp-commercial-editor .qcp-mode button:last-child:not([aria-pressed]){background:#2563eb;border-color:#2563eb;color:#fff}",
 ".qcp-commercial-editor .qcp-costing{padding:10px 0;border-top:1px solid #c9cdd1;color:#343a40;font-weight:650}",
 "@container(max-width:780px){.qcp-commercial-editor .qcp-line-head{display:none}.qcp-commercial-editor .qcp-line-row{grid-template-columns:repeat(2,minmax(0,1fr));padding:10px 0}.qcp-commercial-editor .qcp-line-row label>span{position:static;width:auto;height:auto;clip-path:none;white-space:normal}.qcp-commercial-editor .qcp-line-row label:nth-child(3){grid-column:1/-1}.qcp-commercial-editor .qcp-line-row :is(input,select,button){min-height:44px}}",
 "@media print{.qcp-commercial-editor .qcp-mode{display:none!important}.qcp-commercial-editor .qcp-stage[hidden]{display:block}}",
 ".qcp-commercial-editor .qcp-item-options{display:block;min-height:44px}",
 ".qcp-commercial-editor .qcp-items-grid:not(.qcp-show-item-options) .qcp-optional-item-field{display:none}",
 ".qcp-commercial-editor .qcp-items-grid:not(.qcp-show-item-options) :is(.qcp-line-row,.qcp-line-head){grid-template-columns:minmax(140px,1fr) 56px 90px 90px 36px}",
 ".qcp-commercial-editor .qcp-line-row textarea{width:100%;min-width:0;resize:vertical;min-height:44px;font:inherit}",
 "#appShell .qcp-commercial-editor .qcp-line-row textarea{min-height:56px!important;height:56px;line-height:1.3}",
 ".qcp-commercial-editor .qcp-line-remove{width:36px;min-width:0;justify-self:end}",
 "@container(max-width:780px){.qcp-commercial-editor .qcp-line-remove{width:44px;min-width:44px;min-height:44px}}",
 ".qcp-commercial-editor :is(input,textarea,select):focus-visible{outline:2px solid #596574;outline-offset:2px}",
 "@container(max-width:780px){.qcp-item-options{display:block;min-height:44px}.qcp-items-grid:not(.qcp-show-item-options) .qcp-optional-item-field{display:none}.qcp-commercial-editor .qcp-items-grid:not(.qcp-show-item-options) .qcp-line-row{grid-template-columns:repeat(2,minmax(0,1fr))}.qcp-commercial-editor .qcp-line-row{padding:6px 0}}",
 ".qcp-line-row input{width:100%;min-width:0}",
 ".qcp-line-row button{padding:5px 3px}",
 ".qcp-shell button{cursor:pointer;padding:8px 10px;border-radius:7px;background:#fff;border:1px solid #afbdc9;color:#182735;font:inherit}",
 ".qcp-shell button[data-primary]{background:#bd1116;border-color:#bd1116;color:#fff;font-weight:700}",
 ".qcp-shell button:disabled{opacity:.5;cursor:not-allowed}",
 ".qcp-first-value-guide{border:1px solid #d0dce9;border-radius:10px;padding:12px;background:#f8fafc;display:grid;gap:8px;min-width:0}",
 ".qcp-first-value-guide h3{font-size:15px;margin:0;color:#17314d}",
 ".qcp-guide-list{margin:0;padding:0;list-style:none;display:grid;gap:6px}",
 ".qcp-first-value-guide .qcp-guide-button{min-height:44px;width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere}",
 ".qcp-first-value-guide .qcp-guide-button[aria-current=step]{border:2px solid #245887;font-weight:750}",
 ".qcp-guide-feedback{margin:0;overflow-wrap:anywhere;color:#23476a}",
 ".qcp-guide-invoice{margin:0;padding-top:8px;border-top:1px solid #d0dce9;color:#405367;overflow-wrap:anywhere}",
 ".qcp-actions{display:flex;flex-wrap:wrap;gap:7px}",
 ".qcp-hint{font-size:12px;color:#66717e}",
 ".qcp-status{font-size:12px;color:#3f5c75;min-height:22px;overflow-wrap:anywhere}",
 ".qcp-status:focus{outline:2px solid #245887;outline-offset:3px}",
 ".qcp-stage{display:grid;justify-items:center;align-content:start;gap:18px;min-width:0;overflow:auto}",
 "@media(max-width:900px){.qcp-actions button{min-height:44px;flex:1 1 155px;touch-action:manipulation}.qcp-status{font-size:13px}}",
 ".qcp-page{width:min(100%,794px);min-height:1055px;background:#fff;position:relative;box-shadow:0 3px 15px #17233220;padding:35px 35px 66px;display:flex;flex-direction:column;gap:16px;color:#1b1b1b}",
 ".qcp-watermark{position:absolute;top:8px;left:35px;color:#9a1318;font-size:10px;letter-spacing:.6px;font-weight:750}",
 ".qcp-masthead{display:flex;justify-content:space-between;align-items:center;gap:20px;border-bottom:2px solid #d20c15;padding-bottom:12px;min-height:116px}",
 ".qcp-brand{font-size:26px;font-weight:800;max-width:55%;min-width:0;line-height:1.12}",
 ".qcp-issuer{font-size:11px;font-weight:600;margin-top:4px}",
 ".qcp-brand img{display:block;max-height:105px;max-width:100%;object-fit:contain;object-position:left center}",
 ".qcp-heading{font-size:23px;background:#d10d16;color:white;font-weight:800;padding:8px 17px;max-width:50%;text-align:right}",
 ".qcp-meta{display:grid;grid-template-columns:1.45fr 1fr;gap:10px}",
 ".qcp-meta section{background:#f2f3f5;padding:9px 12px;min-width:0}",
 ".qcp-meta h3{margin:0 0 5px;color:#c00912;font-size:12px;text-transform:uppercase}",
 ".qcp-meta p{margin:3px 0;overflow-wrap:anywhere}",
 ".qcp-page table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px}",
 ".qcp-page th{background:#bd1018;color:#fff;text-align:left;padding:7px 6px}",
 ".qcp-page td{border-bottom:1px solid #d9dde1;padding:6px;overflow-wrap:anywhere}",
 ".qcp-page th:nth-child(1){width:47%}",
 ".qcp-page th:nth-child(2){width:12%}",
 ".qcp-page th:nth-child(3){width:20%}",
 ".qcp-page th:nth-child(4){width:21%}",
 ".qcp-number{text-align:right;font-variant-numeric:tabular-nums}",
 ".qcp-totals{width:45%;margin-left:auto;font-size:12px}",
 ".qcp-totals p{margin:0;padding:7px 8px;display:flex;justify-content:space-between;gap:10px}",
 ".qcp-totals .qcp-grand{background:#bd1018;color:white;font-weight:750}",
 ".qcp-pay{border-top:1px solid #e0e3e6;padding-top:9px;font-size:11px}",
 ".qcp-pay h3{font-size:12px;margin:0 0 6px}",
 ".qcp-pay p{margin:3px 0;overflow-wrap:anywhere}",
 ".qcp-note{margin:0;font-size:12px}",
 ".qcp-page-footer{margin-top:auto;border-top:2px solid #d20c15;padding-top:9px;display:grid;gap:5px;font-size:10px}",
 ".qcp-contact{font-weight:700;overflow-wrap:anywhere}",
 ".qcp-terms{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;line-height:1.55;flex:1}",
 ".qcp-terms-warning{color:#ab141a;font-size:11px;font-weight:700}",
 ".qcp-signature{font-size:11px;border-top:1px solid #dfe3e6;padding-top:14px}",
 "@media(max-width:900px){.qcp-shell{grid-template-columns:minmax(0,1fr)}.qcp-sidebar{max-height:none;min-width:0}.qcp-page{min-height:930px;min-width:0;padding:24px 18px 52px;overflow-wrap:anywhere}.qcp-masthead{gap:8px}.qcp-brand{font-size:18px}.qcp-heading{font-size:16px;padding:5px 8px;overflow-wrap:anywhere}.qcp-page table{font-size:9px}.qcp-page th,.qcp-page td{padding:4px;overflow-wrap:anywhere}.qcp-totals{width:60%}.qcp-stage{min-width:0;overflow-x:hidden}}",
 "@media print{@page{size:A4;margin:0}html,body{margin:0!important;padding:0!important;background:#fff!important}.qcp-shell{display:block;padding:0;background:#fff}.qcp-sidebar{display:none!important}.qcp-stage{display:block;overflow:visible}.qcp-page{font-family:Arial,Helvetica,sans-serif;page-break-after:always;break-after:page;box-shadow:none;margin:0;width:210mm;height:297mm;min-height:0;padding:13mm 13mm 17mm}.qcp-page:last-child{page-break-after:auto;break-after:auto}.qcp-watermark{top:5mm;left:13mm}.qcp-brand img{max-height:26mm}.qcp-page table{font-size:9pt}.qcp-page td{padding:4pt}.qcp-terms{font-size:9pt}}",
 ".qcp-commercial-editor .qcp-preview-caption{margin:0;color:#50575d;font:600 12px/1.4 system-ui,sans-serif;justify-self:start}",
 ".qcp-commercial-editor .qcp-preview-empty{margin:0;padding:24px;color:#50575d;background:#fff}",
 "@media screen{.qcp-commercial-editor .qcp-stage{padding:16px;background:#f3f4f6;gap:16px}.qcp-commercial-editor .qcp-page{width:794px;min-height:1123px;padding:35px 35px 66px;zoom:var(--qcp-preview-scale,1);font:13px/1.45 Arial,sans-serif}.qcp-commercial-editor .qcp-page table{font-size:11px}.qcp-commercial-editor .qcp-brand{font-size:26px}.qcp-commercial-editor .qcp-heading{font-size:23px}}",
 ".qcp-commercial-editor .qcp-masthead{border-color:#2563eb}.qcp-commercial-editor .qcp-heading{background:transparent;color:#20262c;padding:0}.qcp-commercial-editor .qcp-meta section{background:#f7f8fa}.qcp-commercial-editor .qcp-meta h3{color:#475569}.qcp-commercial-editor .qcp-page th{background:#f1f4f8;color:#20262c;border-bottom:1px solid #d9dfe6}.qcp-commercial-editor .qcp-grand{background:#edf3ff;color:#174c9d;border-top:1px solid #b9c9e5}.qcp-commercial-editor .qcp-page-footer{border-color:#2563eb}",
 ".qcp-preview-value-label{display:none}",
 `@media screen{
   @container (max-width:760px){
     .qcp-commercial-editor .qcp-stage{padding:8px;gap:12px}
     .qcp-commercial-editor .qcp-page{width:100%;min-height:0;padding:20px 12px;gap:14px;zoom:1;font-size:15px}
     .qcp-commercial-editor .qcp-watermark{position:static;font-size:11px}
     .qcp-commercial-editor .qcp-masthead{min-height:0;align-items:start;gap:8px;flex-wrap:wrap}
     .qcp-commercial-editor .qcp-brand{font-size:21px;max-width:100%}
     .qcp-commercial-editor .qcp-heading{font-size:19px;max-width:100%;text-align:left}
     .qcp-commercial-editor .qcp-meta{grid-template-columns:1fr}
     .qcp-commercial-editor .qcp-page :is(table,tbody){display:block}
     .qcp-commercial-editor .qcp-page thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
     .qcp-commercial-editor .qcp-page tbody tr{
       display:grid;grid-template-columns:minmax(0,.7fr) repeat(2,minmax(0,1.15fr));
       gap:6px;padding:9px 0;border-bottom:1px solid #d9dde1
     }
     .qcp-commercial-editor .qcp-page td{min-width:0;padding:0;border:0;font-size:14px;text-align:start}
     .qcp-commercial-editor .qcp-page td:first-child{grid-column:1/-1;font-size:15px}
     .qcp-commercial-editor .qcp-preview-value-label{display:block;font-size:12px;font-weight:650;color:#475569}
     .qcp-commercial-editor .qcp-totals{width:100%;font-size:15px}
     .qcp-commercial-editor .qcp-totals strong{text-align:right}
     .qcp-commercial-editor .qcp-page :is(.qcp-pay,.qcp-note,.qcp-terms,.qcp-signature){font-size:14px}
     .qcp-commercial-editor .qcp-page :is(.qcp-issuer,.qcp-page-footer){font-size:13px}
   }
 }`,
 "@media print{.qcp-commercial-editor .qcp-preview-caption,.qcp-commercial-editor .qcp-preview-empty{display:none!important}.qc-layout .qcp-commercial-editor>.qcp-sidebar{display:none!important}.qc-layout .qcp-commercial-editor>.qcp-stage{max-height:none!important;overflow:visible!important;padding:0!important}.qcp-commercial-editor .qcp-page{zoom:1!important}}"
].join("\n");

const elt=(tag,cls="",text=null)=>{
 const element=document.createElement(tag);
 if(cls)element.className=cls;
 if(text!==null)element.textContent=String(text);
 return element;
};
const line=(box,text)=>{const p=elt("p","",text);box.append(p);return p};
const label=(name,value,onChange,large=false)=>{
 const wrapper=elt("label"),caption=elt("span","",name);
 const field=elt(large?"textarea":"input");
 if(!large)field.type="text";
 field.value=String(value??"");
 field.addEventListener("input",()=>onChange(field.value));
 wrapper.append(caption,field);
 return wrapper;
};
const details=(heading,open=false)=>{
 const element=elt("details");element.open=open;
 element.append(elt("summary","",heading));
 const content=elt("div","qcp-editor-grid");element.append(content);
 return {element,content};
};
/**
 * First-value guidance for the existing quotation print editor.
 * This guide deliberately has no API, storage, issuance or completion authority.
 * It must never turn a local PDF/JSON export into a server-saved business record.
 */
function mountFirstValueGuide(sidebar,actions,{basic,itemsSection,termsSection,print,customerReady}){
 const guide=elt("section","qcp-first-value-guide");
 guide.id="qcp-first-value-guide";
 guide.setAttribute("role","region");
 guide.setAttribute("aria-label","First quotation walkthrough");
 const title=elt("h3","","Your first quotation — guided steps");
 const intro=elt("p","qcp-hint",
  "Follow these steps to prepare and review a quotation. Progress here is local guidance, not a saved Thebe Desk record.");
 const list=elt("ol","qcp-guide-list");
 const feedback=elt("p","qcp-guide-feedback","");
 feedback.id="qcp-first-value-status";
 // Keep the existing quotation-draft save status as the sole role=status region.
 feedback.setAttribute("aria-live","polite");
 feedback.setAttribute("aria-atomic","true");
 let step=0;
 const focusArea=(section,selector)=>{
  section.element.open=true;
  const target=section.content.querySelector(selector)||section.element.querySelector("summary");
  target?.focus({preventScroll:true});
  const reduced=typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target?.scrollIntoView?.({block:"nearest",behavior:reduced?"instant":"smooth"});
 };
 const steps=[
  {label:"1. Enter customer details",action:()=>focusArea(basic,"input")},
  {label:"2. Review items and BWP prices",action:()=>focusArea(itemsSection,"input")},
  {label:"3. Check quotation terms",action:()=>focusArea(termsSection,"textarea")},
  {label:"4. Review print / PDF options",action:()=>{print.focus({preventScroll:true});print.scrollIntoView?.({block:"nearest"});}}
 ];
 const buttons=steps.map((entry,index)=>{
  const li=elt("li"),button=elt("button","qcp-guide-button",entry.label);
  button.type="button";
  button.addEventListener("click",()=>{
   step=index;
   buttons.forEach((node,i)=>{
    if(i===index)node.setAttribute("aria-current","step");
    else node.removeAttribute("aria-current");
   });
   entry.action();
   feedback.textContent="Step "+(index+1)+" of 4 selected. "+
    (index===3?"A browser PDF or local JSON export is not a saved or issued quotation.":
     "Complete the highlighted section and review the document.");
  });
  li.append(button);list.append(li);return button;
 });
 buttons[0].setAttribute("aria-current","step");
 const invoice=elt("p","qcp-guide-invoice",
  "A quotation PDF does not create an invoice.");
 guide.append(title,intro,list,feedback,invoice);
 sidebar.insertBefore(guide,actions);
 return Object.freeze({
  update({validated=false,blocker="",error=false}={}){
   const message=error?"Fix the invalid fields before printing. No record was saved.":
    !validated?"Complete the quotation fields; no record was saved.":
    customerReady&&blocker?"Customer-ready print is blocked: "+blocker+" No record was saved.":
    customerReady?"Ready for local print review only. Nothing was saved, sent or issued.":
    "Sample preview only. Nothing was saved, sent or issued.";
   // Announce input-validation changes without changing focus or selecting steps.
   if(feedback.textContent!==message)feedback.textContent=message;
  }
 });
}

/** Customer-ready printing never uses the untouched sample or an unentered account. */
function customerReadyBlocker(q){
 if(!q.termsText.trim())return "Enter the full contract terms.";
 if(/^(?:DEMO|SAMPLE|TEST)(?:[-\s]|$)/i.test(q.quoteNumber)||
    q.customerName.trim().toLowerCase()==="sample customer"||
    q.customerPhone.trim()==="+267 71 000 000")
    return "Replace the sample quote number and customer details before printing.";
 if(!/^[0-9]{1,34}$/.test(q.copy.bankAccount))
    return "Enter and verify the bank account number (digits only).";
 return "";
}
/** Explicit additional capability required; this does NOT mount automatically. */
export function mountQuotationCustomizablePage(root,{capability,initial,issuerName,defaultBankAccount,documentMode="preview",documentKind="quote",commercialMode=false,onSend,onModeChange,onDraftChange}={}){
 if(!root||typeof root.replaceChildren!=="function")throw Error("invalid_quotation_custom_root");
 if(documentMode!=="preview"&&documentMode!=="customer")throw Error("invalid_quotation_document_mode");
 const customerReady=documentMode==="customer";
 if(customerReady&&capability?.canPrepareCustomerQuotation!==true)
    throw Error("quotation_customer_ready_disabled");
 if(capability?.enabled!==true||capability?.authenticated!==true||
    capability?.canEditQuotations!==true||
    capability?.canCustomizeQuotationPreview!==true)
    throw Error("quotation_custom_preview_disabled");
 const makeSample=()=> {
  const sample=quotationCustomSample();
  if(defaultBankAccount)sample.copy.bankAccount=defaultBankAccount;
  return sample;
 };
 const state=initial===undefined?makeSample():JSON.parse(JSON.stringify(initial));
 let checked;try{checked=validateQuotationCustomPage(state)}catch(error){if(!commercialMode)throw error;}
 let logoUrl=null,logoWidth=32,logoX=0,disposed=false,logoRevision=0;
 let selectedPdf=null,shareRevision=0,shareBusy=false;
 let layoutObserver=null,syncLayout=()=>{};
 const shell=elt("section","qcp-shell");
 if(commercialMode)shell.classList.add("qcp-commercial-editor");
 const sidebar=elt(commercialMode?"section":"aside","qcp-sidebar"),stage=elt("div","qcp-stage");
 const style=elt("style");style.textContent=css;
 const nonce=document.querySelector("script[nonce],style[nonce]")?.nonce;
 if(nonce)style.nonce=nonce;
 sidebar.append(elt("h2","",commercialMode?(documentKind==="invoice"?"Invoice details":"Quotation details"):customerReady?"Customer quotation":"Quotation customization"),
  elt("p","qcp-hint",customerReady?
   "Customer-ready print mode. Verify the customer, amounts, account and full terms before sharing. Printing does not send or save a quotation.":
   "PRIVATE PREVIEW ONLY. All wording can be edited. This is not a customer quotation or the approved two-page contract."));
 const status=elt("div","qcp-status",""),actions=elt("div","qcp-actions");status.id="qcp-print-status";status.setAttribute("aria-live","polite");
 const print=elt("button","",customerReady&&!commercialMode?"Print customer quotation / Save PDF":"Print / Save PDF");print.type="button";print.dataset.primary="";
 const printHelp=details("How to save as PDF on your phone");
 printHelp.content.append(elt("p","qcp-hint","Android Chrome: tap Print / Save PDF, then select Save as PDF in the destination menu. iPhone Safari: tap Print / Save PDF and use the Share / Print options. Some in-app browsers cannot open print dialogs: open this page in Chrome or Safari first. Printing does not save or send a quote to Thebe Desk."));
 const reset=elt("button","","Reset sample");reset.type="button";
 const download=elt("button","","Export draft JSON");download.type="button";
 const importButton=elt("button","","Import draft JSON");importButton.type="button";
 const importInput=elt("input");importInput.type="file";importInput.accept=".json,application/json";
 importInput.hidden=true;importInput.setAttribute("aria-label","Import quotation draft JSON file");
 const choosePdf=elt("button","","Choose saved PDF to share");choosePdf.type="button";
 const sharePdf=elt("button","","Share selected PDF (WhatsApp)");sharePdf.type="button";sharePdf.disabled=true;
 const pdfInput=elt("input");pdfInput.type="file";pdfInput.accept=".pdf,application/pdf";pdfInput.hidden=true;
 pdfInput.setAttribute("aria-label","Choose the quotation PDF saved on this device");
 const draftTools=details("Draft tools");
 const draftActions=elt("div","qcp-actions");
 draftActions.append(download,importButton,reset,importInput);
 draftTools.content.append(draftActions);
 actions.append(print);
 if(customerReady&&!commercialMode){
  actions.append(choosePdf,sharePdf,pdfInput);
  printHelp.content.append(elt("p","qcp-hint","After saving the quotation as a PDF, choose that exact saved file, verify its contents, and tap Share selected PDF. Choose WhatsApp in the system share sheet. The editor cannot directly retrieve the browser-generated print file."));
 }
 const basic=details("Quotation and customer details",true);
 if(commercialMode)basic.element.classList.add("qcp-basic");
 const referenceFields=[["quoteNumber","Quote number"],["issueDate","Date (YYYY-MM-DD)"]];
 const customerFields=[["customerName","Customer name"],["customerPhone",commercialMode?"Phone / WhatsApp number":"Customer number"],["location","Installation/location"]];
 for(const [key,name] of commercialMode?[...customerFields,...referenceFields]:[...referenceFields,...customerFields]){
  const field=label(name,state[key],v=>{state[key]=v;refresh()});
  if(commercialMode&&key==="quoteNumber"){
   const input=field.querySelector("input");input.maxLength=40;
   input.setAttribute("aria-describedby","qcp-number-help");
  }
  if(commercialMode&&key==="customerPhone")field.querySelector("input").type="tel";
  if(commercialMode&&key==="issueDate")field.querySelector("input").type="date";
  basic.content.append(field);
 }
 if(commercialMode){const help=elt("p","qcp-hint","Enter your own reference, or leave DRAFT for automatic numbering. QT- and INV- followed by digits are reserved for automatic numbers.");help.id="qcp-number-help";basic.content.append(help)}
 basic.content.append(label("Discount (P)",state.discount,v=>{state.discount=v;refresh()}));
 const taxField=label("Tax rate (%)",state.taxRate??"",v=>{state.taxRate=v||"0";refresh()});
 if(commercialMode)basic.content.append(taxField);
 const costing=elt("p","qcp-costing");
 const itemsSection=details("Items and prices",true);
 if(commercialMode)itemsSection.element.classList.add("qcp-items");
 const itemsRoot=elt("div","qcp-editor-grid"),add=elt("button","","Add line item");add.type="button";
 const lineAmounts=[],groupTotals=elt("dl","qcp-group-totals");
 groupTotals.setAttribute("aria-label","Line item group subtotals");
 function drawItemInputs(){
  itemsRoot.replaceChildren();lineAmounts.length=0;
  if(commercialMode){
   const headings=elt("div","qcp-line-head");
   headings.setAttribute("aria-hidden","true");
   for(const caption of ["Group","Type","Description","Qty","Unit","Unit price","Internal cost","Amount",""]){
    headings.append(elt("span",["Group","Type","Unit","Internal cost"].includes(caption)?"qcp-optional-item-field":"",caption));
   }
   itemsRoot.append(headings);
  }
  state.items.forEach((item,index)=>{
   const row=elt("div","qcp-line-row");
   const desc=elt(commercialMode?"textarea":"input");if(commercialMode){desc.rows=2;desc.maxLength=100;}desc.value=item.description;desc.setAttribute("aria-label","Description "+(index+1));
   const qty=elt("input");qty.value=item.quantity;qty.setAttribute("aria-label","Qty "+(index+1));
   const price=elt("input");price.value=item.unitPrice;price.setAttribute("aria-label","Price "+(index+1));
   const remove=elt("button",commercialMode?"qcp-line-remove":"","×");remove.type="button";remove.setAttribute("aria-label","Remove line "+(index+1));
   desc.addEventListener("input",()=>{item.description=desc.value;refresh()});
   qty.addEventListener("input",()=>{item.quantity=qty.value;refresh()});
   price.addEventListener("input",()=>{item.unitPrice=price.value;refresh()});
   remove.addEventListener("click",()=>{
    if(state.items.length===1)return;
    state.items.splice(index,1);drawItemInputs();refresh();
   });
   if(commercialMode){
    function itemField(key,name,decimal=false){
     const field=label(name,item[key]??"",v=>{item[key]=v;refresh()});
     field.querySelector("input").inputMode=decimal?"decimal":"text";
     return field;
    }
    function labelled(name,field){
     const wrapper=elt("label");
     wrapper.append(elt("span","",name),field);
     return wrapper;
    }
    const kind=elt("select");
    for(const [value,name] of [["","Choose type"],["product","Product"],["service","Service"]]){
     const option=elt("option","",name);option.value=value;kind.append(option);
    }
    kind.value=item.kind??"";
    kind.addEventListener("change",()=>{item.kind=kind.value;refresh()});
    qty.inputMode="numeric";price.inputMode="decimal";
    const amount=elt("output","qcp-line-amount","—");
    amount.setAttribute("aria-label","Line amount "+(index+1));lineAmounts.push(amount);
    const group=itemField("group","Group");
    const type=labelled("Type",kind);
    const unit=itemField("unit","Unit");
    const cost=itemField("unitCost","Cost (P)",true);
    for(const field of [group,type,unit,cost])field.classList.add("qcp-optional-item-field");
    row.append(group,type,labelled("Description",desc),
     labelled("Qty",qty),unit,labelled("Price (P)",price),cost,amount,remove);
   }else row.append(desc,qty,price,remove);
   itemsRoot.append(row);
  });
  add.disabled=state.items.length>=QUOTATION_CUSTOM_MAX_ITEMS;
 }
 add.addEventListener("click",()=>{
  if(state.items.length>=QUOTATION_CUSTOM_MAX_ITEMS)return;
  state.items.push({description:"New item",quantity:"1",unitPrice:"0.00"});
  drawItemInputs();refresh();
 });
 if(commercialMode){
  itemsRoot.classList.add("qcp-items-grid");
  const templates=elt("select");
  templates.setAttribute("aria-label","Industry template");
  const choices=[
   ["","Choose industry template",[]],
   ["memorial","Memorial installation",[["Supply","product","Memorial","each"],["Installation","service","Installation","job"]]],
   ["interiors","Interiors & aluminium",[["Materials","product","Fabricated units","each"],["Labour","service","Fitting","job"]]],
   ["services","Professional services",[["Services","service","Consultation","hour"],["Services","service","Delivery","job"]]]
  ];
  for(const [value,name] of choices){
   const option=elt("option","",name);option.value=value;templates.append(option);
  }
  const apply=elt("button","","Add template items");apply.type="button";apply.disabled=true;
  templates.addEventListener("change",()=>{apply.disabled=!templates.value});
  apply.addEventListener("click",()=>{
   const items=choices.find(([key])=>key===templates.value)?.[2];
   if(!items?.length)return;
   if(state.items.length+items.length>QUOTATION_CUSTOM_MAX_ITEMS){
    status.textContent="Remove a line to make room for the template items.";
    return;
   }
   state.items.push(...items.map(([group,kind,description,unit])=>({group,kind,description,unit,quantity:"1",unitPrice:"0.00"})));
   drawItemInputs();refresh();
  });
  const toolbar=elt("div","qcp-actions");toolbar.append(templates,apply);
  const itemOptions=elt("button","qcp-item-options","Show item options");
  itemOptions.type="button";
  itemOptions.setAttribute("aria-expanded","false");
  itemOptions.addEventListener("click",()=>{
   const open=itemsRoot.classList.toggle("qcp-show-item-options");
   itemOptions.setAttribute("aria-expanded",String(open));
   itemOptions.textContent=open?"Hide item options":"Show item options";
  });
  itemsSection.content.append(toolbar,itemOptions,itemsRoot,groupTotals,add);
  if(!onDraftChange)itemsSection.content.append(costing);
 }else itemsSection.content.append(elt("p","qcp-hint","Description · quantity · price (P) · remove"),itemsRoot,add);
 const copySection=details("Customize ALL document wording");
 for(const [key,defaultValue] of Object.entries(QUOTATION_CUSTOM_DEFAULT_COPY)){
  copySection.content.append(label(key.replace(/([A-Z])/g," $1"),state.copy[key]??defaultValue,v=>{
   state.copy[key]=v;refresh();
  }));
 }
 const termsSection=details("Page 2 — terms and conditions",true);
 if(commercialMode)termsSection.element.classList.add("qcp-terms-section");
 termsSection.content.append(label("Exact contract wording (editable, preserve line breaks)",state.termsText,v=>{
  state.termsText=v;refresh();
 },true));
 termsSection.content.append(elt("p","qcp-hint","The sample starts with Lovely Tombstones’ terms. You can edit the wording for this draft."));
 const logoSection=details("Logo sizing and placement",true);
 const logoField=elt("input");logoField.type="file";logoField.accept="image/png,image/jpeg,image/webp";
 logoField.setAttribute("aria-label","Upload company logo");
 const sizeField=elt("input");sizeField.type="range";sizeField.min="15";sizeField.max="50";sizeField.value=String(logoWidth);
 const offsetField=elt("input");offsetField.type="range";offsetField.min="0";offsetField.max="60";offsetField.value=String(logoX);
 logoSection.content.append(elt("p","qcp-hint","PNG, JPG or WebP, max 2 MB. The logo appears in the current preview and printed PDF only; it is not saved to your business account."));
 logoSection.content.append(label("Logo image for local preview","",()=>{}));
 logoSection.content.lastChild.replaceChildren(elt("span","","Company logo"),logoField);
 logoSection.content.append(label("Logo width (%)","",()=>{}));
 logoSection.content.lastChild.replaceChildren(elt("span","","Logo width (%)"),sizeField);
 logoSection.content.append(label("Logo horizontal offset","",()=>{}));
 logoSection.content.lastChild.replaceChildren(elt("span","","Logo horizontal offset"),offsetField);
 logoField.addEventListener("change",async()=>{
  const file=logoField.files?.[0];
  if(!file)return;
  const revision=++logoRevision;
  if(!["image/png","image/jpeg","image/webp"].includes(file.type)||
     file.size<32||file.size>2*1024*1024){
   status.textContent="Choose a PNG, JPG or WebP logo under 2 MB.";logoField.value="";return;
  }
  let candidate;
  try{
   // The workspace CSP allows data images, while the standalone print page permits blob images.
   candidate=commercialMode?await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject(Error("invalid_logo_image"));
    reader.onerror=reader.onabort=reject;
    reader.readAsDataURL(file);
   }):URL.createObjectURL(file);
  }catch{
   if(disposed||revision!==logoRevision)return;
   logoField.value="";status.textContent="Logo could not be opened. Choose a valid PNG, JPG or WebP image.";return;
  }
  if(disposed||revision!==logoRevision){if(!commercialMode)URL.revokeObjectURL(candidate);return}
  const probe=new Image();
  probe.onload=()=>{
   if(disposed||revision!==logoRevision){URL.revokeObjectURL(candidate);return}
   if(probe.naturalWidth<30||probe.naturalHeight<20||
      probe.naturalWidth>5000||probe.naturalHeight>5000){
    URL.revokeObjectURL(candidate);logoField.value="";
    status.textContent="Logo dimensions must be 30–5000 px wide and 20–5000 px tall.";return;
   }
   if(logoUrl)URL.revokeObjectURL(logoUrl);
   logoUrl=candidate;refresh();
   status.textContent="Logo added to this preview and print only. It is not saved to your account.";
  };
  probe.onerror=()=>{
   URL.revokeObjectURL(candidate);
   if(disposed||revision!==logoRevision)return;
   logoField.value="";status.textContent="Logo could not be opened. Choose a valid PNG, JPG or WebP image.";
  };
  probe.src=candidate;
 });
 sizeField.addEventListener("input",()=>{logoWidth=Number(sizeField.value);refresh()});
 offsetField.addEventListener("input",()=>{logoX=Number(offsetField.value);refresh()});
 // Keep primary mobile print actions visible before the long editable document.
 if(commercialMode){
  logoSection.element.open=false;
  const printOptions=details("Print options");
  printOptions.content.append(actions,status,printHelp.element);
  sidebar.replaceChildren(basic.element,itemsSection.element,termsSection.element,copySection.element,logoSection.element,printOptions.element);
 }else sidebar.append(actions,status,printHelp.element,basic.element,itemsSection.element,copySection.element,termsSection.element,logoSection.element);
 if(!commercialMode)sidebar.append(draftTools.element);
 const firstValueGuide=commercialMode?null:mountFirstValueGuide(sidebar,actions,{basic,itemsSection,termsSection,print,customerReady});
 if(commercialMode){
  const modes=elt("div","qcp-actions qcp-mode");
  const edit=elt("button","","Edit"),terms=elt("button","","Terms"),preview=elt("button","","Preview");
  edit.type=terms.type=preview.type="button";
  syncLayout=()=>{
   if(disposed)return;
   sidebar.hidden=shell.dataset.mode==="preview";
   stage.hidden=shell.dataset.mode!=="preview";
   if(!stage.hidden)stage.style.setProperty("--qcp-preview-scale",String(Math.min(1,Math.max(.1,(stage.clientWidth-32)/794))));
  };
  function show(mode){
   shell.dataset.mode=mode;
   syncLayout();
   edit.setAttribute("aria-pressed",String(mode==="edit"));
   terms.setAttribute("aria-pressed",String(mode==="terms"));
   preview.setAttribute("aria-pressed",String(mode==="preview"));
   onModeChange?.(mode);
  }
  edit.addEventListener("click",()=>show("edit"));
  preview.addEventListener("click",()=>show("preview"));
  terms.addEventListener("click",()=>show("terms"));
  modes.append(edit,terms,preview);
  if(onSend){
   const send=elt("button","","Send");send.type="button";
   send.addEventListener("click",onSend);
   modes.append(send);
  }
  shell.append(modes);
  show("edit");
 }
 shell.append(sidebar,stage);
 root.replaceChildren(style,shell);
 if(commercialMode){
  if(typeof ResizeObserver==="function"){layoutObserver=new ResizeObserver(syncLayout);layoutObserver.observe(stage)}
  window.addEventListener("resize",syncLayout);syncLayout();
 }
 function masthead(page,heading){
  const head=elt("header","qcp-masthead"),brand=elt("div","qcp-brand");
  if(logoUrl){
   const logo=elt("img");logo.src=logoUrl;logo.alt="Company logo";
   logo.style.width=logoWidth+"%";logo.style.marginLeft=logoX+"%";brand.append(logo);
  }else brand.append(elt("span","",checked.copy.brandName));
  if(issuerName)brand.append(elt("div","qcp-issuer","Issued by "+issuerName));
  head.append(brand,elt("div","qcp-heading",heading));page.append(head);
 }
 function info(section,heading,rows){
  const block=elt("section");block.append(elt("h3","",heading));
  for(const [name,value] of rows)line(block,name+": "+value);
  section.append(block);
 }
 function makePage(index){
  const page=elt("article","qcp-page");page.setAttribute("aria-label","Quotation page "+index);
  if(!customerReady)page.append(elt("div","qcp-watermark","SAMPLE PREVIEW — NOT FOR CUSTOMER ISSUE"));
  return page;
 }
 function rowText(parent,labelText,value){
  const p=elt("p");
  p.append(elt("span","",labelText),elt("strong","",value));parent.append(p);
 }
 function renderPreview(){
  stage.replaceChildren();
  if(commercialMode)stage.append(elt("p","qcp-preview-caption","Document preview · Check details before sending"));
  const c=checked.copy;
  const first=makePage(1);masthead(first,c.heading);
  const meta=elt("div","qcp-meta");
  info(meta,c.customerHeading,[
   [c.customerNameLabel,checked.customerName],[c.customerPhoneLabel,checked.customerPhone],
   [c.locationLabel,checked.location]]);
  info(meta,c.heading,[[c.quoteNumberLabel,checked.quoteNumber],[c.dateLabel,checked.issueDate]]);
  first.append(meta);
  const table=elt("table"),thead=elt("thead"),header=elt("tr");
  table.setAttribute("role","table");
  thead.setAttribute("role","rowgroup");header.setAttribute("role","row");
  const headings=[c.descriptionLabel,c.quantityLabel,c.unitPriceLabel,c.lineTotalLabel];
  for(const name of headings){
   const th=elt("th","",name);th.scope="col";th.setAttribute("role","columnheader");
   header.append(th);
  }
  thead.append(header);table.append(thead);
  const tbody=elt("tbody");tbody.setAttribute("role","rowgroup");
  for(const row of quotationCustomerRows(checked.items)){
   const tr=elt("tr");tr.setAttribute("role","row");
   const description=elt("td","",row.description);
   description.setAttribute("role","cell");tr.append(description);
   const values=[row.quantity,quotationCustomFormatMoney(row.unitPriceCents),quotationCustomFormatMoney(row.totalCents)];
   for(const [index,value] of values.entries()){
    const td=elt("td","qcp-number");
    td.setAttribute("role","cell");
    const label=elt("span","qcp-preview-value-label",headings[index+1]);
    label.setAttribute("aria-hidden","true");
    td.append(label,document.createTextNode(String(value)));tr.append(td);
   }
   tbody.append(tr);
  }
  table.append(tbody);first.append(table);
  const totals=elt("div","qcp-totals");
  rowText(totals,c.subtotalLabel,quotationCustomFormatMoney(checked.subtotalCents));
  rowText(totals,c.discountLabel,"-"+quotationCustomFormatMoney(checked.discountCents));
  if(checked.taxRateBasisPoints)rowText(totals,"Tax ("+checked.taxRateBasisPoints/100+"%)",quotationCustomFormatMoney(checked.taxCents));
  const grand=elt("p","qcp-grand");
  grand.append(elt("span","",c.grandTotalLabel),elt("strong","",quotationCustomFormatMoney(checked.totalCents)));
  totals.append(grand);first.append(totals);
  const payment=elt("div","qcp-pay");payment.append(elt("h3","",c.paymentHeading));
  for(const [lab,val] of [
   [c.paymentMethodLabel,c.paymentMethod],[c.bankLabel,c.bankName],
   [c.bankBranchLabel,c.bankBranch],[c.bankAccountLabel,c.bankAccount||"—"],
   ["Account holder",c.bankAccountHolder],["Branch code",c.bankBranchCode],["Payment reference",c.bankPaymentReference]
  ]){if(val)line(payment,lab+": "+val);}
  first.append(payment,elt("p","qcp-note",c.note));
  const footer=elt("footer","qcp-page-footer");
  footer.append(elt("div","",c.footerLocations),
   elt("div","qcp-contact",c.footerEmail+"  |  "+c.footerPhone));
  first.append(footer);
  const second=makePage(2);masthead(second,c.termsHeading);
  const terms=elt("div","qcp-terms",checked.termsText||"The company's existing terms have not been loaded into this private sample. Add the reviewed terms in the editor before external use.");
  second.append(terms);
  if(!checked.termsText)second.append(elt("div","qcp-terms-warning","TERMS MISSING — DEMO ONLY"));
  second.append(elt("div","qcp-signature",c.signatureLabel+"  __________________________"));
  const footer2=elt("footer","qcp-page-footer");
  footer2.append(elt("span","",c.footerLocations));
  second.append(footer2);stage.append(first,second);syncLayout();
 }
 function refresh(){
  if(disposed)return;
  onDraftChange?.(state);
  if(commercialMode){
   let rows=[];
   try{rows=quotationDraftAmounts(state).items}catch{}
   const groups=new Map();
   for(const row of rows){
    const name=row.group||"";
    groups.set(name,(groups.get(name)||0)+row.totalCents);
   }
   groupTotals.hidden=!rows.some(row=>row.group);
   groupTotals.replaceChildren(...Array.from(groups,([name,subtotal])=>{
    const entry=elt("div");
    entry.append(elt("dt","",name||"Ungrouped items"),elt("dd","",quotationCustomFormatMoney(subtotal)));
    return entry;
   }));
   lineAmounts.forEach((amount,index)=>{
    amount.textContent=rows[index]?quotationCustomFormatMoney(rows[index].totalCents):"—";
   });
  }
  shareRevision++;selectedPdf=null;sharePdf.disabled=true;
  try{
   checked=validateQuotationCustomPage(state);
   renderPreview();download.disabled=false;
   if(commercialMode){
    const total=quotationCustomFormatMoney(checked.totalCents);
    const profit=checked.profitCents===null?"":
     (checked.profitCents<0?"−":"")+"P"+(Math.abs(checked.profitCents)/100).toFixed(2);
    const margin=checked.marginPercent===null?"": " · Margin "+checked.marginPercent.toFixed(1)+"%";
    costing.textContent=profit?"Total "+total+" · Profit "+profit+margin:
     "Total "+total+" · Enter a cost for every item to calculate profit.";
   }
   const blocker=customerReady?customerReadyBlocker(checked):"";
   // Keep the action operable so mobile users can see why printing is blocked.
   print.disabled=false;
   print.setAttribute("aria-describedby","qcp-print-status");
   status.setAttribute("tabindex","-1");
   status.textContent=customerReady?
    (blocker?"Customer quotation not ready: "+blocker:
    "Customer-ready two-page print. Check all details before sharing; no quotation has been sent or saved."):
    (checked.termsText?
    "Valid two-page private preview. No data has been saved or issued.":
    "Preview only: terms have not been loaded; not suitable for customer issue.");
  }catch(error){
   print.disabled=false;download.disabled=true;costing.textContent="";
   if(commercialMode){
    // Placeholders are display-only. Saving, issuing and printing still validate
    // the original draft, with no missing customer details filled in for it.
    try{
     const display={...state};
     for(const key of ["customerName","customerPhone","location"])if(typeof display[key]==="string"&&!display[key].trim())display[key]="—";
     checked=validateQuotationCustomPage(display);renderPreview();
     stage.querySelector(".qcp-preview-caption").textContent="Draft preview · Complete customer details before issuing";
    }catch{
     stage.replaceChildren(elt("p","qcp-preview-empty","Complete the customer details, date and valid item amounts to see the document preview."));
    }
   }
   status.textContent=commercialMode?"Complete the customer name, phone, location, date and valid item amounts.":"Fix the fields: "+String(error?.message||"invalid draft");
   firstValueGuide?.update({error:true});
   return;
  }
  firstValueGuide?.update({validated:true,blocker:customerReady?customerReadyBlocker(checked):""});
 }
 function printDocument(){
  if(disposed)return;
  try{
   checked=validateQuotationCustomPage(state);
   const blocker=customerReady?customerReadyBlocker(checked):"";
   if(blocker){status.textContent="Cannot print yet: "+blocker;status.scrollIntoView({block:"nearest"});status.focus({preventScroll:true});return;}
   // Screen-width overflow is not A4 overflow. Narrow mobile previews must not block printing.
   // Some Android embedded browsers omit matchMedia. Do not let that
   // optional layout API prevent the user-triggered print control from working.
   const wideScreen=typeof window.matchMedia==="function"?
     window.matchMedia("(min-width: 901px)").matches:
     (typeof window.innerWidth==="number"&&window.innerWidth>=901);
   if(wideScreen &&
      [...stage.querySelectorAll(".qcp-page")].some(page=>page.scrollHeight>page.clientHeight+2)){
    status.textContent="Page content overflows. Shorten wording before printing.";return;
   }
   if(typeof window.print!=="function"){
    status.textContent="Printing is unavailable in this browser. Open the quotation in Safari or Chrome and use Share / Print.";
    printHelp.element.open=true;
    status.focus({preventScroll:true});
    return;
   }
   // Mobile webviews may ignore print(); never claim a PDF was generated.
   status.textContent="Opening your browser print dialog. Choose Save as PDF. If no dialog appears, open this quotation in Safari or Chrome and use Share / Print.";
   // Keep the browser call in the direct click gesture; no async rendering or fake PDF success.
   window.print();
  }catch(error){status.textContent="Cannot print: "+String(error?.message||"invalid draft");status.focus({preventScroll:true});}
 }
 print.addEventListener("click",printDocument);
 choosePdf.addEventListener("click",()=>{
  if(disposed||!customerReady||shareBusy)return;
  try{
   const blocker=customerReadyBlocker(validateQuotationCustomPage(state));
   if(blocker){status.textContent="Cannot share yet: "+blocker;return}
   pdfInput.click();
  }catch{status.textContent="Correct the quotation fields before sharing."}
 });
 pdfInput.addEventListener("change",async()=>{
  const original=pdfInput.files?.[0];pdfInput.value="";
  if(disposed||!customerReady||!original)return;
  const revision=++shareRevision;
  selectedPdf=null;sharePdf.disabled=true;
  try{
   const name=String(original.name||"quotation.pdf").replace(/\.pdf$/i,"").replace(/[^a-zA-Z0-9_-]/g,"_").slice(0,80)||"quotation";
   const file=await prepareDocumentPdf({blob:original,filename:name+".pdf"});
   if(disposed||revision!==shareRevision)return;
   selectedPdf=file;sharePdf.disabled=!file||shareBusy;
   status.textContent=file?"Selected "+file.name+". Verify this is the correct saved quotation before sharing.":"File sharing is unavailable in this browser. Attach your saved PDF from WhatsApp.";
  }catch{if(!disposed&&revision===shareRevision)status.textContent="Select a valid PDF saved on this device (maximum 20 MB)."}
 });
 sharePdf.addEventListener("click",async()=>{
  if(disposed||shareBusy||!customerReady||!selectedPdf)return;
  const file=selectedPdf;
  shareBusy=true;sharePdf.disabled=true;
  try{
   const blocker=customerReadyBlocker(validateQuotationCustomPage(state));
   if(blocker){status.textContent="Cannot share yet: "+blocker;return}
   const result=await sharePreparedDocumentPdf({navigatorApi:globalThis.navigator,file,message:{title:"Quotation",text:"Review the selected quotation PDF."}});
   if(!disposed&&selectedPdf===file)status.textContent=result.shared?
    "Share sheet completed. Confirm the PDF attachment in WhatsApp; delivery is not verified.":
    "Native file sharing is unavailable. Attach your saved PDF directly from WhatsApp.";
  }catch(error){
   if(!disposed&&selectedPdf===file)status.textContent=error?.name==="AbortError"?
    "Sharing cancelled. You can share the selected PDF again.":
    "Unable to share. Attach the saved PDF directly from WhatsApp.";
  }finally{shareBusy=false;if(!disposed)sharePdf.disabled=!selectedPdf}
 });
 importButton.addEventListener("click",()=>{if(!disposed)importInput.click()});
 importInput.addEventListener("change",async()=>{
  const file=importInput.files?.[0];importInput.value="";
  if(disposed||!file)return;
  // Export/import is LOCAL ONLY: never send customer data or terms to a server.
  if(file.size>32768){status.textContent="Draft file exceeds 32 KB.";return}
  try{
   const incoming=JSON.parse(await file.text());
   const verified=validateQuotationCustomPage(incoming);
   // Validate before mutating state; a bad document cannot partially replace it.
   if(!verified||typeof incoming!=="object"||Array.isArray(incoming))throw Error("invalid_draft");
   for(const key of ["quoteNumber","issueDate","customerName","customerPhone",
    "location","discount","items","copy","termsText"])state[key]=JSON.parse(JSON.stringify(incoming[key]));
   if(incoming.taxRate===undefined)delete state.taxRate;else state.taxRate=incoming.taxRate;
   // Imported JSON does not contain a logo binary. Clear the previous logo
   // instead of falsely implying the imported quote retained that attachment.
   logoRevision++;if(logoUrl)URL.revokeObjectURL(logoUrl);
   logoUrl=null;logoField.value="";logoWidth=32;logoX=0;
   sizeField.value="32";offsetField.value="0";
   const fields=basic.content.querySelectorAll("input");
   ["quoteNumber","issueDate","customerName","customerPhone","location","discount"]
    .forEach((key,i)=>{fields[i].value=state[key]});
   copySection.content.querySelectorAll("input").forEach((input,i)=>{
    input.value=state.copy[Object.keys(QUOTATION_CUSTOM_DEFAULT_COPY)[i]];
   });
   termsSection.content.querySelector("textarea").value=state.termsText;
   drawItemInputs();refresh();
   status.textContent="Draft imported locally. Re-upload your logo if needed; no data was sent or issued.";
  }catch{status.textContent="Invalid quotation JSON; existing draft was preserved."}
 });
 download.addEventListener("click",()=>{
  if(disposed||download.disabled)return;
  const file=new Blob([JSON.stringify(state,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(file),a=elt("a");
  a.href=url;a.download="quotation-customization-draft.json";
  a.hidden=true;shell.append(a);a.click();a.remove();URL.revokeObjectURL(url);
  status.textContent="JSON exported locally; logo image bytes are not included. Nothing uploaded or issued.";
 });
 reset.addEventListener("click",()=>{
  const original=makeSample();
  delete state.taxRate;
  Object.assign(state,original);
  logoRevision++;if(logoUrl)URL.revokeObjectURL(logoUrl);
  logoUrl=null;logoField.value="";logoWidth=32;logoX=0;
  sizeField.value="32";offsetField.value="0";
  // Reset field controls in-place so the caller's editor handle stays valid.
  const fields=basic.content.querySelectorAll("input");
  ["quoteNumber","issueDate","customerName","customerPhone","location","discount"]
   .forEach((key,i)=>{fields[i].value=state[key]});
  copySection.content.querySelectorAll("input").forEach((input,i)=>{
   input.value=state.copy[Object.keys(QUOTATION_CUSTOM_DEFAULT_COPY)[i]];
  });
  termsSection.content.querySelector("textarea").value=state.termsText;
  drawItemInputs();refresh();
 });
 drawItemInputs();refresh();
 return Object.freeze({
  printDocument,
  getDraft(){if(disposed)throw Error("quotation_custom_preview_disposed");return JSON.parse(JSON.stringify(state));},
  destroy(){disposed=true;layoutObserver?.disconnect();window.removeEventListener("resize",syncLayout);shareRevision++;selectedPdf=null;logoRevision++;if(logoUrl)URL.revokeObjectURL(logoUrl);root.replaceChildren();}
 });
}
