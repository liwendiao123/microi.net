import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {loadProfile} from './platform-release-runtime.mjs';

function requireSmoke(value, message) { if (!value) throw new Error(`Session smoke failed: ${message}`); }
function normalizedToken(value) { return String(value || '').replace(/^Bearer\s+/i, '').trim(); }
function claims(token) {
  try {
    const value = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    requireSmoke(value && typeof value.MicroiSessionId === 'string' && value.MicroiSessionId, 'session identity missing');
    return value;
  } catch { throw new Error('Session smoke failed: invalid session identity'); }
}

export async function loadSmokeIdentity(baseUrl, osClient, {environment = process.env, read = fs.readFile, profileLoader = loadProfile} = {}) {
  try {
    let profile;
    if (environment.MICROI_PLATFORM_RUNTIME_CONTROL) {
      const owner = JSON.parse(await read(path.join(environment.MICROI_PLATFORM_RUNTIME_CONTROL, 'owner.json'), 'utf8'));
      profile = profileLoader(owner.workspace, owner.profile);
      requireSmoke(JSON.stringify(profile.sourceHashes) === JSON.stringify(owner.sourceHashes), 'profile changed');
    } else {
      profile = profileLoader(fileURLToPath(new URL('../../', import.meta.url)), environment.MICROI_PLATFORM_RELEASE_PROFILE);
    }
    const source = profile.source.env || profile.source;
    const settings = JSON.parse(await read(profile.paths.apiSettings, 'utf8')).AppSettings;
    const target = new URL(baseUrl);
    requireSmoke(target.protocol === 'http:' && target.hostname === '127.0.0.1'
      && Number(target.port) === profile.ports.smoke && target.pathname === '/'
      && !target.username && !target.password && !target.search && !target.hash, 'target differs from authorized smoke host');
    requireSmoke(source.MICROI_TEST_ALLOW_WRITES === 'YES'
      && String(source.MICROI_TEST_OSCLIENT).toLowerCase() === osClient.toLowerCase()
      && String(settings.OsClient).toLowerCase() === osClient.toLowerCase()
      && typeof source.MICROI_TEST_ACCOUNT === 'string' && source.MICROI_TEST_ACCOUNT
      && typeof source.MICROI_TEST_PASSWORD === 'string' && source.MICROI_TEST_PASSWORD, 'authorized identity missing');
    return {account:source.MICROI_TEST_ACCOUNT, password:source.MICROI_TEST_PASSWORD,
      osClientType:settings.OsClientType, osClientNetwork:settings.OsClientNetwork};
  } catch { throw new Error('Session smoke failed: authorized PlatformRelease profile unavailable or inconsistent'); }
}

export async function checkSessionRuntime(baseUrl, osClient, identity, request = fetch) {
  requireSmoke(identity?.account && identity?.password, 'authorized credentials missing');
  const checks = [], sessions = [];
  const run = `ReleaseSmoke:${randomUUID()}`;
  const browser = suffix => { const session = {did:`${run}:${suffix}`, token:'', closed:false}; sessions.push(session); return session; };
  const first = browser('browser-1'), second = browser('browser-2');
  let cli, failure;
  async function post(session, pathname, body, label, expected = 1, did = session.did, expectedMessage = '', expectedReason = '') {
    let response, result;
    try {
      response = await request(new URL(pathname, baseUrl), {method:'POST', redirect:'error', cache:'no-store',
        signal:AbortSignal.timeout(20000), headers:{'content-type':'application/json', OsClient:osClient, did,
          ...(identity.osClientType ? {OsClientType:identity.osClientType} : {}),
          ...(identity.osClientNetwork ? {OsClientNetwork:identity.osClientNetwork} : {}),
          ...(session.token ? {authorization:`Bearer ${session.token}`} : {})},
        body:JSON.stringify({...body, OsClient:osClient})});
      const updated = normalizedToken(response.headers.get('authorization'));
      // Retain a known issued token for precise cleanup even if response JSON is damaged.
      if (updated) session.token = updated;
      result = await response.json();
    } catch { throw new Error(`Session smoke failed: ${label} transport or response invalid; no automatic retry`); }
    requireSmoke(response.status === 200 && (Array.isArray(expected) ? expected.includes(result?.Code) : result?.Code === expected), `${label} rejected`);
    requireSmoke(!expectedMessage || String(result?.Msg || '').includes(expectedMessage), `${label} contract differs`);
    requireSmoke(!expectedReason || (result?.Data == null && result?.DataAppend?.ReasonCode === expectedReason), `${label} authentication contract differs`);
    checks.push({check:label, path:pathname, httpStatus:response.status, code:result.Code});
    return result.Data;
  }
  const login = async session => {
    const data = await post(session, '/api/SysUser/Login', {Account:identity.account, Pwd:identity.password,
      _ClientType:'PC', _AutomationTestLogin:true}, 'fresh-browser-login');
    session.token ||= normalizedToken(data?.Token);
    requireSmoke(session.token && data?.Id, 'login identity or token missing');
    requireSmoke(claims(session.token).Did === session.did, 'browser DID differs');
    return String(data.Id);
  };
  const current = async (session, userId, label) => {
    const user = await post(session, '/apiengine/platform-current-user', {}, label);
    requireSmoke(user?.Id && String(user.Id) === userId, `${label} identity differs`);
  };
  try {
    const userId = await login(first);
    // 只探测安全的随机不存在表：证明最终加密产物可解析新接口，且匿名仍被鉴权拒绝。
    const previewPath = '/api/FormEngine/PreviewAutoNumbers';
    const missingForm = {FormEngineKey:`mci_smoke_missing_${randomUUID().replaceAll('-', '')}`, FieldIds:[]};
    await post(first, previewPath, missingForm, 'autonumber-preview-runtime-available', 0, first.did, '表单不存在');
    const anonymous = browser('anonymous-preview');
    await post(anonymous, previewPath, missingForm, 'anonymous-autonumber-preview-denied', [0,1001], anonymous.did, '', 'MissingToken');
    const exported = await post(first, '/api/SysUser/CreateCliSession', {}, 'create-independent-cli');
    if (exported?.Token) {
      cli = {token:normalizedToken(exported.Token), did:exported.Did || `${run}:cli`, closed:false}; sessions.push(cli);
    }
    requireSmoke(exported?.Token && exported?.Did, 'developer session missing');
    const cliClaims = claims(cli.token);
    requireSmoke(cliClaims.Did === cli.did && cliClaims.Did.startsWith('CLI:')
      && cliClaims.MicroiSessionId !== claims(first.token).MicroiSessionId, 'developer session is not independent');
    requireSmoke(await login(second) === userId, 'second login user differs');
    requireSmoke(claims(second.token).MicroiSessionId !== claims(first.token).MicroiSessionId
      && claims(second.token).MicroiSessionId !== cliClaims.MicroiSessionId, 'second login session is not independent');
    await current(cli, userId, 'cli-survives-second-login');
    for (const prefix of ['VSCode', 'MCP']) {
      await post(cli, '/api/SysUser/RefreshToken', {authorization:cli.token, _ClientType:prefix === 'VSCode' ? 'VSCode' : 'MCP'},
        `refresh-with-${prefix.toLowerCase()}-header`, 1, `${prefix}:${run}`);
      const refreshed = claims(cli.token);
      requireSmoke(refreshed.Did === cliClaims.Did && refreshed.MicroiSessionId === cliClaims.MicroiSessionId,
        'refresh changed signed developer identity');
    }
    await post(second, '/api/SysUser/Logout', {}, 'logout-second-browser'); second.closed = true;
    await current(cli, userId, 'cli-survives-browser-logout');
    await post(cli, '/api/SysUser/Logout', {}, 'revoke-own-cli'); cli.closed = true;
    await post(cli, '/api/SysUser/RefreshToken', {authorization:cli.token, _ClientType:'MCP'}, 'revoked-cli-refresh-denied', 1001);
    await post(cli, '/api/SysUser/TokenLogin', {}, 'revoked-cli-tokenlogin-denied', 1001);
  } catch (error) { failure = error; }
  finally {
    let cleanupFailed = false;
    for (const session of sessions.filter(session => session.token && !session.closed).reverse()) {
      try {
        // Read back an unknown logout outcome before retrying any mutation.
        let response;
        try { response = await request(new URL('/apiengine/platform-current-user', baseUrl), {
          method:'POST', redirect:'error', signal:AbortSignal.timeout(15000),
          headers:{'content-type':'application/json', authorization:`Bearer ${session.token}`, OsClient:osClient, did:session.did,
            ...(identity.osClientType ? {OsClientType:identity.osClientType} : {}),
            ...(identity.osClientNetwork ? {OsClientNetwork:identity.osClientNetwork} : {})}, body:JSON.stringify({OsClient:osClient})});
          const status = await response.json();
          requireSmoke(response.status === 200 && [1,1001].includes(status?.Code), 'cleanup readback rejected');
          if (status.Code === 1001) { session.closed = true; continue; }
        } catch { throw new Error('Session cleanup readback failed'); }
        await post(session, '/api/SysUser/Logout', {}, 'cleanup-own-session'); session.closed = true;
      } catch { cleanupFailed = true; }
    }
    if (cleanupFailed) failure = new Error('Session smoke failed: owned session cleanup incomplete; no other sessions were changed');
  }
  if (failure) throw failure;
  requireSmoke(sessions.every(session => !session.token || session.closed), 'owned session cleanup incomplete');
  return checks;
}

export async function checkRuntime(baseUrl, osClient, request = fetch) {
  const checks = [];
  for (const pathname of ['/api/Diagnostics/liveness', '/apiengine/platform-sys-config']) {
    const url = new URL(pathname, baseUrl);
    url.searchParams.set('OsClient', osClient);
    const response = await request(url, {signal: AbortSignal.timeout(15000), cache:'no-store'});
    const body = await response.json();
    if (response.status !== 200 || body?.Code !== 1 || !body.Data || typeof body.Data !== 'object')
      throw new Error(`Smoke failed: ${pathname} HTTP ${response.status}, Code ${body?.Code}`);
    if (pathname.endsWith('/liveness') && body.Data.Status !== 'Healthy')
      throw new Error('Smoke failed: host is not Healthy');
    checks.push({path:pathname, httpStatus:response.status, code:body.Code});
  }
  return checks;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [baseUrl, osClient, output, directory] = process.argv.slice(2);
  if (!baseUrl || !osClient || !output || !directory) throw new Error('Usage: release-smoke <url> <tenant> <receipt> <publish-directory>');
  const files = {};
  for (const name of ['Microi.net.Api.dll','Microi.net.dll','Microi.Core.dll','Microi.AI.dll','Microi.MCP.dll','Microi.WorkFlow.dll','Microi.Vision.dll'])
    files[name] = createHash('sha256').update(await fs.readFile(path.join(directory,name))).digest('hex');
  const checks = await checkRuntime(baseUrl, osClient);
  checks.push(...await checkSessionRuntime(baseUrl, osClient, await loadSmokeIdentity(baseUrl, osClient)));
  await fs.mkdir(path.dirname(path.resolve(output)),{recursive:true});
  await fs.writeFile(output, JSON.stringify({schema:1,passed:true,checkedAt:new Date().toISOString(),files,checks},null,2));
  console.log('Runtime smoke passed: liveness + tenant configuration + independent MCP session lifecycle; assembly hashes recorded.');
}
