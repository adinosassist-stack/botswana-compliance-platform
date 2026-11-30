(()=>{
"use strict";const resetFragment=String(location.hash||"");if(resetFragment.startsWith("#reset_token=")){history.replaceState(null,"",location.pathname+location.search);location.replace("/reset-password.html"+resetFragment);return}
const $=id=>document.getElementById(id);
const form=$("authForm"),heading=$("authHeading"),intro=$("authIntro"),loginTab=$("loginTab"),registerTab=$("registerTab"),companyField=$("companyNameField"),company=$("authCompany"),email=$("authEmail"),password=$("authPassword"),workspaceField=$("workspaceField"),workspace=$("authWorkspace"),submit=$("authSubmit"),status=$("authError"),holdNotice=$("registrationHoldNotice"),signedNotice=$("signedNotice"),google=$("googleAuthButton"),facebook=$("facebookAuthButton");
const LEGAL_VERSION="2026-11-29";
let legalWrap=null,legalConsent=null;
function ensureLegalUi(){
 if(!form)return;
 legalWrap=document.getElementById("authLegalConsent");
 if(!legalWrap){
  legalWrap=document.createElement("div");legalWrap.id="authLegalConsent";legalWrap.hidden=true;legalWrap.style.marginTop="14px";legalWrap.style.padding="11px 12px";legalWrap.style.border="1px solid #e5e5e1";legalWrap.style.borderRadius="11px";legalWrap.style.background="#fafbf9";
  const label=document.createElement("label");label.htmlFor="authLegalAccept";label.style.display="flex";label.style.alignItems="flex-start";label.style.gap="9px";label.style.margin="0";label.style.fontSize="11px";label.style.fontWeight="600";label.style.lineHeight="1.5";label.style.color="#5c6661";
  legalConsent=document.createElement("input");legalConsent.id="authLegalAccept";legalConsent.type="checkbox";legalConsent.style.width="auto";legalConsent.style.minHeight="0";legalConsent.style.margin="3px 0 0";legalConsent.setAttribute("aria-describedby","authLegalCopy");
  const copy=document.createElement("span");copy.id="authLegalCopy";copy.append("I agree to the ");
  const terms=document.createElement("a");terms.href="/terms/";terms.target="_blank";terms.rel="noopener";terms.textContent="Terms of Service";terms.style.color="#0b66d6";
  const and=document.createTextNode(" and acknowledge the ");
  const privacy=document.createElement("a");privacy.href="/privacy/";privacy.target="_blank";privacy.rel="noopener";privacy.textContent="Privacy Notice";privacy.style.color="#0b66d6";
  copy.append(terms,and,privacy,document.createTextNode(` (version ${LEGAL_VERSION}).`));label.append(legalConsent,copy);legalWrap.append(label);form.insertBefore(legalWrap,submit);
 }else legalConsent=document.getElementById("authLegalAccept");
 const card=form.closest(".card");
 if(card&&!document.getElementById("authTrustLinks")){
  const trust=document.createElement("p");trust.id="authTrustLinks";trust.className="tiny";
  const trustLinks=[["Trust Center","/trust/"],["Security","/security/"],["Privacy","/privacy/"],["Terms","/terms/"]];
  trustLinks.forEach(([label,href],index)=>{if(index)trust.append(document.createTextNode(" · "));const link=document.createElement("a");link.href=href;link.textContent=label;trust.append(link)});
  card.append(trust);
 }
}
ensureLegalUi();
if(status){status.setAttribute("role","status");status.setAttribute("aria-live","polite");status.setAttribute("aria-atomic","true")}
const encoder=new TextEncoder();
const client=window.BW?.api?.createClient?.({getCsrfToken:()=>"",onUnauthorized:()=>{},onError:()=>{}});
const params=new URLSearchParams(location.search);
const allowedPlans=new Set(["starter","business","pro","network","partner"]);
let mode="login";
let pendingRegistrationEntry=params.get("mode")==="register";
let registrationMode="invalid";
let busy=false;
// A deep link must not submit either mode before its registration policy is known.
registerTab.hidden=true;
if(pendingRegistrationEntry){submit.disabled=true;setStatus("Checking registration availability…","good")}
function safeNext(){const raw=String(params.get("next")||"/app/").trim();if(!raw.startsWith("/")||raw.startsWith("//")||/[\\\\\u0000-\u001f\u007f]/.test(raw))return "/app/";try{const parsed=new URL(raw,location.origin);return parsed.origin===location.origin&&parsed.pathname.startsWith("/")?parsed.pathname+parsed.search+parsed.hash:"/app/"}catch{return "/app/"}}
const next=safeNext();
function selectedPlan(){const plan=String(params.get("plan")||"business");return allowedPlans.has(plan)?plan:"business"}
function setStatus(message,type="bad"){status.textContent=String(message||"");status.className=`status show${type==="good"?" good":""}`}
function clearStatus(){status.textContent="";status.className="status"}
function setMode(nextMode){
 mode=nextMode==="register"?"register":"login";clearStatus();workspaceField.hidden=true;workspace.replaceChildren();
 const registering=mode==="register";
 companyField.hidden=!registering;password.autocomplete=registering?"new-password":"current-password";
 if(legalWrap){legalWrap.hidden=!registering;if(!registering&&legalConsent)legalConsent.checked=false}
 heading.textContent=registering?"Create your account":"Sign in";
 intro.textContent=registering?(registrationMode==="cohort"?"Registration is limited to the approved launch cohort. Use your approved email.":"Start a 14-day Thebe Desk workspace trial."):"Open your private Thebe Desk workspace.";
 submit.textContent=registering?"Create account & workspace":"Sign in";
 loginTab.classList.toggle("active",!registering);registerTab.classList.toggle("active",registering);
 loginTab.setAttribute("aria-selected",String(!registering));registerTab.setAttribute("aria-selected",String(registering));
 if(registering&&(registrationMode==="hold"||registrationMode==="invalid")){setMode("login");setStatus("New account registration is temporarily unavailable. Existing customers can still sign in.");}
}
async function api(path,options={}){if(!client)throw new Error("Authentication service is not ready. Reload and try again.");return client.request(path,options)}
function leadingZeroBits(bytes,bits){let remaining=Number(bits)||0;for(const value of bytes){if(remaining<=0)return true;const take=Math.min(8,remaining);if((value>>(8-take))!==0)return false;remaining-=take}return remaining<=0}
async function solveRegistrationProof(){
 const challenge=await api("/api/auth/registration-proof/challenge",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
 const token=String(challenge?.token||""),difficulty=Number(challenge?.difficulty||0);
 if(!token||difficulty<8||difficulty>16)throw new Error("Registration protection is not ready. Reload and try again.");
 for(let counter=0;counter<=500000;counter++){
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(`${token}:${counter}`)));
  if(leadingZeroBits(digest,difficulty))return JSON.stringify({challenge:token,counter,honeypot:""});
  if(counter&&counter%512===0)await new Promise(resolve=>setTimeout(resolve,0));
 }
 throw new Error("Registration protection could not complete. Reload and try again.")
}
function showWorkspaceChoices(error){
 const choices=Array.isArray(error?.data?.workspaces)?error.data.workspaces:[];
 if(!choices.length)return false;
 workspace.replaceChildren();
 for(const item of choices){const tenantId=String(item?.tenantId||"").trim();if(!tenantId)continue;const option=document.createElement("option");option.value=tenantId;option.textContent=String(item?.tenantName||item?.name||item?.companyName||"Workspace")+(item?.role==="manager"?" — Manager":item?.role==="owner"?" — Owner":" — "+String(item?.role||"Member"));workspace.append(option)}
 if(!workspace.options.length){workspaceField.hidden=true;setStatus("No accessible workspace was returned. Contact your workspace owner.");return false}
 workspaceField.hidden=false;setStatus("Choose the workspace you want to open.","good");workspace.focus();return true;
}
async function login(payload){
 const data=await api("/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
 if(data?.ok===false)throw new Error(data?.message||"Sign in failed.");
 // Only a server-issued, exact allowlisted path may override the user's next page.
 location.replace(data?.landingPath==="/manager-invite/dashboard/"?"/manager-invite/dashboard/":next);return data;
}
async function requestRecovery(address){try{await api("/api/auth/password-reset/request",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:address})});return true}catch{return false}}
async function registerAccount(payload){
 if(registrationMode!=="open"&&registrationMode!=="cohort")throw new Error("Registration is currently unavailable.");
 setStatus("Step 1 of 3: Checking registration security…","good");
 const proof=await solveRegistrationProof();
 setStatus("Step 2 of 3: Creating your workspace…","good");
 try{
  await api("/api/auth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...payload,turnstileToken:proof,legalAcceptance:{version:LEGAL_VERSION,accepted:true}})});
 }catch(error){
  // A timeout or failed credential confirmation cannot prove that creation did not happen.
  // Switch to sign-in before any further registration attempt; never re-POST automatically.
  if(["registration_confirmation_unavailable","registration_not_confirmed","timeout","network_error","auth_transport_changed","auth_transport_unavailable"].includes(String(error?.code||""))){
   setMode("login");
   throw new Error("We couldn't confirm whether your workspace was created. Sign in first to check your account, or use Forgot password.");
  }
  throw error;
 }
 // Registration is already committed. Any login failure must retry sign-in, never re-create a workspace.
 setMode("login");
 setStatus("Step 3 of 3: Opening your workspace…","good");
 try{await login({email:payload.email,password:payload.password})}
 catch(error){
  if(error?.code==="workspace_selection_required"){
   const choices=Array.isArray(error?.data?.workspaces)?error.data.workspaces:[];
   const preferred=choices.find(item=>String(item?.role||"")==="owner")||choices[0];
   if(preferred?.tenantId){await login({email:payload.email,password:payload.password,tenantId:String(preferred.tenantId)});return}
  }
  if(error?.code==="invalid_credentials"){
   const requested=await requestRecovery(payload.email);
   throw new Error(requested?"This email may already have an account. Password recovery instructions have been requested.":"This email may already have an account. Use Forgot password, then sign in.")
  }
  throw new Error("Your workspace was created, but automatic sign-in did not finish. Choose Sign in to retry without creating another account.");
 }
}
async function loadCapabilities(){
 const [policyResult,providersResult]=await Promise.allSettled([api("/api/auth/registration-policy"),api("/api/auth/oauth/providers")]);
 const policy=policyResult.status==="fulfilled"?policyResult.value:null;registrationMode=["hold","cohort","open"].includes(String(policy?.mode))?String(policy.mode):"invalid";
 document.documentElement.classList.remove("registration-hold","registration-cohort","registration-open","registration-invalid");document.documentElement.classList.add(`registration-${registrationMode}`);
 const registrationAvailable=registrationMode==="open"||registrationMode==="cohort";registerTab.hidden=!registrationAvailable;holdNotice.classList.toggle("show",!registrationAvailable);
 const providers=providersResult.status==="fulfilled"?providersResult.value:{};google.hidden=providers?.google!==true;facebook.hidden=providers?.facebook!==true;
 const enterRegistration=pendingRegistrationEntry;
 pendingRegistrationEntry=false;
 if(!busy){
  submit.disabled=false;
  if(enterRegistration)setMode("register");
  else if(mode==="register"&&!registrationAvailable)setMode("login");
 }
}
async function detectExistingSession(){
 try{const data=await api("/api/auth/me");if(data?.user){signedNotice.classList.add("show");const destination=data?.landingPath==="/manager-invite/dashboard/"?"/manager-invite/dashboard/":next;setTimeout(()=>location.replace(destination),120);return true}}catch{}
 return false;
}
async function submitForm(event){
 event.preventDefault();if(busy||pendingRegistrationEntry)return;clearStatus();
 const address=String(email.value||"").trim().toLowerCase(),secret=String(password.value||"");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)){setStatus("Enter a valid email address.");email.focus();return}
 if((mode==="register"&&secret.length<12)||(mode==="login"&&!secret)){setStatus(mode==="register"?"Create a password with at least 12 characters.":"Enter your password to sign in.");password.focus();return}
 if(mode==="register"&&String(company.value||"").trim().length<2){setStatus("Enter a business name with at least 2 characters.");company.focus();return}
 if(mode==="register"&&(!legalConsent||!legalConsent.checked)){setStatus("Agree to the Terms of Service and acknowledge the Privacy Notice to create a workspace.");legalConsent?.focus();return}
 busy=true;submit.disabled=true;form.setAttribute("aria-busy","true");const original=submit.textContent;submit.textContent=mode==="register"?"Securing registration…":"Signing in…";
 try{
  if(mode==="register"){
   const companyName=String(company.value||"").trim();if(companyName.length<2){company.focus();throw new Error("Enter a business name with at least 2 characters.")}
   await registerAccount({companyName,email:address,password:secret,plan:selectedPlan()});
  }else{
   const payload={email:address,password:secret};if(!workspaceField.hidden&&workspace.value)payload.tenantId=workspace.value;
   try{await login(payload)}catch(error){if(error?.code==="workspace_selection_required"&&showWorkspaceChoices(error))return;throw error}
  }
 }catch(error){setStatus(error?.message||"Authentication could not complete. Try again.")}
 finally{busy=false;submit.disabled=false;form.removeAttribute("aria-busy");submit.textContent=mode==="register"?"Create account & workspace":"Sign in";if(original&&mode==="login"&&workspaceField.hidden)submit.textContent="Sign in"}
}
function oauth(provider){if(!["google","facebook"].includes(provider))return;location.assign(`/api/auth/oauth/${provider}/start?next=${encodeURIComponent(next)}`)}
const passwordToggle=$("authPasswordToggle");passwordToggle?.addEventListener("click",()=>{const showing=password.type==="text";password.type=showing?"password":"text";passwordToggle.textContent=showing?"Show":"Hide";passwordToggle.setAttribute("aria-pressed",String(!showing))});
loginTab?.addEventListener("click",()=>{if(busy)return;pendingRegistrationEntry=false;submit.disabled=false;setMode("login")});registerTab?.addEventListener("click",()=>{if(busy||pendingRegistrationEntry)return;setMode("register")});form?.addEventListener("submit",submitForm);google?.addEventListener("click",()=>oauth("google"));facebook?.addEventListener("click",()=>oauth("facebook"));
(async()=>{await loadCapabilities();await detectExistingSession()})().catch(error=>setStatus(error?.message||"Authentication service is temporarily unavailable."));
})();

