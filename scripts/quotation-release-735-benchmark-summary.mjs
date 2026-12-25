export const BENCHMARK_KEYS=['shell','editor','list','openSaved'];
const expectedKeys=['desktop','mobile'].flatMap(profile=>['cold','warm'].flatMap(mode=>['baseline','candidate'].map(candidate=>[profile,mode,candidate].join('/'))));
function percentile(values,q){const sorted=[...values].sort((a,b)=>a-b);return Math.round(sorted[Math.ceil(q*sorted.length)-1])}
export function summarizeQuotationBenchmark(metrics,samples){
 if(!Number.isSafeInteger(samples)||samples<5||samples>50||!metrics||Object.keys(metrics).length!==expectedKeys.length)throw Error('benchmark_incomplete');
 return Object.fromEntries(expectedKeys.map(key=>{
  const rows=metrics[key];
  if(!Array.isArray(rows)||rows.length!==samples)throw Error('benchmark_incomplete');
  return [key,Object.fromEntries(BENCHMARK_KEYS.map(metric=>{
   const values=rows.map(r=>r?.[metric]);
   if(values.some(v=>!Number.isFinite(v)||v<0))throw Error('benchmark_invalid_sample');
   return [metric,{n:values.length,p50:percentile(values,.5),p95:percentile(values,.95)}];
  }))];
 }));
}
