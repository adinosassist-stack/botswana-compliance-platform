import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/thebe-live-voice.js',import.meta.url),'utf8');
const from=source.indexOf('  function chooseAutomaticAiRoute(');
const to=source.indexOf('  function automaticAiAvailable(',from);
const choose=new Function(source.slice(from,to)+';return chooseAutomaticAiRoute;')();
const enabled={enabled:true,researchEnabled:true};
test('greetings and general business education do not request workspace analysis',()=>{
 for(const q of ['Hello','Hi!','Good morning','What can you do?','How can you help?','What is business cash flow?','What is a company?','How can a small business improve cash flow?']){
  assert.equal(choose(q,enabled),'general',q);
 }
});
test('private requests, mixed greetings and actions retain workspace authorization',()=>{
 for(const q of ['Hello, show my company revenue','What is our business cash flow?','How can my company improve cash flow?','What is the account password?','Approve payment','Send a company report','What is the latest invoice?']){
  assert.equal(choose(q,enabled),'ask',q);
 }
});
test('general conversation still requires activation and excludes existing private context',()=>{
 for(const q of ['Hello','What is business cash flow?']){
  assert.equal(choose(q),'ask');
  assert.equal(choose(q,{...enabled,hasContext:true}),'ask');
 }
 assert.equal(choose('What is the latest business news?',enabled),'web_research');
 assert.equal(choose('What is the latest business news?',{enabled:true}),'research_unavailable');
});

test('successful ordinary answer is transmitted on the next same-workspace advisor request',async()=>{
 const contextStart=source.indexOf('const advisorConversation=[];');
 const contextEnd=source.indexOf('// Small visible icons',contextStart);
 const askStart=source.indexOf('async function ask(mode,question,files=[])');
 const askEnd=source.indexOf('function quickButton(',askStart);
 assert.ok(contextStart>=0&&contextEnd>contextStart&&askStart>=0&&askEnd>askStart);
 const calls=[];
 let scope='tenant-a';
 const noop=()=>{};
 const api=async(path,options)=>{
  calls.push({path,body:JSON.parse(options.body)});
  return {ok:true,generationMode:'workers_ai',answer:calls.length===1?'READY':'Copper Baobab 47'};
 };
 const run=new Function('clean','chooseAutomaticAiRoute','api','currentWorkspaceScope',`
  ${source.slice(contextStart,contextEnd)}
  ${source.slice(source.indexOf('  function chooseDocumentIntent('),to)}
  let textBusy=false,savedThreadBusy=false,lastWorkspaceScope=null,pendingFiles=[],lastAnswer='',textRunId=0,
   textAbortController=null,lastGoal='',lastAdvisorTrust='',autoFollowResponse=false;
  const MAX_QUESTION=1000, conversationHistory={children:[]},dock={dataset:{}},latestResponseButton=null,responseBox=null,
   input=null,modeCopy={ask:{}},assistantMode='ask',shellVisible=()=>true,documentAuthoringAvailable=()=>false,
   automaticAiAvailable=()=>true,webResearchAvailable=()=>false,archiveCurrentAnswer=()=>{},appendConversationTurn=()=>{},
   syncWorkspaceVisualInvariants=()=>{},syncMission=()=>{},syncBusyControls=()=>{},responseMessage=()=>{},scrollResponseIntoView=()=>{},
   filePayload=()=>{},contextualQuestion=q=>q,requireAdvisorAnswer=r=>{if(!r.answer)throw Error('empty answer')},
   renderAttachmentTray=()=>{},renderResult=r=>{lastAnswer=r.answer},saveCompletedTextExchange=async()=>{},
   clearConversation=()=>{advisorConversation.splice(0);lastAnswer=''},surfaceLatestResponse=()=>{};
  ${source.slice(askStart,askEnd)}
  return ask;
 `)((value,max)=>String(value).trim().slice(0,max),choose,api,()=>scope);
 const first='Remember my fictional phrase Copper Baobab 47.';
 await run('ask',first);
 await run('ask','Repeat the phrase.');
 assert.deepEqual(calls,[
  {path:'/api/ai/advisor',body:{mode:'ask',question:first}},
  {path:'/api/ai/advisor',body:{mode:'ask',question:'Repeat the phrase.',conversationHistory:[
   {role:'user',content:first},{role:'assistant',content:'READY'}
  ]}}
 ]);
 scope='tenant-b';
 await run('ask','What is my next task?');
 assert.equal(calls.length,2,'transition clears scope before sending');
 await run('ask','What is my next task?');
 assert.deepEqual(calls[2],{path:'/api/ai/advisor',body:{mode:'ask',question:'What is my next task?'}});
});

test('explicit public research and named public questions do not inherit prior advisor context',()=>{
 const context={...enabled,hasContext:true};
 assert.equal(choose('research okavango delta.provide sources',context),'web_research');
 assert.equal(choose('Who is Duma Boko?',context),'web_research');
 assert.equal(choose('research my customer',context),'ask');
 assert.equal(choose('research okavango delta',{...context,researchEnabled:false}),'research_unavailable');
 assert.equal(choose('What is that?',context),'ask');
});
