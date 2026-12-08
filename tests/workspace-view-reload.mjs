import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync('public/js/workspace-runtime-20261001b.js','utf8');
const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const navigation=slice('let lastWorkspaceView=', 'let wizardStep=');
const storage=slice('function safeSessionGet(', 'function startFreeFromMarketing(');
const startup=slice('async function loadServerState(', 'let lastModalFocus=');
const session=new Map();
async function loadWorkspace({tenantId='tenant-1',role='owner'}={}){
  const active=new Set();
  const views=['dashboard','quotations'].map(id=>({
    id,dataset:id==='quotations'?{lazyView:'1'}:{},
    classList:{
      contains:name=>name==='view'||name==='active'&&active.has(id),
      add:()=>active.add(id),remove:()=>active.delete(id)
    }
  }));
  const context=vm.createContext({
    structuredClone,
    state:{},
    fixtureUser:{id:'user-1',tenantId,role,onboardingComplete:true},
    sessionStorage:{getItem:key=>session.get(key)??null,setItem:(key,value)=>session.set(key,value)},
    window:{scrollTo(){}},
    document:{
      getElementById:id=>id==='pageTitle'?{}:views.find(view=>view.id===id),
      querySelectorAll:selector=>selector==='.view'?views:[],
      querySelector:()=>null
    },
    CustomEvent:class {},
    activateLazyWorkspacePlaceholder:(_id,target)=>{active.clear();target.classList.add('active')}
  });
  await vm.runInContext(`
    let currentUser=null,csrfToken='',serverStateVersion,workspaceViewNavigationEpoch=0;
    const STANDALONE_PREVIEW=false;
    const productionApiClient={request:async()=>({user:fixtureUser})};
    const isWorkspaceRole=()=>true;
    const roleCanView=id=>id==='dashboard'||fixtureUser.role==='owner'&&id==='quotations';
    const roleLandingView=()=>'dashboard';
    const consumeInitialWorkspaceState=()=>({state:{companies:[{}]}});
    const replaceWorkspaceStore=()=>{},applyRoleUi=()=>{},hideAuth=()=>{},yieldFirstWorkspacePaint=()=>{};
    const renderAll=()=>{},logEvent=()=>{},handleOAuthResult=()=>{},handleResetLink=()=>{};
    const updateMobileNav=()=>{},prefersReducedMotion=()=>true,scheduleWorkspaceNavigationRender=()=>{};
    const hydrateLazyWorkspaceView=()=>{};
    ${storage}
    ${navigation}
    ${startup}
    loadServerState({restoreView:true});
  `,context);
  return {active:[...active],showView:id=>context.showView(id)};
}

const original=await loadWorkspace();
assert.deepEqual(original.active,['dashboard']);
assert.equal(original.showView('quotations'),true);
assert.deepEqual((await loadWorkspace()).active,['quotations']);
assert.deepEqual((await loadWorkspace({tenantId:'tenant-2'})).active,['dashboard']);
session.set('thebe_workspace_view',JSON.stringify({
  scope:JSON.stringify(['user-1','tenant-2','manager']),id:'quotations'
}));
assert.deepEqual((await loadWorkspace({tenantId:'tenant-2',role:'manager'})).active,['dashboard']);
console.log('PASS: workspace startup restores the permitted view and respects tenant and role boundaries');
