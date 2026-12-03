import {releaseSourceSha} from './client-runtime-identity.js';

const DOCK_RECOVERY_GEOMETRY_SRC='/js/thebe-dock-recovery-geometry-v269.js';
const LIVE_PREVIEW_FALLBACK_SRC='/js/thebe-live-preview-fallback-v272.js';
const LIVE_EVIDENCE_SRC='/js/thebe-live-evidence-v274.js';
const LIVE_EVAL_COCKPIT_SRC='/js/thebe-voice-eval-panel-v275.js';
const WORKSPACE_TEXT_LAYOUT_SRC='/js/workspace-text-layout-guard-v276.js';
const WORKSPACE_PROPERTY_ROUTE_ISOLATION_SRC='/js/workspace-property-route-isolation-v277.js';
const WORKSPACE_FOCUS_VISIBLE_SRC='/js/workspace-focus-visible-v278.js';
const OWNER_FOCUS_STRIP_SRC='/js/owner-focus-strip-v296.js';
const MONEY_WORKSPACE_SRC='/js/money-workspace-v307.js';
const WORKSPACE_LAZY_HYDRATION_RECOVERY_SRC='/js/workspace-lazy-hydration-recovery-v533.js';
const ACCOUNT_LAZY_HYDRATION_SRC='/js/account-lazy-hydration-v532.js';
const PROTECT_LAZY_HYDRATION_SRC='/js/protect-lazy-hydration-v528.js';
const PROTECT_WORKSPACE_SRC='/js/protect-workspace-v308.js';
const PEOPLE_DIRECTORY_UX_SRC='/js/people-directory-ux-20261015.js';

function injectAtFinalClosingTag(source,tag,markup){
  const pattern=new RegExp(`<\\/${tag}\\s*>`, 'gi');
  let match,last=null;while((match=pattern.exec(source)))last=match;
  return last?source.slice(0,last.index)+markup+source.slice(last.index):source;
}

export function versionReleaseAssets(html,sha=releaseSourceSha(),options={}){
  if(!/^[0-9a-f]{40}$/.test(sha))return String(html||'');
  let source=String(html||'');
  if(!source.includes(DOCK_RECOVERY_GEOMETRY_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${DOCK_RECOVERY_GEOMETRY_SRC}" defer></script>\n`);
  if(!source.includes(LIVE_PREVIEW_FALLBACK_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${LIVE_PREVIEW_FALLBACK_SRC}" defer></script>\n`);
  if(options?.includeVoiceEvidence===true&&!source.includes(LIVE_EVIDENCE_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${LIVE_EVIDENCE_SRC}" defer></script>\n`);
  if(options?.includeVoiceEvidence===true&&!source.includes(LIVE_EVAL_COCKPIT_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${LIVE_EVAL_COCKPIT_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(WORKSPACE_TEXT_LAYOUT_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${WORKSPACE_TEXT_LAYOUT_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(WORKSPACE_PROPERTY_ROUTE_ISOLATION_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${WORKSPACE_PROPERTY_ROUTE_ISOLATION_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(WORKSPACE_FOCUS_VISIBLE_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${WORKSPACE_FOCUS_VISIBLE_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(OWNER_FOCUS_STRIP_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${OWNER_FOCUS_STRIP_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(MONEY_WORKSPACE_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${MONEY_WORKSPACE_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(WORKSPACE_LAZY_HYDRATION_RECOVERY_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${WORKSPACE_LAZY_HYDRATION_RECOVERY_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(ACCOUNT_LAZY_HYDRATION_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${ACCOUNT_LAZY_HYDRATION_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(PROTECT_LAZY_HYDRATION_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${PROTECT_LAZY_HYDRATION_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(PROTECT_WORKSPACE_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${PROTECT_WORKSPACE_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true&&!source.includes(PEOPLE_DIRECTORY_UX_SRC))source=injectAtFinalClosingTag(source,"body",`<script src="${PEOPLE_DIRECTORY_UX_SRC}" defer></script>\n`);
  if(options?.includeWorkspaceFixes===true){
    if(!source.includes('/js/report-attachment-links.js'))source=injectAtFinalClosingTag(source,'body','<script src="/js/report-attachment-links.js" defer></script>\n');
    if(!source.includes('/assets/money-inputs-v310.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/money-inputs-v310.css">\n');
    if(!source.includes('/js/money-inputs-v310.js'))source=injectAtFinalClosingTag(source,'body','<script src="/js/money-inputs-v310.js" defer></script>\n');
    if(!source.includes('/assets/workspace-infographics-v309.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-infographics-v309.css">\n');
    if(!source.includes('/js/workspace-infographics-v309.js'))source=injectAtFinalClosingTag(source,'body','<script src="/js/workspace-infographics-v309.js" defer></script>\n');
    if(!source.includes('/assets/workspace-shell-alignment-v311.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-shell-alignment-v311.css">\n');
    if(!source.includes('/assets/property-solid-surfaces-v312.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/property-solid-surfaces-v312.css">\n');
    if(!source.includes('/assets/workspace-container-alignment-v313.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-container-alignment-v313.css">\n');
    if(!source.includes('/assets/workspace-mobile-readability-v314.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-mobile-readability-v314.css">\n');
    if(!source.includes('/assets/workspace-control-polish-v317.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-control-polish-v317.css">\n');
    if(!source.includes('/assets/workspace-mobile-header-targets-v315.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-mobile-header-targets-v315.css">\n');
    if(!source.includes('/assets/workspace-audit-refinements-20261013.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/workspace-audit-refinements-20261013.css">\n');
    if(!source.includes('/assets/people-ux-audit-20261015.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/people-ux-audit-20261015.css">\n');
    if(!source.includes('/assets/property-workspace-presentation.css'))source=injectAtFinalClosingTag(source,'head','<link rel="stylesheet" href="/assets/property-workspace-presentation.css">\n');
  }
  source=source.replace(/(<(?:script|link)\b[^>]*\b(?:src|href)=["'])(\/(?:js|assets)\/[^"']+)(["'][^>]*>)/gi,(_match,start,path,end)=>{
    const url=new URL(path.replaceAll('&amp;','&'),'https://thebe.invalid');
    url.searchParams.set('release',sha);
    return start+(url.pathname+url.search+url.hash).replaceAll('&','&amp;')+end;
  });
  source=source.replace(/<meta\b[^>]*\bname=["']thebe-assets-release["'][^>]*>\s*/gi,'');
  return source.replace(/<\/head\s*>/i,`<meta name="thebe-assets-release" content="${sha}">\n</head>`);
}

export async function applyAssetReleaseIdentity(request,response){
  if(!['GET','HEAD'].includes(request.method)||!String(response.headers.get('content-type')||'').includes('text/html'))return response;
  const headers=new Headers(response.headers);
  headers.delete('content-length');headers.delete('etag');
  headers.set('cache-control','no-store, max-age=0, must-revalidate');
  headers.set('cdn-cache-control','no-store');
  if(request.method==='HEAD')return new Response(null,{status:response.status,statusText:response.statusText,headers});
  let includeVoiceEvidence=false;
  let includeWorkspaceFixes=false;
  try{
    const pathname=new URL(request.url).pathname;
    includeVoiceEvidence=pathname==='/app'||pathname==='/app/';
    includeWorkspaceFixes=includeVoiceEvidence;
  }catch{}
  return new Response(versionReleaseAssets(await response.text(),releaseSourceSha(),{includeVoiceEvidence,includeWorkspaceFixes}),{status:response.status,statusText:response.statusText,headers});
}
