import {createHmac, randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {ACCOUNT, client, validateInputs, verifyActivationReadiness, verifyCurrentDeployment} from './dock-provision-inert-resources.mjs';
import {DOCK_WORKER, PRIVATE_DOCK_BACKEND} from './dock-hosted-ingress-guard.mjs';
import {createDockStagingD1} from './run-dock-staging-fixture.mjs';
import {createDockFixtureAdapter} from '../cloudflare/src/general-ai-dock-fixture-adapter.js';
import {describeDockBudgetImportError, runDockStagingResearch} from './run-dock-staging-research.mjs';

const env = process.env;
const repository = 'adinosassist-stack/botswana-compliance-platform';
const versionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function main() {
  const reuseSyntheticOwner = env.AUTHORIZATION === 'REHEARSE_DOCK_WORKERS_AI_REUSE';
  const workersAi = reuseSyntheticOwner || env.AUTHORIZATION === 'REHEARSE_DOCK_WORKERS_AI';
  const deployOnly = env.AUTHORIZATION === 'DEPLOY_DOCK_PRIVATE_STAGING';
  if (!deployOnly && !workersAi && env.AUTHORIZATION !== 'REHEARSE_DOCK_STAGING_RESEARCH') throw new Error('Protected rehearsal authorization required');
  const workspacePin = env.DOCK_ROLLBACK_WORKSPACE_VERSION;
  const backendPin = env.DOCK_ROLLBACK_BACKEND_VERSION;
  if ((workspacePin || backendPin) &&
      (!versionPattern.test(workspacePin ?? '') || !versionPattern.test(backendPin ?? ''))) {
    throw new Error('Both exact rollback versions are required for a post-deployment rehearsal');
  }
  const voiceDeployment = env.DOCK_ENABLE_PRIVATE_VOICE === 'true';
  const chatOnly = env.DOCK_CHAT_ONLY === 'true';
  if (chatOnly && (deployOnly || workersAi || voiceDeployment)) {
    throw new Error('Chat-only requires the protected OpenAI research workflow with private voice disabled');
  }
  if (workersAi && (voiceDeployment || !workspacePin || !backendPin)) {
    throw new Error('Workers AI rehearsal requires both rollback pins and voice disabled');
  }
  if (voiceDeployment) {
    if (!deployOnly || !workspacePin || !backendPin) {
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
  if (reuseSyntheticOwner && !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.DOCK_ACCESS_TEAM_ORIGIN ?? '')) {
    throw new Error('Native reuse requires the exact Dock Access team origin');
  }
  const voice = voiceDeployment || (!chatOnly && !deployOnly && !workersAi && Boolean(env.DOCK_VOICE_OPENAI_KEY));
  if (voice && !workspacePin) throw new Error("Voice rehearsal requires exact deployed rollback versions");
  const emails = validateInputs({...env, AUTHORIZATION: 'PREFLIGHT_DOCK_STAGING_ACTIVATION'});
  const serviceAuth = env.DOCK_RESEARCH_SERVICE_TOKEN_ID ? {
    tokenId: env.DOCK_RESEARCH_SERVICE_TOKEN_ID,
    clientId: env.DOCK_RESEARCH_SERVICE_CLIENT_ID,
    clientSecret: env.DOCK_RESEARCH_SERVICE_CLIENT_SECRET,
  } : undefined;
  const invalidCredentials = [];
  if (!env.GH_TOKEN?.trim()) invalidCredentials.push('GITHUB_TOKEN');
  if (!env.DOCK_WORKER_WRITE_TOKEN?.trim()) invalidCredentials.push('DOCK_STAGING_BOOTSTRAP_CLOUDFLARE_TOKEN');
  if (!workersAi && !env.DOCK_RESEARCH_OPENAI_KEY?.trim()) invalidCredentials.push('DOCK_STAGING_RESEARCH_OPENAI_KEY');
  if (!deployOnly) {
    if (serviceAuth) {
      if (!versionPattern.test(serviceAuth.tokenId)) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_TOKEN_ID');
      const validServiceCredential = value => /^[a-zA-Z0-9_.-]{16,256}$/.test(value ?? '');
      if (!validServiceCredential(serviceAuth.clientId)) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_CLIENT_ID');
      if (!validServiceCredential(serviceAuth.clientSecret)) invalidCredentials.push('DOCK_STAGING_RESEARCH_SERVICE_CLIENT_SECRET');
    } else if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(env.DOCK_RESEARCH_ACCESS_TOKEN ?? '')) {
      invalidCredentials.push('DOCK_STAGING_RESEARCH_ACCESS_TOKEN (or configure the Access service token ID and credentials)');
    }
  }
  if (invalidCredentials.length) {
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

  async function activate({suffix, accessAudience, nativeReuse}) {
    const versions = {};
    for (const role of ['backend', 'workspace']) {
      const config = join(directory, role + '.json');
      const secretsPath = join(directory, role + '-secrets.json');
      const admissionArgs = (voiceDeployment || nativeReuse) && role === 'workspace'
        ? ['--access-team-origin', env.DOCK_ACCESS_TEAM_ORIGIN, '--access-audience', accessAudience]
        : [];
      if (nativeReuse && role === 'workspace') admissionArgs.push('--native-run-id',nativeReuse.runId,'--native-deadline',String(nativeReuse.deadline));
      const profile = runCommand(role + ' profile build', 'python3', ['scripts/build-dock-staging-research-config.py', role, suffix, ...(voice ? ['--voice'] : []), ...(workersAi ? ['--workers-ai'] : []), ...admissionArgs], {
        env: {PATH: env.PATH}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
      });
      const secrets = {SESSION_SECRET: sessionSecret};
      if (nativeReuse && role === 'workspace') Object.assign(secrets,{
        DOCK_NATIVE_REUSE_CONTROL:nativeReuse.control,
        DOCK_NATIVE_REUSE_SESSION_HASH:nativeReuse.hash,
        DOCK_NATIVE_REUSE_CSRF:nativeReuse.csrf,
      });
      if (!workersAi && role === 'backend') secrets.OPENAI_API_KEY = env.DOCK_RESEARCH_OPENAI_KEY;
      if (voice && role === 'workspace') secrets.OPENAI_API_KEY = env.DOCK_VOICE_OPENAI_KEY;
      writeFileSync(config, profile, {mode: 0o600});
      writeFileSync(secretsPath, JSON.stringify(secrets), {mode: 0o600});
      files[role] = config;
      await assertMain();
      const output = wrangler(role + ' Worker version upload', 'versions', 'upload', '--config', config, '--secrets-file', secretsPath);
      rmSync(secretsPath);
      const id = output.match(/Worker Version ID:\s*([a-f0-9-]+)/)?.[1];
      if (!versionPattern.test(id ?? '')) throw new Error('Dock Worker upload did not report a version');
      versions[role] = id;
    }
    for (const role of ['backend', 'workspace']) {
      await assertMain();
      attempted.add(role);
      wrangler(role + ' Worker version deploy', 'versions', 'deploy', versions[role] + '@100%', '--config', files[role], '--yes');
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
    if (deployOnly) {
      await assertMain();
      const readiness = {
        api,
        emails,
        expectedVersion: workspacePin || env.DOCK_STAGING_BOOTSTRAP_VERSION_ID,
        expectedBackendVersion: backendPin || undefined,
        serviceTokenId: serviceAuth?.tokenId,
        includeAccessAudience: voiceDeployment,
      };
      const baseline = await verifyActivationReadiness(readiness);
      console.log(JSON.stringify({rollbackVersions: baseline.rollbackVersions}));
      const suffix = randomBytes(16).toString('hex');
      let invitationFixture;
      try {
        if (voiceDeployment) {
          if (!/^[a-f0-9]{64}$/.test(baseline.accessAudience ?? '')) {
            throw new Error('Verified Dock Access application did not provide its audience');
          }
          const db = createDockStagingD1(api);
          const identity = await db.prepare('SELECT database_id,environment FROM dock_staging_identity WHERE id=1').bind().first();
          if (identity?.database_id !== baseline.databaseId || identity.environment !== 'dock-hosted-staging') {
            throw new Error('Dock staging voice database marker did not match');
          }
          await assertMain();
          const schema = readFileSync(new URL('../cloudflare/schema/dock-staging-voice-audit.sql', import.meta.url), 'utf8');
          await db.batch([db.prepare(schema).bind()]);
          const fixture = createDockFixtureAdapter({
            db, databaseId: baseline.databaseId, qualifiedDatabaseId: baseline.databaseId,
            fixtureId: 'dock-fixture-' + suffix,
            tokenHash: createHmac('sha256', sessionSecret).update(env.DOCK_VOICE_INVITATION.trim()).digest('hex'),
            csrfToken: randomBytes(32).toString('hex'),
          });
          await fixture.assertAbsent();
          await fixture.create();
          invitationFixture = fixture;
        }
        const versions = await activate({suffix, accessAudience: baseline.accessAudience});
        for (const [role, worker] of Object.entries({backend: PRIVATE_DOCK_BACKEND, workspace: DOCK_WORKER})) {
          const path = '/accounts/' + ACCOUNT + '/workers/scripts/' + worker;
          const deployments = await api('GET', path + '/deployments');
          verifyCurrentDeployment(deployments.result, versions[role]);
          const subdomain = (await api('GET', path + '/subdomain')).result;
          if (subdomain?.enabled !== false || subdomain?.previews_enabled !== false) {
            throw new Error('Unexpected public ingress for Dock ' + role);
          }
        }
        console.log(JSON.stringify({versions, privateVoiceEnabled: voiceDeployment, hostedAcceptance: 'deferred'}));
      } catch (error) {
        try {
          await restore(baseline.rollbackVersions);
        } finally {
          if (invitationFixture) await invitationFixture.remove();
        }
        const restored = await verifyActivationReadiness(readiness);
        if (restored.rollbackVersions.backend !== baseline.rollbackVersions.backend) {
          throw new Error('Dock backend rollback version could not be verified');
        }
        throw error;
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
    rmSync(directory, {recursive: true, force: true});
  }
}

try {
  await main();
} catch (error) {
  // Wrangler's captured stdout and stderr can contain credential metadata.
  console.error(error.code || Object.hasOwn(error, 'stdout') ? 'Dock rehearsal command failed' : error.message);
  process.exitCode = 1;
}
