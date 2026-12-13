import fs from 'node:fs';

const audit=fs.readFileSync('scripts/production-launch-audit.mjs','utf8');
const workflow=fs.readFileSync('.github/workflows/production-launch-audit.yml','utf8');
const residueAudit=fs.readFileSync('scripts/production-synthetic-residue-audit.mjs','utf8');
const browserWrapper=fs.readFileSync('scripts/production-synthetic-browser-wrapper.mjs','utf8');
const fullUserWrapper=fs.readFileSync('scripts/production-synthetic-full-user-wrapper.mjs','utf8');
const workspaceHtml=fs.readFileSync('public/index.html','utf8');
const worker=fs.readFileSync('cloudflare/src/worker.js','utf8');
const agenticEntry=fs.readFileSync('cloudflare/src/agentic-entry.js','utf8');
let pass=0;
const ok=(condition,message)=>{
  if(!condition)throw new Error(`FAIL: ${message}`);
  pass++;
  console.log('PASS',message);
};

ok(audit.includes("function deferred(label,detail='')"), 'launch audit has an explicit deferred integration state');
ok(audit.includes('const anyConfigured=hasClient||hasRedirect||hasSecret'), 'OAuth audit distinguishes fully absent providers from partial configuration');
ok(audit.includes('if(!anyConfigured)')&&audit.includes('deferred OAuth start must fail closed with HTTP 503'), 'fully deferred OAuth must prove its runtime start endpoint fails closed');
ok(audit.includes("redirect!==cfg.callback")&&audit.includes('missing while provider is partially configured'), 'partially configured OAuth remains fail closed');
ok(audit.includes('if(!resendSecret&&!hasEmailFrom)')&&audit.includes("deferred('password-reset email'"), 'transactional email may be fully deferred');
ok(audit.includes('RESEND_API_KEY missing while transactional email is partially configured')&&audit.includes('EMAIL_FROM missing, malformed, or placeholder while transactional email is partially configured'), 'partial transactional email configuration remains a launch failure');
ok(audit.includes('LAUNCH_INTEGRATIONS_READY_OR_DEFERRED'), 'successful launch audit reports configured-or-deferred integration readiness');
ok(!audit.includes('LAUNCH_INTEGRATIONS_READY Google OAuth + Facebook OAuth + Resend sender configuration present'), 'launch audit no longer requires optional integrations unconditionally');
ok(workflow.includes('workflow_run:')&&workflow.includes('workflows: ["Thebe Desk Exact Post-Deploy Smoke"]'), 'privileged launch audit is automatically chained after exact post-deploy smoke');
ok(workflow.includes("github.event.workflow_run.conclusion == 'success'")&&workflow.includes("github.event.workflow_run.head_branch == 'main'"), 'automatic launch audit refuses failed or non-main smoke triggers');
ok(workflow.includes('AUDIT_SHA: ${{ github.event.workflow_run.head_sha }}')&&workflow.includes('ref: ${{ env.AUDIT_SHA }}'), 'launch audit binds checkout and authority to the exact deployed SHA');
ok(workflow.includes('post-deploy smoke SHA mismatch')&&workflow.includes('refusing stale launch audit')&&workflow.includes('refusing non-workflow_run launch audit trigger'), 'launch audit fails closed on trigger or current-main SHA drift');
ok(workflow.includes('environment: production')&&workflow.includes('CLOUDFLARE_API_TOKEN')&&workflow.includes('D1_DATABASE_ID'), 'privileged Cloudflare and D1 audit remains isolated in the production environment');
ok(browserWrapper.includes("opening dedicated auth surface")&&browserWrapper.includes("/auth/?mode=login&next=/app/")&&browserWrapper.includes("opening authenticated /app/ workspace"), 'canonical desktop synthetic lifecycle authenticates through the dedicated auth surface and enters /app/');
ok(browserWrapper.includes("mobile auth surface navigation")&&browserWrapper.includes("mobile authenticated /app/ route did not return 200")&&browserWrapper.includes("reloading authenticated /app/ workspace"), 'canonical mobile synthetic lifecycle reloads the authenticated /app/ boundary instead of legacy root');
const marketRefinement=fs.readFileSync('public/js/market-refinement-v21.js','utf8');
const currentHero='Run money, people, work and compliance from one intelligent desk.';
ok(
  marketRefinement.includes(`text(hero.querySelector("h1"),"${currentHero}")`)&&
  fullUserWrapper.includes('data-market-refinement-v21')&&
  fullUserWrapper.includes(`assert(publicState.hero==='${currentHero}','public root hero missing or stale');`),
  'mandatory full-user lifecycle waits for market refinement v21 and proves its canonical public hero'
);
const publicDockWidthContract=fs.readFileSync('tests/public-dock-width-contract.mjs','utf8');
ok(
  fullUserWrapper.includes("dock.dataset.geminiNarrowV274==='1'")&&
  fullUserWrapper.includes("Math.round(Math.max(360,Math.min(420,viewportWidth*0.28)))")&&
  fullUserWrapper.includes("Math.round(Math.max(332,Math.min(360,viewportWidth*0.31)))")&&
  !fullUserWrapper.includes("getPropertyValue('--thebe-spatial-width')")&&
  publicDockWidthContract.includes('wide desktop keeps the compact Gemini-style rail')&&
  publicDockWidthContract.includes('runtime geometry must accept expanded state'),
  'mandatory full-user lifecycle binds public dock readiness to the authoritative adjustable Gemini geometry contract'
);
ok(!fullUserWrapper.includes("/business risk/i.test(publicState.hero)"), 'mandatory full-user lifecycle rejects the obsolete business-risk hero contract');
ok(
  fullUserWrapper.includes("localPhotoCount===0")&&
  fullUserWrapper.includes("stageVisible")&&
  fullUserWrapper.includes("mascotCount===0")&&
  fullUserWrapper.includes("bottom marketing CTA text is not visibly contrasted"),
  'mandatory full-user lifecycle proves the photo-free product preview, no marketing mascot and readable closing CTA'
);
ok(
  fullUserWrapper.includes("openOwnerViewThroughNav('propertyintelligence')")&&
  fullUserWrapper.includes("dock.querySelectorAll('.thebe-mascot-image').length===0")&&
  fullUserWrapper.includes("dock.querySelectorAll('.thebe-mascot-svg').length===0")&&
  fullUserWrapper.includes("mascotImages===0&&v182WorkspaceVisual.mascotSvgs===0")&&
  !fullUserWrapper.includes("return !!image&&image.complete&&image.naturalWidth===2048&&image.naturalHeight===2048")&&
  fullUserWrapper.includes("propertyLayoutStacked")&&
  fullUserWrapper.includes("serviceBeforeForms")&&
  fullUserWrapper.includes("getByRole('tab',{name:'Operations',exact:true}).click()")&&
  fullUserWrapper.includes("activePropertyPane==='operations'")&&
  fullUserWrapper.includes("serviceBackground==='rgb(247, 251, 255)'")&&
  fullUserWrapper.includes("v182WorkspaceVisual.orbWidth===0&&!(await workspaceOrb.isVisible())")&&
  fullUserWrapper.includes("await openWorkspaceVoice.click(")&&
  fullUserWrapper.includes("await workspaceOrb.waitFor({state:'visible'")&&
  fullUserWrapper.includes("voiceGeometry.width>=68&&Math.abs(voiceGeometry.width-voiceGeometry.height)<=1&&voiceGeometry.withinViewport")&&
  fullUserWrapper.includes("await endWorkspaceVoice.click(")&&
  fullUserWrapper.includes("await workspaceOrb.waitFor({state:'hidden'")&&
  fullUserWrapper.includes("await workspaceComposer.waitFor({state:'visible'")&&
  fullUserWrapper.includes("document.activeElement===button"),
  'mandatory full-user lifecycle proves mascot-free marketing, workspace and Talk to Thebe treatment while preserving Property hierarchy and dock geometry'
);
ok(fullUserWrapper.includes("#nav details:not([open]) > summary:visible")&&fullUserWrapper.includes('await nextMenu.click()')&&fullUserWrapper.includes('MIN_OWNER_INVIEW_NAV_CONTROL_COUNT=4'), 'full-user audit opens actual sidebar disclosures before collecting specialist views and retains the compact navigation minimum');
const assertWorkspaceSource=browserWrapper.slice(browserWrapper.indexOf('function workspaceAuthoredState'),browserWrapper.indexOf('async function loginInBrowser'));
ok(
  assertWorkspaceSource.includes('WORKSPACE_AUTHORED_VISIBILITY_WAIT_MS')&&
  assertWorkspaceSource.includes('WORKSPACE_AUTHORED_EVALUATION_DEADLINE_MS')&&
  assertWorkspaceSource.includes('WORKSPACE_POLL_INTERVAL_MS')&&
  assertWorkspaceSource.includes('page.evaluate(workspaceAuthoredState)')&&
  !assertWorkspaceSource.includes('page.waitForFunction(')&&
  assertWorkspaceSource.includes('globalThis.__THEBE_WORKSPACE_READY__===true')&&
  assertWorkspaceSource.includes("shell.style.display!=='none'&&shell.style.visibility!=='hidden'")&&
  assertWorkspaceSource.includes('computed visibility confirmation')&&
  assertWorkspaceSource.includes('getComputedStyle(shell)')&&
  browserWrapper.includes("shellDisplay:shell?.style.display??'missing'")&&
  browserWrapper.includes("shellVisibility:shell?.style.visibility??'missing'")&&
  browserWrapper.includes("workspace visibility diagnostics must finish before the outer workspace deadline"),
  'browser workspace proof uses externally bounded readiness polling without repeated forced-layout reads and retains one bounded post-ready rendered-visibility confirmation'
);
ok(workspaceHtml.includes('applyRoleUi();hideAuth();const landing=restoredView||roleLandingView(currentUser.role);')&&workspaceHtml.includes('await yieldFirstWorkspacePaint();renderAll();logEvent("APP_OPENED"')&&!workspaceHtml.includes('hideAuth();void loadBilling()'), 'authenticated workspace reveals an authorized shell before rendering without starting an optional billing request');
ok(!workspaceHtml.includes('let init=await apiFetch("/api/state",{method:"PUT"')&&workspaceHtml.includes('else if(currentUser.role==="owner"){nextStore=blankWorkspaceState('), 'new-owner cold start renders blank state without a blocking startup write');
ok(workspaceHtml.includes('async function hydrateWorkspaceAudit()')&&workspaceHtml.includes('if(id==="billing")queueMicrotask(()=>void loadBilling())')&&workspaceHtml.includes('if(id==="audit")queueMicrotask(()=>void hydrateWorkspaceAudit())')&&!workspaceHtml.includes('logEvent("APP_OPENED",{ruleset:"BW-2026.08.30-launch"});void hydrateWorkspaceAudit()'), 'billing and audit hydration are lazy to their requested views and absent from cold start');
ok(workspaceHtml.includes("root=document.querySelector('#mainContent .view.active')")&&!workspaceHtml.includes("root=document.getElementById('mainContent')")&&!workspaceHtml.includes('setTimeout(()=>stabilizeWorkspaceTables(document.getElementById(\'mainContent\')||document),30)'), 'post-render table enhancement is scoped to the active/requested view instead of all hidden workspace views');
ok(workspaceHtml.includes('if(!options?.skipDataRefresh&&!options?.roleRedirect)scheduleWorkspaceNavigationRender(id,target,workspaceNavigationEpoch)')&&workspaceHtml.includes('renderAll();if(id==="propertyintelligence")scheduleResidentPropertyVisibility(target)')&&!workspaceHtml.includes('setTimeout(animateViewItems,20);if(!options?.skipDataRefresh)queueMicrotask(()=>renderAll())'), 'initial role redirect must avoid redundant refresh; ordinary navigation defers rendering after paint and preserves Property visibility');
ok(workspaceHtml.includes('const allowedRenderViews=allowedViewsForRole(currentWorkspaceRole());')&&workspaceHtml.includes('const shouldRender=view=>{if(!allowedRenderViews.has(view))return false;const target=document.getElementById(view),active=!!target?.classList.contains("active"),coldLanding=window.__THEBE_WORKSPACE_READY__!==true&&view===roleLandingView(currentUser?.role);return active||coldLanding}')&&workspaceHtml.includes('const run=(view,fn)=>{if(!shouldRender(view)||typeof fn!=="function")return;'), 'workspace render fan-out retains role snapshot, active-view and cold-start gates');
ok(workspaceHtml.includes('if(shouldRender("dashboard")){renderGlobalConflict();setupProgress();renderDeadlines();renderOnboardingBanner();')&&workspaceHtml.includes('run("accountdata",renderDeletionStatus)')&&!workspaceHtml.includes('if(roleCanView("accountdata")||roleCanView("datadeletion"))renderDeletionStatus()'), 'dashboard and deletion-status hydration cannot bypass the active-view gate');
ok(agenticEntry.includes('const hasLegacyRender=html.includes(COLD_START_REDUNDANT_RENDER);')&&agenticEntry.includes('const hasGuardedRender=html.includes(COLD_START_GUARDED_RENDER);')&&agenticEntry.includes('const traceRequested=syntheticBootTraceRequested(request);')&&agenticEntry.includes('const guarded=hasLegacyRender?html.replace(COLD_START_REDUNDANT_RENDER,COLD_START_GUARDED_RENDER):html;'), 'synthetic boot tracing remains available after the guarded render is committed into source');
ok(agenticEntry.includes('if(!hasLegacyRender&&(!hasGuardedRender||!traceRequested))return response;')&&agenticEntry.includes('const hardened=traceRequested?injectSyntheticBootTrace(request,guarded):guarded;')&&agenticEntry.includes('if(url.pathname!=="/")return false;')&&agenticEntry.includes('SYNTHETIC_BOOT_TRACE_PARAMS'), 'already-guarded normal HTML bypasses synthetic response rewriting and trace injection is root-query scoped');
ok(workspaceHtml.includes("const active=main.querySelector('.view.active');if(!active)return")&&workspaceHtml.includes("n===active||active.contains(n)"), 'table mutation observer ignores hidden-view render mutations after readiness');
ok(workspaceHtml.includes("wrap.className='table-scroll mobile-table-wrap'")&&workspaceHtml.includes("wrap.tabIndex=0")&&!workspaceHtml.includes('function wrapTables(root=document.querySelector("#mainContent .view.active"))'), 'workspace uses one canonical accessible table wrapper and the duplicate mobile wrapper engine is removed');
ok(!['advanceObligation','populateDefenseEvidenceSelectors','populateLineageControls','quickNavigate','selectPlanAndRegister','switchRole'].some(name=>new RegExp(`\\bfunction\\s+${name}\\s*\\(`).test(workspaceHtml)||new RegExp(`\\basync\\s+function\\s+${name}\\s*\\(`).test(workspaceHtml)), 'unreachable browser compatibility and superseded helper functions are removed');
ok(!['applyPaidCreditOrder','executiveControlReplacementGovernanceLatest','queueRegulatoryRollout','reportRowSnapshot','requireRegulatoryReviewer','settlePaymentOrder'].some(name=>new RegExp(`\\bfunction\\s+${name}\\s*\\(`).test(worker)||new RegExp(`\\basync\\s+function\\s+${name}\\s*\\(`).test(worker)), 'unreachable worker settlement, rollout, snapshot and reviewer helpers are removed');
ok(workspaceHtml.includes('const [r,evidence]=await Promise.all([apiJson("/api/hr/cases"),apiJson("/api/evidence/integrity")])')&&workspaceHtml.includes('if(caseSelect)caseSelect.safeHTML=items.filter(x=>x.status!=="closed")')&&workspaceHtml.includes('if(evidenceSelect)evidenceSelect.safeHTML=(evidence.items||[]).filter(x=>x.review_status==="approved")'), 'employment defense selectors are populated by the live HR render path rather than an unreachable helper');
ok(workspaceHtml.includes('async function renderControlLineageOptions()')&&workspaceHtml.includes('run("controllineage",renderControlLineageOptions)')&&workspaceHtml.includes('const current=sel.value,r=await apiJson("/api/control-center")'), 'control lineage selector is populated lazily on its active view through the authoritative control-center API');
ok(workspaceHtml.includes('window.__THEBE_WORKSPACE_READY__=false')&&workspaceHtml.includes('window.whenThebeWorkspaceReady=function(callback)')&&workspaceHtml.includes('window.dispatchEvent(new Event("thebe:workspace-ready"))')&&workspaceHtml.includes('await loadServerState({restoreView:true});if(isWorkspaceRole(currentUser?.role))markWorkspaceReady()'), 'workspace readiness is emitted only after authoritative authenticated bootstrap completes');
ok(workspaceHtml.includes('id="appShell" style="display:none;visibility:hidden"')&&workspaceHtml.includes('function concealWorkspaceShell(){appShell.style.display="none";appShell.style.visibility="hidden"}')&&workspaceHtml.includes('function revealWorkspaceShell(){appShell.style.display="";appShell.style.visibility="visible"}'), 'workspace shell is removed from layout while authenticated state bootstrap is unresolved');
ok(workspaceHtml.includes('async function bootstrap(){marketingGate.classList.add("hidden");authGate.classList.add("hidden");concealWorkspaceShell();')&&workspaceHtml.includes('function hideAuth(){marketingGate.classList.add("hidden");authGate.classList.add("hidden");revealWorkspaceShell();'), 'bootstrap concealment stays fail-closed until the authenticated reveal path');
ok(workspaceHtml.includes('window.whenThebeWorkspaceReady(()=>setTimeout(window.refreshSimplifiedHubAccess,40))')&&workspaceHtml.includes('window.whenThebeWorkspaceReady(()=>{\n    renderWorkspacePulse();stabilizeWorkspaceTables();')&&workspaceHtml.includes('window.__renderV81SitesRecovery=renderVerified;window.whenThebeWorkspaceReady(')&&workspaceHtml.includes('window.whenThebeWorkspaceReady(()=>{syncGroupVisibility();')&&workspaceHtml.includes('window.whenThebeWorkspaceReady(install);'), 'nonessential workspace DOM enhancements remain behind the authoritative state readiness barrier');
ok(!workflow.includes('\n  push:')&&!workflow.includes('[launch-audit]'), 'direct-push launch-audit production path is removed');
ok(audit.includes("import fs from 'node:fs'")&&audit.includes('MAX_LEGACY_ORPHAN_TENANTS=1'), 'launch audit records a bounded legacy orphan baseline without embedding tenant identifiers');
ok(audit.includes("const orphanPredicate=`NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id=t.id)`"), 'tenant integrity audit defines ownership by membership');
ok(audit.includes("legacyAllowedDependencies=new Set(['memberships.tenant_id','subscriptions.tenant_id','audit_chain_state.tenant_id'])"), 'legacy orphan allowance is restricted to membership, subscription and audit-chain metadata');
ok(audit.includes("body.matchAll(/\\b([A-Za-z0-9_]*tenant_id)\\b/gi)")&&audit.includes('D1_DEPENDENCY_QUERY_CONCURRENCY=6')&&audit.includes('dependencyCounts[index]=await d1Scalar')&&audit.includes('await Promise.all(Array.from({length:dependencyConcurrency},()=>dependencyWorker()))')&&!audit.includes("batch.join(' UNION ALL ')")&&!audit.includes('D1_COMPOUND_SELECT_BATCH_SIZE'), 'tenant integrity audit derives the complete tenant-reference sweep with bounded independent D1 queries and no compound SELECT');
ok(audit.includes('assert(orphanUsers===0')&&audit.includes('assert(orphanTenants<=MAX_LEGACY_ORPHAN_TENANTS'), 'launch audit fails closed on orphan users or orphan tenant growth');
ok(audit.includes('assert(orphanSubscriptions===orphanTenants')&&audit.includes('assert(orphanAuditChainState===orphanTenants'), 'known legacy orphan residue must preserve the exact bounded metadata shape');
ok(audit.includes('assert(orphanBusinessDependencyRows===0')&&audit.includes("mark('tenant integrity baseline',true"), 'orphan-linked business data is forbidden and successful integrity state is explicit');
ok(audit.includes('LEGACY_DATA_DEBT orphan_tenants=')&&audit.includes('no automatic deletion performed'), 'legacy residue is reported without destructive production cleanup');

ok(residueAudit.includes('EXPECTED_HISTORICAL_COHORT=5')&&residueAudit.includes('candidates.length===0||candidates.length===EXPECTED_HISTORICAL_COHORT'), 'residue audit accepts only zero or the exact five-account historical cohort');
ok(residueAudit.includes('EMAIL_RE=/^synthetic\\.lifecycle')&&residueAudit.includes('COMPANY_RE=/^Thebe Desk Synthetic Lifecycle')&&residueAudit.includes("e.slice(1).join(':')===c.slice(1).join(':')"), 'residue audit correlates synthetic email and company run markers');
ok(residueAudit.includes('SELECT u.id AS user_id')&&residueAudit.includes('SELECT COUNT(*) AS count')&&residueAudit.includes('non-baseline tenant dependencies'), 'residue audit is limited to inspection queries and dependency reporting');
ok(residueAudit.includes('evidence===0&&legalHolds===0')&&residueAudit.includes('externalIdentities===0&&professionalProfiles===0')&&residueAudit.includes('locations<=1'), 'residue audit refuses protected, external-identity and expanded-location data');
ok(residueAudit.includes('BASELINE_DEPENDENCIES=new Set')&&residueAudit.includes("matchAll(/\\b([A-Za-z0-9_]*tenant_id)\\b/gi)")&&residueAudit.includes('non-baseline tenant dependencies'), 'residue audit derives and checks non-baseline tenant dependencies from schema');
ok(residueAudit.includes("'performance_alert_settings.tenant_id'")&&residueAudit.includes('function assertDefaultPerformanceSettings(row)')&&residueAudit.includes('performanceSettings.length===1')&&residueAudit.includes('candidate performance alert setting ${key} differs from system default')&&residueAudit.includes('notify_whatsapp:0')&&residueAudit.includes('coverage_drop_points:20')&&residueAudit.includes('metric_drop_percent:30')&&residueAudit.includes('improvement_percent:25')&&residueAudit.includes('incident_spike_count:2')&&residueAudit.includes('recurring_days:3')&&residueAudit.includes('min_baseline_days:3'), 'performance settings are baseline only when exactly one untouched system-default row exists');
ok(residueAudit.includes('QUERY_CONCURRENCY=6')&&residueAudit.includes('await Promise.all(Array.from'), 'residue audit bounds independent D1 dependency checks');

await import('./v82-synthetic-interruption-recovery-cohort-governance.mjs');
console.log('PASS synthetic interruption recovery cohort governance chained');

const productionAuditEnv=['CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID','D1_DATABASE_ID'].every(name=>String(process.env[name]||'').trim());
if(productionAuditEnv){
  await import('../scripts/production-synthetic-residue-audit.mjs');
  console.log('PASS production-only historical synthetic residue audit completed');
}

console.log(`Phase 0 deferred integration, post-deploy, tenant-integrity and residue-audit contract: ${pass}/55 PASS`);
