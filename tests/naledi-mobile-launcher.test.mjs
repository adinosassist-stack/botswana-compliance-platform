import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/js/thebe-live-voice.js',import.meta.url),'utf8');
const start=source.indexOf('  function syncLauncherPresentation(');
const end=source.indexOf('  function syncVisibility(){',start);
const helper=source.slice(start,end);

function launcher({edgeActive=false,edgeExists=false}={}){
  const values=new Map([['left','180px'],['top','680px'],['right','auto'],['bottom','auto']]);
  const pill={hidden:false,dataset:{dragPosition:'true'},style:{
    setProperty:(key,value)=>values.set(key,value),
    removeProperty:key=>values.delete(key)
  }};
  const document={body:{dataset:{marketEdgeActive:edgeActive?'1':'0'}},querySelector:()=>edgeExists?{}:null};
  const sync=vm.runInNewContext(helper+';syncLauncherPresentation',{pill,document});
  return {sync,pill,values};
}

test('a collapsed phone workspace has one side launcher and ignores old drag coordinates',()=>{
  const {sync,pill,values}=launcher();
  sync(true,'workspace',true,true,false);
  assert.equal(pill.hidden,false);
  assert.equal(values.get('display'),'inline-flex');
  assert.equal(pill.dataset.launcher,'side');
  for(const property of ['left','right','top','bottom'])assert.equal(values.has(property),false);
  assert.equal(pill.dataset.dragPosition,undefined);
});

test('an active public edge tab suppresses the duplicate launcher on phone and desktop',()=>{
  for(const mobile of [true,false]){
    const {sync,pill,values}=launcher({edgeActive:true,edgeExists:true});
    sync(mobile,'public',true,true,false);
    assert.equal(pill.hidden,true);
    assert.equal(values.get('display'),'none');
  }
});

test('missing public edge control leaves an accessible fallback',()=>{
  const {sync,pill}=launcher({edgeActive:true});
  sync(true,'public',true,true,false);
  assert.equal(pill.hidden,false);
  assert.equal(pill.dataset.launcher,'side');
});

test('opening chat, yielding, or hiding the surface hides the side launcher',()=>{
  for(const [visible,collapsed,yielded] of [[true,false,false],[true,true,true],[false,true,false]]){
    const {sync,pill,values}=launcher();
    sync(true,'workspace',visible,collapsed,yielded);
    assert.equal(pill.hidden,true);
    assert.equal(values.get('display'),'none');
  }
});

test('phone to desktop transition restores the existing desktop launcher mode',()=>{
  const {sync,pill}=launcher();
  sync(true,'workspace',true,true,false);
  sync(false,'workspace',true,true,false);
  assert.equal(pill.dataset.launcher,'pill');
  assert.equal(pill.hidden,false);
});

test('visible dock and accessibility copy use Naledi while compatibility APIs stay intact',()=>{
  for(const expected of ['Work with Naledi','Open Naledi voice','Ask Naledi anything','Send to Naledi','Open Naledi chat'])assert.ok(source.includes(expected),expected);
  assert.doesNotMatch(source,/\bThebe\b(?! Desk|LiveVoice|OwnerCommandCentre|AiDock|WorkspaceReady)/);
  for(const api of ['global.ThebeLiveVoice=','global.ThebeAiDock=','global.ThebeOwnerCommandCentre'])assert.ok(source.includes(api),api);
});

test('the mobile side button keeps a 44px target and hides the pill controls',()=>{
  const css=readFileSync(new URL('../public/assets/thebe-ai-immersive-v1.css',import.meta.url),'utf8');
  const section=css.slice(css.indexOf('/* On phones the existing chat launcher'));
  assert.match(section,/@media\(max-width:1023px\)/);
  assert.match(section,/right:0!important/);
  assert.match(section,/min-width:44px!important/);
  assert.match(section,/min-height:64px!important/);
  assert.match(section,/background:#0b66d6!important/);
  assert.match(section,/\.thebe-ai-pill-label,\.thebe-ai-pill-dot,\.thebe-ai-pill-mic,\.thebe-ai-pill-handle\)\{\s*display:none!important/);
});

test('repeated public-edge markers cannot cause a visibility observer loop',()=>{
  const start=source.indexOf('    let lastMarketEdgeActive=');
  const end=source.indexOf('    syncVisibility();syncAttention();bindMarketingPrompts();',start);
  assert.ok(start>=0&&end>start);
  const document={body:{dataset:{}}};
  let notify,calls=0;
  class Observer{constructor(callback){notify=callback}observe(){}}
  vm.runInNewContext(source.slice(start,end),{document,MutationObserver:Observer,syncVisibility:()=>{calls++}});
  notify();assert.equal(calls,0);
  document.body.dataset.marketEdgeActive='1';notify();assert.equal(calls,1);
  notify();notify();assert.equal(calls,1);
  delete document.body.dataset.marketEdgeActive;notify();assert.equal(calls,2);
});
