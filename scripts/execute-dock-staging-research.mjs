import {createHmac, randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {ACCOUNT, client, validateInputs, verifyActivationReadiness, verifyCurrentDeployment} from './dock-provision-inert-resources.mjs';
import {verifyVoiceServiceAccess, verifyVoiceServiceLifetime, runNativeDockVoiceWindow, createNativeVoiceControlClient, verifyNativeVoiceBindings, VOICE_WINDOW_MS} from './run-dock-voice-window.mjs';
import {runVendorPrivateCheckout,createVendorPrivateInvitation} from './vendor-private-checkout.mjs';
import {DOCK_WORKER, PRIVATE_DOCK_BACKEND} from './dock-hosted-ingress-guard.mjs';
import {runDockDocumentBrowserWindow,selectDocumentWindowTester,createRelease747DirectStorage} from "./run-dock-document-browser-window.mjs";
import {RELEASE_747_DOCUMENT_AUTH,RELEASE_747_CANDIDATE,RELEASE_747_PINS,bindRelease747Profile,verifyRelease747Version} from "./release-747-protected-staging-integration.mjs";
import {COMPATIBLE_DOCUMENT_AUTH} from "./phase0-qa-manifest.mjs";
import {DATABASE as compatibleDatabase,BUCKET as compatibleBucket} from "./ai-export-compatible-staging-profile.mjs";
import {dockActivationStep, hostedDocumentProfileArgs, prepareThenUploadHostedDocument} from "./dock-hosted-document-activation.mjs";
import {describeDockBudgetImportError, runDockStagingResearch} from './run-dock-staging-research.mjs';

const env = process.env;
const repository = 'adinosassist-stack/botswana-compliance-platform';
let hostedPhase = 'dispatch_validation';
const versionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function main() {
  const release747=env.AUTHORIZATION===RELEASE_747_DOCUMENT_AUTH;
  const compatibleDocument = release747 || env.AUTHORIZATION === COMPATIBLE_DOCUMENT_AUTH;
  const hostedDocument = compatibleDocument || env.AUTHORIZATION === 'REHEARSE_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY';
  const documentProxyToken = compatibleDocument?env.AI_EXPORT_COMPATIBLE_STAGING_REMOTE_PROXY_TOKEN:env.AI_EXPORT_STAGING_REMOTE_PROXY_TOKEN;
  const reuseSyntheticOwner = env.AUTHORIZATION === 'REHEARSE_DOCK_WORKERS_AI_REUSE';
  const workersAi = reuseSyntheticOwner || env.AUTHORIZATION === 'REHEARSE_DOCK_WORKERS_AI';
  const vendor = env.AUTHORIZATION === 'REHEARSE_PRIVATE_VENDOR_STAGING_ONLY';
  const deployOnly = vendor || env.AUTHORIZATION === 'DEPLOY_DOCK_PRIVATE_STAGING';
  if (!hostedDocument && !deployOnly && !workersAi && env.AUTHORIZATION !== 'REHEARSE_DOCK_STAGING_RESEARCH') throw new Error('Protected rehearsal authorization required');
  const workspacePin = env.DOCK_ROLLBACK_WORKSPACE_VERSION;
  const backendPin = env.DOCK_ROLLBACK_BACKEND_VERSION;
  if ((workspacePin || backendPin) &&
      (!versionPattern.test(workspacePin ?? '') || !versionPattern.test(backendPin ?? ''))) {
    throw new Error('Both exact rollback versions are required for a post-deployment rehearsal');
  }
  if(release747&&(!env.DOCK_RELEASE_747_SEAL_PATH||!env.DOCK_RELEASE_747_CONSOLIDATED_SEAL_PATH||workspacePin!==RELEASE_747_PINS.workspace||backendPin!==RELEASE_747_PINS.backend))throw Error("release_747_exact_seal_and_rollback_required");
  const voiceDeployment = env.DOCK_ENABLE_PRIVATE_VOICE === 'true';
  const release735Voice = env.DOCK_RELEASE_735_VOICE === 'true';
  if (release735Voice && (!voiceDeployment || !deployOnly || !env.DOCK_RELEASE_735_SEAL_PATH)) {
    throw Error('Release 735 sealed voice requires the exact protected voice dispatch and seal');
  }
  const chatOnly = env.DOCK_CHAT_ONLY === 'true';
  if (hostedDocument && (chatOnly || voiceDeployment || !workspacePin || !backendPin || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_TRIGGERING_ACTOR !== 'adinosassist-stack' || env.GITHUB_RUN_ATTEMPT !== '1')) throw new Error('Hosted document mode requires its exact one-use owner dispatch, rollback pins and voice disabled');
  if (chatOnly && (deployOnly || workersAi || voiceDeployment)) {
    throw new Error('Chat-only requires the protected OpenAI research workflow with private voice disabled');
  }
  if (workersAi && (voiceDeployment || !workspacePin || !backendPin)) {
    throw new Error('Workers AI rehearsal requires both rollback pins and voice disabled');
  }
  if (vendor && (voiceDeployment || chatOnly || !workspacePin || !backendPin ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_TRIGGERING_ACTOR !== 'adinosassist-stack' ||
      env.GITHUB_RUN_ATTEMPT !== '1' || !env.VENDOR_POP_STAGING_D1_WRITE_TOKEN?.trim() ||
      !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.DOCK_ACCESS_TEAM_ORIGIN ?? ''))) {
    throw Error('Vendor requires a protected one-use staging dispatch, Access, invitation and both rollback pins');
  }
  if (voiceDeployment) {
    if (!deployOnly || !workspacePin || !backendPin || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_TRIGGERING_ACTOR !== 'adinosassist-stack' || env.GITHUB_RUN_ATTEMPT !== '1') {
      throw new Error('Private voice requires deploy-private-dock and both rollback versions');
    }
    if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.DOCK_ACCESS_TEAM_ORIGIN ?? '')) {
      throw new Error('DOCK_STAGING_ACCESS_TEAM_ORIGIN is missing or invalid');
    }
    if ((env.DOCK_VOICE_OPENAI_KEY?.trim().length ?? 0) <= 20) {
      throw new Error('DOCK_STAGING_VOICE_OPENAI_KEY is missing or too short');
    }
    if (!/^dock-test-[a-f0-9]{64}$/.test(env.DOCK_VOICE_INVITATION?.trim() ?? '')) {
      throw new Error('DOCK_STAGING_VOICE_INVITATION must be dock-test- followed by 64 lowercase hex characters');
    }
  }
  if ((reuseSyntheticOwner || hostedDocument) && !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.DOCK_ACCESS_TEAM_ORIGIN ?? '')) {
    throw new Error('Native reuse requires the exact Dock Access team origin');
  }
  const voice = voiceDeployment || (!hostedDocument && !chatOnly && !deployOnly && !workersAi && Boolean(env.DOCK_VOICE_OPENAI_KEY));
  if (voice && !workspacePin) throw new Error("Voice rehearsal requires exact deployed rollback versions");
  hostedPhase = 'input_validation';
  const emails = validateInputs({...env, AUTHORIZATION: 'PREFLIGHT_DOCK_STAGING_ACTIVATION'});
  const serviceAuth = env.DOCK_RESEARCH_SERVICE_TOKEN_ID ? {
    tokenId: env.DOCK_RESEARCH_SERVICE_TOKEN_ID,
    clientId: env.DOCK_RESEARCH_SERVICE_CLIENT_ID,
    clientSecret: env.DOCK_RESEARCH_SERVICE_CLIENT_SECRET,
  } : undefined;
  hostedPhase = 'credential_validation';
  const invalidCredentials = [];
  if (!env.GH_TOKEN?.trim()) invalidCredentials.push('GITHUB_TOKEN');
  if (!env.DOCK_WORKER_WRITE_TOKEN?.trim()) invalidCredentials.push('DOCK_STAGING_BOOTSTRAP_CLOUDFLARE_TOKEN');
  if (!vendor && !workersAi && !env.DOCK_RESEARCH_OPENAI_KEY?.trim()) invalidCredentials.push('DOCK_STAGING_RESEARCH_OPENAI_KEY');
  if (!deployOnly || voiceDeployment || vendor) {
    if (serviceAuth) {
      if (!versionPattern.test(serviceAuth.tokenId)) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_TOKEN_ID');
      const validServiceCredential = value => /^[a-zA-Z0-9_.-]{16,256}$/.test(value ?? '');
      if (!validServiceCredential(serviceAuth.clientId)) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_CLIENT_ID');
      if (!validServiceCredential(serviceAuth.clientSecret)) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_CLIENT_SECRET');
    } else if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(env.DOCK_RESEARCH_ACCESS_TOKEN ?? '')) {
      invalidCredentials.push('DOCK_STAGING_RESEARCH_ACCESS_TOKEN (or configure the Access service token ID and credentials)');
    }
  }
  if((voiceDeployment || vendor) && !serviceAuth) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_TOKEN_ID');
  if(hostedDocument){
    if(!serviceAuth)invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_TOKEN_ID');
    selectDocumentWindowTester(emails,env.DOCK_DOCUMENT_TESTER_SLOT);
    if(!release747&&!documentProxyToken?.trim())invalidCredentials.push(compatibleDocument?'AI_EXPORT_COMPATIBLE_STAGING_REMOTE_PROXY_TOKEN':'AI_EXPORT_STAGING_REMOTE_PROXY_TOKEN');
    if(!env.AI_EXPORT_STAGING_D1_READ_TOKEN?.trim()||(!release747&&env.AI_EXPORT_STAGING_D1_READ_TOKEN===documentProxyToken))invalidCredentials.push('separate AI_EXPORT_STAGING_D1_READ_TOKEN');
    if(compatibleDocument){
      if(!env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN?.trim())invalidCredentials.push('AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN');
      const distinct=release747
        ?new Set([env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN,env.AI_EXPORT_STAGING_D1_READ_TOKEN,env.CLOUDFLARE_API_TOKEN,env.DOCK_WORKER_WRITE_TOKEN]).size===4
        :new Set([documentProxyToken,env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN,env.AI_EXPORT_STAGING_D1_READ_TOKEN,
          env.AI_EXPORT_STAGING_REMOTE_PROXY_TOKEN,env.CLOUDFLARE_API_TOKEN,env.DOCK_WORKER_WRITE_TOKEN]).size===6;
      if(!distinct)invalidCredentials.push('distinct compatible storage credentials');
    }
  }
  if (invalidCredentials.length) {
    if(hostedDocument) console.error(JSON.stringify({phase:'document_window_credential_validation_failed',invalidFields:invalidCredentials}));
    throw new Error('Protected Dock rehearsal credentials are missing or malformed: ' + invalidCredentials.join(', '));
  }

  async function assertMain() {
    const response = await fetch('https://api.github.com/repos/' + repository + '/git/ref/heads/main', {
      headers: {Authorization: 'Bearer ' + env.GH_TOKEN},
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      throw new Error('Could not verify protected main for Dock rehearsal (GitHub HTTP ' + response.status + ')');
    }
    const actualSha = (await response.json()).object?.sha;
    if (typeof actualSha !== 'string' || !/^[a-f0-9]{40}$/.test(actualSha)) {
      throw new Error('GitHub did not return a valid main commit for Dock rehearsal');
    }
    if (actualSha !== env.EXPECTED_SHA) {
      throw new Error('Protected main moved before Dock rehearsal');
    }
  }

  const sessionSecret = randomBytes(32).toString('hex');
  const api = client(env.CLOUDFLARE_API_TOKEN);
  const directory = mkdtempSync(join(tmpdir(), 'dock-research-'));
  let release747Overlay;
  const files = {};
  const attempted = new Set();
  const childEnv = {
    PATH: env.PATH,
    CI: 'true',
    WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    CLOUDFLARE_API_TOKEN: env.DOCK_WORKER_WRITE_TOKEN,
  };

  function runCommand(stage, executable, args, options) {
    try {
      return execFileSync(executable, args, options);
    } catch (error) {
      // Subprocess output and arguments can contain sensitive configuration.
      const reason = error.code === 'ETIMEDOUT'
        ? 'timed out'
        : Number.isInteger(error.status) ? 'exit status ' + error.status : 'execution error';
      const providerCodes = stage.endsWith('Worker version upload')
        ? [...new Set([error.stdout, error.stderr].join('\n').match(/\[code: [0-9]{4,6}\]/g) ?? [])]
        : [];
      const details = [reason, ...providerCodes.slice(0, 3)].join(', ');
      throw new Error('Dock ' + stage + ' failed (' + details + ')');
    }
  }

  function wrangler(stage, ...args) {
    return runCommand(stage, process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), ...args], {
      env: childEnv,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 90000,
    });
  }

  async function importBudgetSchema({databaseId, sql}) {
    if (databaseId !== "c63255cf-c589-4f6b-99c7-2d2e437566b5") {
      throw new Error("Isolated Dock staging database required for budget import");
    }
    const config = join(directory, "budget-import.json");
    const file = join(directory, "budget-schema.sql");
    writeFileSync(config, JSON.stringify({
      account_id: ACCOUNT,
      d1_databases: [{
        binding: "AI_BUDGET_DB",
        database_name: "bw-dock-hosted-synthetic-staging",
        database_id: databaseId,
      }],
    }), {mode: 0o600});
    writeFileSync(file, sql, {mode: 0o600});
    await assertMain();
    try {
      execFileSync(process.execPath, [
        resolve("node_modules/wrangler/bin/wrangler.js"), "d1", "execute", "AI_BUDGET_DB",
        "--config", config, "--remote", "--file", file, "--yes",
      ], {
        env: {...childEnv, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN},
        stdio: ["ignore", "pipe", "pipe"], timeout: 90000,
      });
    } catch (error) {
      throw new Error(describeDockBudgetImportError(error));
    }
  }

  async function activate({suffix, accessAudience, nativeReuse, documentWindow, voiceDeadline, voiceControl, sealedAssets}) {
    const versions = {};
    // Hosted document activations use the same exact profile inputs as the
    // credential-free PR qualification. Preserve other Dock modes unchanged.
    const step = (role, name, execute, options) => documentWindow
      ? dockActivationStep(role, name, execute, options) : execute();
    const prepare = async role => {
      const config = join(directory, role + '.json');
      const secretsPath = join(directory, role + '-secrets.json');
      const admissionArgs = (vendor || voiceDeployment || nativeReuse || documentWindow) && role === 'workspace'
        ? ['--access-team-origin', env.DOCK_ACCESS_TEAM_ORIGIN, '--access-audience', accessAudience]
        : [];
      if (nativeReuse && role === 'workspace') admissionArgs.push('--native-run-id',nativeReuse.runId,'--native-deadline',String(nativeReuse.deadline));
      if (vendor) admissionArgs.push('--vendor-deadline', String(voiceDeadline));
      const profileArgs = documentWindow
        ? hostedDocumentProfileArgs(role, suffix, documentWindow.deadline, env.DOCK_ACCESS_TEAM_ORIGIN, accessAudience, compatibleDocument)
        : ['scripts/build-dock-staging-research-config.py', role, suffix, ...(voice ? ['--voice'] : []), ...(workersAi ? ['--workers-ai'] : []), ...admissionArgs];
      const profileOptions = {env: {PATH: env.PATH}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000};
      const profile = await step(role, 'profile_build', () => documentWindow
        ? execFileSync('python3', profileArgs, profileOptions)
        : runCommand(role + ' profile build', 'python3', profileArgs, profileOptions), {command: true});
      const secrets = {SESSION_SECRET: sessionSecret};
      if (nativeReuse && role === 'workspace') Object.assign(secrets,{
        DOCK_NATIVE_REUSE_CONTROL:nativeReuse.control,
        DOCK_NATIVE_REUSE_SESSION_HASH:nativeReuse.hash,
        DOCK_NATIVE_REUSE_CSRF:nativeReuse.csrf,
      });
      if(documentWindow&&role==='backend'&&release747)secrets.DOCK_DOCUMENT_WINDOW_CONTROL=documentWindow.control;
      if(documentWindow&&role==='workspace')Object.assign(secrets,{
        DOCK_DOCUMENT_WINDOW_INVITATION:documentWindow.invitation,
        DOCK_DOCUMENT_WINDOW_TESTER_EMAIL:documentWindow.testerEmail,
        DOCK_DOCUMENT_WINDOW_CONTROL:documentWindow.control,
        DOCK_DOCUMENT_WINDOW_SESSION_HASH:documentWindow.hash,
        DOCK_DOCUMENT_WINDOW_CSRF:documentWindow.csrf,
      });
      if (!vendor && !workersAi && role === 'backend') secrets.OPENAI_API_KEY = env.DOCK_RESEARCH_OPENAI_KEY;
      if (voice && role === 'workspace') secrets.OPENAI_API_KEY = env.DOCK_VOICE_OPENAI_KEY;
      if (voiceControl && role === 'workspace') Object.assign(secrets,{
        DOCK_VOICE_WINDOW_CONTROL:voiceControl.control,
        DOCK_VOICE_WINDOW_SESSION_HASH:voiceControl.hash,
        DOCK_VOICE_WINDOW_CSRF:voiceControl.csrf,
      });
      await step(role, 'profile_write', () => {
        let output = profile;
        if (!vendor && voiceDeadline !== undefined && role === 'workspace') {
          const bounded = JSON.parse(profile);
          Object.assign(bounded.vars, {
            DOCK_STAGING_VOICE_WINDOW_DEADLINE: String(voiceDeadline),
            THEBE_LIVE_VOICE_MAX_SESSION_SECONDS: '60',
            THEBE_LIVE_VOICE_MAX_STARTS_PER_HOUR: '1',
            THEBE_LIVE_VOICE_MAX_USER_STARTS_PER_HOUR: '1',
          });
          if (voiceControl) {
            if (bounded.assets?.directory !== resolve('public') ||
                bounded.assets?.binding !== 'ASSETS' || bounded.assets?.run_worker_first !== true ||
                Boolean(sealedAssets) !== release735Voice)
              throw Error('native_voice_asset_binding_mismatch');
            bounded.vars.DOCK_VOICE_WINDOW_NATIVE = 'true';
            if (release735Voice) bounded.assets.directory = sealedAssets;
          }
          output = JSON.stringify(bounded);
        }
        if(release747){
          if(!documentWindow||!release747Overlay)throw Error("release_747_overlay_required");
          output=JSON.stringify(bindRelease747Profile(JSON.parse(output),role,release747Overlay,env.DOCK_ACCESS_TEAM_ORIGIN,accessAudience));
        }
        writeFileSync(config, output, {mode: 0o600});
        writeFileSync(secretsPath, JSON.stringify(secrets), {mode: 0o600});
        files[role] = config;
      });
      return {config, secretsPath};
    };
    const upload = async (role, {config, secretsPath}) => {
      await step(role, 'main_before_upload', assertMain);
      if(release747&&documentWindow.deadline-Date.now()<90000)throw Error('release_747_window_too_short');
      if (release735Voice && voiceControl && role === 'workspace') {
        runCommand('Release 735 sealed asset readback','python3',[
          'scripts/qualify-release-735-staging-assets.py',env.DOCK_RELEASE_735_SEAL_PATH,'--verify-assets',sealedAssets
        ],{env:{PATH:env.PATH},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000});
      }
      const uploadArgs = ['versions', 'upload', '--config', config, '--secrets-file', secretsPath];
      const output = await step(role, 'version_upload', () => documentWindow
        ? execFileSync(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), ...uploadArgs], {
          env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90000,
        }) : wrangler(role + ' Worker version upload', ...uploadArgs), {command: true});
      versions[role] = await step(role, 'version_readback', () => {
        rmSync(secretsPath);
        const id = output.match(/Worker Version ID:\s*([a-f0-9-]+)/)?.[1];
        if (!versionPattern.test(id ?? '')) throw new Error('Dock Worker upload did not report a version');
        return id;
      });
    };
    if (documentWindow) {
      await prepareThenUploadHostedDocument({prepare, upload});
    } else {
      for (const role of ['backend', 'workspace']) await upload(role, await prepare(role));
    }
    // Both 747 uploaded versions must attest isolated resource bindings before either receives traffic.
    if(release747){
      for(const role of ["backend","workspace"]){
        const worker=role==="workspace"?DOCK_WORKER:PRIVATE_DOCK_BACKEND;
        const version=(await api("GET","/accounts/"+ACCOUNT+"/workers/scripts/"+worker+"/versions/"+versions[role])).result;
        verifyRelease747Version(role,version,versions[role]);
      }
    }
    // A voice run must inspect both uploaded versions before either receives traffic.
    if (voiceControl && !vendor) {
      for (const role of ['backend', 'workspace']) {
        const worker = role === 'workspace' ? DOCK_WORKER : PRIVATE_DOCK_BACKEND;
        const path = '/accounts/' + ACCOUNT + '/workers/scripts/' + worker;
        const version = (await api('GET', path + '/versions/' + versions[role])).result;
        verifyNativeVoiceBindings(role, version.resources?.bindings);
      }
    }
    for (const role of ['backend', 'workspace']) {
      await step(role, 'main_before_deploy', assertMain);
      if (vendor || voiceControl || release747) {
        const worker = role === 'workspace' ? DOCK_WORKER : PRIVATE_DOCK_BACKEND;
        const path = '/accounts/' + ACCOUNT + '/workers/scripts/' + worker;
        if (vendor) {
          const version = (await api('GET', path + '/versions/' + versions[role])).result;
          const {verifyVendorBindings} = await import('./vendor-dock-fixture.mjs');
          verifyVendorBindings(role, version.resources?.bindings);
        }
        const current = (await api('GET', path + '/deployments')).result;
        verifyCurrentDeployment(current, role === 'workspace' ? workspacePin : backendPin);
      }
      if(release747&&documentWindow.deadline-Date.now()<90000)throw Error('release_747_window_too_short');
      attempted.add(role);
      const deployArgs = ['versions', 'deploy', versions[role] + '@100%', '--config', files[role], '--yes'];
      await step(role, 'version_deploy', () => documentWindow
        ? execFileSync(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), ...deployArgs], {
          env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90000,
        }) : wrangler(role + ' Worker version deploy', ...deployArgs), {command: true});
    }
    return versions;
  }

  async function restore(versions, roles = ['workspace', 'backend']) {
    const failed = [];
    for (const role of roles) {
      if (!attempted.has(role)) continue;
      try {
        wrangler(role + ' Worker rollback', 'rollback', versions[role], '--config', files[role], '--yes');
        attempted.delete(role);
      } catch {
        failed.push(role);
      }
    }
    if (failed.length) throw new Error('Dock rollback failed for ' + failed.join(', '));
  }

  try {
    if(hostedDocument){
      if(release747){
        // Under repository root so the sealed modules resolve the existing locked dependencies.
        // The temporary overlay contains no credentials; protected configs/secrets remain in the runner temp directory.
        release747Overlay=mkdtempSync(resolve(".release747-staging-"));
        const receipt=JSON.parse(runCommand("Release 747 verify and derive staging tree","python3",["scripts/prepare-release-747-protected-staging-integration.py",env.DOCK_RELEASE_747_SEAL_PATH,release747Overlay,"--consolidated",env.DOCK_RELEASE_747_CONSOLIDATED_SEAL_PATH],{env:{PATH:env.PATH},encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:60000}));
        if(receipt.releaseCandidate!==RELEASE_747_CANDIDATE||receipt.sealArtifact!==18475828894||receipt.sealedFilesUnchanged!==3666||receipt.productionChanges!==false)throw Error("release_747_overlay_receipt_invalid");
        // Resolve the sealed backend against its own exact lock, not main's lock.
        runCommand("Release 747 locked backend dependencies","npm",["ci","--ignore-scripts","--no-audit","--no-fund"],
          {cwd:release747Overlay,env:{PATH:env.PATH,CI:"true"},encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:180000});
        console.log(JSON.stringify({phase:"release_747_staging_overlay",...receipt}));
      }
      if(release747){
        // Use only the existing staging cleanup credential; D1 reads and bucket
        // metadata still use their separate read-only credentials.
        hostedPhase="direct_storage_browser_runner";
        const evidence=await runDockDocumentBrowserWindow({api,readApi:client(env.AI_EXPORT_STAGING_D1_READ_TOKEN),
          storageApi:client(env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN),profile:"compatible",emails,
          testerSlot:env.DOCK_DOCUMENT_TESTER_SLOT,expectedVersion:workspacePin,expectedBackendVersion:backendPin,
          sessionSecret,serviceAuth,assertMain,activate,restore,
          openStorage:scope=>createRelease747DirectStorage({writeApi:client(documentProxyToken),token:documentProxyToken,...scope})});
        console.log(JSON.stringify({...evidence,releaseCandidate:RELEASE_747_CANDIDATE,derivedStagingAdapter:true}));
        return;
      }
      // Reuse the reviewed remote binding configuration, with distinct existing
      // export credentials. Never send the Dock provisioning token to the proxy.
      hostedPhase = 'remote_binding_config_validation';
      const configPath=compatibleDocument?join(directory,'compatible-export-proxy.json'):resolve('cloudflare/wrangler.ai-export-remote-test.json');
      const bucketName=compatibleDocument?compatibleBucket:'bw-ai-exports-staging';
      const databaseId=compatibleDocument?compatibleDatabase:'ee6ddc6b-9de7-43f5-97e8-39442f1d1135';
      const expected={name:'bw-general-ai-staging',account_id:ACCOUNT,compatibility_date:'2026-09-03',workers_dev:false,preview_urls:false,
        d1_databases:[{binding:'AI_EXPORT_DB',database_name:bucketName,database_id:databaseId,remote:true}],
        r2_buckets:[{binding:'EXPORTS',bucket_name:bucketName,remote:true}]};
      if(compatibleDocument)writeFileSync(configPath,JSON.stringify(expected),{mode:0o600,flag:'wx'});
      else if(JSON.stringify(JSON.parse(readFileSync(configPath,'utf8')))!==JSON.stringify(expected))
        throw Error('Hosted document remote binding profile mismatch');
      const storageApi=client(compatibleDocument?env.AI_EXPORT_COMPATIBLE_STAGING_R2_METADATA_TOKEN:documentProxyToken);
      const readApi=client(env.AI_EXPORT_STAGING_D1_READ_TOKEN);
      const original=env.CLOUDFLARE_API_TOKEN;
      try{
        env.CLOUDFLARE_API_TOKEN=documentProxyToken;
        hostedPhase = 'remote_proxy_import';
        const {getPlatformProxy}=await import('wrangler');
        hostedPhase = 'browser_runner';
        const evidence=await runDockDocumentBrowserWindow({api,readApi,storageApi,profile:compatibleDocument?"compatible":"legacy",emails,testerSlot:env.DOCK_DOCUMENT_TESTER_SLOT,
          expectedVersion:workspacePin,expectedBackendVersion:backendPin,sessionSecret,serviceAuth,assertMain,activate,restore,
          openStorage:()=>getPlatformProxy({configPath,remoteBindings:true,persist:false})});
        console.log(JSON.stringify(release747?{...evidence,releaseCandidate:RELEASE_747_CANDIDATE,derivedStagingAdapter:true}:evidence));
      }finally{env.CLOUDFLARE_API_TOKEN=original}
      return;
    }
    if (deployOnly) {
      await assertMain();
      const readiness = {
        api,
        emails,
        expectedVersion: workspacePin || env.DOCK_STAGING_BOOTSTRAP_VERSION_ID,
        expectedBackendVersion: backendPin || undefined,
        serviceTokenId: serviceAuth?.tokenId,
        includeAccessAudience: vendor || voiceDeployment,
      };
      const baseline = await verifyActivationReadiness(readiness);
      console.log(JSON.stringify({rollbackVersions: baseline.rollbackVersions}));
      const suffix = randomBytes(16).toString('hex');
      async function verifyActive(versions) {
        for (const [role, worker] of Object.entries({backend: PRIVATE_DOCK_BACKEND, workspace: DOCK_WORKER})) {
          const path = '/accounts/' + ACCOUNT + '/workers/scripts/' + worker;
          const deployments = await api('GET', path + '/deployments');
          verifyCurrentDeployment(deployments.result, versions[role]);
          const subdomain = (await api('GET', path + '/subdomain')).result;
          if (subdomain?.enabled !== false || subdomain?.previews_enabled !== false) {
            throw new Error('Unexpected public ingress for Dock ' + role);
          }
        }
      }
      const verifyRestored = () => verifyActivationReadiness(readiness);
      const activateStaging = voiceDeadline => activate({suffix, accessAudience: baseline.accessAudience, voiceDeadline});
      const rollback = () => restore(baseline.rollbackVersions);
      if (voiceDeployment || vendor) {
        if (!/^[a-f0-9]{64}$/.test(baseline.accessAudience ?? '')) throw Error('dock_voice_access_audience_missing');
        if (vendor) {
          await assertMain();
          await verifyVoiceServiceAccess({serviceAuth});
          const deadline=Date.now()+VOICE_WINDOW_MS;
          await verifyVoiceServiceLifetime({api,serviceAuth,deadline});
          const vendorInvitation=createVendorPrivateInvitation();
          const voiceControl={control:randomBytes(32).toString('hex'),
            hash:createHmac('sha256',sessionSecret).update(vendorInvitation).digest('hex'),
            csrf:randomBytes(32).toString('hex')};
          const native=createNativeVoiceControlClient({serviceAuth,controlToken:voiceControl.control});
          const fixtureId='dock-fixture-'+suffix;
          const {vendorDockFixture}=await import('./vendor-dock-fixture.mjs');
          const fixture=vendorDockFixture({
            tenantId:fixtureId+'-tenant',userId:fixtureId+'-user',
            assertAbsent:()=>native('absent'),create:()=>native('create'),
            revoke:()=>native('revoke'),remove:()=>native('cleanup'),
          },client(env.VENDOR_POP_STAGING_D1_WRITE_TOKEN));
          const control=action=>{
            if(action==='absent')return fixture.assertAbsent();
            if(action==='create')return fixture.create();
            if(action==='revoke')return fixture.revoke();
            if(action==='cleanup')return fixture.remove();
            throw Error('vendor_control_action');
          };
          const abort=new AbortController();
          const stop=()=>abort.abort(Error('vendor_window_interrupted'));
          process.once('SIGINT',stop);process.once('SIGTERM',stop);
          console.log(JSON.stringify({phase:'vendor_recovery_scope',syntheticTenant:fixture.tenantId,
            syntheticActor:fixture.userId,rollbackVersions:baseline.rollbackVersions,expiresAt:new Date(deadline).toISOString()}));
          let checkoutEvidence;
          try{
            const evidence=await runNativeDockVoiceWindow({control,deadline,signal:abort.signal,
              activate:()=>activate({suffix,accessAudience:baseline.accessAudience,voiceDeadline:deadline,voiceControl}),
              verifyActive:async versions=>{
                await verifyActive(versions);
                await verifyActivationReadiness({...readiness,expectedVersion:versions.workspace,expectedBackendVersion:versions.backend});
              },restore:rollback,verifyRestored,
              exercise:async()=>{checkoutEvidence=await runVendorPrivateCheckout({serviceAuth,
                invitation:vendorInvitation,tenantId:fixture.tenantId,userId:fixture.userId,
                csrf:voiceControl.csrf,deadline,signal:abort.signal});},
              report:value=>console.log(JSON.stringify({...value,phase:'vendor_automated_checkout_window'}))});
            console.log(JSON.stringify({...evidence,checkout:checkoutEvidence}));
          }finally{process.off('SIGINT',stop);process.off('SIGTERM',stop)}
          return;
        }
        if (voiceDeployment) {
          await verifyVoiceServiceAccess({serviceAuth});
          // Both private voice modes use the fixed, Access-authenticated control
          // of the isolated workspace binding, never the D1 management query API.
          // The historical sealed asset rehearsal remains a separate strict mode.
          let sealedAssets;
          if (release735Voice) {
            sealedAssets=join(directory,'release735-public');
            const preparation=runCommand('Release 735 sealed assets','python3',[
              'scripts/qualify-release-735-staging-assets.py',env.DOCK_RELEASE_735_SEAL_PATH,'--prepare-assets',sealedAssets
            ],{env:{PATH:env.PATH},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000});
            console.log(preparation.trim());
          } else {
            // Standard rehearsal is bound to the reviewed current-main checkout,
            // not the historical seal or a locally modified public tree.
            const gitOptions={encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15000};
            if(execFileSync('git',['rev-parse','HEAD'],gitOptions).trim()!==env.EXPECTED_SHA ||
               execFileSync('git',['status','--porcelain','--untracked-files=all','--','public'],gitOptions).trim())
              throw Error('dock_native_voice_checkout_mismatch');
          }
          const bookmark=(await api('GET','/accounts/'+ACCOUNT+'/d1/database/'+baseline.databaseId+'/time_travel/bookmark')).result?.bookmark;
          if(typeof bookmark!=='string'||!bookmark)throw Error('dock_voice_recovery_bookmark_required');
          await assertMain();
          const deadline=Date.now()+VOICE_WINDOW_MS;
          await verifyVoiceServiceLifetime({api,serviceAuth,deadline});
          const voiceControl={control:randomBytes(32).toString('hex'),
            hash:createHmac('sha256',sessionSecret).update(env.DOCK_VOICE_INVITATION.trim()).digest('hex'),
            csrf:randomBytes(32).toString('hex')};
          const control=createNativeVoiceControlClient({serviceAuth,controlToken:voiceControl.control});
          const abort=new AbortController();
          const stop=()=>abort.abort(Error('dock_voice_window_interrupted'));
          process.once('SIGINT',stop);process.once('SIGTERM',stop);
          console.log(JSON.stringify({phase:'dock_native_voice_recovery_scope',syntheticTenant:'dock-fixture-'+suffix+'-tenant',
            rollbackVersions:baseline.rollbackVersions,expiresAt:new Date(deadline).toISOString()}));
          try{
            const checked=async versions=>{
              await verifyActive(versions);
              await verifyActivationReadiness({...readiness,expectedVersion:versions.workspace,expectedBackendVersion:versions.backend});
            };
            const evidence=await runNativeDockVoiceWindow({control,deadline,signal:abort.signal,
              activate:()=>activate({suffix,accessAudience:baseline.accessAudience,voiceDeadline:deadline,voiceControl,sealedAssets}),
              retryInitialVoiceProbe:!release735Voice,
              verifyActive:checked,restore:rollback,verifyRestored,report:value=>console.log(JSON.stringify(value))});
            console.log(JSON.stringify({...evidence,releaseCandidate:release735Voice?'efff98eaeaff7d517cfe2aac60ae974774663344':env.EXPECTED_SHA}));
          }finally{process.off('SIGINT',stop);process.off('SIGTERM',stop)}
          return;
        }
        throw Error('dock_private_voice_mode_unreachable');
      } else {
        try {
          const versions = await activateStaging();
          await verifyActive(versions);
          console.log(JSON.stringify({versions, privateVoiceEnabled: false, hostedAcceptance: 'deferred'}));
        } catch (error) {
          await rollback();
          await verifyRestored();
          throw error;
        }
      }
      return;
    }
    const evidence = await runDockStagingResearch({
      api, emails, expectedVersion: workspacePin || env.DOCK_STAGING_BOOTSTRAP_VERSION_ID,
      expectedBackendVersion: backendPin || undefined,
      sessionSecret, voice, workersAi, reuseSyntheticOwner, chatOnly,
      accessToken: env.DOCK_RESEARCH_ACCESS_TOKEN, serviceAuth,
      assertMain, activate, restore, importBudgetSchema,
    });
    console.log(JSON.stringify(evidence));
  } finally {
    if(release747Overlay)rmSync(release747Overlay,{recursive:true,force:true});
    rmSync(directory, {recursive: true, force: true});
  }
}

try {
  await main();
} catch (error) {
  // Wrangler's captured stdout and stderr can contain credential metadata.
  if([RELEASE_747_DOCUMENT_AUTH,COMPATIBLE_DOCUMENT_AUTH,'REHEARSE_PRIVATE_HOSTED_DOCUMENT_BROWSER_STAGING_ONLY'].includes(env.AUTHORIZATION)){
    const message=String(error?.message??'');
    console.error(/^(?:document_window_|export_|cloudflare_request_failed_|exactly_one_reviewed_)[a-zA-Z0-9_,: -]{1,180}$/.test(message)?message:'Hosted document staging rehearsal stopped at '+hostedPhase+'; inspect redacted step evidence');
  }else console.error(error.code || Object.hasOwn(error, 'stdout') ? 'Dock rehearsal command failed' : error.message);
  process.exitCode = 1;
}


