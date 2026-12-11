import {daysUntilDelivery,parseReportSchedules,readDeliveryScheduleRows} from './delivery-installation-reminders.js';

// Internal outbox checks are excluded from the notification activity view.
const WEATHER_TEMPLATE='owner_attention_check_v1';
const WINDOW_MS=3*60*60*1000;
const MAX_SITES=12;
const fields=['weather_code','precipitation_probability_max','wind_gusts_10m_max'];
const siteKey=site=>site.latitude+','+site.longitude;

export async function ownerScheduledJobs(env,tenantId,today){
 const rows=await readDeliveryScheduleRows(env,{tenantId,today});
 const latest=new Map();
 for(const row of rows){
  for(const job of parseReportSchedules(row.kpi_json)){
   const key=JSON.stringify([row.employee_id,row.location_id,job.jobType,job.jobReference.toLocaleLowerCase('en')]);
   if(!latest.has(key))latest.set(key,{...job,key,employeeId:row.employee_id,locationId:row.location_id,
    sourceReportId:row.id,updatedAt:row.updated_at,daysUntil:daysUntilDelivery(job.scheduledDate,today)});
  }
 }
 const scheduled=[...latest.values()].filter(job=>job.jobStatus==='scheduled'&&job.daysUntil>=0&&job.daysUntil<=4);
 scheduled.sort((a,b)=>a.daysUntil-b.daysUntil||a.key.localeCompare(b.key));
 return {jobs:scheduled.slice(0,100),complete:rows.length<3000&&scheduled.length<=100};
}

async function requestForecast(key,sites,today){
 const end=new Date(Date.parse(today+'T00:00:00Z')+4*86400000).toISOString().slice(0,10);
 const url=new URL('https://customer-api.open-meteo.com/v1/forecast');
 url.search=new URLSearchParams({apikey:key,latitude:sites.map(s=>s.latitude).join(','),
  longitude:sites.map(s=>s.longitude).join(','),daily:fields.join(','),
  timezone:'Africa/Gaborone',start_date:today,end_date:end}).toString();
 const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error('forecast_unavailable');
 const body=await response.json(),results=Array.isArray(body)?body:[body];
 if(results.length!==sites.length)throw Error('forecast_unavailable');
 return Object.fromEntries(results.map(({daily},i)=>[siteKey(sites[i]),
  Object.fromEntries((daily?.time||[]).slice(0,5).flatMap((date,j)=>{
   const [code,rain,gust]=fields.map(field=>daily[field]?.[j]);
   if(!Number.isInteger(code)||code<0||code>99||!Number.isFinite(rain)||rain<0||rain>100||!Number.isFinite(gust)||gust<0)return [];
   return [[date,{code,rain,gust}]];
  }))]));
}

export async function installationForecasts(env,tenantId,jobs,today,now,refresh){
 const sites=[...new Map(jobs.filter(j=>j.site).map(j=>[siteKey(j.site),j.site])).values()];
 if(!sites.length||!env.THEBE_OPEN_METEO_API_KEY)return {};
 const bucket=Math.floor(now.getTime()/WINDOW_MS);
 const dedupe='owner-installation-weather';
 const read=()=>env.DB.prepare("SELECT payload_json FROM notification_outbox WHERE tenant_id=? AND recipient_ref=? AND channel='in_app' AND template_key=? AND dedupe_key=?")
  .bind(tenantId,tenantId,WEATHER_TEMPLATE,dedupe).first();
 let prior=await read();
 let cache=prior?JSON.parse(prior.payload_json):null;
 if(refresh&&(!cache||cache.bucket<bucket)){
  const payload=JSON.stringify({bucket,checkedAt:now.toISOString(),locations:{}});
  const write=prior
   ?env.DB.prepare("UPDATE notification_outbox SET payload_json=? WHERE tenant_id=? AND recipient_ref=? AND channel='in_app' AND template_key=? AND dedupe_key=? AND payload_json=?")
    .bind(payload,tenantId,tenantId,WEATHER_TEMPLATE,dedupe,prior.payload_json)
   :env.DB.prepare("INSERT OR IGNORE INTO notification_outbox(id,tenant_id,recipient_ref,channel,template_key,payload_json,status,dedupe_key) VALUES(?,?,?,'in_app',?,?,'sent',?)")
    .bind(crypto.randomUUID(),tenantId,tenantId,WEATHER_TEMPLATE,payload,dedupe);
  if(Number((await write.run()).meta?.changes)===1){
   // Cycle through sites when a tenant exceeds the per-request site limit.
   const offset=(bucket*MAX_SITES)%sites.length;
   const selected=sites.length>MAX_SITES?[...sites.slice(offset),...sites.slice(0,offset)].slice(0,MAX_SITES):sites;
   const data=await requestForecast(env.THEBE_OPEN_METEO_API_KEY,selected,today).catch(()=>null);
   if(data){
    const locations=Object.fromEntries(Object.entries(data).map(([key,days])=>[key,{days,checkedAt:now.toISOString()}]));
    const saved=JSON.stringify({bucket,locations});
    await env.DB.prepare("UPDATE notification_outbox SET payload_json=? WHERE tenant_id=? AND recipient_ref=? AND channel='in_app' AND template_key=? AND dedupe_key=? AND payload_json=?")
     .bind(saved,tenantId,tenantId,WEATHER_TEMPLATE,dedupe,payload).run();
   }
  }
  prior=await read();
  cache=prior?JSON.parse(prior.payload_json):null;
 }
 return cache&&cache.bucket>=bucket-1?cache.locations:{};
}

export function forecastForJob(job,locations){
 if(!job.site)return null;
 const location=locations[siteKey(job.site)];
 const forecast=location?.days?.[job.scheduledDate];
 if(!forecast)return null;
 const thunderstorm=forecast.code>=95;
 return {...forecast,thunderstorm,checkedAt:location.checkedAt,
  review:thunderstorm||forecast.rain>=60||forecast.gust>=45};
}
