import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/thebe-live-voice.js',import.meta.url),'utf8');
const start=source.slice(source.indexOf('  async function start(options={}){'),source.indexOf('  function cleanup(',source.indexOf('  async function start(options={}){')));
function fixture(){
 let resolveGate,calls=0;
 const gate=new Promise(resolve=>{resolveGate=resolve});
 const context=vm.createContext({state:'idle',sessionId:null,sessionMode:'workspace',voiceStartGeneration:0,microphoneMuted:false,
  global:{isSecureContext:true,RTCPeerConnection:function(){}},navigator:{mediaDevices:{getUserMedia(){throw Error('microphone must stay closed')}}},
  api:()=>{calls++;return gate},text:(value)=>String(value||''),setState(value){context.state=value},
  cleanup(value){context.state=value}});
 vm.runInContext(start,context);
 return {context,resolveGate,get calls(){return calls}};
}
test('repeat voice start during preflight makes only one availability request',async()=>{
 const f=fixture();
 const first=f.context.start();
 const second=f.context.start();
 f.resolveGate({sessionCreationAllowed:false});
 await Promise.allSettled([first,second]);
 assert.equal(f.calls,1);
 assert.equal(f.context.state,'idle','a denied gate permits an intentional retry');
});
test('preflight denial resets connecting state without opening microphone',async()=>{
 const f=fixture();
 const first=f.context.start();
 assert.equal(f.context.state,'connecting');
 f.resolveGate({sessionCreationAllowed:false});
 await assert.rejects(first,/not enabled/);
 assert.equal(f.context.state,'idle');
});

test('cancelled preflight cannot reopen the microphone or replace a newer state',async()=>{
 const f=fixture();
 const first=f.context.start();
 f.context.voiceStartGeneration++;
 f.context.state='idle';
 f.resolveGate({sessionCreationAllowed:true});
 const result=await first;
 assert.equal(result.cancelled,true);
 assert.equal(f.context.state,'idle');
});
test('a denied gate allows the next deliberate start to retry',async()=>{
 const f=fixture();
 const first=f.context.start();
 f.resolveGate({sessionCreationAllowed:false});
 await assert.rejects(first,/not enabled/);
 await assert.rejects(f.context.start(),/not enabled/);
 assert.equal(f.calls,2);
 assert.equal(f.context.state,'idle');
});

test('public voice uses its own status through connect, speech and end without replacing typed chat',async()=>{
 const start=source.indexOf('orbButton.addEventListener("click",()=>{');
 const end=source.indexOf('    voiceLabel=el(',start);
 const stateStart=source.indexOf('global.addEventListener("thebe-live-state",event=>{');
 const stateEnd=source.indexOf('  global.addEventListener("thebe-live-event"',stateStart);
 const eventEnd=source.indexOf('\n  global.addEventListener(',stateEnd+3);
 assert.ok(start>=0&&end>start&&stateStart>=0&&stateEnd>stateStart&&eventEnd>stateEnd);
 const handlers={};
 let state='idle', phase='idle', status='Prior typed answer', textState='ready', opened=false;
 const emit=next=>{state=next;handlers['thebe-live-state']({detail:{state:next,mode:'marketing'}})};
 const liveApi={status:()=>({state}),start:async()=>{emit('connecting')},stop:()=>{emit('closing');emit('idle')}};
 const ctx=vm.createContext({
  global:{ThebeLiveVoice:liveApi,addEventListener:(name,fn)=>{handlers[name]=fn}},
  orbButton:{addEventListener:(name,fn)=>{handlers[name]=fn}},shellVisible:()=>false,surfaceMode:()=>'public',
  openVoiceScreen:()=>{opened=true},closeVoiceScreen:()=>{opened=false},
  responseMessage:(message,next)=>{status=message;textState=next},
  setPhase:(next)=>{phase=next;ctx.voicePhase=next},renderVoiceTranscript(){},retainVoiceTurn(){},
  voiceInput:'',voiceOutput:'',voicePhase:'idle',clean:value=>String(value)
 });
 vm.runInContext(source.slice(start,end)+source.slice(stateStart,eventEnd),ctx);
 handlers.click();
 assert.equal(phase,'connecting');
 assert.equal(status,'Prior typed answer','voice startup must not replace the typed answer');
 assert.equal(textState,'ready');
 emit('connected');
 assert.equal(phase,'ready');
 handlers['thebe-live-event']({detail:{event:{type:'response.output_audio_transcript.delta',delta:'Hello'}}});
 assert.equal(phase,'speaking');
 // Simulate an independent typed request during the voice session.
 status='Thinking…';textState='thinking';
 liveApi.stop();
 assert.equal(phase,'idle');
 assert.equal(opened,false);
 assert.equal(status,'Thinking…','voice teardown must not clear the independent text request');
 assert.equal(textState,'thinking');
});
