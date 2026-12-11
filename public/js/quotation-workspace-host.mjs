/** Keep the existing authorized editor inside the authenticated workspace. */
export function createQuotationWorkspaceHost({root,getScope,fetchCapability,openFinanceCustomers,
 loadEditor=()=>import('./quotation-commercial-workspace.mjs?v=quotation-preview-logo-v1')}={}){
 if(!root||typeof getScope!=='function'||typeof fetchCapability!=='function')throw Error('quotation_host_configuration_required');
 let generation=0,scope='',editor=null,pending=null,closed=false;
 const doc=root.ownerDocument;
 function message(text,retry=false){
  const status=doc.createElement('p');status.setAttribute('role','status');status.textContent=text;root.replaceChildren(status);
  if(retry){const button=doc.createElement('button');button.type='button';button.textContent='Retry quotations';button.addEventListener('click',()=>void open());root.append(button)}
 }
 function revoke(){generation++;editor?.destroy();editor=null;pending=null;scope='';root.replaceChildren();root.removeAttribute('aria-busy')}
 async function open(){
  const next=getScope();
  if(closed||!next){revoke();return false}
  if(scope===next&&editor)return true;
  if(scope===next&&pending)return pending;
  revoke();scope=next;const epoch=generation;
  const current=()=>!closed&&epoch===generation&&getScope()===next;
  message('Opening quotations and invoices…');root.setAttribute('aria-busy','true');
  const work=(async()=>{
   let handle;
   try{
    const response=await fetchCapability();if(!current())return false;
    const html=String(response?.message||'');
    if(!html.startsWith('<!doctype html>')||!html.includes('<title>Customer quotation | Thebe Desk</title>')||!html.includes('mountQuotationCommercialWorkspace'))throw Error('quotation_access_unavailable');
    const {mountQuotationCommercialWorkspace}=await loadEditor();if(!current())return false;
    // Render off-screen until every async authorization/scope check is current.
    // No returned HTML or scripts are inserted or executed.
    const stage=doc.createElement('div');stage.className='quotation-workspace-editor';
    handle=await mountQuotationCommercialWorkspace(stage,{openFinanceCustomers:typeof openFinanceCustomers==="function"?()=>current()&&openFinanceCustomers():undefined,capability:{enabled:true,authenticated:true,canEditQuotations:true,canCustomizeQuotationPreview:true,canPrepareCustomerQuotation:true}});
    if(!current()){handle.destroy();return false}
    if(handle.ready===false){handle.destroy();handle=null;throw Error('quotation_editor_unavailable')}
    editor=handle;root.replaceChildren(stage);return true;
   }catch{
    handle?.destroy();
    if(current())message('Quotations are unavailable for this session. Check your connection or sign in again, then retry.',true);
    return false;
   }finally{if(epoch===generation){pending=null;root.removeAttribute('aria-busy')}}
  })();
  pending=work;return work;
 }
 return {open,revoke,openDocument(id){if(scope===getScope())return editor?.openSaved?.(id)},destroy(){closed=true;revoke()}};
}
