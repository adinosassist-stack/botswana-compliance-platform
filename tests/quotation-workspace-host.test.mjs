import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuotationWorkspaceHost} from '../public/js/quotation-workspace-host.mjs';
const capability={message:'<!doctype html><title>Customer quotation | Thebe Desk</title>mountQuotationCommercialWorkspace'};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
function fixture(overrides={}){
 const element=()=>({children:[],setAttribute(){},removeAttribute(){},append(child){this.children.push(child)},replaceChildren(...children){this.children=children},addEventListener(){}});
 const root=element();root.ownerDocument={createElement:element};let scope='tenant-a/owner',mounts=0,destroys=0,requests=0;
 const host=createQuotationWorkspaceHost({root,getScope:()=>scope,fetchCapability:async()=>{requests++;return capability},loadEditor:async()=>({mountQuotationCommercialWorkspace:async stage=>{mounts++;stage.draft='retained';return {destroy(){destroys++}}}}),...overrides});
 return {root,host,setScope:value=>scope=value,counts:()=>({mounts,destroys,requests})};
}
test('returning to quotations retains the same mounted editor without discarding drafts',async()=>{
 const f=fixture();assert.equal(await f.host.open(),true);const stage=f.root.children[0];
 assert.equal(await f.host.open(),true);assert.equal(f.root.children[0],stage);assert.equal(stage.draft,'retained');
 assert.deepEqual(f.counts(),{mounts:1,destroys:0,requests:1});
 f.host.destroy();assert.equal(f.root.children.length,0);assert.equal(f.counts().destroys,1);
});
test('denied, malformed and noncommercial capability responses never import or mount the editor',async()=>{
 for(const response of [{message:'<!doctype html><title>Customer quotation | Thebe Desk</title>'},{message:'unauthorized'},null]){
  let imported=false;const f=fixture({fetchCapability:async()=>response,loadEditor:async()=>{imported=true;throw Error('must_not_load')}});
  assert.equal(await f.host.open(),false);assert.equal(imported,false);
 }
});
test('concurrent entry shares one capability request and one mount',async()=>{
 const gate=deferred();let requests=0;const f=fixture({fetchCapability:()=>{requests++;return gate.promise}});
 const first=f.host.open(),second=f.host.open();gate.resolve(capability);
 assert.deepEqual(await Promise.all([first,second]),[true,true]);assert.equal(requests,1);assert.equal(f.counts().mounts,1);
});
test('role/session revocation before capability resolves cannot restore the editor',async()=>{
 const gate=deferred(),f=fixture({fetchCapability:()=>gate.promise});
 const opened=f.host.open();f.setScope('');f.host.revoke();gate.resolve(capability);
 assert.equal(await opened,false);assert.equal(f.counts().mounts,0);assert.equal(f.root.children.length,0);
});
test('a late mount from a prior tenant is destroyed and never attached',async()=>{
 const gate=deferred();let destroyed=0;
 const f=fixture({loadEditor:async()=>({mountQuotationCommercialWorkspace:async()=>gate.promise})});
 const opened=f.host.open();await new Promise(resolve=>setImmediate(resolve));
 f.setScope('tenant-b/owner');f.host.revoke();gate.resolve({destroy(){destroyed++}});
 assert.equal(await opened,false);assert.equal(destroyed,1);assert.equal(f.root.children.length,0);
});
test('transient access failure can be retried without treating missing authorization as permission',async()=>{
 let attempts=0;const f=fixture({fetchCapability:async()=>{if(++attempts===1)throw Error('offline');return capability}});
 assert.equal(await f.host.open(),false);assert.equal(f.counts().mounts,0);
 assert.equal(await f.host.open(),true);assert.equal(f.counts().mounts,1);
 f.setScope('');assert.equal(await f.host.open(),false);assert.equal(f.counts().destroys,1);
});

test('an editor initialization failure stays retryable instead of caching an unusable form',async()=>{
 let mounts=0,destroys=0;const f=fixture({loadEditor:async()=>({mountQuotationCommercialWorkspace:async()=>({ready:++mounts>1,destroy(){destroys++}})})});
 assert.equal(await f.host.open(),false);assert.equal(destroys,1);
 assert.equal(await f.host.open(),true);assert.equal(mounts,2);
});
