import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('router uses existing authenticated workspace boundary and CSRF guard',()=>{
 const worker=read('cloudflare/src/worker.js');
 const hook='const vendorRetailResponse=await handleVendorRetailRequest({request:req,url,env,auth:a,readJson,mutationAllowed:()=>mutationCsrfOk(req,a)});';
 assert.equal(worker.split(hook).length,2);
 assert.ok(worker.indexOf(hook)>worker.indexOf('if(!mutationCsrfOk(req,a))return json({error:"csrf_failed"},403);'));
 assert.ok(worker.indexOf(hook)>worker.indexOf('!restrictedWorkspaceMutationAllowed(url.pathname,req.method,a.role)'));
 assert.match(read('cloudflare/src/vendor-retail-http.js'),/THEBE_VENDOR_MODE_ENABLED!=='true'/);
});
test('workspace boot is feature-gated and uses existing owner client and identity fence',()=>{
 const entry=read('cloudflare/src/production-entry.js');
 assert.match(entry,/if\(workspaceSurface&&env\?\.THEBE_VENDOR_MODE_ENABLED==="true"\)\{[\s\S]{0,550}vendor-retail-bootstrap\.mjs/);
 const js=read('public/js/vendor-retail-bootstrap.mjs');assert.match(js,/globalThis\.apiJson/);assert.match(js,/key\(identity\(\)\)!==who/);assert.match(js,/x-vendor-tenant/);assert.match(js,/x-vendor-actor/);
});
