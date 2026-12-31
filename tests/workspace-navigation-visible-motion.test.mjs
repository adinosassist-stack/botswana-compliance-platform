import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const runtime=readFileSync(new URL('../public/js/workspace-runtime-20261001b.js',import.meta.url),'utf8');
const canonical=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const blockStart=runtime.indexOf('const workspaceEntranceEpochByView=');
const fallbackStart=runtime.indexOf('function animateViewItems(){');
const start=blockStart>=0?blockStart:fallbackStart;
const end=runtime.indexOf('const workspaceNumberAnimations=',start);
assert.ok(start>=0&&end>start);
const code=runtime.slice(start,end);
function fixture(){
 const calls=[], cancels=[];
 let reduced=false;const cards=()=>Array.from({length:24},()=>({style:{setProperty(){}},getAnimations:()=>[{cancel(){cancels.push(1)}}],animate(frames,options){calls.push({frames,options})}}));
 const first={querySelectorAll:()=>first.items,items:cards()},second={querySelectorAll:()=>second.items,items:cards()};
 let active=first;
 const context=vm.createContext({document:{querySelector:()=>active},prefersReducedMotion:()=>reduced,workspaceViewNavigationEpoch:1});
 vm.runInContext(code,context);
 return {context,calls,cancels,first,second,setActive:v=>{active=v},setReduced:v=>{reduced=v}};
}
test('canonical and loaded workspace motion functions match exactly',()=>assert.ok(canonical.includes(code)));
test('content entrance is visible immediately: no opacity-zero frames, stagger or backwards fill',()=>{
 const f=fixture();f.context.animateViewItems();assert.ok(f.calls.length>0&&f.calls.length<=12);
 for(const {frames,options} of f.calls){assert.ok(frames.every(k=>k.opacity===undefined||k.opacity===1));assert.equal(options.delay??0,0);assert.equal(options.fill,'none')}
});
test('repeat data renders in same navigation epoch do not restart motion',()=>{
 const f=fixture();f.context.animateViewItems();const count=f.calls.length;
 f.context.animateViewItems();f.context.animateViewItems();assert.equal(f.calls.length,count);
});
test('new navigation gets one bounded transition; returning also works',()=>{
 const f=fixture();f.context.animateViewItems();const count=f.calls.length;
 f.context.workspaceViewNavigationEpoch=2;f.setActive(f.second);f.context.animateViewItems();f.context.animateViewItems();assert.equal(f.calls.length,count*2);
 f.context.workspaceViewNavigationEpoch=3;f.setActive(f.first);f.context.animateViewItems();assert.equal(f.calls.length,count*3);
});
test('unrelated animations are never cancelled',()=>{const f=fixture();f.context.animateViewItems();assert.equal(f.cancels.length,0)});
test('reduced motion and absent active view skip safely',()=>{const f=fixture();f.setReduced(true);f.context.animateViewItems();assert.equal(f.calls.length,0);f.setReduced(false);f.setActive(null);f.context.animateViewItems();assert.equal(f.calls.length,0)});
