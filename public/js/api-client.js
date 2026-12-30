(function bootstrapBwApi(global){
  "use strict";
  const CANONICAL_PRODUCTION_ORIGIN="https://thebedesk.com";
  // The isolated, Access-protected Dock workspace uses the real browser client.
  // Preserve its exact HTTPS origin; server-side admission and authorization remain unchanged.
  const PROTECTED_DOCK_STAGING_ORIGIN="https://dock-staging.thebedesk.com";
  const API_TUNNEL_PATH_PARAM="__thebe_api_path";
  const API_TUNNEL_QUERY_PARAM="__thebe_api_query";
  const API_SHADOW_PREFIX="/__thebe_api";
  const AUTH_TRANSPORT_PROBE_PATH="/api/auth/register-transport-probe";
  const AUTH_TRANSPORT_PROBE_RELEASE="20260906-registration-post-capability-v1";
  const IDEMPOTENT_TRANSPORT_CANDIDATE_MAX_MS=3000;
  class ApiError extends Error{constructor(message,{status=0,code="request_failed",requestId="",data=null}={}){super(message);this.name="ApiError";this.status=status;this.code=code;this.requestId=requestId;this.data=data}}
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const AUTO_IDEMPOTENT_MUTATIONS=new Set([
    "POST /api/payments/create-checkout",
    "POST /api/evidence/presign",
    "POST /api/hr/cases",
    "POST /api/employees",
    "POST /api/daily-reporting/locations",
    "POST /api/daily-reporting/ai-summary",
    "POST /api/partner/tasks",
    "POST /api/compliance-schedules",
    "POST /api/ai/advisor",
    "POST /api/company-actions",
    "POST /api/licences",
    "POST /api/business-events/report"
  ]);
  function productionMode(){return String(global.document?.querySelector?.('meta[name="bw-runtime-mode"]')?.content||"production").toLowerCase()==="production"}
  function isLocalHostname(hostname){return ["localhost","127.0.0.1","::1"].includes(String(hostname||"").toLowerCase())}
  function enforceCanonicalProductionOrigin(){
    try{
      if(!productionMode()||!global.location?.href)return false;
      const current=new URL(global.location.href);
      if(current.origin===CANONICAL_PRODUCTION_ORIGIN||current.origin===PROTECTED_DOCK_STAGING_ORIGIN)return false;
      if(isLocalHostname(current.hostname))return false;
      const destination=new URL(CANONICAL_PRODUCTION_ORIGIN);
      destination.pathname=current.pathname;
      destination.search=current.search;
      destination.hash=current.hash;
      if(typeof global.location.replace==="function"){global.location.replace(destination.href);return true}
      return false;
    }catch{return false}
  }
  enforceCanonicalProductionOrigin();
  function autoIdempotency(method,target){try{const path=new URL(target).pathname,key=`${method} ${path}`;return AUTO_IDEMPOTENT_MUTATIONS.has(key)||(method==="POST"&&(/^\/api\/company-actions\/[^/]+\/advance$/.test(path)||/^\/api\/licences\/[^/]+\/renew$/.test(path)))}catch{return false}}
  function friendlyMessage(status,data){
    const code=String(data?.error||"");
    const known={idempotency_request_in_progress:"Thebe is still processing this request. Wait a moment and retry; it has not confirmed an answer yet.",csrf_failed:"Your session security token changed. Refresh and try again.",origin_failed:"This request was blocked because it came from an unexpected origin.",unauthenticated:"Your session has expired. Please sign in again.",invalid_credentials:"Email or password is incorrect.",registration_not_confirmed:"We couldn't confirm this account with the password you entered. If you've used this email before, sign in with the password already on the account or use Forgot password.",registration_confirmation_unavailable:"We couldn't securely confirm that registration produced a usable account. Try again. If you've used this email before, sign in with the password already on the account or use Forgot password.",forbidden:"Your role does not have permission for that action.",workspace_role_forbidden:"Your account role cannot access this workspace action.",workspace_role_read_forbidden:"Your role cannot view that information.",workspace_role_mutation_forbidden:"Your role cannot change that information.",invalid_registration:"Check your company name, email and password. Company name must be at least 2 characters and the password must be at least 12 characters.",human_verification_failed:"Human verification failed or expired. Complete the verification and try again.",registration_protection_failed:"Registration protection expired or could not be verified. Click Create account again to generate a fresh secure proof.",database_daily_limit_reached:"The database has reached its daily service limit. Try again after the limit resets."};
    return known[code]||String(data?.message||data?.error||((status>=500)?"The service could not complete the request. Please retry.":`Request failed (${status||"network"}).`));
  }
  function registrationValidationMessage(target,method,body){
    try{
      if(method!=="POST"||new URL(target).pathname!=="/api/auth/register"||typeof body!=="string")return "";
      const data=JSON.parse(body),companyName=String(data?.companyName||"").trim(),email=String(data?.email||"").trim(),password=String(data?.password||"");
      if(companyName.length<2||companyName.length>160)return "Enter a company name between 2 and 160 characters.";
      if(email.length>254||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/).test(email))return "Enter a valid email address.";
      if(password.length<12)return "Create a password with at least 12 characters.";
      if(password.length>200)return "Password is too long. Use 200 characters or fewer.";
      return "";
    }catch{return ""}
  }
  function authBodyCredentials(body){
    try{
      if(typeof body!=="string")return null;
      const data=JSON.parse(body),email=String(data?.email||"").trim().toLowerCase(),password=String(data?.password||""),tenantId=String(data?.tenantId||"").trim();
      return email&&password?{email,password,tenantId}:null;
    }catch{return null}
  }
  function createClient({getCsrfToken=()=>"",onUnauthorized=()=>{},onError=()=>{},timeoutMs=18000,retries=1,candidateTimeoutMs=IDEMPOTENT_TRANSPORT_CANDIDATE_MAX_MS}={}){
    let preferredTransport="root",pendingRegistrationLogin=null;
    function apiUrl(value){
      const base=global.location?.href||"https://invalid.local/",target=new URL(String(value||""),base);
      if(!global.location?.origin||target.origin!==global.location.origin)throw new ApiError("Blocked cross-origin application API request.",{code:"cross_origin_api_blocked"});
      if(productionMode()&&!isLocalHostname(target.hostname)&&(target.protocol!=="https:"||(target.origin!==CANONICAL_PRODUCTION_ORIGIN&&target.origin!==PROTECTED_DOCK_STAGING_ORIGIN)))throw new ApiError("Thebe Desk is switching this session to its secure production address. Reload once if it does not continue automatically.",{code:"canonical_origin_required"});
      return target.href;
    }
    function isLogicalApiTarget(logicalTarget){const target=new URL(logicalTarget);return target.pathname==="/api"||target.pathname.startsWith("/api/")}
    function isAuthCredentialMutation(logicalTarget,method){if(method!=="POST")return false;const path=new URL(logicalTarget).pathname;return path==="/api/auth/register"||path==="/api/auth/login"}
    function rootTransportApiUrl(logicalTarget){
      const target=new URL(logicalTarget);
      if(!isLogicalApiTarget(logicalTarget))return target.href;
      const transport=new URL("/",target.origin);
      transport.searchParams.set(API_TUNNEL_PATH_PARAM,target.pathname);
      if(target.search.length>1)transport.searchParams.set(API_TUNNEL_QUERY_PARAM,target.search.slice(1));
      return transport.href;
    }
    function shadowTransportApiUrl(logicalTarget){
      const target=new URL(logicalTarget);
      if(!isLogicalApiTarget(logicalTarget))return target.href;
      target.pathname=target.pathname==="/api"?API_SHADOW_PREFIX:`${API_SHADOW_PREFIX}${target.pathname.slice(4)}`;
      return target.href;
    }
    function transportApiUrl(logicalTarget,transport="root"){
      if(transport==="direct")return logicalTarget;
      if(transport==="shadow")return shadowTransportApiUrl(logicalTarget);
      return rootTransportApiUrl(logicalTarget);
    }
    // The isolated Dock Worker owns these exact direct routes; the standard
    // root/shadow tunnel would reach the ordinary workspace handler instead.
    function isPrivateDockDirectRoute(logicalTarget){
      const target=new URL(logicalTarget);
      return target.origin===PROTECTED_DOCK_STAGING_ORIGIN&&
        (["/api/ai/general","/api/ai/exports/staging-pdf","/api/vendor/locations"].includes(target.pathname) ||
         /^\/api\/vendor\/locations\/[A-Za-z0-9_-]{1,120}\/(?:day|events)$/.test(target.pathname));
    }
    function mutationTransport(logicalTarget){return isPrivateDockDirectRoute(logicalTarget)?"direct":preferredTransport}
    function transportCandidates(logicalTarget){
      if(!isLogicalApiTarget(logicalTarget)||isPrivateDockDirectRoute(logicalTarget))return [{name:"direct",url:logicalTarget}];
      const target=new URL(logicalTarget);
      const all=["root","shadow","direct"].map(name=>({name,url:transportApiUrl(logicalTarget,name)}));
      if(target.pathname==="/api/state"||target.pathname==="/api/auth/me"){
        const direct=all.find(x=>x.name==="direct");
        return [direct,...all.filter(x=>x!==direct)];
      }
      const preferred=all.find(x=>x.name===preferredTransport)||all[0];
      return [preferred,...all.filter(x=>x!==preferred)];
    }
    function transportRouteRejected(response){return response?.status===404||response?.status===405}
    function uploadUrl(value){
      const base=global.location?.href||"https://invalid.local/",target=new URL(String(value||""),base);
      const localHttp=target.protocol==="http:"&&isLocalHostname(target.hostname);
      if(target.protocol!=="https:"&&!localHttp)throw new ApiError("Blocked insecure upload destination.",{code:"insecure_upload_destination"});
      return target.href;
    }
    async function fetchApi(target,fetchOptions,method,headers,signal){
      const response=await fetch(target,{...fetchOptions,method,headers,credentials:"same-origin",signal,redirect:"error"});
      let data={};const type=response.headers.get("content-type")||"";
      if(type.includes("application/json")){try{data=await response.json()}catch{data={}}}
      else{const text=await response.text().catch(()=>"");data=text?{message:text.slice(0,600)}:{}}
      return {response,data};
    }
    function parentAbortError(signal){
      const error=new Error(String(signal?.reason||"The request was aborted."));
      error.name="AbortError";
      return error;
    }
    function transportTimeoutError(){
      const error=new Error("The transport candidate timed out.");
      error.name="AbortError";
      return error;
    }
    async function probeIdempotentTransports(logicalTarget,fetchOptions,method,headers,signal,requestId,requestTimeoutMs){
      let firstNetworkError=null;
      const candidates=transportCandidates(logicalTarget),deadline=Date.now()+requestTimeoutMs;
      for(let index=0;index<candidates.length;index++){
        if(signal?.aborted)throw parentAbortError(signal);
        const candidate=candidates[index],remaining=Math.max(0,deadline-Date.now()),candidatesLeft=candidates.length-index;
        if(remaining<=0)throw parentAbortError(signal);
        const candidateBudget=Math.min(remaining,Math.max(50,Number(candidateTimeoutMs)||IDEMPOTENT_TRANSPORT_CANDIDATE_MAX_MS),Math.max(50,Math.floor(remaining/candidatesLeft)));
        const candidateController=new AbortController();
        let rejectCandidateDeadline=()=>{};
        const abortFromParent=()=>{
          candidateController.abort(signal?.reason||"timeout");
          rejectCandidateDeadline(parentAbortError(signal));
        };
        const candidateDeadline=new Promise((_,reject)=>{
          rejectCandidateDeadline=reject;
        });
        if(signal?.aborted)abortFromParent();else signal?.addEventListener?.("abort",abortFromParent,{once:true});
        const candidateTimer=setTimeout(()=>{
          candidateController.abort("transport-timeout");
          rejectCandidateDeadline(transportTimeoutError());
        },candidateBudget);
        try{
          const result=await Promise.race([
            fetchApi(candidate.url,fetchOptions,method,headers,candidateController.signal),
            candidateDeadline
          ]);
          if(transportRouteRejected(result.response))continue;
          preferredTransport=candidate.name;
          return result;
        }catch(error){
          if(signal?.aborted)throw parentAbortError(signal);
          if(!firstNetworkError)firstNetworkError=error;
        }finally{
          clearTimeout(candidateTimer);
          signal?.removeEventListener?.("abort",abortFromParent);
          rejectCandidateDeadline=()=>{};
        }
      }
      if(firstNetworkError)throw firstNetworkError;
      throw new ApiError("Thebe Desk application service route is unavailable. Refresh and try again.",{status:0,code:"api_transport_unavailable",requestId});
    }
    async function probeAuthMutationTransport(logicalTarget,fetchOptions,method,headers,signal,requestId){
      let firstNetworkError=null;
      const probeTarget=new URL(AUTH_TRANSPORT_PROBE_PATH,logicalTarget).href;
      const probeOptions={...fetchOptions};delete probeOptions.body;delete probeOptions.idempotencyKey;
      const expectedTransport={root:"root_tunnel",shadow:"shadow_path",direct:"direct"};
      for(const candidate of transportCandidates(logicalTarget)){
        const probeHeaders=new Headers(headers);
        probeHeaders.delete("idempotency-key");
        probeHeaders.delete("x-csrf-token");
        try{
          const result=await fetchApi(transportApiUrl(probeTarget,candidate.name),probeOptions,method,probeHeaders,signal);
          if(transportRouteRejected(result.response))continue;
          if(!result.response.ok){
            throw new ApiError(friendlyMessage(result.response.status,result.data),{status:result.response.status,code:String(result.data?.error||"auth_transport_probe_failed"),requestId,data:result.data});
          }
          if(result.data?.ok!==true||result.data?.release!==AUTH_TRANSPORT_PROBE_RELEASE||result.data?.transport!==expectedTransport[candidate.name])throw new ApiError("The sign-in service could not verify a safe request route. Refresh and try again.",{status:0,code:"auth_transport_probe_unverified",requestId,data:result.data});
          preferredTransport=candidate.name;
          return candidate.name;
        }catch(error){
          if(error?.name==="AbortError")throw error;
          if(error instanceof ApiError)throw error;
          if(!firstNetworkError)firstNetworkError=error;
        }
      }
      if(firstNetworkError)throw firstNetworkError;
      throw new ApiError("Thebe Desk sign-in service route is unavailable. Refresh and try again.",{status:0,code:"auth_transport_unavailable",requestId});
    }
    async function confirmRegistration(logicalTarget,credentials,requestId){
      const loginTarget=new URL("/api/auth/login",logicalTarget).href,controller=new AbortController(),timer=setTimeout(()=>controller.abort("timeout"),timeoutMs);
      const headers=new Headers({"accept":"application/json","content-type":"application/json","x-client-request-id":`${requestId}-registration-confirm`});
      try{
        const result=await fetchApi(transportApiUrl(loginTarget,preferredTransport),{body:JSON.stringify({email:credentials.email,password:credentials.password})},"POST",headers,controller.signal);
        if(result.response.ok)return {kind:"success",data:result.data};
        if(result.response.status===409&&String(result.data?.error||"")==="workspace_selection_required"){
          return {kind:"workspace",error:new ApiError(friendlyMessage(result.response.status,result.data),{status:result.response.status,code:"workspace_selection_required",requestId,data:result.data})};
        }
        if(result.response.status===401&&String(result.data?.error||"")==="invalid_credentials")return {kind:"invalid"};
        return {kind:"retry"};
      }catch{return {kind:"retry"}}
      finally{clearTimeout(timer)}
    }
    async function request(url,options={}){
      const logicalTarget=apiUrl(url),method=String(options.method||"GET").toUpperCase(),idempotent=["GET","HEAD"].includes(method),authCredentialMutation=isAuthCredentialMutation(logicalTarget,method),requestId=global.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`,authPath=authCredentialMutation?new URL(logicalTarget).pathname:"",parentSignal=options.signal;
      if(method==="POST"&&authPath==="/api/auth/login"&&pendingRegistrationLogin){
        const credentials=authBodyCredentials(options.body),pending=pendingRegistrationLogin;
        pendingRegistrationLogin=null;
        if(credentials&&!credentials.tenantId&&credentials.email===pending.email&&Date.now()<=pending.expiresAt){
          if(pending.error)throw pending.error;
          return pending.data;
        }
      }
      const registrationError=registrationValidationMessage(logicalTarget,method,options.body);if(registrationError)throw new ApiError(registrationError,{status:400,code:"invalid_registration",requestId});
      const requestedIdempotency=options.idempotencyKey??autoIdempotency(method,logicalTarget),idempotencyKey=requestedIdempotency===true?(global.crypto?.randomUUID?.()||requestId):String(requestedIdempotency||"").trim();
      const safeRetry=idempotent||!!idempotencyKey,attempts=safeRetry?Math.max(1,retries+1):1;
      const requestTimeoutMs=options.timeoutMs==null?timeoutMs:Math.max(1000,Math.min(120000,Number(options.timeoutMs)||timeoutMs));
      const fetchOptions={...options};delete fetchOptions.idempotencyKey;delete fetchOptions.signal;delete fetchOptions.timeoutMs;
      let lastError;
      for(let attempt=0;attempt<attempts;attempt++){
        if(parentSignal?.aborted)throw new ApiError("Request cancelled.",{status:0,code:"aborted",requestId});
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort("timeout"),requestTimeoutMs);
        const abortFromParent=()=>controller.abort(parentSignal?.reason||"caller-aborted");
        if(parentSignal?.aborted)abortFromParent();else parentSignal?.addEventListener?.("abort",abortFromParent,{once:true});
        const headers=new Headers(options.headers||{});headers.set("accept","application/json");headers.set("x-client-request-id",requestId);
        if(idempotencyKey)headers.set("idempotency-key",idempotencyKey);
        if(options.body!=null&&!headers.has("content-type")&&!(options.body instanceof FormData))headers.set("content-type","application/json");
        if(!idempotent){const csrf=String(getCsrfToken()||"");if(csrf)headers.set("x-csrf-token",csrf)}
        try{
          let result;
          if(idempotent){
            result=await probeIdempotentTransports(logicalTarget,fetchOptions,method,headers,controller.signal,requestId,requestTimeoutMs);
          }else{
            if(authCredentialMutation)await probeAuthMutationTransport(logicalTarget,fetchOptions,method,headers,controller.signal,requestId);
            result=await fetchApi(transportApiUrl(logicalTarget,mutationTransport(logicalTarget)),fetchOptions,method,headers,controller.signal);
          }
          clearTimeout(timer);
          if(parentSignal?.aborted)throw parentAbortError(parentSignal);
          const {response,data}=result;
          if(response.ok&&authPath==="/api/auth/register"){
            const credentials=authBodyCredentials(options.body);
            if(credentials){
              const confirmation=await confirmRegistration(logicalTarget,credentials,requestId);
              if(confirmation.kind==="success"){
                pendingRegistrationLogin={email:credentials.email,data:confirmation.data,error:null,expiresAt:Date.now()+5000};
                return {...data,credentialConfirmed:true};
              }
              if(confirmation.kind==="workspace"){
                pendingRegistrationLogin={email:credentials.email,data:null,error:confirmation.error,expiresAt:Date.now()+5000};
                return data;
              }
              if(confirmation.kind==="invalid"){
                const confirmationData={error:"registration_not_confirmed"};
                throw new ApiError(friendlyMessage(409,confirmationData),{status:409,code:"registration_not_confirmed",requestId,data:confirmationData});
              }
              const confirmationData={error:"registration_confirmation_unavailable"};
              throw new ApiError(friendlyMessage(503,confirmationData),{status:503,code:"registration_confirmation_unavailable",requestId,data:confirmationData});
            }
            return data;
          }
          if(response.status===401){try{onUnauthorized()}catch{}}
          if(response.ok)return data;
          const routeChanged=authCredentialMutation&&transportRouteRejected(response);
          const err=routeChanged
            ?new ApiError("The sign-in service route changed before the request completed. Refresh and try again. The account request was not automatically repeated.",{status:response.status,code:"auth_transport_changed",requestId,data})
            :new ApiError(friendlyMessage(response.status,data),{status:response.status,code:String(data?.error||"request_failed"),requestId,data});
          if(safeRetry&&attempt+1<attempts&&[425,429,502,503,504].includes(response.status)){lastError=err;await sleep(200*(attempt+1));continue}
          throw err;
        }catch(error){
          clearTimeout(timer);
          if(parentSignal?.aborted)throw new ApiError("Request cancelled.",{status:0,code:"aborted",requestId});
          // Fetch may reject an abort's string reason or a TypeError instead of
          // an AbortError. After caller cancellation above, our aborted signal
          // is authoritative evidence that this request's deadline expired.
          const timedOut=controller.signal.aborted||error?.name==="AbortError";
          const err=error instanceof ApiError?error:new ApiError(timedOut?"The request timed out. Please retry.":"Network connection failed. Check connectivity and retry.",{status:0,code:timedOut?"timeout":"network_error",requestId});
          if(!idempotent&&safeRetry&&attempt+1<attempts&&!(error instanceof ApiError)){lastError=err;await sleep(200*(attempt+1));continue}
          try{console.error("BW API request failed",JSON.stringify({path:new URL(logicalTarget).pathname,method,status:err.status,code:err.code,requestId,transport:idempotent?preferredTransport:mutationTransport(logicalTarget),attempt:attempt+1,timeoutMs:requestTimeoutMs}));onError(err,{url:logicalTarget,method,requestId})}catch{}
          throw err;
        }finally{
          clearTimeout(timer);
          parentSignal?.removeEventListener?.("abort",abortFromParent);
        }
      }
      throw lastError||new ApiError("Request failed",{requestId});
    }
    const centralBinaryFetch=fetch;
    /**
     * Bounded same-origin raw-response transport for authenticated binary APIs.
     * This is the ONLY browser module permitted to make real fetch calls.
     * GET may probe transports; mutations send once to the last verified route.
     * The consumer must enforce its own streamed response size/mime bounds.
     */
    async function requestRaw(url,options={}){
      const logicalTarget=apiUrl(url),method=String(options.method||"GET").toUpperCase();
      if(!["GET","HEAD","POST","PUT","PATCH","DELETE"].includes(method))
        throw new ApiError("Unsupported upload method.",{code:"invalid_api_method"});
      const idempotent=method==="GET"||method==="HEAD";
      const transport=mutationTransport(logicalTarget);
      const attempts=idempotent?transportCandidates(logicalTarget):[
        {name:transport,url:transportApiUrl(logicalTarget,transport)}
      ];
      const timeout=options.timeoutMs==null?timeoutMs:
        Math.max(1000,Math.min(120000,Number(options.timeoutMs)||timeoutMs));
      const headers=new Headers(options.headers||{});
      if(!headers.has("accept"))headers.set("accept","application/json, image/png, application/pdf");
      if(!idempotent){
        const csrf=String(getCsrfToken()||"");
        if(csrf)headers.set("x-csrf-token",csrf);
      }
      let firstError=null;
      for(let index=0;index<attempts.length;index++){
        const candidate=attempts[index],controller=new AbortController();
        const timer=setTimeout(()=>controller.abort("timeout"),timeout);
        const optionsRaw={method,headers,body:options.body,
          credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal};
        try{
          // Use the one centrally owned browser fetch primitive. This raw
          // transport intentionally does not create a third independent fetch path.
          const response=await centralBinaryFetch(candidate.url,optionsRaw);
          if(idempotent&&transportRouteRejected(response)&&index<attempts.length-1){
            try{await response.body?.cancel?.()}catch{}
            continue;
          }
          preferredTransport=candidate.name;
          if(response.status===401)try{onUnauthorized()}catch{}
          return response;
        }catch(error){
          if(!firstError)firstError=error;
          if(!idempotent||index===attempts.length-1)break;
        }finally{clearTimeout(timer)}
      }
      throw new ApiError(firstError?.name==="AbortError"?"Binary request timed out.":"Secure same-origin request failed.",{
       code:firstError?.name==="AbortError"?"timeout":"network_error"
      });
    }
    async function uploadPresigned(url,{body,contentType="application/octet-stream",timeout=timeoutMs}={}){
      const target=uploadUrl(url),controller=new AbortController(),timer=setTimeout(()=>controller.abort("timeout"),timeout);
      try{
        const response=await fetch(target,{method:"PUT",headers:{"content-type":String(contentType||"application/octet-stream")},body,credentials:"omit",signal:controller.signal,redirect:"error",referrerPolicy:"no-referrer"});
        if(response.ok)return {ok:true,status:response.status};
        throw new ApiError(`Secure file upload failed (${response.status}).`,{status:response.status,code:"presigned_upload_failed"});
      }catch(error){
        const err=error instanceof ApiError?error:new ApiError(error?.name==="AbortError"?"Secure file upload timed out. Please retry.":"Secure file upload failed. Check connectivity and retry.",{status:0,code:error?.name==="AbortError"?"upload_timeout":"upload_network_error"});
        try{console.error("BW presigned upload failed",{status:err.status,code:err.code})}catch{}
        throw err;
      }finally{clearTimeout(timer)}
    }
    return Object.freeze({request,requestRaw,uploadPresigned});
  }
  global.BW=global.BW||{};global.BW.api=Object.freeze({ApiError,createClient});
})(window);

(function loadOwnerWhatsAppPrepare(global){
  "use strict";
  if(!global.document||global.document.querySelector('script[data-thebe-owner-whatsapp-prepare]'))return;
  const script=global.document.createElement("script");
  script.src="/js/owner-whatsapp-prepare.js";
  script.defer=true;
  script.dataset.thebeOwnerWhatsappPrepare="20260914a";
  (global.document.head||global.document.documentElement).append(script);
})(window);
