import {daysUntilDelivery,parseReportSchedules,readDeliveryScheduleRows} from './delivery-installation-reminders.js';

// Internal outbox checks are excluded from the notification activity view.
const WEATHER_TEMPLATE='owner_attention_check_v1';
const WINDOW_MS=3*60*60*1000;
// Conservative application-wide reservation cap: one request per site, at most five daily rows.
const MAX_SITES=3;
const QUOTA_PREFIX='owner-weather-quota:';
const maxRequests=env=>env.APP_ENV==='staging'?20:100;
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

async function reserveWeatherRequest(env,tenantId,bucket,site,now){
 // One atomic database statement checks the aggregate reservation count, without
 // exposing any other tenant's data. Reservations count failed requests too.
 const cutoff=new Date(now.getTime()-86400000).toISOString();
 const stamp=now.toISOString();
 const key=QUOTA_PREFIX+bucket+':'+siteKey(site);
 const result=await env.DB.prepare("INSERT OR IGNORE INTO notification_outbox(id,tenant_id,recipient_ref,channel,template_key,payload_json,status,dedupe_key,created_at) SELECT ?,?,?,'in_app',?,'{}','sent',?,? WHERE (SELECT COUNT(*) FROM notification_outbox WHERE template_key=? AND channel='in_app' AND dedupe_key LIKE 'owner-weather-quota:%' AND julianday(created_at)>julianday(?)) < ?")
  .bind(crypto.randomUUID(),tenantId,tenantId,WEATHER_TEMPLATE,key,stamp,WEATHER_TEMPLATE,cutoff,maxRequests(env)).run();
 return Number(result.meta?.changes)===1;
}

async function requestForecast(key,site,today){
 const end=new Date(Date.parse(today+'T00:00:00Z')+4*86400000).toISOString().slice(0,10);
 const url=new URL('https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/'+siteKey(site)+'/'+today+'/'+end);
 url.search=new URLSearchParams({key,unitGroup:'metric',include:'days',
  elements:'datetime,precipprob,windgust,conditions,icon',contentType:'json',lang:'en'}).toString();
 const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error('forecast_unavailable');
 const body=await response.json();
 if(!Array.isArray(body.days))throw Error('forecast_unavailable');
 return Object.fromEntries(body.days.slice(0,5).flatMap(day=>{
  const {datetime:date,precipprob:rain,windgust:gust,conditions,icon}=day;
  if(typeof date!=='string'||date<today||date>end||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(rain)||rain<0||rain>100||!Number.isFinite(gust)||gust<0||typeof conditions!=='string'||!conditions.trim())return [];
  const thunderstorm=/thunder|lightning/i.test(conditions+' '+(typeof icon==='string'?icon:''));
  return [[date,{rain,gust,thunderstorm}]];
 }));
}

export async function installationForecasts(env,tenantId,jobs,today,now,refresh){
 const sites=[...new Map(jobs.filter(j=>j.site).map(j=>[siteKey(j.site),j.site])).values()];
 if(!sites.length||!env.THEBE_VISUAL_CROSSING_API_KEY)return {};
 const bucket=Math.floor(now.getTime()/WINDOW_MS);
 const dedupe='owner-installation-weather-visual-crossing';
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
   const data=Object.fromEntries((await Promise.all(selected.map(async site=>{
    if(!await reserveWeatherRequest(env,tenantId,bucket,site,now))return null;
    const days=await requestForecast(env.THEBE_VISUAL_CROSSING_API_KEY,site,today).catch(()=>null);
    return days?[siteKey(site),days]:null;
   }))).filter(Boolean));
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
 const thunderstorm=forecast.thunderstorm===true;
 return {...forecast,thunderstorm,checkedAt:location.checkedAt,
  review:thunderstorm||forecast.rain>=60||forecast.gust>=45};
}
