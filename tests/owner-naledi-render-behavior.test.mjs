import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

// A DOM boundary double runs the complete shipped control and renderer modules.
// API responses are synthetic; no provider or workspace is contacted.
class Element {
  constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.attrs={};this.className='';this.textContent='';}
  setAttribute(k,v){this.attrs[k]=v;}
  getAttribute(k){return this.attrs[k]??null;}
  append(...nodes){for(const node of nodes){node.remove();node.parent=this;this.children.push(node);}}
  remove(){if(this.parent){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
  after(node){node.remove();node.parent=this.parent;this.parent.children.splice(this.parent.children.indexOf(this)+1,0,node);}
  replaceChildren(...nodes){for(const node of [...this.children])node.remove();this.append(...nodes);}
  contains(node){return node===this||this.children.some(n=>n.contains(node));}
  matches(selector){
    if(selector.startsWith('#'))return this.id===selector.slice(1);
    if(selector.startsWith('.'))return this.className.split(' ').includes(selector.slice(1));
    if(selector.startsWith('form['))return this.tagName==='form'&&this.getAttribute('aria-label')===selector.match(/="([^"]+)"/)[1];
    if(selector==='button[type="submit"]')return this.tagName==='button'&&this.type==='submit';
    return this.tagName===selector;
  }
  closest(selector){return this.matches(selector)?this:this.parent?.closest(selector)||null;}
  querySelectorAll(selector){
    if(selector.startsWith(':scope > '))return this.children.filter(n=>n.matches(selector.slice(9)));
    return this.children.flatMap(n=>[...(n.matches(selector)?[n]:[]),...n.querySelectorAll(selector)]);
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
const source=name=>readFileSync(new URL(`../public/js/${name}`,import.meta.url),'utf8');

function harness(){
  const root=new Element('main'),panel=new Element(),body=new Element();
  root.id='mainContent';panel.id='ownerAgenticPanel';body.id='ownerAgenticBody';root.append(panel);panel.append(body);
  const listeners=new Map(),observers=[],calls=[];
  const document={readyState:'complete',body:root,documentElement:root,
    createElement:tag=>new Element(tag),getElementById:id=>root.id===id?root:root.querySelector('#'+id),
    querySelector:selector=>selector==='meta[name="thebe-general-ai-enabled"]'?{content:'true'}:root.querySelector(selector),
    addEventListener:(type,fn)=>listeners.set(type,fn)};
  const window={apiJson:async(path,options)=>{calls.push({path,body:options?.body});return path==='/api/ai/credits'?{balance:10}:{answer:'Synthetic answer',confidence:'general'};}};
  const context=vm.createContext({document,window,HTMLFormElement:Element,URL,
    MutationObserver:class{constructor(fn){this.fn=fn;observers.push(this);}observe(){}disconnect(){}}});
  vm.runInContext(source('owner-ask-thebe-render-v321.js'),context);
  vm.runInContext(source('owner-ask-thebe-stable-v320.js'),context);
  return {root,panel,body,window,listeners,observers,calls};
}

test('lazy control keeps one accessible Naledi form through governance replacement',()=>{
  const h=harness();
  const form=h.root.querySelector('form');
  assert.equal(form.getAttribute('aria-label'),'Ask Naledi a question');
  assert.equal(form.querySelector('#ownerThebeQuestion').getAttribute('aria-label'),'Question for Naledi');
  assert.equal(form.querySelector('button[type="submit"]').textContent,'Ask Naledi');
  const duplicate=new Element('section');duplicate.className='owner-agentic-boundary';
  const newForm=new Element('form');newForm.setAttribute('aria-label','Ask Naledi a question');duplicate.append(newForm);
  h.body.replaceChildren(duplicate);h.observers[0].fn();
  assert.equal(h.root.querySelectorAll('form').length,1);
  assert.equal(h.root.querySelector('form'),form);
});

test('renamed form submits general and tenant questions to their existing routes',async()=>{
  const h=harness(),form=h.root.querySelector('form'),question=form.querySelector('#ownerThebeQuestion');
  for(const [prompt,expected] of [['Explain gross margin','/api/ai/general'],['Summarise my company invoices','/api/ai/advisor']]){
    question.value=prompt;let prevented=false;
    await h.listeners.get('submit')({target:form,preventDefault(){prevented=true;},stopImmediatePropagation(){}});
    assert.equal(prevented,true);
    assert.equal(h.calls.at(-1).path,expected);
    assert.equal(JSON.parse(h.calls.at(-1).body).question,prompt);
    assert.equal(form.querySelector('button[type="submit"]').textContent,'Ask Naledi');
    assert.equal(form.querySelector('button[type="submit"]').disabled,false);
    assert.equal(h.root.querySelector('#ownerAskThebeStatus').textContent,'Answer ready · no action was executed.');
    const card=form.closest('.owner-agentic-boundary').querySelector('.owner-agentic-run');
    assert.equal(card.querySelector('h4').textContent,'Naledi');
  }
  assert.deepEqual(h.calls.map(x=>x.path),['/api/ai/general','/api/ai/credits','/api/ai/advisor']);
});

test('validation and failed requests retain Naledi identity without executing actions',async()=>{
  const h=harness(),form=h.root.querySelector('form'),question=form.querySelector('#ownerThebeQuestion');
  const submit=()=>h.listeners.get('submit')({target:form,preventDefault(){},stopImmediatePropagation(){}});
  question.value='a';await submit();
  assert.equal(h.calls.length,0);
  assert.equal(h.root.querySelector('#ownerAskThebeStatus').textContent,'Enter a question for Naledi.');
  h.window.apiJson=async()=>{throw new Error('Synthetic service failure');};
  question.value='Explain gross margin';await submit();
  assert.equal(h.root.querySelector('#ownerAskThebeStatus').textContent,'Synthetic service failure');
  assert.equal(form.querySelector('button[type="submit"]').textContent,'Ask Naledi');
  assert.equal(form.querySelector('button[type="submit"]').disabled,false);
});

test('owner entry labels and lazy cache identities agree',()=>{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  assert.ok(html.includes('aria-label="Open Naledi assistant">✦ <span>Ask Naledi</span>'));
  assert.match(source('owner-focus-strip-v296.js'),/ask.textContent="Ask Naledi"/);
  const readiness=source('workspace-readiness-v305.js');
  for(const [file,label] of [['owner-ask-thebe-render-v321.js','render'],['owner-ask-thebe-stable-v320.js','control']]){
    const release=source(file).match(/const RELEASE="([^"]+)"/)[1];
    assert.match(release,new RegExp('owner-ask-naledi-'+label));
    assert.ok(readiness.includes('="'+release+'"'),`${file} must load with its new cache identity`);
  }
});
