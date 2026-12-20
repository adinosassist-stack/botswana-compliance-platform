(()=>{
"use strict";
if(!/^\/(?:home\.html)?$/.test(location.pathname))return;
const FRAGMENTS={"proof": "<div class=\"batch-proof\" aria-label=\"Quotation workflow\"><ol class=\"wrap quickflow\">\n<li><span class=\"quicknum\">01</span><div><b>Make the quote</b><small>Enter the job and price once.</small></div></li>\n<li><span class=\"quicknum\">02</span><div><b>Share the PDF</b><small>Send it from your WhatsApp.</small></div></li>\n<li><span class=\"quicknum\">03</span><div><b>Convert to an invoice</b><small>Use the accepted quotation.</small></div></li>\n</ol></div>", "problem": "<section class=\"batch-section batch-problem\"><div class=\"wrap problem\"><div><span class=\"label\">One place for the day’s work</span><h2>Know what still needs doing.</h2><p>See the balance you need to follow up, the staff report you need to review and the licence you need to renew. Keep those records in Thebe instead of chasing them across chats and spreadsheets.</p></div>\n<div class=\"record\" aria-label=\"Examples of records to review\"><div class=\"row\"><b>Office refresh quotation</b><span class=\"badge good\">Ready to invoice</span></div><div class=\"row\"><b>Courier invoice 108</b><span class=\"badge warn\">P2,400 unpaid</span></div><div class=\"row\"><b>Branch cash handover</b><span class=\"badge\">Ready to review</span></div><div class=\"row\"><b>Trading licence</b><span class=\"badge warn\">Renewal due</span></div></div></div></section>", "product": "<section class=\"batch-section batch-product\" id=\"product\"><div class=\"wrap\"><div class=\"heading\"><div><span class=\"label\">Money · Work · People · Protect</span><h2>See what needs doing next.</h2></div><p>Find the unpaid invoice, the missing contract or the paperwork you need to get a bid out.</p></div>\n<div class=\"pillars\">\n<article class=\"card\"><span class=\"kicker\">01 / Money</span><h3>Know who still owes you.</h3><ul><li>See unpaid invoices and outstanding balances.</li><li>Record deposits and part-payments.</li><li>Review money received, expenses and cash handovers.</li></ul><div class=\"specimen\"><b>Invoice 108 · Courier service</b><span class=\"badge warn\">P2,400 unpaid</span></div></article>\n<article class=\"card\"><span class=\"kicker\">02 / Work</span><h3>Get from quote to invoice.</h3><ul><li>Share a quotation PDF on WhatsApp.</li><li>Convert an accepted quote without retyping it.</li><li>Review daily reports for work that needs follow-up.</li></ul><div class=\"specimen\"><b>Quotation Q-1042</b><span class=\"badge good\">Ready to invoice</span></div><a href=\"#whatsapp\">See the WhatsApp workflow ↓</a></article>\n<article class=\"card\"><span class=\"kicker\">03 / People</span><h3>Keep staff paperwork up to date.</h3><ul><li>Keep signed contracts and employee records together.</li><li>Record contract and work permit expiry dates.</li><li>Identify documents you still need to collect.</li></ul><div class=\"specimen\"><b>Fixed-term contract</b><span class=\"badge\">Expiry recorded</span></div></article>\n<article class=\"card\"><span class=\"kicker\">04 / Protect</span><h3>Get tender paperwork ready.</h3><ul><li>Track CIPA annual returns and licence renewals.</li><li>Keep BURS clearance and PPRA registration evidence on file.</li><li>Check your documents against each tender notice.</li></ul><div class=\"specimen\"><b>BURS tax clearance</b><span class=\"badge good\">On file</span></div></article>\n</div></div></section>", "whatsapp": "<section class=\"batch-section batch-whatsapp\" id=\"whatsapp\"><div class=\"wrap\"><div class=\"heading\"><div><span class=\"label\">Work + WhatsApp</span><h2>Send the quote where your customer already is.</h2></div><p>Share the PDF in WhatsApp. Keep your quotation and invoice in Thebe.</p></div>\n<div class=\"steps\"><div class=\"step\"><span class=\"stepmark\">1</span><b>Create the quote</b><p>Enter the work and price in Thebe and open the PDF.</p></div><div class=\"step\"><span class=\"stepmark\">2</span><b>Share it on WhatsApp</b><p>Attach the PDF, choose your customer and press Send.</p></div><div class=\"step\"><span class=\"stepmark\">3</span><b>Convert the quote</b><p>Once the customer accepts, return to Thebe to create the invoice.</p></div></div>\n<div class=\"actions\"><button class=\"btn secondary openDemo\">Try the quote demo</button></div>\n<p class=\"fine\">Need a follow-up draft? <a href=\"#thebe-ai\">Try the Thebe AI examples.</a></p>\n</div></section>", "botswana": "<section class=\"batch-section batch-botswana\" id=\"botswana\"><div class=\"wrap local\"><div><span class=\"label\">Built for Botswana</span><h2>Ready for the paperwork that comes with the job.</h2>\n<div class=\"examples\"><p><b>Construction:</b> Check the tender notice and gather the tax clearance, registration and declarations it asks for.</p><p><b>Retail:</b> Check cash, mobile-money sales and expenses before closing.</p><p><b>Logistics:</b> Keep driver reports, contract dates and vehicle licence records easy to find.</p></div></div>\n<div class=\"record\"><div class=\"row\"><b>Sample tender checklist</b><span class=\"badge\">Example</span></div><div class=\"row\"><b>BURS tax clearance</b><span class=\"badge good\">On file</span></div><div class=\"row\"><b>PPRA registration</b><span class=\"badge\">Check category</span></div><div class=\"row\"><b>Signed declaration</b><span class=\"badge warn\">Still needed</span></div></div></div></section>", "trust": "<section class=\"batch-section batch-trust\" id=\"trust\"><div class=\"wrap\"><span class=\"label\">Trust &amp; governance</span><h2>Your team does the work. You stay in control.</h2><p>Staff see only what their role allows. Review important actions before they go ahead, and see what changed.</p><div class=\"trustmarks\"><span>Staff access</span><span>Supporting records</span><span>Review history</span></div><p class=\"legal\">Thebe helps organise work and prepare for reviews. It doesn’t replace your accountant, lawyer or the relevant authority.</p><p class=\"legal\"><a href=\"/terms/\" target=\"_blank\" rel=\"noopener noreferrer\">Read Thebe Desk’s terms</a></p></div></section>", "pricing": "<section class=\"ref-price\" id=\"pricing\"><div class=\"wrap\"><div class=\"heading\"><div><span class=\"label\">Pricing in Botswana pula</span><h2>Choose a plan that fits your team.</h2></div><p>Start with 14 days free, with no card. Compare what each plan includes before you pay.</p></div>\n<div class=\"planGrid\">\n<article class=\"plan\"><span class=\"for\">For one location</span><h3>Monitor</h3><div class=\"price\">P149 <small>/ month</small></div><ul><li>Company records and deadlines</li><li>Licence dates and evidence</li></ul><a class=\"ref-price-btn\" rel=\"noopener noreferrer\" href=\"/auth/?mode=register&amp;plan=starter\">Try Monitor</a></article>\n<article class=\"plan pick\"><span class=\"for\">For businesses with staff</span><h3>Protect</h3><div class=\"price\">P349 <small>/ month</small></div><ul><li>Staff records and reporting</li><li>Tender paperwork and up to 2 locations</li></ul><a class=\"ref-price-btn ref-price-primary\" rel=\"noopener noreferrer\" href=\"/auth/?mode=register&amp;plan=business\">Try Protect</a></article>\n<article class=\"plan\"><span class=\"for\">For growing teams</span><h3>Control</h3><div class=\"price\">P699 <small>/ month</small></div><ul><li>Up to 10 locations</li><li>Inspection and dispute preparation</li></ul><a class=\"ref-price-btn\" rel=\"noopener noreferrer\" href=\"/auth/?mode=register&amp;plan=pro\">Try Control</a></article>\n</div>\n<div class=\"more\"><div><b>Network · P1,299/month</b><small>For bigger groups and linked workspaces.</small></div><div><b>Partner · P2,499/month</b><small>For advisers managing client workspaces.</small></div></div>\n<div class=\"payment\"><h3>How you pay after the trial</h3><ol><li><b>Choose your plan.</b> Check what’s included and the total before you pay.</li><li><b>Pay by local EFT.</b> Use the official bank details and payment reference from Thebe Desk.</li><li><b>We activate your plan after confirming receipt.</b> No automatic debit unless you agree to one.</li></ol><p class=\"fine\"><a href=\"/pricing/\" target=\"_blank\" rel=\"noopener noreferrer\">Compare published plans</a> · <a class=\"ref-price-btn\" rel=\"noopener noreferrer\" href=\"https://wa.me/26774583606\">Ask about payment</a></p></div>\n</div></section>", "faq": "<section id=\"faq\" class=\"ref-faq\" aria-labelledby=\"ref-faq-title\"><div class=\"wrap ref-faq-grid\"><div><div class=\"ref-kicker\">FAQ</div><h2 id=\"ref-faq-title\">Before you start.</h2></div><div class=\"ref-questions\"><details><summary>Can I start on my own?</summary><p>Yes. Start with one quotation or licence renewal, then add staff and locations as your plan allows.</p></details>\n<details><summary>Does my customer need a Thebe account?</summary><p>No. Your customer can open the quotation PDF you send on WhatsApp.</p></details>\n<details><summary>Can staff report without seeing owner records?</summary><p>Yes. Staff permissions are separate from owner access.</p></details>\n<details><summary>Where do I see how to pay?</summary><p>See <a href=\"#pricing\">plans and payment</a> for pricing and EFT activation.</p></details>\n<details><summary>How do I change or cancel a paid plan?</summary><p>Contact Thebe Desk billing support to request a change or cancellation.</p></details>\n</div></div></section>", "closing": "<section class=\"ref-closing\" aria-labelledby=\"ref-closing-title\"><div class=\"wrap\"><h2 id=\"ref-closing-title\">Start with one real job.</h2><p>Create your first quote or record your next renewal.</p><div class=\"ref-cta-actions\"><a class=\"ref-cta-btn ref-primary\" href=\"/auth/?mode=register\" data-cta-source=\"final\" data-trial-entry=\"neutral\" rel=\"noopener noreferrer\">Start free for 14 days</a><a class=\"ref-cta-btn ref-secondary\" href=\"https://wa.me/26774583606?text=Thebe%2C%20brief%20me.\" target=\"_blank\" rel=\"noopener noreferrer\">Talk to us on WhatsApp</a></div></div></section>", "demo": "<dialog id=\"demo\" aria-labelledby=\"demoTitle\" class=\"batch-dialog\" aria-label=\"Sample quote to invoice demo\"><div class=\"modal\"><div class=\"modalTop\"><h3 id=\"demoTitle\">Quote to WhatsApp</h3><form method=\"dialog\"><button class=\"x\" aria-label=\"Close demo\">×</button></form></div><div class=\"demoBody\" aria-live=\"polite\" aria-atomic=\"true\"><span class=\"label\" id=\"demoCount\"></span><h3 id=\"demoStep\"></h3><p id=\"demoText\"></p><div class=\"specimen\"><b id=\"demoRecord\"></b><span id=\"demoState\" class=\"badge good\"></span></div></div><div class=\"actions\"><button class=\"btn secondary\" id=\"demoBack\">Back</button><button class=\"btn\" id=\"demoNext\">Next</button></div></div></dialog>", "quoteButton": "<button class=\"btn secondary openDemo hero-quote-demo\" type=\"button\" aria-haspopup=\"dialog\" aria-controls=\"demo\"><span aria-hidden=\"true\">▶</span> Try the quote demo</button>", "edgeTab": "<button type=\"button\" class=\"preview-edge-tab\" aria-controls=\"thebeAiDock\" aria-expanded=\"false\" aria-label=\"Open Thebe AI Dock\" title=\"Pull left or click to open Thebe AI\"><svg aria-hidden=\"true\" viewBox=\"0 0 16 16\" fill=\"none\"><path d=\"m10 3-5 5 5 5\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg></button>"};
const fragment=(key)=>{
 const template=document.createElement("template");
 template.innerHTML=FRAGMENTS[key];
 return template.content.firstElementChild;
};
function install(){
 const gate=document.getElementById("marketingGate"), dock=document.getElementById("thebeAiDock");
 if(!gate||gate.hidden||gate.dataset.marketLandingApproved==="1"||dock?.dataset.surface!=="public")return false;
 const hero=gate.querySelector(".hero"), product=gate.querySelector("#product"), ai=gate.querySelector("#thebe-ai"),
        botswana=gate.querySelector("#botswana"), pricing=gate.querySelector("#pricing"), faq=gate.querySelector("#faq"),
        closing=gate.querySelector(".final"), h1=hero?.querySelector("h1"), p=hero?.querySelector(".hero-grid>div:first-child>p"),
        secondary=hero?.querySelector(".hero-cta .btn.secondary"),
        lead=hero?.querySelector(".market-product-snapshot-v15 .snapshot-attention-row");
 if(![hero,product,ai,botswana,pricing,faq,closing,h1,p,secondary,lead].every(Boolean))return false;
 const fragments=Object.fromEntries(Object.keys(FRAGMENTS).map(key=>[key,fragment(key)]));
 if(!Object.values(fragments).every(Boolean))return false;
 gate.dataset.marketLandingApproved="1";
 h1.textContent="Send quotes on WhatsApp. Invoice without retyping.";
 p.textContent="Create a quote in Thebe, share the PDF on WhatsApp, then turn it into an invoice when your customer accepts.";
 hero.querySelector(".market-africa-note")?.remove();
 secondary.replaceWith(fragments.quoteButton);
 lead.querySelector("b").textContent="Quotation Q-1042";
 lead.querySelector("small").textContent="Ready to invoice";
 lead.querySelector("strong").textContent="Accepted";
 hero.after(fragments.proof,fragments.problem);
 product.replaceWith(fragments.product);
 ai.before(fragments.whatsapp);
 const aiTitle=ai.querySelector("h2"), aiCopy=ai.querySelector(".section-head p"), aiNote=ai.querySelector(".ai-safety");
 if(aiTitle)aiTitle.textContent="Ask Thebe what needs doing next.";
 if(aiCopy)aiCopy.textContent="Ask for a summary of deadlines, missing documents or records you can access in your workspace.";
 if(aiNote)aiNote.textContent="Thebe can summarise records, flag missing paperwork and suggest a next step.";
 botswana.replaceWith(fragments.botswana,fragments.trust);
 pricing.replaceWith(fragments.pricing);faq.replaceWith(fragments.faq);closing.replaceWith(fragments.closing);
 for(const link of gate.querySelectorAll('header a[href="/trust/"]'))link.href="#trust";
 const mobileNav=gate.querySelector("#publicMobileNav");
 if(mobileNav&&!mobileNav.querySelector('a[href="#trust"]')){
  const link=document.createElement("a");link.href="#trust";link.textContent="Trust";mobileNav.append(link);
 }
 document.body.append(fragments.demo,fragments.edgeTab);
 
(()=>{
const d=document.getElementById('demo'), get=id=>document.getElementById(id), samples=[
['Create the quote','In Thebe, add the work and price. Review the quotation and open the PDF.','Q-1042 · Office refresh','P8,500'],
['Share the PDF on WhatsApp','Attach the PDF in WhatsApp. Choose the customer, check the attachment and press Send yourself.','Q-1042.pdf','Attachment ready'],
['Turn the accepted quote into an invoice','When your customer accepts, return to the quotation and choose Convert to invoice.','Invoice draft','P8,500']
];
let i=0;
function render(){const [title,body,record,status]=samples[i];get('demoCount').textContent='Sample walkthrough · Step '+(i+1)+' of 3';get('demoStep').textContent=title;get('demoText').textContent=body;get('demoRecord').textContent=record;get('demoState').textContent=status;get('demoBack').disabled=i===0;get('demoNext').textContent=i===2?'Done':'Next'}
for(const t of document.querySelectorAll('.batch-whatsapp .openDemo, .hero-quote-demo'))t.addEventListener('click',()=>{i=0;render();d.showModal()});
get('demoBack').addEventListener('click',()=>{if(i>0){i--;render();get('demoNext').focus()}});
get('demoNext').addEventListener('click',()=>{if(i===2)d.close();else{i++;render()}});
})();

 (()=>{
 const dock=document.getElementById('thebeAiDock'), tab=document.querySelector('.preview-edge-tab');
 const root=document.documentElement;
 if(!dock||!tab||dock.dataset.surface!=='public')return;
 let open=false, pointer=null, noClickBefore=0, previousDisplay=null;
 const immersive=()=>document.body.classList.contains('thebe-ai-expanded')||document.body.classList.contains('thebe-voice-active');
 const releaseDisplay=()=>{
  if(!previousDisplay)return;
  const [value,priority]=previousDisplay;previousDisplay=null;
  if(dock.style.getPropertyValue('display')!=='none')return;
  if(value)dock.style.setProperty('display',value,priority);
  else dock.style.removeProperty('display');
 };
 const hideDisplay=()=>{
  const val=dock.style.getPropertyValue('display'), priority=dock.style.getPropertyPriority('display');
  if(val==='none'&&priority==='important')return;
  previousDisplay=[val,priority];
  dock.style.setProperty('display','none','important');
 };
 const position=()=>{
  if(!open)return;
  const left=dock.getBoundingClientRect().left;
  root.style.setProperty('--preview-edge-tab-right',Math.max(3,document.documentElement.clientWidth-left)+'px');
 };
 const setOpen=(next)=>{
  open=next;
  if(!open && dock.contains(document.activeElement))tab.focus({preventScroll:true});
  if(dock.dataset.surface!=='public')return;
  if(open){
   delete dock.dataset.marketEdgeClosed;releaseDisplay();
   if(dock.hidden)window.ThebeAiDock?.open?.();
  }else{dock.dataset.marketEdgeClosed='1';hideDisplay();}
  window.dispatchEvent(new Event('thebe:spatial-dock'));
  tab.setAttribute('aria-expanded',String(open));
  tab.setAttribute('aria-label',open?'Close Thebe AI Dock':'Open Thebe AI Dock');
  tab.title=open?'Pull right or click to close Thebe AI':'Pull left or click to open Thebe AI';
  dock.classList.toggle('preview-edge-opening',open);
  position();
 };
 tab.addEventListener('pointerdown',e=>{
  if(e.button!==0||pointer)return;
  pointer={id:e.pointerId,x:e.clientX,y:e.clientY};
  tab.setPointerCapture(e.pointerId);
 });
 tab.addEventListener('pointerup',e=>{
  if(pointer?.id!==e.pointerId)return;
  const dx=e.clientX-pointer.x, dy=e.clientY-pointer.y;
  pointer=null;
  if(Math.abs(dx)>=26&&Math.abs(dx)>Math.abs(dy)*1.25){
   noClickBefore=performance.now()+500;
   if(!open&&dx<0)setOpen(true);
   else if(open&&dx>0)setOpen(false);
  }
 });
 const cancel=e=>{if(pointer?.id===e.pointerId)pointer=null;};
 tab.addEventListener('pointercancel',cancel);tab.addEventListener('lostpointercapture',cancel);
 tab.addEventListener('click',e=>{
  if(e.detail>0&&performance.now()<noClickBefore)return;
  setOpen(!open);
 });
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&open&&!immersive()&&!e.defaultPrevented&&!document.querySelector('dialog[open]')){setOpen(false);tab.focus({preventScroll:true});}
 });
 dock.addEventListener('animationend',()=>{dock.classList.remove('preview-edge-opening');position();});
 new ResizeObserver(position).observe(dock);
 addEventListener('resize',position);
 const reconcile=()=>{
  const active=dock.dataset.surface==='public' && !gate.hidden && getComputedStyle(gate).display!=='none';
  if(active){
   document.body.dataset.marketEdgeActive='1';
   if(!open&&immersive())setOpen(true);
   else if(!open){dock.dataset.marketEdgeClosed='1';hideDisplay();}
  }else{
   delete document.body.dataset.marketEdgeActive;
   delete dock.dataset.marketEdgeClosed;releaseDisplay();
  }
 };
 new MutationObserver(reconcile).observe(dock,{attributes:true,attributeFilter:['data-surface','style']});
 new MutationObserver(reconcile).observe(gate,{attributes:true,attributeFilter:['style','hidden','class']});
 new MutationObserver(reconcile).observe(document.body,{attributes:true,attributeFilter:['class']});
 setOpen(false);reconcile();
})();
 (()=>{
 const dock=document.getElementById('thebeAiDock'), root=document.documentElement;
 if(!dock||dock.dataset.surface!=='public') return;
 const desktop=matchMedia('(min-width:1024px)'), grip=document.createElement('div');
 grip.className='preview-dock-resizer';grip.tabIndex=0;
 grip.setAttribute('role','separator');grip.setAttribute('aria-orientation','vertical');
 grip.setAttribute('aria-label','Resize AI Dock');grip.setAttribute('aria-controls',dock.id);
 grip.title='Drag to resize. Double-click to reset.';
 dock.prepend(grip);
 const min=280, max=()=>Math.min(560,Math.floor(innerWidth-620));
 const current=()=>Math.round(dock.getBoundingClientRect().width);
 let wanted=null, drag=null;
 const sync=()=>{
  if(!desktop.matches||dock.dataset.surface!=='public'||dock.dataset.marketEdgeClosed==='1')return;
  const n=current();
  grip.setAttribute('aria-valuemin',String(min));grip.setAttribute('aria-valuemax',String(max()));
  grip.setAttribute('aria-valuenow',String(n));grip.setAttribute('aria-valuetext',n+' pixels wide');
 };
 const apply=(n)=>{
  if(!desktop.matches||dock.dataset.surface!=='public')return;
  wanted=n;
  dock.dataset.marketEdgeWidth=String(Math.round(Math.max(min,Math.min(max(),n))));
  window.dispatchEvent(new Event('thebe:spatial-dock'));sync();
 };
 const reset=()=>{wanted=null;delete dock.dataset.marketEdgeWidth;window.dispatchEvent(new Event('thebe:spatial-dock'));sync();};
 grip.addEventListener('pointerdown',e=>{
  if(!desktop.matches||e.button!==0||drag)return;
  drag={id:e.pointerId,x:e.clientX,width:current()};
  grip.focus({preventScroll:true});grip.setPointerCapture(e.pointerId);
  root.classList.add('preview-resizing-dock');grip.classList.add('is-resizing');e.preventDefault();
 });
 grip.addEventListener('pointermove',e=>{
  if(drag?.id===e.pointerId)apply(drag.width+drag.x-e.clientX);
 });
 const stop=e=>{
  if(drag?.id!==e.pointerId)return;
  drag=null;root.classList.remove('preview-resizing-dock');grip.classList.remove('is-resizing');
 };
 for(const event of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(event,stop);
 grip.addEventListener('dblclick',reset);
 grip.addEventListener('keydown',e=>{
  const step=e.shiftKey?32:12;
  switch(e.key){
   case 'ArrowLeft':apply(current()+step);break;
   case 'ArrowRight':apply(current()-step);break;
   case 'Home':apply(min);break;
   case 'End':apply(max());break;
   case 'Escape':reset();break;
   default:return;
  }
  e.preventDefault();
 });
 addEventListener('resize',()=>{ if(wanted!==null&&desktop.matches)apply(wanted);else sync(); });
 new ResizeObserver(sync).observe(dock);
 sync();
})();
 return true;
}
const start=()=>{if(install())return;const observer=new MutationObserver(()=>{if(install())observer.disconnect();});observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["data-surface","hidden"]});setTimeout(()=>observer.disconnect(),12000);};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();
