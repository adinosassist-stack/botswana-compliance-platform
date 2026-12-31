import {createVendorOfflineQueue,openVendorOfflineStore} from './vendor-offline-queue.mjs';
// Host must mount only for a verified Owner session with Vendor Mode enabled.
// api is the existing authenticated, CSRF-protected client adapter.
const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el};
const money=n=>n===null?'Not available':new Intl.NumberFormat('en-BW',{style:'currency',currency:'BWP'}).format(n/100);
const minor=s=>{if(!/^\d{1,8}(\.\d{1,2})?$/.test(s))throw Error('Enter a valid amount.');return Math.round(Number(s)*100)};
const units=s=>{if(!/^\d{1,7}(\.\d{1,3})?$/.test(s))throw Error('Enter a valid quantity.');return Math.round(Number(s)*1000)};
const add=(parent,...children)=>{parent.append(...children);return parent};
function field(form,label,type='text'){const wrap=node('label',label);const input=node('input');input.type=type;input.required=true;add(form,add(wrap,input));return input}
function select(form,label,items){const wrap=node('label',label),s=node('select');for(const value of items){const o=node('option',typeof value==='string'?value.replaceAll('_',' '):value.label);o.value=typeof value==='string'?value:value.value;s.append(o)}add(form,add(wrap,s));return s}
function button(text,fn){const b=node('button',text);b.type='button';b.addEventListener('click',fn);return b}
export async function mountVendorRetailPanel(root,{api,scope,isCurrent=()=>true,allowInvoiceLink=true}={}){
 if(!root||typeof api!=='function')throw Error('Vendor client unavailable');
 root.replaceChildren();root.classList.add('vendor-retail-panel');const title=node('h2','Vendor');const status=node('p');status.setAttribute('role','status');const locations=node('div'),offlineHost=node('section'),voiceHost=node('section'),content=node('div');root.append(title,locations,status,voiceHost,offlineHost,content);
 let location='',day=null,active=true,busy=false,pending=null,epoch=0,offlineStore=null,offlineQueue=null,passphrase=null,queueBusy=false,voicePreview=null;
 let stockWatch=null;
 const lowStock=products=>new Map(products.filter(p=>p.lowStock===true).map(p=>[p.sku,p.name]));
 const locationResult=await api('/api/vendor/locations');
 if(!active)return ()=>{};
 const locationSelect=select(locations,'Location',locationResult.items.map(i=>({value:i.id,label:i.name})));
 locationSelect.setAttribute('aria-label','Location');
 const base=()=>'/api/vendor/locations/'+encodeURIComponent(location)+'/';
 const subscriptionMessage='Your trial or subscription has ended. Your saved Vendor records are available; renew in Settings to record new transactions.';
 const subscriptionError=e=>/vendor_subscription_inactive/.test(String(e?.message||e?.error||''));
 const showError=e=>{status.textContent=subscriptionError(e)?subscriptionMessage:e?.message||'Could not complete this action.'};
 async function refresh(){const version=++epoch;const data=await api(base()+'day');if(!current()||version!==epoch)return;
  day=data;
  if(stockWatch?.location===location){
   const next=lowStock(data.products);
   for(const [sku,name] of next)if(!stockWatch.previous.has(sku))stockWatch.alerts.set(sku,name);
   for(const sku of stockWatch.alerts.keys())if(!next.has(sku))stockWatch.alerts.delete(sku);
   stockWatch.previous=next;
  }
  render()}
 const current=()=>active&&isCurrent();
 const queueError=e=>{if(current())status.textContent=subscriptionError(e)?subscriptionMessage+' Offline drafts retained.':({'offline_unlock_failed':'Incorrect recovery passphrase or damaged vault. Drafts were not deleted.','offline_queue_full':'20 offline drafts are stored. Synchronise some before adding more.','offline_unconfirmed':'The server did not confirm the sale. Draft retained.'}[e?.message]||e?.message||'Offline storage unavailable.')};
 async function drawOffline(){
  if(!current())return;offlineHost.replaceChildren(node('h3','Offline cash sales'));
  if(!scope){offlineHost.append(node('p','Offline recovery is unavailable in this session.'));return}
  if(!passphrase){
   offlineHost.append(node('p','Optional: encrypt cash-sale drafts on this device. Use a unique recovery passphrase of at least 12 characters. Thebe cannot recover it. Drafts remain pending until manually synchronised; no stock is reserved.'));
   const f=node('form'),input=field(f,'Recovery passphrase','password');input.minLength=12;input.maxLength=200;input.autocomplete='new-password';const submit=node('button','Unlock encrypted drafts');submit.type='submit';f.append(submit);
   f.addEventListener('submit',async ev=>{ev.preventDefault();if(queueBusy||!current())return;queueBusy=true;submit.disabled=true;const phrase=input.value;input.value='';
    try{offlineStore??=await openVendorOfflineStore();if(!current()){offlineStore.close();return}offlineQueue??=await createVendorOfflineQueue({store:offlineStore,scope});await offlineQueue.list(phrase);if(!current())return;passphrase=phrase;await drawOffline();render();}catch(e){queueError(e)}finally{queueBusy=false;if(current()){await drawOffline().catch(queueError);render()}}});
   offlineHost.append(f);return
  }
  const phrase=passphrase,drafts=await offlineQueue.list(phrase);if(!current()||phrase!==passphrase)return;
  offlineHost.append(node('p',drafts.length+' encrypted pending sale'+(drafts.length===1?'':'s')+' · Cash only. Synced sales post on the server business date. Original capture time is advisory.'),button('Lock drafts',()=>{if(queueBusy)return;passphrase=null;drawOffline().catch(queueError);render()}));
  for(const d of drafts){const card=node('div');card.append(node('p',d.request.offlineCapturedAt.replace('T',' ').slice(0,16)+' UTC · '+money(d.request.tenders[0].amountMinor)+' · '+d.request.lines.length+' item line(s)'));
   const sync=button('Synchronise sale',async()=>{if(queueBusy||busy||pending||!current()||!passphrase)return;queueBusy=true;sync.disabled=true;
    try{const result=await offlineQueue.syncOne({passphrase,requestKey:d.request.requestKey,post:record=>{if(!current())throw Error('Session changed.');return api('/api/vendor/locations/'+encodeURIComponent(record.locationId)+'/events',{method:'POST',body:JSON.stringify(record.request)})}});if(current()){status.textContent='Sale synchronised. Reference '+result.eventId;await refresh().catch(showError)}}catch(e){queueError(e)}finally{queueBusy=false;if(current()){await drawOffline().catch(queueError);render()}}});
   sync.disabled=queueBusy||busy||!!pending;card.append(sync);offlineHost.append(card)
  }
 }
 async function saveOffline(request){
  if(!current()||!passphrase||!offlineQueue||queueBusy||busy||pending||day?.canRecord===false)return;
  queueBusy=true;const phrase=passphrase;
  try{await offlineQueue.enqueue({passphrase:phrase,locationId:location,request:{...request,requestKey:crypto.randomUUID()}});if(current()){status.textContent='Cash sale saved as an encrypted draft. Stock and cash are not posted until synchronised.';render()}}catch(e){queueError(e)}
  finally{queueBusy=false;if(current()){await drawOffline().catch(queueError);render()}}
 }
 function drawVoice(){
  voiceHost.replaceChildren();
  if(!voicePreview||!current())return;
  const draft=voicePreview;
  if(Date.now()>=draft.expiresAt){voicePreview=null;voiceHost.append(node('p','Naledi sale preview expired. Ask again.'));return}
  voiceHost.append(node('h3','Review Naledi cash sale'),node('p',draft.locationName+' · '+draft.productName+' × '+draft.quantityMilli/1000+' '+draft.unit+' · '+money(draft.amountMinor)),node('p','Nothing has been saved. Confirm only after receiving this exact cash amount.'));
  const confirm=button('Confirm cash received and record sale',async()=>{
   if(!current()||busy||queueBusy||pending||voicePreview!==draft||day?.canRecord===false)return;
   if(Date.now()>=draft.expiresAt){drawVoice();return}
   pending={location:draft.locationId,request:draft.request};voicePreview=null;drawVoice();await send();
  });
  confirm.disabled=busy||queueBusy||!!pending||day?.canRecord===false;
  voiceHost.append(confirm,button('Discard preview',()=>{voicePreview=null;drawVoice()}));
 }
 function reviewVoiceSale(draft){
  if(!current()||!scope||draft?.tenantId!==scope.tenantId||draft?.actorId!==scope.actorId||draft.expiresAt<=Date.now())return false;
  if(!locationResult.items.some(i=>i.id===draft.locationId)||draft.request?.kind!=='sale'||draft.request?.tenders?.length!==1||draft.request.tenders[0].method!=='cash'||draft.request.tenders[0].amountMinor!==draft.amountMinor)return false;
  voicePreview=draft;drawVoice();return true;
 }
 async function commit(request){
  if(busy||pending||queueBusy||!current()||day?.canRecord===false)return;
  pending={location,request:{...request,requestKey:crypto.randomUUID()}};await send();
 }
 async function send(){
  if(!pending||busy||!active)return;
  busy=true;render();const draft=pending;
  try{const result=await api('/api/vendor/locations/'+encodeURIComponent(draft.location)+'/events',{method:'POST',body:JSON.stringify(draft.request)});
   if(!active)return;if(!result?.recorded)throw Error('No confirmed record. Retry with the same request.');
   pending=null;status.textContent=result.snapshot.kind==='sale'?'Sale recorded. Reference '+result.eventId:'Record saved.';await refresh();
  }catch(e){if(active){if(subscriptionError(e)){status.textContent=subscriptionMessage+' Unsaved request retained.';await refresh().catch(()=>{});}else status.textContent=(e?.message||'Unable to confirm record')+(pending?' — retry the same request.':' — refresh to see the saved record.');}}
  finally{busy=false;if(active)render()}
 }
 const tender=['cash','mobile_money','bank_transfer'];
 function form(title,onSubmit){const f=node('form');const h=node('h3',title);const submit=node('button','Save');submit.type='submit';f.append(h);f.addEventListener('submit',event=>{event.preventDefault();try{onSubmit()}catch(e){showError(e)}});return {f,finish(){f.append(submit);content.append(f)}}}
 function drawHistory(){
  const history=node('section');history.append(node('h3','Recent records'));for(const e of day.events){let line=e.snapshot.kind+' · '+e.eventId;if(e.snapshot.kind==='sale'){line+=' · '+money(e.snapshot.totals.revenueMinor);const receipt=node('div');receipt.append(node('p',line));receipt.append(button('View receipt',()=>{const dialog=node('dialog');const receiptText=['Sale receipt', 'Reference: '+e.eventId,'Date: '+day.businessDate,...e.snapshot.lines.map(l=>l.name+' × '+l.quantityMilli/1000+' — '+money(l.revenueMinor)), 'Total: '+money(e.snapshot.totals.revenueMinor), 'Cash recorded: '+money(e.snapshot.totals.cashRecordedMinor), 'External payment pending: '+money(e.snapshot.totals.externalPendingMinor),'Credit linked: '+money(e.snapshot.totals.creditMinor), 'Sale record; not a tax invoice.'].join('\n');const pre=node('pre',receiptText);dialog.append(node('h3','Receipt'),pre,button('Close',()=>dialog.close()));if(typeof navigator.share==='function')dialog.append(button('Share receipt',()=>navigator.share({title:'Sale receipt',text:receiptText}).catch(showError)));dialog.addEventListener('close',()=>dialog.remove(),{once:true});root.append(dialog);dialog.showModal()}));history.append(receipt);}else history.append(node('p',line))}content.append(history);
 }
 function render(){
  drawVoice();
  if(!active||!day)return;
  content.replaceChildren();locationSelect.disabled=(!!pending&&day.canRecord!==false)||busy||queueBusy;
  const figures=node('section');figures.className='vendor-retail-figures';for(const [label,key] of [['Sales','salesMinor'],['Gross profit','grossProfitMinor'],['Estimated operating profit','estimatedOperatingProfitMinor'],['Cash in','cashInMinor'],['Cash out','cashOutMinor'],['Pending external receipts','externalPendingInMinor'],['Credit sales linked to invoices','creditSalesMinor']])figures.append(add(node('p'),node('strong',label+': '),node('span',money(day.totals[key]))));
  content.append(figures);
  if(day.canRecord===false){
   content.append(node('p',subscriptionMessage),button('Refresh access after renewal',()=>{if(current())refresh().catch(showError)}));
   if(pending)content.append(node('p','Unsaved request retained. After renewal you can retry the same request.'));
   const stock=node('ul');for(const item of day.products)stock.append(node('li',item.name+' · '+item.availableMilli/1000+' '+item.unit+' · '+money(item.unitPriceMinor)+(item.lowStock?' · Low stock':'')));content.append(stock);
   drawHistory();return;
  }
  if(pending){content.append(node('p','Pending confirmation. Do not create the same transaction again.'),button(busy?'Saving…':'Retry same transaction',send));return}
  if(busy)return;
  {let sku,name,unit,price;const x=form('Add stock product',()=>commit({kind:'product',sku:sku.value.trim(),name:name.value.trim(),unit:unit.value,unitPriceMinor:minor(price.value)}));sku=field(x.f,'SKU');name=field(x.f,'Product');unit=select(x.f,'Unit',['each','pack','kg','litre','metre']);price=field(x.f,'Selling price (BWP)');x.finish()}
  const watch=node('section');watch.setAttribute('aria-label','Naledi low-stock watch');
  watch.append(node('h3','Naledi low-stock watch'));
  if(stockWatch?.location===location){
   const update=node('p',stockWatch.alerts.size?'Newly low: '+[...stockWatch.alerts.values()].join(', '):'No new low-stock items since you started watching.');
   update.setAttribute('role','status');
   watch.append(update,button('Check stock now',()=>{if(current())refresh().catch(showError)}),
    button('Pause watch',()=>{stockWatch=null;render()}));
  }else{
   watch.append(node('p','Track new low-stock items when you refresh this location during this session.'),
    button('Watch low stock here',()=>{if(!current())return;stockWatch={location,previous:lowStock(day.products),alerts:new Map()};render()}));
  }
  content.append(watch);
  const picks=day.products.map(p=>({value:p.sku,label:p.name+' — '+p.availableMilli/1000+' '+p.unit+' available'}));
  if(picks.length){
   const stock=node('ul');for(const p of day.products)stock.append(node('li',p.name+' · '+p.availableMilli/1000+' '+p.unit+' · '+money(p.unitPriceMinor)+(p.lowStock?' · Low stock':'')));content.append(stock);
   {let product,qty,cost,method;const x=form('Receive stock',()=>commit({kind:'receive',sku:product.value,quantityMilli:units(qty.value),costMinor:minor(cost.value),method:method.value}));product=select(x.f,'Product',picks);qty=field(x.f,'Quantity');cost=field(x.f,'Total purchase cost (BWP)');method=select(x.f,'Payment',tender);x.finish()}
   {const saleRequest=()=>{
    if(!basket.size)throw Error('Add a product to the basket.');
    const lines=[...basket].map(([sku,quantityMilli])=>({sku,quantityMilli})),amount=total();
    const tenders=method.value==='split'?[[ 'cash',cash],['mobile_money',mobile],['bank_transfer',bank]].map(([method,input])=>({method,amountMinor:minor(input.value||'0')})).filter(t=>t.amountMinor>0):[{method:method.value,amountMinor:amount}];
    if(!tenders.length||tenders.reduce((n,t)=>n+t.amountMinor,0)!==amount)throw Error('Payments must equal the basket total.');
    return {kind:'sale',lines,tenders};
   };const x=form('Quick sale',()=>commit(saleRequest()));
   const basket=new Map(),product=select(x.f,'Product',picks),qty=field(x.f,'Quantity');qty.value='1';
   const list=node('div'),price=node('output'),method=select(x.f,'Payment',['cash','mobile_money','bank_transfer','split']);
   const split=node('div'),cash=field(split,'Cash (BWP)'),mobile=field(split,'Mobile money (BWP)'),bank=field(split,'Bank transfer (BWP)');for(const f of [cash,mobile,bank]){f.required=false;f.value='0'}split.hidden=true;
   function total(){let n=0n;for(const [sku,q]of basket){const p=day.products.find(i=>i.sku===sku);n+=(BigInt(p.unitPriceMinor)*BigInt(q)+500n)/1000n}if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Basket too large.');return Number(n)}
   function showBasket(){list.replaceChildren();for(const [sku,q] of basket){const p=day.products.find(i=>i.sku===sku);list.append(add(node('p'),node('span',p.name+' × '+q/1000+' — '+money(Number((BigInt(p.unitPriceMinor)*BigInt(q)+500n)/1000n))),button('Remove',()=>{basket.delete(sku);showBasket()})))}price.textContent='Total: '+money(total())}
   x.f.insertBefore(button('Add to basket',()=>{try{const p=day.products.find(i=>i.sku===product.value),q=units(qty.value),n=(basket.get(p.sku)||0)+q;if(q<=0||n>p.availableMilli||(['each','pack'].includes(p.unit)&&q%1000!==0))throw Error('Check stock and quantity.');basket.set(p.sku,n);showBasket()}catch(e){showError(e)}}),method.parentElement);
   x.f.append(list,price,split);if(passphrase)x.f.append(button('Save cash sale offline',()=>{try{const request=saleRequest();if(request.tenders.length!==1||request.tenders[0].method!=='cash')throw Error('Offline drafts support cash sales only.');saveOffline(request)}catch(e){showError(e)}}));method.addEventListener('change',()=>{split.hidden=method.value!=='split'});showBasket();x.finish();
   }
   {let product,price,threshold,reason;const x=form('Change price or low stock level',()=>commit({kind:'price',sku:product.value,unitPriceMinor:minor(price.value),reorderMilli:units(threshold.value),reason:reason.value.trim()}));product=select(x.f,'Product',picks);price=field(x.f,'Selling price (BWP)');threshold=field(x.f,'Low stock quantity');reason=field(x.f,'Reason');const populate=()=>{const p=day.products.find(i=>i.sku===product.value);price.value=String(p.unitPriceMinor/100);threshold.value=String(p.reorderMilli/1000)};product.addEventListener('change',populate);populate();x.finish()}
   {let product,qty,cost,reason;const x=form('Add found or opening stock',()=>commit({kind:'adjustment',sku:product.value,quantityMilli:units(qty.value),costMinor:cost.value.trim()===''?null:minor(cost.value),reason:reason.value.trim()}));product=select(x.f,'Product',picks);qty=field(x.f,'Quantity');cost=field(x.f,'Total cost if known (BWP)');cost.required=false;reason=field(x.f,'Reason');x.finish()}

   if (allowInvoiceLink) {
    const creditHost=node('section');creditHost.append(node('h3','Credit sale'),node('p','Create the invoice in Finance first, then link that issued invoice to this stock sale.'));
    creditHost.append(button('Load existing invoices',async()=>{
     const capturedLocation=location,capturedEpoch=epoch;try{
      const response=await api('/api/finance/invoices');if(!active||capturedLocation!==location||capturedEpoch!==epoch||pending||busy||!creditHost.isConnected)return;
      const eligible=(response.items||[]).filter(i=>i.status==='issued'&&i.currency==='BWP'&&i.customerId&&i.totalMinor>0);
      if(!eligible.length){creditHost.append(node('p','No issued invoices available.'));return}
      const f=node('form'),product=select(f,'Product',picks),qty=field(f,'Quantity'),invoice=select(f,'Invoice',eligible.map(i=>({value:i.id,label:i.invoiceNumber+' · '+i.customerName+' · '+money(i.totalMinor)})));qty.value='1';
      const submit=node('button','Record linked credit sale');submit.type='submit';f.append(submit);f.addEventListener('submit',ev=>{ev.preventDefault();try{const p=day.products.find(i=>i.sku===product.value),q=units(qty.value),amount=Number((BigInt(p.unitPriceMinor)*BigInt(q)+500n)/1000n),selected=eligible.find(i=>i.id===invoice.value);if(!selected||selected.totalMinor!==amount)throw Error('Invoice amount must match this credit sale.');commit({kind:'sale',lines:[{sku:p.sku,quantityMilli:q}],tenders:[{method:'credit',amountMinor:amount}],customerId:selected.customerId,invoiceId:selected.id})}catch(e){showError(e)}});
      creditHost.append(f);
     }catch(e){showError(e)}
    }));content.append(creditHost);
   }
   {let product,qty,reason;const x=form('Damaged or spoiled stock',()=>commit({kind:'spoilage',sku:product.value,quantityMilli:units(qty.value),reason:reason.value.trim()}));product=select(x.f,'Product',picks);qty=field(x.f,'Quantity');reason=field(x.f,'Reason');x.finish()}
  }
  {let amount,method,reason;const x=form('Record expense',()=>commit({kind:'expense',amountMinor:minor(amount.value),method:method.value,reason:reason.value.trim()}));amount=field(x.f,'Amount (BWP)');method=select(x.f,'Payment',tender);reason=field(x.f,'Reason');x.finish()}
  {let opening,counted,reason;const x=form('Count and close cash',()=>{const request={kind:'cash_close',openingMinor:minor(opening.value),countedMinor:minor(counted.value)};if(reason.value.trim())request.reason=reason.value.trim();commit(request)});opening=field(x.f,'Opening cash (BWP)');counted=field(x.f,'Cash counted now (BWP)');reason=field(x.f,'Reason for any difference');reason.required=false;const expected=node('output');const calc=()=>{try{expected.textContent='Expected cash: '+money(minor(opening.value)+day.totals.netCashMovementMinor)}catch{expected.textContent='Enter opening cash'}};opening.addEventListener('input',calc);calc();if(day.cashClose)x.f.append(node('p',(day.cashClose.stale?'Previous count is outdated. ':'Latest cash count. ')+'Variance: '+money(day.cashClose.varianceMinor)));x.f.append(expected);x.finish()}
  {let source,reason;const x=form('Record full cash refund and returned stock',()=>{if(!source.value)throw Error('Enter the original receipt reference.');commit({kind:'return',originalEventId:source.value.trim(),reason:reason.value.trim()})});source=field(x.f,'Original sale reference');reason=field(x.f,'Reason and confirmation of cash refund');x.f.append(node('p','Only full cash sales with all items returned in saleable condition. Record this after handing back the cash.'));x.finish()}
  drawHistory();
  content.append(node('p','Mobile money and bank transfers are pending until reconciled. Credit sales link an existing issued Finance invoice; no new invoice is issued here.'));
 }
 locationSelect.addEventListener('change',()=>{if((pending&&day?.canRecord!==false)||busy||queueBusy)return;stockWatch=null;location=locationSelect.value;day=null;content.replaceChildren();refresh().catch(showError)});
 await drawOffline().catch(queueError);if(locationResult.items.length){location=locationSelect.value;await refresh()}else status.textContent='Create an operating location first.';
 const dispose=()=>{active=false;epoch++;pending=null;voicePreview=null;passphrase=null;offlineStore?.close();root.classList.remove('vendor-retail-panel');root.replaceChildren()};
 dispose.reviewVoiceSale=reviewVoiceSale;return dispose;
}
