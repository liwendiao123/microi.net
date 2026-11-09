// 公有资源路由的纯校验器与实际消费者桥接；私有分支继续走既有授权接口。
const HASH = /^[a-f0-9]{64}$/;
const IDENTIFIER = /^[a-zA-Z0-9_-]{1,64}$/;
const BLOCKED = /^(?:\.git|\.env|private|private-source|privatesource|source|_origin)$/i;

function key(value) {
  if (typeof value !== 'string' || !value || value.length > 1000 || /[\\%?#:\u0000-\u001f\u007f]/.test(value)
      || value.split('/').some(part => !part || part === '.' || part === '..' || BLOCKED.test(part)) || /\.map$/i.test(value)) throw Error('InvalidPublicObjectKey');
  encodeURIComponent(value); // Reject malformed UTF-16 rather than changing the key.
  return value;
}
const encodeKey = value => value.split('/').map(encodeURIComponent).join('/');
function primaryHttpUrl(value) {
  if (typeof URL === 'function') return new URL(value);
  // 小程序可能没有 WHATWG URL；这里只校验原始主地址，不仿造全局 URL 或据此签发备份路由。
  // 无法可靠识别的主机（含凭据、编码主机、IPv6/国际域名）保持失败关闭。
  if (typeof value !== 'string' || /[\\@\u0000-\u0020\u007f]/.test(value)) throw Error('InvalidPublicBinding');
  const match = /^(https?):\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(value);
  if (!match || match[2].length > 253 || match[2].split('.').some(label =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
      || (match[3] && Number(match[3]) > 65535)) throw Error('InvalidPublicBinding');
  return { protocol: match[1].toLowerCase() + ':', pathname: match[4] || '/',
    search: match[5] || '', hash: match[6] || '', username: '', password: '' };
}
function plainBase(value, originOnly = false, legacyPrimary = false) {
  if (typeof value !== 'string' || /[\\%?#@\u0000-\u0020\u007f]/.test(value)) throw Error('InvalidPublicBinding');
  const parsed = legacyPrimary ? primaryHttpUrl(value) : new URL(value);
  if ((parsed.protocol !== 'https:' && !(legacyPrimary && parsed.protocol === 'http:')) || parsed.username || parsed.password || parsed.search || parsed.hash
      || (originOnly && parsed.pathname !== '/')) throw Error('InvalidPublicBinding');
  return value.replace(/\/+$/, '');
}
function bindingSnapshot(binding) {
  if (!binding || !IDENTIFIER.test(binding.tenant) || !IDENTIFIER.test(binding.storageOwnerTenant)
      || !HASH.test(binding.targetConfigHash) || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(binding.publicBucket)
      || binding.publicBucket.includes('..') || binding.publicBucket === binding.privateBucket) throw Error('InvalidPublicBinding');
  const value = { tenant: binding.tenant, storageOwnerTenant: binding.storageOwnerTenant.toLowerCase(),
    primaryBase: plainBase(binding.primaryBase), backupOrigin: plainBase(binding.backupOrigin, true),
    publicBucket: binding.publicBucket, targetConfigHash: binding.targetConfigHash,
    sourceMappings: (binding.sourceMappings || []).map(item => ({ origin: plainBase(item.origin, true),
      pathPrefix: item.pathPrefix ? key(item.pathPrefix.replace(/\/+$/, '')) + '/' : '' })) };
  if (!value.sourceMappings.length || value.sourceMappings.length > 20) throw Error('InvalidPublicBinding');
  return { ...value, identity: JSON.stringify(value) };
}
function legacyPublicFallback(input, binding) {
  if (!input || input.private === true || typeof input.path !== 'string') return '';
  const path = input.path;
  try {
    if (/^https?:/i.test(path)) {
      const url = primaryHttpUrl(path);
      return !/[\\\u0000-\u0020\u007f]/.test(path) && !url.username && !url.password ? path : '';
    }
    if (path.startsWith('//') || path.startsWith('.')) return '';
    if (/[\\\u0000-\u001f\u007f]/.test(path)) return '';
    const relative = path.startsWith('/') ? path.slice(1) : path;
    const decoratedAt = relative.search(/[?#]/);
    const rawKey = decoratedAt < 0 ? relative : relative.slice(0, decoratedAt);
    const suffix = decoratedAt < 0 ? '' : relative.slice(decoratedAt);
    const objectKey = key(rawKey.split('/').map(part => decodeURIComponent(part)).join('/'));
    // Preserve the tenant's existing HTTP FileServer only for the original
    // public fallback. Verified backup/alias bindings remain HTTPS-only.
    return plainBase(binding?.primaryBase, false, true) + '/' + encodeKey(objectKey) + suffix;
  } catch { return ''; }
}
function identify(input, binding) {
  if (!input || input.private === true) return { input, accepted: false, reason: 'PrivateRoutingNotSupported', primaryUrl: '' };
  const path = input.path;
  try {
    if (typeof path !== 'string' || !path) throw Error('InvalidInput');
    if (/^https?:/i.test(path)) {
      if (/[\\?#@\u0000-\u001f\u007f]/.test(path)) throw Error('SignedOrDecoratedUrlNotEligible');
      const parsed = new URL(path);
      const mapping = binding.sourceMappings.find(value => new URL(value.origin).origin === parsed.origin);
      if (!mapping || parsed.protocol !== 'https:') throw Error('UnmanagedOrigin');
      // Check raw path before URL() can normalize dot segments.
      const begin = path.indexOf('/', path.indexOf('://') + 3);
      if (begin < 0) throw Error('ObjectKeyMissing');
      const objectKey = key(path.slice(begin + 1).split('/').map(part => {
        const decoded = decodeURIComponent(part);
        if (/[\/%\\?#:\u0000-\u001f\u007f]/.test(decoded)) throw Error('InvalidEncodedPath');
        return decoded;
      }).join('/'));
      if (!objectKey.startsWith(mapping.pathPrefix)) throw Error('BucketPrefixMismatch');
      return { accepted: true, objectKey: key(objectKey.slice(mapping.pathPrefix.length)), primaryUrl: path };
    }
    // Protocol-relative, traversal and double-slash paths are never interpreted
    // as the configured public bucket. A single leading slash is legacy input.
    if (path.startsWith('//') || path.startsWith('.')) throw Error('UnmanagedRelativePath');
    const objectKey = key(path.startsWith('/') ? path.slice(1) : path);
    return { accepted: true, objectKey, primaryUrl: binding.primaryBase + '/' + encodeKey(objectKey) };
  } catch (error) { return { accepted: false, reason: error.message, primaryUrl: legacyPublicFallback(input, binding) }; }
}
function original(item, reason) {
  return Object.freeze({ useBackup: false, url: item.primaryUrl, primaryUrl: item.primaryUrl,
    objectKey: item.objectKey || null, reason });
}
function acceptedRoute(row, item, binding, time) {
  if (!row || row.UseBackup !== true || row.ObjectKey !== item.objectKey || !HASH.test(row.SourceRevision)
      || !HASH.test(row.ResourceId) || row.TargetConfigHash !== binding.targetConfigHash
      || !Number.isSafeInteger(row.ExpiresAtUtc) || row.ExpiresAtUtc * 1000 <= time
      || row.ExpiresAtUtc * 1000 > time + 300000 || typeof row.Url !== 'string' || /[?#@\\]/.test(row.Url)) return null;
  const prefix = binding.backupOrigin + '/' + binding.publicBucket + '/_microi-hotspot/public/v3/'
    + binding.storageOwnerTenant + '/' + row.ResourceId + '/' + row.SourceRevision + '/';
  if (!row.Url.startsWith(prefix)) return null;
  const rest = row.Url.slice(prefix.length), slash = rest.indexOf('/');
  if (!/^[a-f0-9]{32}$/.test(rest.slice(0, slash)) || rest.slice(slash + 1) !== encodeKey(item.objectKey)) return null;
  return Object.freeze({ useBackup: true, url: row.Url, primaryUrl: item.primaryUrl, objectKey: item.objectKey,
    expiresAt: row.ExpiresAtUtc * 1000, reason: 'VerifiedPublicReplica' });
}

export function createPublicResourceRouter({ getBinding, resolveBatch, now = Date.now, maxEntries = 512, timeoutMs = 5000 }) {
  if (typeof getBinding !== 'function' || typeof resolveBatch !== 'function' || !Number.isInteger(maxEntries)
      || maxEntries < 1 || maxEntries > 10000 || !Number.isInteger(timeoutMs)
      || timeoutMs < 1 || timeoutMs > 30000) throw Error('InvalidRouterDependencies');
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  const cacheKey = (binding, item) => binding.identity + '\n' + item.objectKey;
  const put = (map, id, value) => { map.delete(id); map.set(id, value); while (map.size > maxEntries) map.delete(map.keys().next().value); };
  function cached(binding, item) {
    const id = cacheKey(binding, item), time = now();
    if ((cooldown.get(id) || 0) > time) return original(item, 'BackupFailureCooldown');
    const hit = cache.get(id);
    if (hit && hit.until > time) return hit.route.useBackup ? Object.freeze({ ...hit.route, primaryUrl: item.primaryUrl }) : original(item, hit.route.reason);
    cache.delete(id); cooldown.delete(id); return null;
  }
  function snapshot() { return bindingSnapshot(getBinding()); }
  function fallback(input) { try { return legacyPublicFallback(input, getBinding()); } catch { return legacyPublicFallback(input, null); } }

  async function resolveMany(inputs) {
    if (!Array.isArray(inputs) || inputs.length > 100) throw Error('ResourceBatchLimitExceeded');
    let binding;
    try { binding = snapshot(); }
    catch { return inputs.map(item => original({ primaryUrl: fallback(item) }, 'BackupBindingUnavailable')); }
    const work = [], created = [];
    const tasks = inputs.map(input => {
      const item = identify(input, binding);
      if (!item.accepted) return Promise.resolve(original(item, item.reason));
      const known = cached(binding, item); if (known) return Promise.resolve(known);
      const id = cacheKey(binding, item);
      if (pending.has(id)) return pending.get(id).then(route => Object.freeze({ ...route, primaryUrl: item.primaryUrl,
        url: route.useBackup ? route.url : item.primaryUrl }));
      let done; const promise = new Promise(resolve => { done = resolve; });
      pending.set(id, promise); work.push(item); created.push({ item, id, done, promise }); return promise;
    });
    if (work.length) {
      // Do not pass secrets, arbitrary URLs or a caller-selected storage endpoint.
      const controller = new AbortController(); let timer;
      Promise.race([
        Promise.resolve().then(() => resolveBatch({ ObjectKeys: work.map(item => item.objectKey), OsClient: binding.tenant }, { signal: controller.signal })),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('ResolverTimeout')), timeoutMs); })
      ])
        .then(response => {
          let current; try { current = snapshot(); } catch { current = null; }
          const data = response?.Code === 1 ? response.Data : null;
          const valid = current?.identity === binding.identity && data?.Protocol === 'GenericPublicResourceRoutes/1'
            && data.TargetConfigHash === binding.targetConfigHash && Array.isArray(data.Routes) && data.Routes.length <= 100;
          const rows = new Map(), duplicates = new Set();
          if (valid) for (const row of data.Routes) {
            if (rows.has(row?.ObjectKey)) duplicates.add(row.ObjectKey);
            rows.set(row?.ObjectKey, row);
          }
          for (const job of created) {
            const time = now();
            const route = valid && !duplicates.has(job.item.objectKey)
              ? acceptedRoute(rows.get(job.item.objectKey), job.item, binding, time) : null;
            const selected = (cooldown.get(job.id) || 0) > time ? original(job.item, 'BackupFailureCooldown')
              : route || original(job.item, current?.identity !== binding.identity ? 'TenantOrBindingChanged' : 'VerifiedRouteUnavailable');
            put(cache, job.id, { route: selected, until: selected.useBackup ? selected.expiresAt : time + 15000 });
            job.done(selected);
          }
        })
        .catch(() => {
          for (const job of created) { const route = original(job.item, 'ResolverUnavailable');
            put(cache, job.id, { route, until: now() + 15000 }); job.done(route); }
        })
        .finally(() => { clearTimeout(timer); controller.abort();
          for (const job of created) if (pending.get(job.id) === job.promise) pending.delete(job.id); });
    }
    return Promise.all(tasks);
  }
  return Object.freeze({
    resolveMany,
    async resolve(input) { return (await resolveMany([input]))[0]; },
    // Sync compatibility is cache-only. Callers must pre-resolve before assigning
    // src/href if their FIRST request must avoid the original CDN/OSS endpoint.
    peek(input) {
      try { const binding = snapshot(), item = identify(input, binding);
        return item.accepted ? cached(binding, item) || original(item, 'NotResolvedYet') : original(item, item.reason); }
      catch { return original({ primaryUrl: fallback(input) }, 'BackupBindingUnavailable'); }
    },
    reportFailure(input) {
      try { const binding = snapshot(), item = identify(input, binding);
        if (!item.accepted) return original(item, item.reason);
        const id = cacheKey(binding, item); cache.delete(id); put(cooldown, id, now() + 30000);
        return original(item, 'BackupFailureCooldown'); }
      catch { return original({ primaryUrl: fallback(input) }, 'BackupBindingUnavailable'); }
    },
    clear() { cache.clear(); cooldown.clear(); }
  });
}

/**
 * DiyCommon 与真实批量解析器的桥接。配置只从当前租户的原生 Binding 回读，
 * 不将 SaaS 私桶名/凭据塞入前端。首次 src 赋值必须等待 resolve。
 */
function createExactAliasRouter({ getBinding, post, now }) {
  const cache = new Map(), pending = new Map(), cooldown = new Map(); let queue = [], scheduled = false;
  const put = (map, id, value) => { map.delete(id); map.set(id, value); while (map.size > 512) map.delete(map.keys().next().value); };
  function pick(input) {
    try {
      const raw = getBinding(), b = bindingSnapshot(raw);
      if (input?.private !== false || raw.aliasUrlRoutingProtocol !== 'PublicSourceUrlRoutes/1'
          || typeof input.path !== 'string' || !input.path.startsWith('https://') || /[\\?#@\u0000-\u0020\u007f]/.test(input.path)) return null;
      const origin = new URL(input.path).origin;
      if (!raw.aliasCandidates.includes(origin)) return null;
      // Only parse the exact key here. Candidate membership is not authorization:
      // the server must revalidate this complete SourceUrl before returning NAS.
      const item = identify(input, { ...b, sourceMappings: [{ origin, pathPrefix: '' }] });
      return item.accepted ? { ...item, input, origin, binding: b, id: b.identity + '\nURL:' + input.path } : null;
    } catch { return null; }
  }
  async function flush() {
    scheduled = false; const jobs = queue; queue = [];
    while (jobs.length) {
      const origins = new Set(), batch = [];
      const identity = jobs[0].item.binding.identity;
      for (let index = 0; index < jobs.length && batch.length < 100;) {
        const job = jobs[index];
        if (job.item.binding.identity !== identity) { index++; continue; }
        if (!origins.has(job.item.origin) && origins.size === 2) { index++; continue; }
        origins.add(job.item.origin); batch.push(...jobs.splice(index, 1));
      }
      let response, timer;
      try { response = await Promise.race([post({ PublicUrls: batch.map(x => x.item.input.path), OsClient: batch[0].item.binding.tenant }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('AliasResolverTimeout')), 5000); })]); }
      catch { response = null; }
      finally { clearTimeout(timer); }
      for (const job of batch) {
        const item = job.item, current = pick(item.input), time = now(), data = response?.Code === 1 ? response.Data : null;
        const rows = data?.Protocol === 'PublicSourceUrlRoutes/1' && data.TargetConfigHash === item.binding.targetConfigHash
          && Array.isArray(data.Routes) && data.Routes.length <= 100
          ? data.Routes.filter(x => x && typeof x === 'object' && !Array.isArray(x) && x.SourceUrl === item.input.path) : [];
        const row = rows.length === 1 ? rows[0] : null;
        const accepted = current?.id === item.id && row?.SourceOrigin === item.origin && HASH.test(row.SourceRoutingFingerprint)
          && row.ExpiresAtUtc * 1000 <= time + 60000 ? acceptedRoute(row, item, item.binding, time) : null;
        const route = (cooldown.get(item.id) || 0) > time ? original(item, 'BackupFailureCooldown')
          : accepted || original(item, 'VerifiedAliasRouteUnavailable');
        put(cache, item.id, { route, until: route.useBackup ? route.expiresAt : time + 15000 });
        pending.delete(item.id); job.done(route);
      }
    }
  }
  return {
    eligible: input => !!pick(input),
    async resolve(input) {
      const item = pick(input); if (!item) return null;
      if ((cooldown.get(item.id) || 0) > now()) return original(item, 'BackupFailureCooldown');
      const old = cache.get(item.id); if (old && old.until > now()) return old.route;
      if (pending.has(item.id)) return pending.get(item.id);
      let done; const result = new Promise(resolve => { done = resolve; }); pending.set(item.id, result);
      queue.push({ item, done }); if (!scheduled) { scheduled = true; queueMicrotask(flush); } return result;
    },
    reportFailure(input) { const item = pick(input); if (!item) return null;
      cache.delete(item.id); put(cooldown, item.id, now() + 30000); return original(item, 'BackupFailureCooldown'); },
    clear() { cache.clear(); cooldown.clear(); }
  };
}

export function createPublicResourceClient({ getContext, post, now = Date.now, fetchHead = globalThis.fetch }) {
  let active = '', binding = null, bootstrap = null, expires = 0, generation = 0;
  let queue = [], scheduled = false;
  const context = () => {
    const value = getContext() || {};
    return { tenant: value.tenant, primaryBase: value.primaryBase?.replace(/\/+$/, ''),
      backupOrigin: value.backupOrigin?.replace(/\/+$/, '') };
  };
  const signature = value => JSON.stringify(value);
  const router = createPublicResourceRouter({ getBinding: () => binding || context(), resolveBatch: data => post(data), now });
  const aliases = createExactAliasRouter({ getBinding: () => binding, post, now });
  const fallback = input => Object.freeze({ useBackup: false,
    url: legacyPublicFallback(input, context()), primaryUrl: legacyPublicFallback(input, context()), reason: 'BindingUnavailable' });
  async function ensureBinding() {
    const current = context(), id = signature(current);
    if (active !== id) { active = id; binding = null; bootstrap = null; expires = 0; generation++; router.clear(); aliases.clear(); }
    // 缺少浏览器原子能力时只使用经过校验的原 FileServer；不启动会悬挂或返回空地址的备份解析。
    if (typeof URL !== 'function' || typeof AbortController !== 'function' || typeof queueMicrotask !== 'function') return false;
    if (binding && expires > now()) return true;
    if (!binding && expires > now()) return false;
    if (bootstrap) return bootstrap;
    if (!current.backupOrigin || !IDENTIFIER.test(current.tenant || '')) return false;
    const revision = generation;
    const run = (async () => {
      let timer;
      try {
        const response = await Promise.race([post({ ObjectKeys: [], OsClient: current.tenant }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(Error('BindingTimeout')), 5000); })]);
        const data = response?.Data, source = data?.Binding;
        if (generation !== revision || signature(context()) !== id || response?.Code !== 1 || data?.Protocol !== 'GenericPublicResourceRoutes/1' || !source
            || source.PrimaryBase?.replace(/\/+$/, '') !== current.primaryBase
            || source.BackupOrigin?.replace(/\/+$/, '') !== current.backupOrigin
            || source.TargetConfigHash !== data.TargetConfigHash) return false;
        const candidate = { tenant: current.tenant, storageOwnerTenant: source.StorageOwnerTenant,
          primaryBase: source.PrimaryBase, backupOrigin: source.BackupOrigin, publicBucket: source.PublicBucket,
          privateBucket: '', targetConfigHash: source.TargetConfigHash,
          aliasUrlRoutingProtocol: source.AliasUrlRoutingProtocol,
          aliasCandidates: source.AliasUrlRoutingProtocol === 'PublicSourceUrlRoutes/1'
            ? (source.AliasCandidates || []).map(row => plainBase(row.Origin, true)) : [],
          sourceMappings: (source.SourceMappings || []).map(row => ({ origin: row.Origin, pathPrefix: row.PathPrefix || '' })) };
        if (candidate.aliasCandidates.length > 50 || new Set(candidate.aliasCandidates).size !== candidate.aliasCandidates.length) return false;
        bindingSnapshot(candidate);
        binding = candidate; expires = now() + 60000; return true;
      } catch { return false; }
      finally { clearTimeout(timer); }
    })();
    bootstrap = run;
    try { const ready = await run;
      if (!ready && revision === generation && signature(context()) === id) { binding = null; expires = now() + 15000; }
      return ready;
    } finally { if (bootstrap === run) bootstrap = null; }
  }
  async function flush() {
    scheduled = false; const jobs = queue; queue = [];
    for (let start = 0; start < jobs.length; start += 100) {
      const slice = jobs.slice(start, start + 100);
      try { const routes = await router.resolveMany(slice.map(job => job.input));
        slice.forEach((job, index) => job.done(signature(context()) === job.context ? routes[index] : fallback(job.input))); }
      catch { slice.forEach(job => job.done(fallback(job.input))); }
    }
  }
  async function resolve(input) {
    // 只有明确公有输入才触发任何匿名解析；旧 Limit 缺失由调用者保持原兼容分支。
    if (!input || input.private !== false) return Object.freeze({ useBackup: false, url: '', primaryUrl: '', reason: 'ExplicitPublicRequired' });
    const id = signature(context());
    if (!await ensureBinding() || id !== signature(context())) return fallback(input);
    if (aliases.eligible(input)) {
      const revision = generation, route = await aliases.resolve(input);
      return revision === generation && id === signature(context()) ? route || fallback(input) : fallback(input);
    }
    return await new Promise(done => { queue.push({ input, done, context: id });
      if (!scheduled) { scheduled = true; queueMicrotask(flush); } });
  }
  const reportFailure = input => input?.private === false ? aliases.reportFailure(input) || router.reportFailure(input) : fallback({ private: true });
  return Object.freeze({ resolve,
    resolveMany(inputs) { return Promise.all(inputs.map(resolve)); },
    reportFailure,
    async resolveForNavigation(input) {
      const id = signature(context()), route = await resolve(input);
      if (id !== signature(context())) return fallback(input);
      if (!route.useBackup) return route;
      const revision = generation;
      if (!(route.expiresAt > now())) return fallback(input);
      // 新窗口无法监听跨域导航失败。打开前只做一次有界 HEAD，失败回原地址，不循环重试。
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 3000);
      try {
        const response = await fetchHead(route.url, { method: 'HEAD', credentials: 'omit', redirect: 'error', signal: controller.signal });
        if (id !== signature(context()) || revision !== generation || !(route.expiresAt > now())) return fallback(input);
        return response.ok ? route : reportFailure(input);
      } catch { return reportFailure(input); }
      finally { clearTimeout(timer); }
    },
    clear() { generation++; binding = null; bootstrap = null; expires = 0; router.clear(); aliases.clear(); }
  });
}

// 历史 Limit 缺失不是公开声明，不能据此新增匿名 NAS 访问。
export function isExplicitPublicResource(metadata, configuredLimit) {
  return metadata && typeof metadata === 'object' && Object.hasOwn(metadata, 'Limit')
    ? metadata.Limit === false : configuredLimit === false;
}

/** 表单实例、租户、记录、字段及文件身份共同限定异步地址赋值。 */
export function createPublicResourceAssignmentGuard({ getContext, contains }) {
  const pending = new Map(); let disposed = false;
  const current = ticket => {
    if (disposed || pending.get(ticket.key) !== ticket) return false;
    const context = getContext();
    return Object.keys(ticket.context).every(name => context[name] === ticket.context[name])
      && contains(ticket.path, ticket.fileId);
  };
  return Object.freeze({
    begin(key, path, fileId = null) {
      const ticket = { key, path, fileId, context: { ...getContext() }, route: null, fallbackUsed: false };
      pending.set(key, ticket); return ticket;
    },
    current,
    get(key) { return pending.get(key); },
    tickets() { return [...pending.values()]; },
    invalidate(key) { pending.delete(key); },
    clear() { pending.clear(); },
    dispose() { disposed = true; pending.clear(); }
  });
}
