import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeQuotationBenchmark} from '../scripts/quotation-release-735-benchmark-summary.mjs';
const groups=['desktop','mobile'].flatMap(p=>['cold','warm'].flatMap(m=>['baseline','candidate'].map(v=>[p,m,v].join('/'))));
const fixture=()=>Object.fromEntries(groups.map(k=>[k,[10,30,15,20,100].map(t=>({shell:t,editor:t*2,list:t*3,openSaved:t*4}))]));
test('nearest rank p50/p95 preserves all samples and paired groups',()=>{
 const summary=summarizeQuotationBenchmark(fixture(),5);
 assert.equal(Object.keys(summary).length,8);assert.deepEqual(summary[groups[0]].shell,{n:5,p50:20,p95:100});
 assert.deepEqual(summary[groups[7]].openSaved,{n:5,p50:80,p95:400});
});
test('reject a missing, partial, extra, invalid or nonfinite sample instead of improving percentiles by omission',()=>{
 for(const mutate of [
 m=>delete m[groups[0]],m=>m[groups[0]].pop(),m=>m.extra=[],
 m=>m[groups[0]][0].shell=NaN,m=>m[groups[0]][0].list=-1,m=>delete m[groups[0]][0].editor
 ]){const f=fixture();mutate(f);assert.throws(()=>summarizeQuotationBenchmark(f,5),/benchmark_/)}
});
