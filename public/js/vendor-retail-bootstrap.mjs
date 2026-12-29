import {mountVendorRetailPanel} from './vendor-retail-panel.mjs';
const identity=()=>{try{return typeof currentUser==='object'&&currentUser?currentUser:null}catch{return null}};
const key=u=>u&&u.role==='owner'&&u.id&&u.tenantId?u.tenantId+':'+u.id:'';
function install(){
 const user=identity(),who=key(user);
 const dockRehearsal=document.querySelector('meta[name="thebe-vendor-dock-rehearsal"][content="true"]')!==null;
 if(!who||document.getElementById('vendorretail')||typeof globalThis.apiJson!=='function')return;
 const nav=document.querySelector('.nav [data-view="dashboard"]');
 const home=document.getElementById('dashboard');
 if(!nav||!home)return;
 const link=document.createElement('button');link.type='button';link.className='nav-primary';link.dataset.view='vendorretail';link.textContent='Vendor';
 const view=document.createElement('section');view.className='view simplified-hub';view.id='vendorretail';view.dataset.hubName='Vendor';nav.after(link);home.after(view);
 let dispose=null,opening=false,voiceDraft=null;
 function close(){dispose?.();dispose=null;voiceDraft=null;globalThis.removeEventListener("thebe-live-delegation-result",onVoice);link.remove();view.remove();}
 async function open(){
  if(key(identity())!==who){close();return}
  globalThis.showView?.('vendorretail');globalThis.closeMobileWorkspaceMenu?.();
  if(dispose){if(voiceDraft){dispose.reviewVoiceSale(voiceDraft);voiceDraft=null}link.textContent='Vendor';return}
  if(opening)return;opening=true;
  try{
   const stop=await mountVendorRetailPanel(view,{allowInvoiceLink:!dockRehearsal,scope:{tenantId:user.tenantId,actorId:user.id},isCurrent:()=>key(identity())===who,api:async(path,opts={})=>{
    if(key(identity())!==who)throw Error('Session changed. Reopen Vendor.');
    const headers=new Headers(opts.headers||{});headers.set('x-vendor-tenant',user.tenantId);headers.set('x-vendor-actor',user.id);
    const value=await globalThis.apiJson(path,{...opts,headers});
    if(key(identity())!==who)throw Error('Session changed. Reopen Vendor.');
    return value;
   }});
   if(key(identity())!==who){stop();close();return}dispose=stop;if(voiceDraft){dispose.reviewVoiceSale(voiceDraft);voiceDraft=null;link.textContent="Vendor";}
  }catch{view.replaceChildren();const status=document.createElement('p');status.setAttribute('role','status');status.textContent='Vendor is unavailable. Select Vendor to try again.';view.append(status);}
  finally{opening=false}
 }
 function onVoice(event){
  if(key(identity())!==who){close();return}
  const result=event.detail?.result,draft=result?.vendorPreview;
  if(result?.ok!==true||result.authority?.executionPerformed!==false||result.authority?.recordSaved!==false||result.authority?.approvalRequired!==true||!draft||draft.tenantId!==user.tenantId||draft.actorId!==user.id||draft.expiresAt<=Date.now())return;
  if(dispose?.reviewVoiceSale(draft)){link.textContent='Vendor · Review sale';return}
  voiceDraft=draft;link.textContent='Vendor · Review sale';
 }
 globalThis.addEventListener('thebe-live-delegation-result',onVoice);
 link.addEventListener('click',open);
 globalThis.addEventListener('thebe:workspace-view-change',()=>{if(key(identity())!==who)close()});
}
if(typeof globalThis.whenThebeWorkspaceReady==='function')globalThis.whenThebeWorkspaceReady(install);
else if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});
else install();
