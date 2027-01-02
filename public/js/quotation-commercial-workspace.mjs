import {mountQuotationCustomizablePage} from './quotation-customizable-page.mjs?v=quotation-mobile-item-row-v1';
import {quotationCustomSample,quotationDraftAmounts,quotationCustomMoneyCents,validateQuotationCustomPage} from './quotation-customizable-page-model.mjs?v=quotation-combined-717';
import {prepareDocumentPdf,sharePreparedDocumentPdf} from './essentials-document-share.mjs';
const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n};
/** Mounted only after the server-authorized customer editor capability. */
export async function mountQuotationCommercialWorkspace(root,{capability,fetchImpl=globalThis.fetch,issuerName,openFinanceCustomers}={}){
 if(capability?.enabled!==true||capability?.authenticated!==true||capability?.canEditQuotations!==true)throw Error('quotation_workspace_disabled');
 let disposed=false,busy=true,editor,current=null,bankingRevision=0,csrf='',prepared=null,pdfUrl=null;
 let autosaveTimer=null,cleanSnapshot='';
 const snapshot=()=>JSON.stringify({document:editor?.getDraft(),deposit:deposit.value,instalments:instalments.value});
 const hasUnsavedChanges=()=>!!editor&&current?.status!=='issued'&&snapshot()!==cleanSnapshot;
 root.classList.add('quotation-workspace');
 const css=node('style');css.textContent=`
 .quotation-workspace{min-width:0;container:quotation / inline-size}
 .qcommercial{max-width:1280px;margin:auto;padding:clamp(12px,2.5vw,24px);display:grid;gap:12px;background:#fff;color:#24272a;font:14px/1.45 system-ui,sans-serif}
 .qcommercial *{box-sizing:border-box}
 .qcommercial>*{min-width:0}
 .qc-heading{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px}
 .qc-heading-copy{min-width:0}
 .qc-heading h1{margin:0;font-size:clamp(21px,3vw,30px);line-height:1.15}
 .qc-heading p{margin:4px 0 0;color:#50575d;font-size:13px;overflow-wrap:anywhere}
 .qc-heading .qc-primary{margin-left:auto}
 .qc-desktop-total{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
 @media screen{
  .qcommercial.qc-action-rail{position:sticky;top:var(--qc-shell-header-height,0px);z-index:6;gap:6px;padding-block:4px}
  .qcommercial.qc-document-controls{padding-block:4px 8px;gap:6px}
  .qc-summary{scroll-margin-block-start:calc(var(--qc-shell-header-height,0px) + var(--qc-action-rail-height,0px) + 8px)}
 }
 .qc-mobile-total{display:none}
 @container quotation (max-width:780px){
  .qc-mobile-total{display:flex;justify-content:space-between;align-items:center;gap:8px;position:static;padding:8px 12px;background:#282d32;color:#fff;font:14px/1.4 system-ui,sans-serif}
  .qc-heading :is(.qc-primary,.qc-desktop-total){display:none}
  .qc-mobile-total button{min-height:44px;font:inherit;border:0;border-radius:4px;padding:6px 10px}
  .qc-mobile-total .qc-primary{background:#2563eb;color:#fff;font-weight:650}
  .qc-mobile-total .qc-primary:disabled{opacity:.6}
  .qc-mobile-total .qc-mobile-amount{min-width:0;overflow-wrap:anywhere}
  .qcommercial .qc-mobile-total button:not(.qc-primary){color:#24272a}

 }
 @media print{.qc-mobile-total{display:none!important}}
 .qcommercial :is(button,input,select,textarea){max-width:100%;min-height:44px;padding:7px 10px;font:inherit;color:inherit;background:#fff;border:1px solid #aeb4ba;border-radius:4px}
 .qcommercial button:not(:disabled),.qcommercial summary{cursor:pointer}
 .qcommercial button:disabled{opacity:.55}
 .qcommercial .qc-primary{background:#2563eb;color:#fff;border-color:#2563eb;font-weight:650}
 .qc-row{min-width:0;display:flex;flex-wrap:wrap;align-items:start;gap:8px 18px}
 .qc-action-group{display:flex;min-width:0;flex-wrap:wrap;align-items:center;align-content:start;align-self:start;gap:6px}
 .qc-documents{flex:1 1 100%}
 .qcommercial .qc-library{flex:1 1 300px;min-width:0;max-width:100%;border:0;padding:0}
 .qc-library>summary{min-height:44px;display:list-item;padding:10px 0}
 .qc-library-fields{display:flex;flex-wrap:wrap;gap:8px;padding:8px 0}
 .qc-document-select{flex:2 1 280px;min-width:0}
 .qc-secondary-actions{flex:1 1 260px;min-width:0}
 .qc-secondary-actions>.qc-action-group{padding:8px 0}
 .qc-action-group[hidden],.qc-action-group button[hidden]{display:none}
 .qc-action-group h2{flex-basis:100%;margin:0;font-size:12px;color:#515960}
 .qc-action-group :is(input,select){min-width:0}
 .qcommercial details{border-top:1px solid #e1e4e7;padding-top:8px}
 .qcommercial summary{font-weight:600;padding:5px 0}
 .qcommercial label{display:grid;gap:4px;min-width:0}
 .qc-bank{display:grid;gap:8px;max-width:700px}
 .qc-status{overflow-wrap:anywhere;margin:0;color:#50575d}
 .qc-layout{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;max-width:1280px;margin:auto;gap:12px;padding:0 clamp(12px,2.5vw,24px) 24px}
 .qc-layout>*{min-width:0}
 .qc-layout .qcp-commercial-editor{margin:0;width:100%}
 .qc-layout .qcp-commercial-editor > :is(.qcp-mode,.qcp-sidebar,.qcp-stage){grid-column:1/-1}
 .qc-summary{box-sizing:border-box;margin:0;width:100%;height:auto;border:0;border-left:1px solid #e3e6e9;border-radius:0;background:#fff;padding:14px;min-width:0;position:static}
 .qc-summary h2{margin:0;font-size:17px}
 .qc-summary dl{margin:8px 0;display:grid;gap:6px}
 .qc-summary dl>div{display:flex;justify-content:space-between;gap:8px}
 .qc-summary dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}
 .qc-summary .qc-total{padding:8px 0;border-block:1px solid #dce0e4;font-weight:700}
 .qc-summary .qc-internal{padding-top:8px;border-top:1px solid #dce0e4}
 .qc-layout[data-mode=preview] .qc-summary{display:none}
 .qc-layout .qc-summary :is(input,textarea){width:100%}
 .qc-layout .qc-summary{border-left:0;border-top:1px solid #e3e6e9;max-width:700px;padding-inline:0}
 .qc-summary .qc-total{color:#172233;font-size:clamp(16px,2vw,20px)}
 @container quotation (min-width:960px){
  .qc-layout[data-mode=edit]{grid-template-columns:minmax(0,1fr) minmax(250px,28%);column-gap:24px}
  .qc-layout[data-mode=edit] .qc-summary{border-top:0;border-left:1px solid #e3e6e9;padding:12px 0 12px 16px}
 }
 .quotation-workspace-editor .qcp-sidebar{position:static;height:auto}
 .qc-documents select[aria-label="Document type"]{flex:0 1 auto;width:auto}
 .qc-document-search{flex:1 1 220px;min-width:0}
 .qc-saved-list{flex-basis:100%;width:100%;min-width:0}
 .qc-saved-list ul{list-style:none;margin:6px 0 0;padding:0;max-height:320px;overflow:auto}
 .qc-saved-list li+li{border-top:1px solid #e3e6e9}
 .qc-saved-list li button{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;width:100%;text-align:left;border:0;overflow-wrap:anywhere}
 .qc-saved-list li button span:last-child{color:#515960}
 .qc-document-count{font-size:12px;color:#59616a;margin:0;flex-basis:100%}
 @media(max-width:780px){
  .qc-summary{border-left:0;border-top:1px solid #e3e6e9}
  html body:has(.quotation-workspace .qcp-commercial-editor :is(input,textarea,select):focus) #thebeAiDockPill[data-surface="workspace"]{display:none!important}
 }
 @media print{.qc-layout{display:block;padding:0}.qc-summary{display:none!important}}
 #quotation-preview>.qcp-shell,.qcp-commercial-editor{max-width:1280px;margin:auto}
 @media print{.qcommercial{display:none!important}}
 @media print{
  html:has(#quotations.active),body:has(#quotations.active){height:auto!important;max-height:none!important;overflow:visible!important}
  body:has(#quotations.active)>:not(#appShell){display:none!important}
  #appShell:has(#quotations.active){display:block!important}
  #appShell:has(#quotations.active)>:not(#mainContent){display:none!important}
  #mainContent:has(#quotations.active){padding:0!important;margin:0!important;max-width:none!important;width:100%!important}
  #mainContent:has(#quotations.active)>:not(#quotations){display:none!important}
  #appShell:has(#quotations.active),#mainContent:has(#quotations.active),#quotations.active,#quotations .quotation-workspace{height:auto!important;max-height:none!important;overflow:visible!important}
  #quotations .quotation-workspace{container-type:normal}
 }
 `;
 const nonce=document.querySelector('script[nonce],style[nonce]')?.nonce;if(nonce)css.nonce=nonce;
 const panel=node('section');panel.className='qcommercial qc-document-controls';
 const status=node('p','Loading your saved quotations and banking details…');status.className='qc-status';status.tabIndex=-1;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const heading=node('header');heading.className='qc-heading';
 const title=node('h1','Quotations'),documentStatus=node('p','New draft');
 const primary=node('button','Save draft');primary.type='button';primary.className='qc-primary';
 const headingCopy=node('div');headingCopy.className='qc-heading-copy';headingCopy.append(title,documentStatus);
 const actionRail=node('section');actionRail.className='qcommercial qc-action-rail';
 actionRail.setAttribute('aria-label','Quotation total and primary action');
 const desktopLabel=node('span','Total '),desktopAmount=node('strong','—');
 desktopLabel.className='qc-desktop-total';desktopLabel.append(desktopAmount);
 primary.disabled=true;heading.append(headingCopy,desktopLabel,primary);
 const mobileTotal=node('div');mobileTotal.className='qc-mobile-total';
 const mobileAmount=node('strong','—'),reviewTotal=node('button','View total');reviewTotal.type='button';
 const mobileLabel=node('span','Total ');mobileLabel.className='qc-mobile-amount';mobileLabel.append(mobileAmount);
 const mobilePrimary=node('button','Save draft');mobilePrimary.type='button';mobilePrimary.className='qc-primary';mobilePrimary.disabled=true;
 mobileTotal.append(mobileLabel,reviewTotal,mobilePrimary);
 const row=node('div');row.className='qc-row';
 function group(title){
  const section=node('section');section.className='qc-action-group';
  section.append(node('h2',title));row.append(section);
  return section;
 }
 const documents=group('Documents'),changes=group('Document actions'),delivery=group('Customer PDF'),invoice=group('Convert to invoice');
 documents.classList.add('qc-documents');
 const moreActions=node('details'),moreSummary=node('summary','More document actions');moreActions.className='qc-secondary-actions';moreActions.append(moreSummary,changes,delivery);row.append(moreActions);
 const conversion=node('details'),conversionSummary=node('summary','Convert to invoice');conversion.className='qc-secondary-actions';conversion.append(conversionSummary,invoice);row.append(conversion);
 const button=(group,text,fn)=>{const b=node('button',text);b.type='button';b.addEventListener('click',fn);group.append(b);return b};
 const selected=node('select');selected.setAttribute('aria-label','Saved quotations and invoices');selected.className='qc-document-select';documents.append(selected);
 const documentType=node('select');documentType.setAttribute('aria-label','Document type');
 for(const [value,label] of [['all','All documents'],['quote','Quotations'],['invoice','Invoices']]){const option=node('option',label);option.value=value;documentType.append(option)}
 const search=node('input');search.type='search';search.placeholder='Search number or customer';search.className='qc-document-search';search.setAttribute('aria-label','Search quotations and invoices');
 const documentCount=node('p');documentCount.className='qc-document-count';documentCount.setAttribute('aria-live','polite');let savedDocuments=[],listState='loading',listEpoch=0;
 const savedBrowser=node('details'),savedRows=node('ul');
 savedBrowser.className='qc-saved-list';
 savedBrowser.append(node('summary','Browse saved documents'),savedRows);
 documents.insertBefore(documentType,selected);documents.insertBefore(search,selected);documents.append(documentCount);
 const editorHost=node('div'),layout=node('div'),summaryPanel=node('section');
 layout.className='qc-layout';summaryPanel.className='qcommercial qc-summary';
 const summaryTitle=node('h2','Quote summary'),amounts=node('dl');
 const totals={};
 for(const [key,label] of Object.entries({subtotal:'Subtotal',discount:'Discount',tax:'Tax',total:'Total',deposit:'Deposit',balance:'Balance after deposit',cost:'Internal cost',margin:'Margin'})){
  const line=node('div'),value=node('dd','—');
  if(key==='total')line.className='qc-total';
  if(key==='cost')line.className='qc-internal';
  totals[key]=value;line.append(node('dt',label),value);amounts.append(line);
 }
 function summarize(draft){
  let values={};
  try{
   const result=quotationDraftAmounts(draft);
   values={subtotal:result.subtotalCents,discount:result.discountCents,tax:result.taxCents,total:result.totalCents,cost:result.costCents};
   if(result.marginPercent!==null)values.margin=result.marginPercent.toFixed(1)+'%';
   const amount=quotationCustomMoneyCents(deposit.value);
   if(amount<=result.totalCents){values.deposit=amount;values.balance=result.totalCents-amount}
  }catch{}
  for(const [key,element] of Object.entries(totals)){
   const value=values[key];
   element.textContent=typeof value==='number'?'P'+(value/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):value??'—';
  }
  desktopAmount.textContent=mobileAmount.textContent=totals.total.textContent;
 }
 const notice=text=>{if(!disposed)status.textContent=text};
 let pendingConfirmation=null;
 async function confirmAction(message){
  const previous=document.activeElement,dialog=node('dialog'),title=node('h2','Confirm document action'),description=node('p',message),cancel=node('button','Cancel'),proceed=node('button','Continue');
  title.id='qc-confirm-title';description.id='qc-confirm-description';dialog.setAttribute('aria-labelledby',title.id);dialog.setAttribute('aria-describedby',description.id);
  dialog.style.cssText='max-width:min(440px,calc(100vw - 32px));box-sizing:border-box;padding:20px;border:1px solid #687481;border-radius:12px';
  cancel.type=proceed.type='button';dialog.append(title,description,cancel,proceed);panel.append(dialog);
  return new Promise(resolve=>{
   const finish=value=>{if(pendingConfirmation!==finish)return;pendingConfirmation=null;dialog.close();dialog.remove();if(!disposed)previous?.focus();resolve(value)};
   pendingConfirmation=finish;cancel.addEventListener('click',()=>finish(false));proceed.addEventListener('click',()=>finish(true));dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false)});
   dialog.showModal();cancel.focus();
  });
 }
 const messages={invalid_document_number:'Use up to 40 letters, digits, hyphens or underscores. Leave DRAFT for automatic numbering; QT- and INV- followed by digits are reserved.',duplicate_document_number:'This number is already used. Enter a different reference and issue again.',invalid_invoice_details:'Choose an active Finance customer and an invoice due date on or after the quotation date.',issued_quote_required:'Open an issued quotation before creating its invoice.',conversion_conflict:'An invoice already exists for this quotation with different customer or due-date details.',forbidden:'Your account does not have permission to convert this quotation.',mutation_denied:'Unable to verify this action. Reload the page and sign in again if needed.',revision_conflict:'A newer version exists. Open the saved copy before saving again.',quotation_commercial_disabled:'Saved quotations are awaiting activation. Your current editor is still available.',quotation_storage_unavailable:'Saving is temporarily unavailable. Your edits are still here.',complete_customer_amount_bank_and_terms:'Complete the customer, amount, banking details and terms before issuing.',pdf_renderer_unavailable:'Direct PDF preparation is unavailable. Use Print / Save PDF.',invalid_document_or_schedule:'Complete valid customer details, dates, amounts and payment schedule.',customer_not_found:'Choose an active customer belonging to this business.',synthetic_session_required:'Your private test session has expired. Start a new private test session; your saved documents and banking details are unchanged.',unauthorized:'Your session has expired. Sign in again.'};
 async function request(path,method='GET',body){
 const response=await fetchImpl('/api/quotation/'+path,{method,credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'content-type':'application/json','x-csrf-token':csrf},...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(response.status===401)throw Error('Your session has expired. Sign in again. Your saved documents and banking details are unchanged.');
 const data=await response.json();if(disposed)throw Error('Workspace closed.');if(!response.ok)throw Object.assign(Error(messages[data.error]||'The action could not be completed. Check your details and retry.'),{code:data.error,invoiceId:data.invoiceId});return data;
 }
 async function run(fn){if(busy||disposed)return;const returnFocus=document.activeElement;let errorFocus;busy=true;editorHost.inert=true;for(const b of row.querySelectorAll('button'))b.disabled=true;try{await fn()}catch(e){notice(e.message);errorFocus=e.field}finally{busy=false;editorHost.inert=false;if(!disposed){paint();const target=errorFocus||returnFocus;if(target?.isConnected&&!target.disabled)target.focus()}}}
 const hasBankingDefaults=banking=>['bankName','accountHolder','accountNumber','branch'].every(key=>typeof banking?.[key]==='string'&&banking[key].trim().length>0);
 const newButton=button(documents,'New quotation',()=>run(async()=>{
  if(editor&&!await confirmAction('Start a new quotation? Save your current edits first.'))return;
  const banking=await request('banking');openNew(banking.banking);
  notice(hasBankingDefaults(banking.banking)
   ?'New quotation. Saved company banking defaults have been applied; document edits do not change those defaults.'
   :'New quotation. No company banking defaults saved yet. Add them in Company Settings before issuing.');
 }));
 function openSaved(id){return run(async()=>{
  if(typeof id!=='string'||!id||id.length>100)return;
  if(hasUnsavedChanges()&&!await confirmAction('Replace current fields with this saved copy? Unsaved edits will be lost.'))return;
  const saved=await request('documents/'+encodeURIComponent(id));if(disposed)return;open(saved);savedBrowser.open=false;
  notice('Saved '+current.kind+' opened.');
 })}
 const openSavedButton=button(documents,'Open saved',()=>openSaved(selected.value));
 const retryListButton=button(documents,'Retry saved documents',()=>{if(!busy&&!disposed&&listState==='error')void list().catch(()=>{})});retryListButton.hidden=true;
 const reviseButton=button(changes,'Revise quotation',()=>run(async()=>{if(current?.kind!=='quote'||current?.status!=='issued')return;const document=editor.getDraft();document.quoteNumber='DRAFT';current=null;clearPdf();deposit.disabled=instalments.disabled=false;render(document);notice('Revision started as a new draft. The issued quotation remains unchanged.');}));
 async function saveDraft(automatic=false){
  const doc=editor.getDraft();if(current?.status==='issued')throw Error('Issued documents are locked. Start a new quotation.');
  const savingSnapshot=snapshot();
  if(automatic)notice('Saving…');
  const saved=await request('documents/'+(current?.id||crypto.randomUUID()),'PUT',{revision:current?.revision||0,document:doc,schedule:readSchedule()});
  current=saved;cleanSnapshot=savingSnapshot;clearPdf();await refreshConfirmedDocumentList(()=>hasUnsavedChanges()?'Draft saved. Newer edits remain unsaved; save again.':automatic?'Saved automatically to your business account.':'Draft saved to your business account. You can open it on another device.');
 }
 const saveButton=button(changes,'Save draft',()=>run(()=>saveDraft()));
 const issueButton=button(changes,'Issue document',()=>run(async()=>{
  if(!current||JSON.stringify(editor.getDraft())!==JSON.stringify(current.document)||JSON.stringify(readSchedule())!==JSON.stringify(current.schedule))throw Error('Save your latest changes before issuing.');
  if(!await confirmAction('Issue this '+current.kind+'? Its number and contents will be permanent.'))return;
  open(await request('documents/'+current.id+'/issue','POST',{revision:current.revision}));await refreshConfirmedDocumentList(()=> 'Issued '+current.number+'. The saved copy is locked.');
 }));
 const customer=node('select');customer.setAttribute('aria-label','Invoice customer');const due=node('input');due.type='date';due.setAttribute('aria-label','Invoice due date');
 const customerLabel=node('label','Invoice customer'),dueLabel=node('label','Invoice due date'),conversionHelp=node('p');
 customerLabel.append(customer);dueLabel.append(due);invoice.append(customerLabel,dueLabel,conversionHelp);
 const financeButton=typeof openFinanceCustomers==='function'?button(invoice,'Open Finance customers',()=>{
  if(busy||disposed)return;
  if(openFinanceCustomers()!==true)notice('Open Money and choose Add customer, then return here to reload customers.');
 }):null;
 if(financeButton)financeButton.hidden=true;
 let customersReady=false,customersAttempted=false;
 customer.disabled=true;conversionHelp.textContent='Open conversion to load Finance customers.';
 async function loadCustomers(){
  if(disposed||current?.kind!=='quote'||current?.status!=='issued')return;
  customersAttempted=true;customersReady=false;conversionHelp.textContent='Loading Finance customers…';customer.disabled=true;if(financeButton)financeButton.hidden=true;
  const previous=customer.value;customer.replaceChildren();
  const placeholder=node('option','Choose a Finance customer');placeholder.value='';customer.append(placeholder);
  try{
   const response=await fetchImpl('/api/finance/customers',{credentials:'same-origin',cache:'no-store',redirect:'error'});
   if(disposed)return;
   if(response.status===401){conversionHelp.textContent='Your session has expired. Sign in again to load customers.';return}
   if(!response.ok)throw Error('customer_list_unavailable');
   const data=await response.json();if(disposed)return;if(!Array.isArray(data.items))throw Error('customer_list_unavailable');
   for(const x of data.items){if(x.status&&x.status!=='active')continue;const option=node('option',x.name);option.value=x.id;customer.append(option)}
   customersReady=customer.options.length>1;customer.disabled=!customersReady;
   if(financeButton)financeButton.hidden=customersReady;
   if(Array.from(customer.options).some(option=>option.value===previous))customer.value=previous;
   conversionHelp.textContent=customersReady?'Choose the Finance customer for this quotation and enter an invoice due date.':'No active Finance customers. Add the quotation customer in Finance, then reload customers.';
  }catch{if(!disposed)conversionHelp.textContent='Customer list unavailable. Retry loading customers before converting.'}
 }
 button(invoice,'Reload customers',()=>run(loadCustomers));
 // Finance customers are required only for invoice conversion, not quotation startup.
 function ensureCustomers(){if(!disposed&&!busy&&conversion.open&&!conversion.hidden&&!customersAttempted)void run(loadCustomers)}
 conversion.addEventListener('toggle',ensureCustomers);
 const convertButton=button(invoice,'Create invoice draft',()=>run(async()=>{
  if(!current||current.status!=='issued'||current.kind!=='quote')throw Error('Open an issued quotation first.');
  if(!customersReady||!customer.value)throw Object.assign(Error('Choose the Finance customer for this invoice.'),{field:customer});
  if(!due.value)throw Object.assign(Error('Enter an invoice due date.'),{field:due});
  if(!due.validity.valid)throw Object.assign(Error('Enter a valid invoice due date.'),{field:due});
  if(due.value<current.document.issueDate)throw Object.assign(Error('The invoice due date cannot be before the quotation date.'),{field:due});
  try{
   open(await request('documents/'+current.id+'/convert','POST',{customerId:customer.value,dueOn:due.value}));await refreshConfirmedDocumentList(()=> 'Invoice draft created from the issued quotation. Review and issue when ready.');
  }catch(error){
   if(error.code!=='conversion_conflict'||!/^inv_[a-f0-9]{64}$/.test(error.invoiceId||''))throw error;
   if(!await confirmAction('An invoice already exists for this quotation with different customer or due-date details. Open the existing invoice? Its saved details will be preserved.')){notice('Conversion cancelled. The existing invoice is unchanged.');return}
   open(await request('documents/'+error.invoiceId));await refreshConfirmedDocumentList(()=> 'Existing invoice opened. No duplicate invoice was created.');
  }
 }));
 async function preparePdf(){
  if(!current||current.status!=='issued')throw Error('Issue and open the saved document before preparing its PDF.');
  const id=current.id;
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),30000);
  notice('Preparing the PDF…');
  try{
   const response=await fetchImpl('/api/quotation/documents/'+id+'/pdf',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
   if(!response.ok){const data=await response.json();throw Error(messages[data.error]||'PDF could not be prepared. Use Print / Save PDF below.');}
   if(response.headers.get('content-type')?.split(';')[0]!=='application/pdf')throw Error('The server did not return a PDF. Use Print / Save PDF below.');
   const reader=response.body.getReader(),parts=[];let size=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>20*1024*1024)throw Error('PDF exceeds the download limit.');parts.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
   const blob=new Blob(parts,{type:'application/pdf'});const file=await prepareDocumentPdf({blob,filename:current.number+'.pdf'});
   if(disposed||current.id!==id)return;clearPdf();prepared=file;pdfUrl=URL.createObjectURL(blob);notice(prepared?'PDF ready. Tap Share PDF to choose WhatsApp or email, or download it.':'PDF ready. Download it and attach it in WhatsApp or email.');
  }catch(error){
   if(controller.signal.aborted)throw Error('PDF preparation timed out. Retry or use Print / Save PDF below.');
   throw error;
  }finally{clearTimeout(timeout)}
 }
 const prepare=button(delivery,'Prepare PDF',()=>run(preparePdf));
 function downloadPdf(){if(!pdfUrl||disposed||busy||current?.status!=='issued')return;const a=node('a');a.href=pdfUrl;a.download=current.number+'.pdf';a.click()}
 const download=button(delivery,'Download PDF',downloadPdf);
 // The prepared File exists before this user gesture; no asynchronous work
 // precedes navigator.share, preserving Android's transient activation.
 let sharing=false,sendDialog=null;
 async function sharePdf(){
  if(!prepared||busy||disposed||sharing)return;
  sharing=true;let message;
  try{const result=await sharePreparedDocumentPdf({navigatorApi:globalThis.navigator,file:prepared,message:{title:current.number,text:'Please review the attached PDF.'}});message=result.shared?'PDF handed to your sharing app. Confirm the attachment before sending.':'Native file sharing is unavailable in this browser. Open this page in Chrome, or download the PDF and attach it in WhatsApp.'}catch(e){message=e.name==='AbortError'?'Sharing cancelled. The PDF is still ready.':'Unable to share. Retry in Chrome, or download the PDF and attach it in WhatsApp.'}finally{sharing=false}
  notice(message);return message;
 }
 const share=button(delivery,'Share PDF',sharePdf);
 const sendPrimary=node('button','Send');sendPrimary.type='button';sendPrimary.addEventListener('click',sendDocument);
 function showSendDialog(){
  if(sendDialog)return;
  const previous=document.activeElement,dialog=node('dialog'),title=node('h2','Send PDF'),feedback=node('p','Preparing your PDF…'),send=node('button','Share PDF'),downloadFallback=node('button','Download PDF'),retry=node('button','Retry preparation'),printFallback=node('button','Print / Save PDF'),close=node('button','Close');
  title.id='qc-send-title';dialog.setAttribute('aria-labelledby',title.id);
  dialog.style.cssText='max-width:min(440px,calc(100vw - 32px));box-sizing:border-box;padding:20px;border:1px solid #687481;border-radius:12px';
  feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
  send.type=downloadFallback.type=retry.type=printFallback.type=close.type='button';send.disabled=downloadFallback.disabled=true;retry.hidden=printFallback.hidden=true;
  downloadFallback.addEventListener('click',downloadPdf);
  const finish=()=>{if(sendDialog!==finish)return;sendDialog=null;dialog.close();dialog.remove();if(!disposed&&previous?.isConnected)previous.focus()};
  printFallback.addEventListener('click',()=>{finish();editor?.printDocument()});
  sendDialog=finish;close.addEventListener('click',finish);dialog.addEventListener('cancel',event=>{event.preventDefault();finish()});
  send.addEventListener('click',async()=>{
   send.disabled=true;
   const message=await sharePdf();
   if(!disposed&&sendDialog===finish){if(message)feedback.textContent=message;send.disabled=!prepared}
  });
  const prepareForSend=()=>run(async()=>{
   feedback.textContent='Preparing your PDF…';send.disabled=downloadFallback.disabled=true;retry.hidden=printFallback.hidden=true;
   try{
    if(!pdfUrl)await preparePdf();
    if(disposed||sendDialog!==finish)return;
    if(!pdfUrl)throw Error('PDF could not be prepared. Retry or use Print / Save PDF.');
    feedback.textContent=prepared?'PDF ready. Choose WhatsApp or email in the share sheet. No device download is required.':'PDF ready. Native file sharing is unavailable. Download the PDF and attach it in WhatsApp or email.';
    send.disabled=!prepared;downloadFallback.disabled=false;(prepared?send:downloadFallback).focus();
   }catch(error){if(!disposed&&sendDialog===finish){feedback.textContent=error.message;retry.hidden=printFallback.hidden=false}}
  });
  retry.addEventListener('click',prepareForSend);
  dialog.append(title,feedback,send,downloadFallback,retry,printFallback,close);panel.append(dialog);dialog.showModal();close.focus();void prepareForSend();
 }
 const scheduleSection=node('details'),scheduleSummary=node('summary','Deposit and instalments');scheduleSection.append(scheduleSummary);
 const deposit=node('input');deposit.type='text';deposit.inputMode='decimal';deposit.value='0.00';deposit.setAttribute('aria-label','Deposit due (P)');
 const instalments=node('textarea');instalments.setAttribute('aria-label','Instalments, one date and pula amount per line');instalments.placeholder='2026-12-01 500.00';
 scheduleSection.append(node('p','Schedule only. Only verified Finance allocations reduce the outstanding balance.'),deposit,instalments);
 function money(v){if(!/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(v.trim()))throw Error('Enter amounts in pula, for example 500.00.');const [p,c='']=v.trim().split('.');return Number(p)*100+Number(c.padEnd(2,'0'))}
 function readSchedule(){const rows=instalments.value.trim()?instalments.value.trim().split('\n').map((line,i)=>{const [dueDate,amount,...rest]=line.trim().split(/\s+/);if(rest.length||!amount)throw Error('Use one date and amount per line, for example 2026-12-01 500.00.');return {id:'instalment-'+(i+1),dueDate,amountMinor:money(amount)}}):[];return {depositDueMinor:money(deposit.value),instalments:rows}}
 function clearPdf(){prepared=null;if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=null;}
 function primaryAction(){
  if(current?.status==='issued')return sendPrimary;
  if(current){
   try{if(JSON.stringify(editor.getDraft())===JSON.stringify(current.document)&&
     JSON.stringify(readSchedule())===JSON.stringify(current.schedule))return issueButton}catch{}
  }
  return saveButton;
 }
 for(const action of [primary,mobilePrimary])action.addEventListener('click',()=>{if(!busy&&!disposed)primaryAction().click()});
 function paint(){
  title.textContent=current?.kind==='invoice'?'Invoice':'Quotation';
  summaryTitle.textContent=current?.kind==='invoice'?'Invoice summary':'Quote summary';
  documentStatus.textContent=current?.status==='issued'?'Issued · '+current.number:(current?'Saved draft':'New draft')+(hasUnsavedChanges()?' · Unsaved changes':'');
  invoice.hidden=current?.status!=='issued'||current.kind!=='quote';
  conversion.hidden=invoice.hidden;
  delivery.hidden=current?.status!=='issued';
  changes.hidden=current?.status==='issued'&&current.kind==='invoice';
  reviseButton.hidden=current?.status!=='issued'||current.kind!=='quote';
  saveButton.hidden=issueButton.hidden=current?.status==='issued';
  for(const b of row.querySelectorAll('button'))b.disabled=busy;reviseButton.disabled=busy||current?.kind!=='quote'||current?.status!=='issued';saveButton.disabled=busy||current?.status==='issued';issueButton.disabled=busy||!current||current.status==='issued';convertButton.disabled=busy||!customersReady||current?.kind!=='quote'||current?.status!=='issued';prepare.disabled=busy||current?.status!=='issued';download.disabled=busy||!pdfUrl;share.disabled=busy||!prepared;
  const active=primaryAction();
  sendPrimary.disabled=busy||current?.status!=='issued';
  for(const action of [primary,mobilePrimary]){action.textContent=active.textContent;action.disabled=active.disabled}
  active.hidden=true;
  prepare.hidden=active===prepare;
  share.hidden=active===share;
  changes.hidden=Array.from(changes.querySelectorAll('button')).every(button=>button.hidden);
  moreActions.hidden=changes.hidden&&delivery.hidden;
  paintListControls();
  if(conversion.open&&!conversion.hidden&&!customersAttempted)queueMicrotask(ensureCustomers);
 }
 function sendDocument(){
   if(busy||disposed)return;
   if(current?.status==='issued'&&prepared){showSendDialog();return;}
   if(current?.status!=='issued')notice('Save and issue this document before sending its PDF.');
   else{showSendDialog();return;}
   status.focus({preventScroll:true});
   status.scrollIntoView({block:'nearest'});
 }
 function render(document){clearTimeout(autosaveTimer);editor?.destroy();editor=mountQuotationCustomizablePage(editorHost,{capability,issuerName,initial:document,documentMode:'customer',documentKind:current?.kind||'quote',commercialMode:true,onModeChange:mode=>{layout.dataset.mode=mode},onDraftChange:summarize});
  cleanSnapshot=snapshot();
  if(current?.status==='issued')for(const n of editorHost.querySelectorAll('input,textarea,select,button')){if(!n.closest('.qcp-mode')&&!n.textContent.startsWith('Print '))n.disabled=true}
 }
 function open(data){current=data;clearPdf();deposit.value=((data.schedule?.depositDueMinor||0)/100).toFixed(2);instalments.value=(data.schedule?.instalments||[]).map(x=>x.dueDate+' '+(x.amountMinor/100).toFixed(2)).join('\n');deposit.disabled=instalments.disabled=data.status==='issued';render(data.document);paint()}
 function openNew(bank){current=null;clearPdf();deposit.value='0.00';instalments.value='';deposit.disabled=instalments.disabled=false;
  const d=quotationCustomSample();Object.assign(d,{quoteNumber:'DRAFT',issueDate:new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Gaborone'}),customerName:'',customerPhone:'',location:''});d.items[0].unitPrice='0.00';
  if(bank)Object.assign(d.copy,{bankName:bank.bankName,bankAccount:bank.accountNumber,bankBranch:bank.branch,bankAccountHolder:bank.accountHolder,bankBranchCode:bank.branchCode,bankPaymentReference:bank.paymentReference});render(d);paint();
 }
 function paintListControls(){
  selected.disabled=listState!=='ready';
  openSavedButton.disabled=busy||listState!=='ready'||!selected.value;
  retryListButton.hidden=listState!=='error';retryListButton.disabled=busy||listState!=='error';
 }
 function filterDocuments(){
  if(disposed)return;
  if(listState!=='ready'){
   const label=listState==='error'?'Saved document list unavailable.':'Loading saved documents…';
   const placeholder=node('option',label);placeholder.value='';
   selected.replaceChildren(placeholder);savedRows.replaceChildren(node('li',label));documentCount.textContent=label;paintListControls();return;
  }
  const previous=current?.id||selected.value,query=search.value.trim().toLowerCase();
  const matches=savedDocuments.filter(x=>(documentType.value==='all'||x.kind===documentType.value)&&(!query||[x.number,x.customerName,x.kind].some(value=>String(value||'').toLowerCase().includes(query))));
  selected.replaceChildren();savedRows.replaceChildren();
  for(const x of matches){
   const amount=Number.isSafeInteger(x.total_minor)?'P'+(x.total_minor/100).toFixed(2):'—';
   const reference=x.number||(x.kind==='invoice'?'Invoice draft':'Quotation draft');
   const state=x.status==='issued'?'Issued':'Draft';
   const option=node('option',[reference,x.customerName||'',amount,state].filter(Boolean).join(' · '));
   option.value=x.id;selected.append(option);
   const line=node('li'),action=button(line,'',()=>openSaved(x.id));
   const updated=String(x.updated_at||'').match(/^\d{4}-\d{2}-\d{2}/)?.[0];
   action.append(node('strong',[reference,x.customerName].filter(Boolean).join(' · ')),node('span',[amount,state,updated].filter(Boolean).join(' · ')));
   action.disabled=busy;savedRows.append(line);
  }
  if(!matches.length)savedRows.append(node('li','No matching documents.'));
  if(!matches.length){const option=node('option','No matching documents');option.value='';selected.append(option)}
  if(matches.some(x=>x.id===previous))selected.value=previous;
  documentCount.textContent=matches.length+' of '+savedDocuments.length+' recent documents';paintListControls();
 }
 search.addEventListener('input',filterDocuments);documentType.addEventListener('change',filterDocuments);selected.addEventListener('change',paintListControls);
 async function list(){
  if(disposed)return;
  const epoch=++listEpoch;listState='loading';filterDocuments();
  try{
   const data=await request('documents');
   if(disposed||epoch!==listEpoch)return;
   if(!Array.isArray(data.items))throw Error('Saved document list unavailable.');
   savedDocuments=data.items;listState='ready';filterDocuments();
  }catch(error){
   if(disposed||epoch!==listEpoch)return;
   savedDocuments=[];listState='error';filterDocuments();throw error;
  }
 }
 // A confirmed document mutation is not undone by a failed secondary list read.
 async function refreshConfirmedDocumentList(message){
  try{await list()}catch{
   if(!disposed)notice(message()+' Saved document list unavailable. Retry saved documents.');return;
  }
  if(!disposed)notice(message());
 }
 const banking=node('details'),summary=node('summary','Company Settings — banking details');banking.append(summary,node('p','Saved once for new quotations and invoices. Changing defaults never changes saved or issued documents.'));
 const bankForm=node('div');bankForm.className='qc-bank';const fields={};
 for(const [key,title] of Object.entries({bankName:'Bank name',accountHolder:'Account holder',accountNumber:'Account number',branch:'Branch',branchCode:'Branch code (optional)',paymentReference:'Payment reference (optional)'})){
 const label=node('label',title),input=node('input');input.type=key==='accountNumber'?'password':'text';input.autocomplete='off';input.maxLength=key==='accountNumber'?34:120;fields[key]=input;label.append(input);bankForm.append(label);}
 const show=node('button','Show / hide account number');show.type='button';show.addEventListener('click',()=>{fields.accountNumber.type=fields.accountNumber.type==='password'?'text':'password'});
 const saveBank=node('button','Save company banking details');saveBank.type='button';saveBank.addEventListener('click',()=>run(async()=>{
  saveBank.disabled=true;try{const result=await request('banking','PUT',{revision:bankingRevision,banking:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]))});bankingRevision=result.revision;notice('Company banking details saved. They will fill new documents automatically. The open document keeps its current details.')}finally{saveBank.disabled=false}
 }));const applyBank=node('button','Apply saved banking details to open draft');applyBank.type='button';applyBank.addEventListener('click',()=>run(async()=>{
  if(!editor||current?.status==='issued')throw Error('Issued documents are locked. Open an editable draft.');
  const target=editor;const result=await request('banking');
  if(disposed||editor!==target||current?.status==='issued')return;
  if(!hasBankingDefaults(result.banking))throw Error('Save complete company banking details first.');
  target.applyBankingDefaults(result.banking);clearPdf();paint();notice('Saved banking details applied to this draft. Review and save before issuing.');
 }));bankForm.append(show,saveBank,applyBank);banking.append(bankForm);
 const library=node('details'),libraryFields=node('div');library.className='qc-library';libraryFields.className='qc-library-fields';
 libraryFields.append(documentType,search,selected,openSavedButton,retryListButton,documentCount,savedBrowser);library.append(node('summary','Find saved documents'),libraryFields);documents.replaceChildren(newButton,library);
 actionRail.append(heading,mobileTotal);
 panel.append(css,row,status);summaryPanel.append(summaryTitle,amounts,scheduleSection,banking);layout.append(editorHost,summaryPanel);root.replaceChildren(actionRail,panel,layout);
 // The signed-in workspace can have its own sticky header above this editor.
 let shellHeader=null,railObserver=null;
 function measureActionRail(){
  // The host mounts into a detached stage before attaching an authorized editor.
  const nextHeader=root.closest('#mainContent')?.querySelector(':scope > .top')||null;
  if(nextHeader!==shellHeader){
   if(shellHeader)railObserver?.unobserve(shellHeader);
   shellHeader=nextHeader;
   if(shellHeader)railObserver?.observe(shellHeader);
  }
  const stickyHeader=shellHeader&&window.getComputedStyle(shellHeader).position==='sticky';
  const headerHeight=stickyHeader?Math.ceil(shellHeader.getBoundingClientRect().height):0;
  root.style.setProperty('--qc-shell-header-height',headerHeight+'px');
  root.style.setProperty('--qc-action-rail-height',Math.ceil(actionRail.getBoundingClientRect().height)+'px');
 }
 railObserver=typeof ResizeObserver==='function'?new ResizeObserver(measureActionRail):null;
 railObserver?.observe(actionRail);
 measureActionRail();
 reviewTotal.addEventListener('click',()=>{
  summaryTitle.tabIndex=-1;summaryTitle.focus({preventScroll:true});
  summaryPanel.scrollIntoView({block:'start'});
 });
 deposit.addEventListener('input',()=>{if(editor){summarize(editor.getDraft());paint()}});
 instalments.addEventListener('input',paint);
 function queueAutosave(){
  clearTimeout(autosaveTimer);if(disposed||busy||!hasUnsavedChanges())return;
  clearPdf();paint();
  // First save is explicit. Later valid edits use the same revision-checked API.
  if(!current||current.status!=='draft')return;
  autosaveTimer=setTimeout(()=>{
   if(disposed||busy||!hasUnsavedChanges())return;
   try{validateQuotationCustomPage(editor.getDraft());readSchedule()}catch{return}
   run(()=>saveDraft(true));
  },1500);
 }
 const beforeUnload=event=>{if(hasUnsavedChanges()){event.preventDefault();event.returnValue=''}};
 window.addEventListener('beforeunload',beforeUnload);
 editorHost.addEventListener('input',queueAutosave);
 editorHost.addEventListener('change',queueAutosave);
 // Add/remove and template controls change the draft through click handlers.
 editorHost.addEventListener('click',()=>queueMicrotask(queueAutosave));
 deposit.addEventListener('input',queueAutosave);instalments.addEventListener('input',queueAutosave);
 try{
 const me=await fetchImpl('/api/auth/me',{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!me.ok)throw Error('Your session has expired. Sign in again.');const identity=await me.json();csrf=identity.csrfToken;if(!csrf)throw Error('Unable to verify your session. Sign in again.');
 // Begin independent tenant-authorized reads together. A slow library must not block a new quote.
 const bankRequest=request('banking');void list().catch(()=>{});
 const bank=await bankRequest;bankingRevision=bank.revision;for(const [k,v] of Object.entries(bank.banking||{}))if(fields[k])fields[k].value=v;
 busy=false;openNew(bank.banking);notice('Ready. Enter customer details and amounts, then save your quotation.');
 }catch(e){notice(e.message);newButton.disabled=true;saveButton.disabled=true;issueButton.disabled=true;convertButton.disabled=true;prepare.disabled=true;download.disabled=true;share.disabled=true;}
 return {ready:!!editor,destroy(){disposed=true;railObserver?.disconnect();root.style.removeProperty('--qc-shell-header-height');root.style.removeProperty('--qc-action-rail-height');clearTimeout(autosaveTimer);window.removeEventListener('beforeunload',beforeUnload);pendingConfirmation?.(false);sendDialog?.();editor?.destroy();clearPdf();root.replaceChildren();root.classList.remove('quotation-workspace')}};
}
