// Sole machine-only Access ingress to the existing private backend, no provider key.
import {createAccessProtectedGateway} from '../../server/quotation-commercial-staging-gateway.mjs';
const ORIGIN='https://dock-staging.thebedesk.com',PATH='/dock-staging/release-747-luna',BACKEND='https://ai-staging.thebedesk.com/internal/release-747-luna';
const deny=()=>new Response(null,{status:404,headers:{'cache-control':'private,no-store'}});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function same(a,b){if(!hex(a)||!hex(b))return false;let v=0;for(let i=0;i<64;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0}
export async function gateway(request,env,{now=Date.now,fetchImpl=fetch}={}){
 try{
  const deadline=Number(env.LUNA_DEADLINE);
  if(env.APP_ENV!=='staging'||env.LUNA_ONLY!=='true'||request.url!==ORIGIN+PATH||request.method!=='POST'||request.headers.get('origin')!==ORIGIN||!same(request.headers.get('x-luna-control'),env.LUNA_CONTROL)||!Number.isSafeInteger(deadline)||deadline-now()>300000||now()>deadline+120000||typeof env.STAGING_AI?.fetch!=='function')return deny();
  return await createAccessProtectedGateway({workspaceOrigin:ORIGIN,teamOrigin:env.LUNA_ACCESS_TEAM_ORIGIN,audience:env.LUNA_ACCESS_AUD,now,fetchImpl,
   authorizeIdentity:c=>c.sub===''&&c.common_name===env.LUNA_SERVICE_CLIENT_ID&&c.type==='app',
   forward:async verified=>{
    const reader=verified.body?.getReader();if(!reader)return deny();let n=0,text='';const decoder=new TextDecoder();try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>300)return deny();text+=decoder.decode(value,{stream:true})}text+=decoder.decode()}finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
    const x=JSON.parse(text);if(!['inspect','migrate','ready','chat','research','cleanup','verify'].includes(x.action)||Object.keys(x).some(k=>!['action','baseline'].includes(k))||(x.baseline!==undefined&&!hex(x.baseline)))return deny();
    if(['cleanup','verify'].includes(x.action)?now()<deadline:now()>=deadline)return deny();
    return env.STAGING_AI.fetch(new Request(BACKEND,{method:'POST',headers:{'x-luna-control':env.LUNA_CONTROL,'content-type':'application/json'},body:JSON.stringify(x)}));
   }
  }).fetch(request);
 }catch{return deny()}
}
export default {fetch:gateway};
