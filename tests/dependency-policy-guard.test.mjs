import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const root=new URL('../',import.meta.url);
const packageSource=readFileSync(new URL('package.json',root),'utf8');
const lockSource=readFileSync(new URL('package-lock.json',root),'utf8');
const policy=readFileSync(new URL('scripts/dependency-policy.mjs',root),'utf8');
const deploy=readFileSync(new URL('cloudflare/deploy-free.sh',root),'utf8');
function check(mutate=()=>{}){
 const directory=mkdtempSync(join(tmpdir(),'thebe-dependency-policy-'));
 try{
  const pkg=JSON.parse(packageSource),lock=JSON.parse(lockSource);mutate(pkg,lock);
  mkdirSync(join(directory,'scripts'));mkdirSync(join(directory,'cloudflare/src'),{recursive:true});
  writeFileSync(join(directory,'package.json'),JSON.stringify(pkg));
  writeFileSync(join(directory,'package-lock.json'),JSON.stringify(lock));
  writeFileSync(join(directory,'scripts/dependency-policy.mjs'),policy);
  writeFileSync(join(directory,'cloudflare/src/worker.js'),'import "./local-module.js";\n');
  writeFileSync(join(directory,'cloudflare/deploy-free.sh'),deploy);
  return spawnSync(process.execPath,[join(directory,'scripts/dependency-policy.mjs')],{encoding:'utf8'});
 }finally{rmSync(directory,{recursive:true,force:true});}
}
test('reviewed dependency tree satisfies the policy',()=>{
 const result=check();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Dependency policy: \d+\/\d+ PASS/);
});
for(const [name,wrong] of [['@smithy/credential-provider-imds','4.6.1'],['@smithy/node-http-handler','4.14.3']]){
 test(`${name} rejects a changed override`,()=>{
  const result=check(pkg=>{pkg.overrides[name]=wrong;});assert.notEqual(result.status,0);assert.match(result.stderr,/reviewed runtime version/);
 });
 test(`${name} rejects lock drift despite the override`,()=>{
  const result=check((pkg,lock)=>{lock.packages['node_modules/'+name].version=wrong;});assert.notEqual(result.status,0);assert.match(result.stderr,/every locked .*reviewed runtime version/);
 });
}
test('WebSocket patch cannot be removed from the Miniflare override',()=>{
 const result=check(pkg=>{delete pkg.overrides.miniflare;});assert.notEqual(result.status,0);assert.match(result.stderr,/WebSocket dependency/);
});
test('vulnerable WebSocket version is rejected from the lock',()=>{
 const result=check((pkg,lock)=>{lock.packages['node_modules/ws'].version='8.23.1';});assert.notEqual(result.status,0);assert.match(result.stderr,/WebSocket security patch/);
});
test('WebSocket tooling cannot silently enter production dependencies',()=>{
 const result=check((pkg,lock)=>{delete lock.packages['node_modules/ws'].dev;});assert.notEqual(result.status,0);assert.match(result.stderr,/development-only/);
});
