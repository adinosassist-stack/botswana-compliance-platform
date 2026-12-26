import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync('public/js/quotation-commercial-workspace.mjs','utf8');
const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
function harness(){
 const reads=[];const ctx={disposed:false,listEpoch:0,listState:'loading',savedDocuments:[],editor:null,filterDocuments(){},paint(){},notice(){},request(path){const read=deferred();reads.push({path,...read});return read.promise}};
 runInNewContext(slice(' async function list(){',' const banking=node('),ctx);return {ctx,reads};
}
test('document list failure is retryable and does not invalidate confirmed writes',async()=>{
 const {ctx,reads}=harness();const failed=ctx.list();reads[0].reject(Error('offline'));await assert.rejects(failed,/offline/);assert.equal(ctx.listState,'error');
 const retry=ctx.list();reads[1].resolve({items:[{id:'a'}]});await retry;assert.equal(ctx.savedDocuments[0].id,'a');assert.equal(ctx.listState,'ready');
 const confirmed=ctx.refreshConfirmedDocumentList(()=>'Confirmed');reads[2].reject(Error('offline'));await confirmed;assert.equal(ctx.listState,'error');
});
test('older or disposed list responses cannot overwrite newer data',async()=>{
 const {ctx,reads}=harness();const older=ctx.list(),newer=ctx.list();reads[1].resolve({items:[{id:'new'}]});await newer;reads[0].resolve({items:[{id:'old'}]});await older;assert.equal(ctx.savedDocuments[0].id,'new');
 const late=ctx.list();ctx.disposed=true;ctx.listEpoch++;reads[2].resolve({items:[{id:'other'}]});await late;assert.equal(ctx.savedDocuments[0].id,'new');
});
test('verified editor startup does not await an unresolved saved list',async()=>{
 const identity=deferred(),bank=deferred(),documents=deferred(),requestsStarted=deferred();let reads=[],opened=false;
 const ctx={fetchImpl:()=>identity.promise,request:path=>{reads.push(path);return bank.promise},list:()=>{reads.push('documents');requestsStarted.resolve();return documents.promise},fields:{},busy:true,bankingRevision:0,csrf:'',openNew:()=>{opened=true},notice(){}};
 const actual=source.slice(source.indexOf(' const me=await fetchImpl(\'/api/auth/me\''),source.indexOf(' }catch(e){notice(e.message);newButton.disabled=true'));
 const started=runInNewContext('(async()=>{'+actual+'})()',ctx);assert.deepEqual(reads,[]);
 identity.resolve({ok:true,json:async()=>({csrfToken:'synthetic'})});await requestsStarted.promise;assert.deepEqual(reads,['banking','documents']);bank.resolve({revision:7,banking:{}});await started;assert.equal(opened,true);assert.equal(ctx.bankingRevision,7);assert.equal(ctx.busy,false);documents.resolve();
});
