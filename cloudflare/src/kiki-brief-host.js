import {createKikiMorningBrief} from './kiki-morning-brief.js';
// Unmounted source candidate. The authenticating application supplies auth only
// after validating the session. The business read and Gmail reader are existing
// implementation boundaries, and network access must be independently authorized.
export function createKikiBriefHost({env,readOwnerAttention,businessClock,reviewInbox,loadConnection,key,clock=Date.now,pilotEnabled=false}){
  if(!env?.DB||typeof readOwnerAttention!=='function'||typeof businessClock!=='function'||typeof reviewInbox!=='function'||typeof loadConnection!=='function')throw Error('kiki_host_dependencies_required');
  const qualify=async auth=>{
    if(pilotEnabled!==true||env.THEBE_PROACTIVE_ALERTS_ENABLED!=='true'||auth?.role!=='owner'||typeof auth.tenant_id!=='string'||typeof auth.user_id!=='string')
      throw Error('kiki_private_pilot_not_available');
    const member=await env.DB.prepare("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'").bind(auth.tenant_id,auth.user_id).first();
    if(member?.active!==1)throw Error('kiki_owner_required');
    return {tenantId:auth.tenant_id,ownerId:auth.user_id,role:'owner',authenticated:true};
  };
  function serviceFor(auth,{scanInbox=false}={}){
    return createKikiMorningBrief({key,clock,loadSnapshot:async principal=>{
      const active=await qualify(auth);
      if(active.tenantId!==principal.tenantId||active.ownerId!==principal.ownerId)throw Error('kiki_owner_changed');
      const started=clock(),date=businessClock(new Date(started)).date;
      const snap=(data,enabled,checkedAt)=>({tenantId:active.tenantId,ownerId:active.ownerId,enabled,checkedAt,data});
      const business=await readOwnerAttention(env,auth,{now:new Date(started)}).then(data=>snap(data,data.settings?.enabled===true,started),()=>null);
      let inbox=null;
      // No ambient polling. The owner explicitly requests an inbox review;
      // a separate read permission is required for an inbox action recheck.
      if(scanInbox===true){
        const scope={tenantId:active.tenantId,ownerId:active.ownerId};
        let conn;
        try{conn=await loadConnection(scope)}catch{inbox=snap(null,true,clock())}
        if(!inbox)inbox=snap(null,false,clock());
        if(conn?.enabled===true&&conn.provider==='gmail'&&conn.pilot==='lovely-tombstones'&&conn.tenantId===scope.tenantId&&conn.ownerId===scope.ownerId){
          const at=clock();
          try{
            const result=await reviewInbox({tenantId:active.tenantId,id:active.ownerId,role:'owner'});
            const live=await loadConnection(scope);
            if(live?.enabled===true&&live.id===conn.id&&live.revision===conn.revision&&live.tenantId===scope.tenantId&&live.ownerId===scope.ownerId)
              inbox=snap(result,true,at);
            else inbox=snap(null,true,at);
          }catch{inbox=snap(null,true,at)}
        }
      }
      await qualify(auth); // check membership again after the reads
      return {business,inbox,businessDate:date};
    }});
  }
  return {
    async morningBrief(auth,{explicitInboxReview=false}={}){
      const principal=await qualify(auth);
      return serviceFor(auth,{scanInbox:explicitInboxReview===true}).brief(principal);
    },
    async openReview(auth,review,{explicitInboxRecheck=false}={}){
      const principal=await qualify(auth);
      // The explicit recheck never permits selected body access, send or credential mutation.
      const provider=typeof review?.key==='string'&&review.key.startsWith('gmail:');
      return serviceFor(auth,{scanInbox:provider&&explicitInboxRecheck===true}).resolve(principal,review);
    }
  };
}
