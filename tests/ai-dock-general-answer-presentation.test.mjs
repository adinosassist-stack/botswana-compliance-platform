import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/thebe-live-voice.js',import.meta.url),'utf8');
const from=source.indexOf('  function renderResult(result,');
const to=source.indexOf('  function renderGoalPlan(',from);
function render(result,presentation){
 let summaries=0;
 const el=(tag,className,text='')=>({tag,className,text,children:[],append(...nodes){this.children.push(...nodes)},setAttribute(){},addEventListener(){}});
 const box=el('section','response');box.dataset={};box.replaceChildren=()=>{box.children=[]};
 const context=vm.createContext({responseBox:box,el,setMascotFocus(){},setMascotState(){},appendAdvisorRunSummary(){summaries++},
  cleanMultiline:value=>value,clean:value=>String(value),responseAnswer:text=>el('div','answer',text),appendMessageTools(){},surfaceLatestResponse(){}});
 vm.runInContext(source.slice(from,to),context);
 context.renderResult(result,presentation);
 const texts=node=>[node.text,...node.children.flatMap(texts)];
 return {summaries,texts:texts(box),box};
}
test('general answers omit workspace analysis and workspace navigation',()=>{
 const result=render({answer:'Cash flow is money moving in and out.'},'general');
 assert.equal(result.summaries,0);
 assert(!result.texts.includes('Open workspace AI'));
 assert(!result.texts.includes('Thebe workspace response'));
 assert(result.texts.includes('Copy answer'));
 assert(result.texts.includes('Cash flow is money moving in and out.'));
});
test('workspace responses retain their analysis and workspace control',()=>{
 const result=render({answer:'Your authorized workspace answer.'});
 assert.equal(result.summaries,1);
 assert(result.texts.includes('Open workspace AI'));
});

test('provider fields cannot suppress workspace governance presentation',()=>{
 const result=render({answer:'Workspace answer.',surface:'general'});
 assert.equal(result.summaries,1);
 assert(result.texts.includes('Open workspace AI'));
});

test('recommendations collapse into one disclosure and preserve reasons and caveats',()=>{
 const result=render({answer:'Answer first.',actions:[{title:'Review expenses',reason:'Three pending entries'}],caveats:['No action executed']});
 const group=result.box.children.find(n=>n.className==='thebe-ai-suggestions');
 assert.equal(group.tag,'details');
 assert.equal(group.open,undefined,'Recommendations start collapsed');
 assert.equal(group.children[0].tag,'summary');
 assert(result.texts.includes('Review expenses'));
 assert(result.texts.includes('Three pending entries'));
 assert(result.texts.includes('No action executed'));
 assert(result.box.children.indexOf(group)>result.box.children.findIndex(n=>n.className==='answer'));
});

test('workspace evidence starts collapsed without dropping trust or provenance',()=>{
 const el=(tag,className,text='')=>({tag,className,text,dataset:{},children:[],append(...nodes){this.children.push(...nodes)}});
 const box=el('section','response');
 const context=vm.createContext({responseBox:box,el,lastGoal:'Review cash flow',clean:value=>String(value),syncMission(){}});
 const start=source.indexOf('  function advisorTrust(');
 const end=source.indexOf('  function responseAnswer(',start);
 vm.runInContext(source.slice(start,end),context);
 context.appendAdvisorRunSummary({references:[{type:'workspace_source',label:'Branch report'}],actions:[]});
 const detail=box.children[0];
 assert.equal(detail.tag,'details');
 assert.equal(detail.open,undefined);
 assert.equal(detail.children[0].tag,'summary');
 assert.equal(detail.dataset.trust,'grounded');
 const texts=node=>[node.text,...node.children.flatMap(texts)];
 assert(texts(detail).includes('Branch report'));
 assert(texts(detail).includes('Answer only · no action executed'));
});
