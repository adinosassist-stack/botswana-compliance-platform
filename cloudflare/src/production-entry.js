import {handleQuotationCommercialRoute} from "./quotation-commercial-workflow.js";
import {handleCompanyLogoRoute,companyLogoRoute} from "./company-logo-settings.js";
import {quotationBrowserPreview} from "./quotation-browser-preview.js";
import worker from "./worker.js";
import {handleAgenticRequest} from "./agentic-core.js";
import {productionDocumentProfileReady} from "./ai-export-production-draft-source.js";
import {sweepProductionDocumentRetention} from "./ai-export-production-retention.js";
import {generalAiModelReady,generalAiResearchProviderReady} from "./general-ai-model-provider.js";
import {generalAiBudgetProfileReady,requiresGeneralAiSharedBudget} from "./general-ai-shared-budget.js";
import {durableRegistrationChallengeGate,registrationClientIp,registrationProofSecret,validateAndClaimRegistrationProof} from "./registration-boundary.js";

/**
 * The first-party Worker validates the cookie, active tenant membership and
 * current role. Never infer permission from a client-supplied role or header.
 * Called only for feature-enabled, private-bucket-backed workspace documents.
 */
async function companyLogoWorkspaceMemberAllowed(request,env,ctx){
 const headers=new Headers();
 for(const name of ["cookie","origin"]){
  const value=request.headers.get(name);
  if(value!==null)headers.set(name,value);
 }
 try{
  const url=new URL("/__thebe_api/auth/me",request.url);
  const response=await worker.fetch(new Request(url,{headers}),env,ctx);
  if(!response?.ok)return false;
  const session=await response.json();
  return !!session?.user&&
   ["owner","manager"].includes(session.user.role)&&
   !session.landingPath&&typeof session.user.tenantId==="string";
 }catch{return false}
}

/** Attach discoverable Business logo action only after separate activation. */
function injectCompanyLogoBusinessLink(html){
 const source=String(html||"");
 if(source.includes("/js/company-logo-business-link.js"))return source;
 const markup='<link rel="stylesheet" href="/assets/company-logo-business-link.css">'+
  '<script defer src="/js/company-logo-business-link.js"></script>';
 const end=source.toLowerCase().lastIndexOf("</body>");
 return end>=0?source.slice(0,end)+markup+source.slice(end):source+markup;
}

const TURNSTILE_ORIGIN="https://challenges.cloudflare.com";
const TURNSTILE_VERIFY_URL=`${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;
const LEGACY_TURNSTILE_CONFIGURATION_ERROR="turnstile_configuration_error";
const META_CSP_RE=/<meta\b(?=[^>]*\bhttp-equiv\s*=\s*["']Content-Security-Policy["'])[^>]*>/i;
const ICON_LINK_RE=/<link\b(?=[^>]*\brel\s*=\s*["'](?:icon|shortcut icon|apple-touch-icon)["'])[^>]*>\s*/gi;
const THEBE_LOGO_FAVICON="/assets/thebe-desk-favicon-512.png?v=20260912b";
const OWNER_COMMAND_CENTRE_RELEASE="20261001-owner-suggestions-v290";
const EXECUTIVE_PERSONALIZATION_RELEASE="20261001-unified-goal-flow-v244";
const BUSINESS_DATA_BRIDGE_RELEASE="20260913d";
const THEBE_LIVE_VOICE_RELEASE="20261206-voice-entry-preview-v1";
const THEBE_PUBLIC_API_CLIENT_RELEASE="20260930a";
const THEBE_AI_DOCK_RELEASE="20261206-voice-entry-preview-v1";
const WORKSPACE_RUNTIME_ASSET="/js/workspace-runtime-20261001b.js";
const WORKSPACE_RUNTIME_RELEASE="20261001-home-live-brief-v234";
const WORKSPACE_STYLES_ASSET="/assets/workspace-inline-styles-20261001c.css";
const PROPERTY_COMPACT_CSS_ASSET="/assets/property-calculator-compact-v223.css";
const PROPERTY_REFERENCE_CSS_ASSET="/assets/property-calculator-reference-v224.css";
const PROPERTY_VISIBILITY_CSS_ASSET="/assets/property-visibility-v230.css";
const WORKSPACE_COMMAND_CENTER_CSS_ASSET="/assets/workspace-command-center-v230.css";
const WORKSPACE_COMMAND_CENTER_V231_CSS_ASSET="/assets/workspace-command-center-v231.css";
const WORKSPACE_HOME_DENSITY_V234_CSS_ASSET="/assets/workspace-home-density-v234.css";
const WORKSPACE_REFERENCE_SHELL_V237_CSS_ASSET="/assets/workspace-reference-shell-v237.css";
const WORKSPACE_HOME_COMMAND_V238_CSS_ASSET="/assets/workspace-home-command-v238.css";
const PROPERTY_VISIBILITY_JS_ASSET="/js/property-visibility-v230.js";
const WORKSPACE_VIEW_FRAGMENT_SHARD_COUNT=12;
const WORKSPACE_VIEW_FRAGMENT_PREFIX="/assets/workspace-view-fragments-20261001a-";
const WORKSPACE_RESIDENT_VIEW_IDS=Object.freeze(["dashboard","moneyhub","workhub","sites","peopleops","businesshub","obligations","evidencehub","automationhub"]);
const WORKSPACE_LAZY_VIEW_IDS=Object.freeze(["protecthub","propertyintelligence","tenderhub","accounthub","employer","employees","dailyreports","privacy","tender","events","manufacturing","sources","taxprofile","bwreadiness","corporate","employmentcontrols","publishing","calendar","vault","documents","changes","audit","rules","expert","security","integrations","billing","accountsocial","accountsecurity","accountdata","tenderready","protectionengine","employershield","companysecretary","compliancepassport","licenceos","partnerportal","workflowhub","aiservices","aicontrols","notifications","recurringautomation","servicesmarketplace","payments","entitlements","regulatoryintel","regulatoryobligations","inspectionreadiness","datadeletion","evidenceintegrity","controlcenter","riskengine","portfolioRisk","industryintel","assurancefreshness","auditintegrity","controllineage","regulatorygovernance","statutorycalendar","businessevents","partneractioncenter","profile"]);
const TURNSTILE_SECRET_HEALTH_TTL_MS=5*60*1000;
const REGISTRATION_PROOF_TTL_MS=5*60*1000;
const REGISTRATION_PROOF_DIFFICULTY=10;
let turnstileSecretHealthCache={checkedAt:0,result:null};

const FIRST_PARTY_CLIENT_BLOCK=String.raw`
let turnstileWidgetId=null,turnstileToken="",turnstileConfig=null,turnstileLoadPromise=null,turnstileExecutionResolve=null,turnstileExecutionReject=null;
function loadTurnstileScript(){return Promise.resolve(null)}
function settleTurnstileExecution(token,error=null){turnstileToken=String(token||"");if(error)throw error;return turnstileToken}
function registrationProofLeadingZeroBits(bytes,bits){
 let remaining=Number(bits)||0;
 for(const value of bytes){
  if(remaining<=0)return true;
  const take=Math.min(8,remaining);
  if((value>>(8-take))!==0)return false;
  remaining-=take;
 }
 return remaining<=0
}
async function ensureRegistrationChallenge(){
 if(STANDALONE_PREVIEW)return;
 const field=document.getElementById("turnstileField");
 if(field)field.hidden=true;
 if(authMode!=="register"){turnstileToken="";turnstileConfig=null;return}
 turnstileConfig={required:true,provider:"thebe_proof",action:"register"};
 if(field&&!document.getElementById("registrationWebsite")){
  const trap=document.createElement("input");
  trap.id="registrationWebsite";
  trap.name="website";
  trap.type="text";
  trap.tabIndex=-1;
  trap.autocomplete="off";
  trap.setAttribute("aria-hidden","true");
  trap.style.position="absolute";
  trap.style.left="-10000px";
  trap.style.width="1px";
  trap.style.height="1px";
  trap.style.opacity="0";
  field.appendChild(trap)
 }
}
async function freshRegistrationTurnstileToken(){
 await ensureRegistrationChallenge();
 const challenge=await productionApiClient.request("/api/auth/registration-proof/challenge",{
  method:"POST",
  headers:{"content-type":"application/json"},
  body:"{}"
 });
 const token=String(challenge?.token||"");
 const difficulty=Number(challenge?.difficulty||0);
 if(!token||difficulty<8||difficulty>16)throw new Error("Registration protection is not ready. Try again.");
 const encoder=new TextEncoder();
 for(let counter=0;counter<500000;counter++){
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(token+":"+counter)));
  if(registrationProofLeadingZeroBits(digest,difficulty)){
   turnstileToken=JSON.stringify({
    challenge:token,
    counter,
    honeypot:String(document.getElementById("registrationWebsite")?.value||"")
   });
   return turnstileToken
  }
  if(counter>0&&counter%512===0)await new Promise(resolve=>setTimeout(resolve,0))
 }
 throw new Error("Registration protection took too long. Click Create account again.")
}
`;

function turnstileCspReady(headers){
  const csp=String(headers?.get?.("content-security-policy")||"");
  return csp.includes(TURNSTILE_ORIGIN)&&csp.includes(`frame-src ${TURNSTILE_ORIGIN}`);
}

function stripConflictingMetaCsp(html){
  return String(html||"").replace(META_CSP_RE,"");
}

function injectBeforeFinalClosingTag(html,tag,markup){
  const source=String(html||"");
  const closing=`</${String(tag||"").toLowerCase()}>`;
  const index=source.toLowerCase().lastIndexOf(closing);
  if(index<0)return source;
  return source.slice(0,index)+String(markup||"")+source.slice(index);
}

function injectLogoFavicon(html){
  const source=String(html||"");
  if(!source.toLowerCase().includes("</head>"))return source;
  const withoutOldIcons=source.replace(ICON_LINK_RE,"");
  const faviconMarkup=`<link rel="icon" type="image/png" sizes="512x512" href="${THEBE_LOGO_FAVICON}" />\n<link rel="apple-touch-icon" href="${THEBE_LOGO_FAVICON}" />\n`;
  return injectBeforeFinalClosingTag(withoutOldIcons,"head",faviconMarkup);
}

function injectPublicThebeAssets(html){
  let source=String(html||"");
  const lower=source.toLowerCase();
  if(!lower.includes("</head>")||!lower.includes("</body>"))return source;
  const liveVoiceJsSrc=`/js/thebe-live-voice.js?v=${THEBE_LIVE_VOICE_RELEASE}-dock-recovery-v266-composer-v279-aura-refinement-v3`;
  const publicApiClientJsSrc=`/js/api-client.js?v=${THEBE_PUBLIC_API_CLIENT_RELEASE}`;
  const aiDockCssHref=`/assets/thebe-ai-dock.css?v=${THEBE_AI_DOCK_RELEASE}-composer-v279-aura-v1`;
  if(!source.includes("/assets/thebe-ai-dock.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${aiDockCssHref}" />\n`);
  if(!source.includes("/js/api-client.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${publicApiClientJsSrc}" defer></script>\n`);
  if(!source.includes("/js/thebe-live-voice.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${liveVoiceJsSrc}" defer></script>\n`);
  if(!source.includes("/assets/thebe-spatial-dock-v246.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="/assets/thebe-spatial-dock-v246.css?v=20261002-v253" />\n`);
  return source;
}

function externalizeWorkspaceRuntime(html){
  const source=String(html||"");
  const pattern=/<script\b(?=[^>]*\bid=["']thebe-workspace-runtime-inline["'])[^>]*>[\s\S]*?<\/script>/i;
  if(!pattern.test(source))return source;
  return source.replace(pattern,`<script src="/js/workspace-readiness-v305.js"></script>\n<script id="thebe-workspace-runtime" src="${WORKSPACE_RUNTIME_ASSET}?v=${WORKSPACE_RUNTIME_RELEASE}" defer></script>`);
}

function externalizeWorkspaceHeadStyles(html){
  const source=String(html||"");
  const headEnd=source.toLowerCase().indexOf("</head>");
  if(headEnd<0)return source;
  const head=source.slice(0,headEnd);
  const tail=source.slice(headEnd);
  const pattern=/<style\b[^>]*>[\s\S]*?<\/style>/gi;
  let count=0;
  const rewritten=head.replace(pattern,()=>{
    count+=1;
    return count===1?`<link id="thebe-workspace-inline-styles" rel="stylesheet" href="${WORKSPACE_STYLES_ASSET}" />`:"";
  });
  return count?rewritten+tail:source;
}

function findMatchingSectionBounds(source,start){
  const openEnd=source.indexOf(">",start)+1;
  if(openEnd<=0)return null;
  const token=/<\/?section\b[^>]*>/gi;
  token.lastIndex=start;
  let depth=0,match;
  while((match=token.exec(source))){
    if(/^<section\b/i.test(match[0]))depth+=1;
    else depth-=1;
    if(depth===0)return {openEnd,closeStart:match.index,end:token.lastIndex};
  }
  return null;
}

function externalizeWorkspaceViews(html){
  const source=String(html||"");
  const replacements=[];
  for(const id of WORKSPACE_LAZY_VIEW_IDS){
    const pattern=new RegExp(`<section\\b[^>]*\\bid=["']${id}["'][^>]*>`,"i");
    const match=pattern.exec(source);
    if(!match)return source;
    const bounds=findMatchingSectionBounds(source,match.index);
    if(!bounds)return source;
    const openTag=source.slice(match.index,bounds.openEnd);
    const propertyResident=id==="propertyintelligence";
    const placeholder=propertyResident
      ?source.slice(match.index,bounds.end)
      :`${openTag.slice(0,-1)} data-lazy-view="1" data-lazy-view-id="${id}" aria-busy="false"></section>`;
    replacements.push({start:match.index,end:bounds.end,placeholder});
  }
  if(replacements.length!==WORKSPACE_LAZY_VIEW_IDS.length)return source;
  let transformed=source;
  for(const replacement of replacements.sort((a,b)=>b.start-a.start)){
    transformed=transformed.slice(0,replacement.start)+replacement.placeholder+transformed.slice(replacement.end);
  }
  return transformed;
}

function injectWorkspaceLazyViewClient(runtime){
  let source=String(runtime||"");
  if(source.includes("function hydrateLazyWorkspaceView(")&&source.includes("let workspaceViewNavigationEpoch=0;"))return source;
  const marker='let lastWorkspaceView="dashboard";';
  if(!source.includes(marker))return source;
  const hydrationBlock=`
const WORKSPACE_VIEW_FRAGMENT_SHARD_COUNT=12;
const WORKSPACE_VIEW_FRAGMENT_PREFIX="/assets/workspace-view-fragments-20261001a-";
const PROPERTY_VIEW_FRAGMENT_ASSET="/assets/workspace-view-fragments-20261001a-4.json?v=20261001-property-visibility-v226";
const workspaceViewShardPromises=new Map();
let workspaceViewNavigationEpoch=0;
function workspaceViewShard(id){
  let hash=0;
  const value=String(id||"");
  for(let i=0;i<value.length;i++)hash=(Math.imul(hash,31)+value.charCodeAt(i))>>>0;
  return hash%WORKSPACE_VIEW_FRAGMENT_SHARD_COUNT;
}
const workspaceFragmentClient=window.BW?.api?.createClient?.({timeoutMs:6000,retries:1})||null;
async function fetchWorkspaceViewShard(asset,shard){
  if(!workspaceFragmentClient)throw new Error("Workspace fragment transport is unavailable.");
  const assetRelease=document.querySelector('meta[name="thebe-assets-release"]')?.content;
  if(/^[0-9a-f]{40}$/.test(assetRelease||"")){
    const versionedAsset=new URL(asset,window.location.origin);
    versionedAsset.searchParams.set("release",assetRelease);
    asset=versionedAsset.pathname+versionedAsset.search;
  }
  const payload=await workspaceFragmentClient.request(asset,{method:"GET"});
  if(!payload||payload.schema!==2||payload.shard!==shard||!payload.views||typeof payload.views!=="object")throw new Error("Workspace view shard is invalid.");
  return payload.views;
}
async function workspaceViewFragments(id){
  const shard=workspaceViewShard(id);
  const propertyView=String(id||"")==="propertyintelligence";
  const cacheKey=propertyView?"property-v226":String(shard);
  if(workspaceViewShardPromises.has(cacheKey))return workspaceViewShardPromises.get(cacheKey);
  const asset=propertyView?PROPERTY_VIEW_FRAGMENT_ASSET:WORKSPACE_VIEW_FRAGMENT_PREFIX+shard+".json";
  const promise=fetchWorkspaceViewShard(asset,shard).catch(error=>{workspaceViewShardPromises.delete(cacheKey);throw error});
  workspaceViewShardPromises.set(cacheKey,promise);
  return promise;
}
function lazyWorkspaceViewLabel(id){
  const meta=typeof COMMAND_META!=="undefined"?COMMAND_META[id]:null;
  const nav=document.querySelector('[data-view="'+String(id||"")+'"]');
  return String(meta?.[0]||nav?.textContent?.trim()||"Workspace");
}
function setLazyWorkspaceMessage(target,title,detail,bad=false){
  if(!target)return;
  target.replaceChildren();
  const card=document.createElement("div");
  card.className=bad?"notice bad":"card";
  const heading=document.createElement("h2");
  heading.textContent=String(title||"");
  const copy=document.createElement("div");
  copy.className="muted small";
  copy.textContent=String(detail||"");
  card.append(heading,copy);
  target.append(card);
}
function activateLazyWorkspacePlaceholder(id,target){
  lastWorkspaceView=id;
  document.querySelectorAll(".view").forEach(v=>v.classList.remove("active"));
  target.classList.add("active");
  document.querySelectorAll(".nav button").forEach(b=>{
    const active=b.dataset.view===id;
    b.classList.toggle("active",active);
    if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");
  });
  const label=lazyWorkspaceViewLabel(id);
  const pageTitle=document.getElementById("pageTitle");
  if(pageTitle)pageTitle.textContent=label;
  updateMobileNav(id);
  const status=document.getElementById("srStatus");
  if(status)status.textContent="Loading "+label+"…";
  setLazyWorkspaceMessage(target,"Loading "+label+"…","Fetching this workspace area.");
  window.scrollTo({top:0,behavior:prefersReducedMotion()?"auto":"smooth"});
}
async function hydrateLazyWorkspaceView(id,target,options={}){
  if(!target||target.dataset.lazyView!=="1")return false;
  if(target.dataset.lazyLoading==="1")return true;
  target.dataset.lazyLoading="1";
  delete target.dataset.lazyError;
  target.setAttribute("aria-busy","true");
  const status=document.getElementById("srStatus");
  if(status)status.textContent="Loading "+String(id||"workspace")+"…";
  try{
    const views=await workspaceViewFragments(id);
    const markup=Object.prototype.hasOwnProperty.call(views,id)?views[id]:null;
    if(typeof markup!=="string")throw new Error("Workspace view is unavailable.");
    // Avoid expensive DOM insertion for a view abandoned while its shard was loading.
    // Leave the placeholder lazy so a later visit can hydrate it normally.
    if(Number(target.dataset.lazyNavigationEpoch||0)!==workspaceViewNavigationEpoch){
      delete target.dataset.lazyLoading;
      target.setAttribute("aria-busy","false");
      return true;
    }
    if(!window.BW?.dom?.renderMarkup)throw new Error("Workspace DOM safety layer is unavailable.");
    window.BW.dom.renderMarkup(target,markup);
    target.dataset.lazyHydrated="1";
    delete target.dataset.lazyError;
    target.removeAttribute("data-lazy-view");
    target.removeAttribute("data-lazy-view-id");
    target.setAttribute("aria-busy","false");
    delete target.dataset.lazyLoading;
    const requestedEpoch=Number(target.dataset.lazyNavigationEpoch||0);
    delete target.dataset.lazyNavigationEpoch;
    if(requestedEpoch!==workspaceViewNavigationEpoch)return true;
    return showView(id,{...options,lazyHydrated:true,preserveNavigationEpoch:true});
  }catch(error){
    target.setAttribute("aria-busy","false");
    delete target.dataset.lazyLoading;
    console.error("workspace_lazy_view_hydration_failed",{view:id,error});
    if(Number(target.dataset.lazyNavigationEpoch||0)===workspaceViewNavigationEpoch){
      target.dataset.lazyError="1";
      const label=lazyWorkspaceViewLabel(id);
      setLazyWorkspaceMessage(target,label+" could not be loaded","Try this section again. The previous workspace view is no longer being shown.",true);
      if(status)status.textContent="This workspace area could not be loaded. Try again.";
    }
    return false;
  }
}
`;
  source=source.replace(marker,hydrationBlock+"\n"+marker);
  const targetNeedle='const target=document.getElementById(id);if(!target){console.warn("Unknown view",id);return false}lastWorkspaceView=id;';
  if(!source.includes(targetNeedle))return String(runtime||"");
  source=source.replace(targetNeedle,'const target=document.getElementById(id);if(!target){console.warn("Unknown view",id);return false}const workspaceNavigationEpoch=options?.preserveNavigationEpoch===true?workspaceViewNavigationEpoch:++workspaceViewNavigationEpoch;if(target.dataset.lazyView==="1"&&options?.lazyHydrated!==true){target.dataset.lazyNavigationEpoch=String(workspaceNavigationEpoch);activateLazyWorkspacePlaceholder(id,target);void hydrateLazyWorkspaceView(id,target,options);return true}lastWorkspaceView=id;');
  return source;
}


function injectOwnerCommandCentreAssets(html){
  let source=String(html||"");
  const lower=source.toLowerCase();
  if(!lower.includes("</head>")||!lower.includes("</body>"))return source;
  const cssHref=`/assets/owner-command-centre.css?v=${OWNER_COMMAND_CENTRE_RELEASE}`;
  const jsSrc=`/js/owner-command-centre.js?v=${OWNER_COMMAND_CENTRE_RELEASE}`;
  const personalizationCssHref=`/assets/executive-personalization.css?v=${EXECUTIVE_PERSONALIZATION_RELEASE}`;
  const personalizationJsSrc=`/js/executive-personalization.js?v=${EXECUTIVE_PERSONALIZATION_RELEASE}`;
  const bridgeCssHref=`/assets/business-data-bridge.css?v=${BUSINESS_DATA_BRIDGE_RELEASE}`;
  const bridgeJsSrc=`/js/business-data-bridge.js?v=${BUSINESS_DATA_BRIDGE_RELEASE}`;
  const liveVoiceJsSrc=`/js/thebe-live-voice.js?v=${THEBE_LIVE_VOICE_RELEASE}-dock-recovery-v266-composer-v279-aura-refinement-v3`;
  const publicApiClientJsSrc=`/js/api-client.js?v=${THEBE_PUBLIC_API_CLIENT_RELEASE}`;
  const aiDockCssHref=`/assets/thebe-ai-dock.css?v=${THEBE_AI_DOCK_RELEASE}-composer-v279-aura-v1`;
  const propertyCompactCssHref=PROPERTY_COMPACT_CSS_ASSET;
  const propertyReferenceCssHref=PROPERTY_REFERENCE_CSS_ASSET;
  const propertyVisibilityCssHref=`${PROPERTY_VISIBILITY_CSS_ASSET}?v=20261002-v250`;
  const workspaceCommandCenterCssHref=WORKSPACE_COMMAND_CENTER_CSS_ASSET;
  const workspaceCommandCenterV231CssHref=WORKSPACE_COMMAND_CENTER_V231_CSS_ASSET;
  const workspaceHomeDensityV234CssHref=WORKSPACE_HOME_DENSITY_V234_CSS_ASSET;
  const workspaceReferenceShellV237CssHref=WORKSPACE_REFERENCE_SHELL_V237_CSS_ASSET;
  const workspaceHomeCommandV238CssHref=WORKSPACE_HOME_COMMAND_V238_CSS_ASSET;
  const propertyVisibilityJsSrc=PROPERTY_VISIBILITY_JS_ASSET;
  if(!source.includes("/assets/corporate-assets.css"))source=injectBeforeFinalClosingTag(source,"head",'<link rel="stylesheet" href="/assets/corporate-assets.css?v=20261101a" />\n');
  if(!source.includes("/js/corporate-assets.js"))source=injectBeforeFinalClosingTag(source,"body",'<script src="/js/corporate-assets.js?v=20261101a" defer></script>\n');
  if(!source.includes("/assets/owner-command-centre.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${cssHref}" />\n`);
  if(!source.includes("/assets/executive-personalization.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${personalizationCssHref}" />\n`);
  if(!source.includes("/assets/business-data-bridge.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${bridgeCssHref}" />\n`);
  if(!source.includes(PROPERTY_COMPACT_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${propertyCompactCssHref}" />\n`);
  if(!source.includes(PROPERTY_REFERENCE_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${propertyReferenceCssHref}" />\n`);
  if(!source.includes(PROPERTY_VISIBILITY_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${propertyVisibilityCssHref}" />\n`);
  if(!source.includes(WORKSPACE_COMMAND_CENTER_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${workspaceCommandCenterCssHref}" />\n`);
  if(!source.includes(WORKSPACE_COMMAND_CENTER_V231_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${workspaceCommandCenterV231CssHref}" />\n`);
  if(!source.includes(WORKSPACE_HOME_DENSITY_V234_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${workspaceHomeDensityV234CssHref}" />\n`);
  if(!source.includes(WORKSPACE_REFERENCE_SHELL_V237_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${workspaceReferenceShellV237CssHref}" />\n`);
  if(!source.includes(WORKSPACE_HOME_COMMAND_V238_CSS_ASSET))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${workspaceHomeCommandV238CssHref}" />\n`);
  if(!source.includes("/assets/thebe-ai-dock.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="${aiDockCssHref}" />\n`);
  if(!source.includes("/js/api-client.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${publicApiClientJsSrc}" defer></script>\n`);
  if(!source.includes("/js/employee-workflow-people-loader.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="/js/employee-workflow-people-loader.js?v=20261021" defer></script>\n`);
  if(!source.includes("/js/owner-command-centre.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${jsSrc}" defer></script>\n`);
  if(!source.includes("/js/executive-personalization.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${personalizationJsSrc}" defer></script>\n`);
  if(!source.includes("/js/business-data-bridge.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${bridgeJsSrc}" defer></script>\n`);
  if(!source.includes("/js/thebe-live-voice.js"))source=injectBeforeFinalClosingTag(source,"body",`<script src="${liveVoiceJsSrc}" defer></script>\n`);
  if(!source.includes(PROPERTY_VISIBILITY_JS_ASSET))source=injectBeforeFinalClosingTag(source,"body",`<script src="${propertyVisibilityJsSrc}?v=20261001-compact-recovery" defer></script>\n`);
  if(!source.includes("/assets/thebe-spatial-dock-v246.css"))source=injectBeforeFinalClosingTag(source,"head",`<link rel="stylesheet" href="/assets/thebe-spatial-dock-v246.css?v=20261002-v253" />\n`);
  return source;
}

function injectFirstPartyRegistrationClient(html){
  const source=String(html||"");
  const start=source.indexOf("let turnstileWidgetId=");
  if(start<0)return source;
  const end=source.indexOf("function clearWorkspaceChoice(){",start);
  if(end<0)return source;
  return source.slice(0,start)+FIRST_PARTY_CLIENT_BLOCK+"\n"+source.slice(end);
}

function logicalRequestPath(request){
  try{
    const url=new URL(request.url);
    if(url.pathname==="/"){
      const tunneled=url.searchParams.get("__thebe_api_path");
      if(tunneled)return String(tunneled);
    }
    if(url.pathname.startsWith("/__thebe_api/"))return `/api/${url.pathname.slice("/__thebe_api/".length)}`;
    if(url.pathname==="/__thebe_api")return "/api";
    return url.pathname;
  }catch{return ""}
}

function isRegistrationRequest(request){
  return String(request?.method||"").toUpperCase()==="POST"&&logicalRequestPath(request)==="/api/auth/register";
}

function isRegistrationProofChallengeRequest(request){
  return String(request?.method||"").toUpperCase()==="POST"&&logicalRequestPath(request)==="/api/auth/registration-proof/challenge";
}

function jsonResponse(data,status,headers={}){
  return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...headers}});
}

function base64UrlEncodeText(value){
  const bytes=new TextEncoder().encode(String(value));
  let binary="";
  for(const byte of bytes)binary+=String.fromCharCode(byte);
  return btoa(binary).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
}

async function hmacHex(secret,value){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}

function registrationOriginAllowed(request,env){
  const origin=String(request.headers.get("origin")||"").trim();
  if(!origin)return true;
  try{
    const configured=new URL(String(env?.PUBLIC_ORIGIN||env?.PUBLIC_APP_URL||""));
    return new URL(origin).origin===configured.origin;
  }catch{return false}
}

async function createRegistrationProofChallenge(request,env){
  if(!registrationOriginAllowed(request,env))return jsonResponse({error:"origin_failed"},403);
  if(env?.__THEBE_REGISTRATION_CHALLENGE_BUDGET_VERIFIED!==true){
    const challengeGate=await durableRegistrationChallengeGate(request,env);
    if(challengeGate)return challengeGate;
  }
  const secret=registrationProofSecret(env);
  if(!secret)return jsonResponse({error:"registration_protection_unavailable",message:"Registration protection is temporarily unavailable."},503,{"retry-after":"60"});
  const now=Date.now(),bytes=crypto.getRandomValues(new Uint8Array(18));
  let nonce="";
  for(const byte of bytes)nonce+=byte.toString(16).padStart(2,"0");
  const ip=registrationClientIp(request);
  const ipTag=(await hmacHex(secret,`registration-ip:${ip||"unknown"}`)).slice(0,24);
  const payload={v:1,n:nonce,iat:now,exp:now+REGISTRATION_PROOF_TTL_MS,b:REGISTRATION_PROOF_DIFFICULTY,ip:ipTag};
  const encoded=base64UrlEncodeText(JSON.stringify(payload));
  const signature=await hmacHex(secret,`registration-challenge:${encoded}`);
  return jsonResponse({provider:"thebe_proof",required:true,action:"register",token:`${encoded}.${signature}`,difficulty:REGISTRATION_PROOF_DIFFICULTY,expiresInSeconds:Math.floor(REGISTRATION_PROOF_TTL_MS/1000)},200);
}

const verifyRegistrationProof=validateAndClaimRegistrationProof;

async function turnstileSecretHealth(env){
  const secret=String(env?.TURNSTILE_SECRET_KEY||"").trim();
  if(secret.length<20)return {ok:false,reason:"secret_missing_or_weak"};
  const now=Date.now();
  if(turnstileSecretHealthCache.result&&now-turnstileSecretHealthCache.checkedAt<TURNSTILE_SECRET_HEALTH_TTL_MS)return turnstileSecretHealthCache.result;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort("turnstile_secret_health_timeout"),5000);
  try{
    const body=new URLSearchParams({secret});
    const response=await fetch(TURNSTILE_VERIFY_URL,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body,signal:controller.signal,redirect:"error"});
    if(!response.ok)return {ok:null,reason:`siteverify_http_${response.status}`};
    const result=await response.json();
    const errors=Array.isArray(result?.["error-codes"])?result["error-codes"].map(String):[];
    const health=errors.includes("invalid-input-secret")||errors.includes("missing-input-secret")
      ?{ok:false,reason:LEGACY_TURNSTILE_CONFIGURATION_ERROR}
      :errors.includes("missing-input-response")
        ?{ok:true,reason:"secret_accepted"}
        :{ok:null,reason:errors[0]||"siteverify_unexpected_response"};
    if(health.ok!==null)turnstileSecretHealthCache={checkedAt:now,result:health};
    return health;
  }catch{return {ok:null,reason:"siteverify_unavailable"}}
  finally{clearTimeout(timer)}
}

async function rewriteRegistrationVerificationFailure(response){
  if(response.status!==403)return response;
  const type=String(response.headers.get("content-type")||"").toLowerCase();
  if(!type.includes("application/json"))return response;
  try{
    const data=await response.clone().json();
    if(data?.error!=="human_verification_failed")return response;
    const headers=new Headers(response.headers);headers.set("cache-control","no-store");
    return new Response(JSON.stringify({
      error:"human_verification_retry",
      message:"Human verification was rejected. If this repeats after a fresh challenge, confirm the Turnstile site key and secret key come from the same widget and that thebedesk.com is an allowed hostname.",
      retryable:true
    }),{status:403,statusText:response.statusText,headers});
  }catch{return response}
}

/**
 * Align the business logo endpoint with the sanctioned three API transports.
 * Unrecognized paths are left unchanged; no arbitrary browser-chosen target
 * or tenant is passed to the host service.
 */
function normalizedCompanyLogoRequest(request){
 const logical=logicalRequestPath(request);
 if(!companyLogoRoute(logical)||logical===new URL(request.url).pathname)return request;
 return new Request(new URL(logical,request.url),request);
}
// This is a UI capability, not authorization. The API continues enforcing its
// own default-off, role, tenant and CSRF gates.
function injectOwnerAttentionCapabilityMeta(html,env,workspaceSurface,requestUrl){
 if(typeof html!=="string")return html;
 const name="thebe-owner-attention-enabled";
 const output=html.replace(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi,tag=>{
  const match=/\sname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/i.exec(tag);
  return String(match?.[1]??match?.[2]??match?.[3]??"").toLowerCase()===name?"":tag;
 });
 if(workspaceSurface!==true||env?.THEBE_PROACTIVE_ALERTS_ENABLED!=="true"||typeof env?.DB?.prepare!=="function")return output;
 try{
  const configured=new URL(String(env?.PUBLIC_ORIGIN||env?.PUBLIC_APP_URL||"")),incoming=new URL(requestUrl);
  if(configured.protocol!=="https:"||incoming.origin!==configured.origin||
    !["/","/app","/app/"].includes(incoming.pathname)||incoming.searchParams.has("__thebe_api_path"))return output;
 }catch{return output;}
 const closing=/<\/head\s*>/i.exec(output);
 if(!closing)return output;
 return output.slice(0,closing.index)+'<meta name="'+name+'" content="true">'+output.slice(closing.index);
}

function stripGeneralAiCapabilityMeta(html){
 const names=["thebe-general-ai-enabled","thebe-general-ai-research-enabled","thebe-general-ai-documents-enabled","thebe-ai-production-pdf-download-enabled"];
 let output=html;
 for(const name of names){
  const pattern=new RegExp(`<meta\\b(?=[^>]*\\sname\\s*=\\s*["']${name}["'])[^>]*>\\s*`,"gi");
  output=output.replace(pattern,"");
 }
 return output;
}
function addGeneralAiCapabilityMeta(html,name){
 const pattern=new RegExp(`<meta\\b(?=[^>]*\\sname\\s*=\\s*["']${name}["'])[^>]*>`,"i");
 if(pattern.test(html))return html;
 const closing=/<\/head\s*>/i.exec(html);
 if(!closing)return html;
 return html.slice(0,closing.index)+`<meta name="${name}" content="true">`+html.slice(closing.index);
}
/**
 * Server-rendered UI capabilities are a separate gate from the authenticated
 * backend. Never expose them on public pages, unexpected origins, or when the
 * provider, rate limiter, or required production shared-budget profile is absent.
 */
function injectGeneralAiCapabilityMeta(html,env,workspaceSurface,requestUrl,productionOwnerAllowed=false){
 if(typeof html!=="string")return html;
 let output=stripGeneralAiCapabilityMeta(html);
 let origin="",incomingOrigin="";
 try{
  origin=new URL(String(env?.PUBLIC_ORIGIN||env?.PUBLIC_APP_URL||"")).origin;
  incomingOrigin=new URL(String(requestUrl||"")).origin;
 }catch{}
 const enabled=workspaceSurface===true&&origin&&incomingOrigin===origin&&
  env?.THEBE_GENERAL_AI_UI_ENABLED==="true"&&env?.THEBE_GENERAL_AI_ENABLED==="true"&&
  generalAiModelReady(env,origin)&&
  typeof env?.GENERAL_AI_RATE_LIMITER?.limit==="function"&&
  (!requiresGeneralAiSharedBudget(env,origin)||generalAiBudgetProfileReady(env));
 const productionDocuments=workspaceSurface===true&&productionOwnerAllowed===true&&origin==="https://thebedesk.com"&&incomingOrigin===origin&&productionDocumentProfileReady(env);
 if(productionDocuments){
  output=addGeneralAiCapabilityMeta(output,"thebe-general-ai-documents-enabled");
  output=addGeneralAiCapabilityMeta(output,"thebe-ai-production-pdf-download-enabled");
 }
 if(!enabled)return output;
 output=addGeneralAiCapabilityMeta(output,"thebe-general-ai-enabled");
 if(generalAiResearchProviderReady(env)!==null){
  output=addGeneralAiCapabilityMeta(output,"thebe-general-ai-research-enabled");
 }
 if(env?.THEBE_GENERAL_AI_DOCUMENTS_ENABLED==="true"&&env?.APP_ENV!=="production"&&origin!=="https://thebedesk.com"){
  output=addGeneralAiCapabilityMeta(output,"thebe-general-ai-documents-enabled");
 }
 return output;
}
async function fetchWithTurnstileCspRepair(request,env,ctx){
   const companyLogo=await handleCompanyLogoRoute({request:normalizedCompanyLogoRequest(request),
    env,fetchSession:inner=>worker.fetch(inner,env,ctx)});
   if(companyLogo)return companyLogo;
  const quotationCommercial=await handleQuotationCommercialRoute({request,logicalPath:logicalRequestPath(request),env,fetchSession:inner=>worker.fetch(inner,env,ctx)});
  if(quotationCommercial)return quotationCommercial;
  const quotationPreview=await quotationBrowserPreview(request,env,inner=>worker.fetch(inner,env,ctx),{workspaceNavigation:true});
  if(quotationPreview)return quotationPreview;
  const agenticResponse=await handleAgenticRequest({
    request,
    logicalPath:logicalRequestPath(request),
    env,
    ctx,
    coreFetch:(innerRequest,innerEnv=env,innerCtx=ctx)=>worker.fetch(innerRequest,innerEnv,innerCtx)
  });
  if(agenticResponse)return agenticResponse;

  if(isRegistrationProofChallengeRequest(request))return createRegistrationProofChallenge(request,env);

  const registrationRequest=isRegistrationRequest(request);
  if(registrationRequest){
    if(env?.__THEBE_REGISTRATION_PROOF_VERIFIED===true){
      return worker.fetch(request,env,ctx);
    }
    let body={};
    try{body=await request.clone().json()}catch{}
    const proof=await verifyRegistrationProof(request,env,body?.turnstileToken);
    if(!proof.ok){
      return jsonResponse({
        error:"registration_protection_failed",
        message:"Registration protection expired or could not be verified. Click Create account again to generate a fresh secure proof.",
        retryable:true
      },403);
    }
    const verifiedEnv=Object.assign({},env,{__THEBE_REGISTRATION_PROOF_VERIFIED:true,APP_ENV:"registration-proof-verified",TURNSTILE_SECRET_KEY:""});
    return worker.fetch(request,verifiedEnv,ctx);
  }

  let response=await worker.fetch(request,env,ctx);
  if(request.method!=="GET")return response;
  const type=String(response.headers.get("content-type")||"").toLowerCase();
  const path=logicalRequestPath(request);
  if(path===WORKSPACE_RUNTIME_ASSET&&(type.includes("javascript")||type.includes("ecmascript")||type.includes("text/plain"))){
    const runtime=await response.clone().text();
    const repairedRuntime=injectWorkspaceLazyViewClient(injectFirstPartyRegistrationClient(runtime));
    if(repairedRuntime===runtime)return response;
    const headers=new Headers(response.headers);
    headers.set("x-thebe-registration-protection","first-party-proof-v1");
    return new Response(repairedRuntime,{status:response.status,statusText:response.statusText,headers});
  }
  if(!type.includes("text/html"))return response;
  const html=await response.clone().text();
  const baseHtml=injectFirstPartyRegistrationClient(injectLogoFavicon(stripConflictingMetaCsp(html)));
  const publicSurface=path==="/home"||path==="/home/";
  const workspaceSurface=path==="/"||path==="/app"||path==="/app/";
  const surfaceHtml=workspaceSurface?externalizeWorkspaceViews(externalizeWorkspaceHeadStyles(externalizeWorkspaceRuntime(baseHtml))):baseHtml;
  let repaired=workspaceSurface?injectOwnerCommandCentreAssets(surfaceHtml):publicSurface?injectPublicThebeAssets(surfaceHtml):surfaceHtml;
  repaired=injectOwnerAttentionCapabilityMeta(repaired,env,workspaceSurface,request.url);
  if(workspaceSurface&&env?.THEBE_VENDOR_MODE_ENABLED==="true"){
    if(!repaired.includes("/assets/vendor-retail-panel.css"))repaired=injectBeforeFinalClosingTag(repaired,"head",'<link rel="stylesheet" href="/assets/vendor-retail-panel.css" />\n');
    if(!repaired.includes("/js/vendor-retail-bootstrap.mjs"))repaired=injectBeforeFinalClosingTag(repaired,"body",'<script type="module" src="/js/vendor-retail-bootstrap.mjs"></script>\n');
  }
  let documentOwner=false;
  if(workspaceSurface&&productionDocumentProfileReady(env)&&new URL(request.url).origin==="https://thebedesk.com"){
    try{
      const headers=new Headers();
      const cookie=request.headers.get("cookie");if(cookie)headers.set("cookie",cookie);
      const session=await worker.fetch(new Request(new URL("/__thebe_api/auth/me",request.url),{headers}),env,ctx);
      if(session.ok){const identity=await session.json();documentOwner=identity?.user?.role==="owner"&&!identity.landingPath&&typeof identity.user.tenantId==="string";}
    }catch{}
  }
  const withGeneralAi=injectGeneralAiCapabilityMeta(repaired,env,workspaceSurface,request.url,documentOwner);
  const canShowCompanyLogo=workspaceSurface&&env?.THEBE_COMPANY_LOGO_ENABLED==="true"&&
    typeof env?.COMPANY_LOGOS?.get==="function"&&
    await companyLogoWorkspaceMemberAllowed(request,env,ctx);
  const withCompanyLogo=canShowCompanyLogo?injectCompanyLogoBusinessLink(withGeneralAi):withGeneralAi;
  if(withCompanyLogo===html)return response;
  const headers=new Headers(response.headers);
  headers.set("x-thebe-csp-meta","server-header-authoritative");
  headers.set("x-thebe-favicon","optimized-512");
  headers.set("x-thebe-registration-protection","first-party-proof-v1");
  if(workspaceSurface){
    headers.set("x-thebe-owner-brief",OWNER_COMMAND_CENTRE_RELEASE);
    headers.set("x-thebe-executive-personalization",EXECUTIVE_PERSONALIZATION_RELEASE);
    headers.set("x-thebe-business-data-bridge",BUSINESS_DATA_BRIDGE_RELEASE);
    headers.set("cache-control","no-store");
    headers.set("x-thebe-property-ui","v230-resident-visible-command-center");
  }
  if(workspaceSurface||publicSurface)headers.set("x-thebe-ai-dock",THEBE_AI_DOCK_RELEASE);
  return new Response(withCompanyLogo,{status:response.status,statusText:response.statusText,headers});
}

export {
  normalizedCompanyLogoRequest,
  injectGeneralAiCapabilityMeta,
  injectCompanyLogoBusinessLink,
  createRegistrationProofChallenge,
  injectFirstPartyRegistrationClient,
  injectLogoFavicon,
  injectOwnerCommandCentreAssets,
  injectPublicThebeAssets,
  externalizeWorkspaceRuntime,
  externalizeWorkspaceHeadStyles,
  externalizeWorkspaceViews,
  injectWorkspaceLazyViewClient,
  isRegistrationRequest,
  isRegistrationProofChallengeRequest,
  rewriteRegistrationVerificationFailure,
  stripConflictingMetaCsp,
  turnstileCspReady,
  turnstileSecretHealth,
  verifyRegistrationProof
};

export default {
  fetch:fetchWithTurnstileCspRepair,
  async scheduled(event,env,ctx){
    // Existing scheduled worker behavior is preserved; cleanup continues when
    // customer authoring is disabled, provided separately approved storage remains bound.
    if(event?.cron==="* * * * *"&&env?.THEBE_AI_PRODUCTION_RETENTION_ENABLED==="true"){
      ctx.waitUntil(sweepProductionDocumentRetention({env}).catch(()=>{console.warn("ai_document_retention_failed")}));
    }
    return worker.scheduled(event,env,ctx);
  }
};
