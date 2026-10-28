// Instance-local media selection. An anonymous HTTPS media URL is only a candidate;
// the native resolver alone establishes current public source, ACL and Ready authority.
export function publicMediaValue(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  return typeof value.Path === 'string' ? value.Path : typeof value.Url === 'string' ? value.Url : '';
}
export function isAnonymousPublicMediaCandidate(value) {
  if (value && typeof value === 'object') {
    if (Array.isArray(value) || (Object.hasOwn(value, 'Limit') && value.Limit !== false)
        || value.Private === true || value.IsPrivate === true || value.Public === false) return false;
  } else if (typeof value !== 'string') return false;
  const path = publicMediaValue(value);
  if (!path.startsWith('https://') || /[\\?#@\u0000-\u0020\u007f]/.test(path)) return false;
  try { const url = new URL(path); return url.protocol === 'https:' && !url.username && !url.password && !!url.hostname; }
  catch { return false; }
}
export function createPublicMediaConsumer({ getValue, getContext, resolve, reportFailure }) {
  let generation = 0, disposed = false;
  const identity = () => JSON.stringify([getContext(), getValue()]);
  const current = ticket => !disposed && ticket.generation === generation && ticket.identity === identity();
  return Object.freeze({
    async select() {
      const value = getValue(), source = publicMediaValue(value);
      const ticket = { generation: ++generation, identity: identity(), source, url: source, route: null, fallbackUsed: false };
      if (disposed) return null;
      if (isAnonymousPublicMediaCandidate(value)) {
        try {
          const route = await resolve(source);
          if (!current(ticket)) return null;
          if (route && typeof route.url === 'string') { ticket.route = route; ticket.url = route.url; }
        } catch { if (!current(ticket)) return null; }
      }
      return current(ticket) ? ticket : null;
    },
    current,
    fallback(ticket) {
      if (!current(ticket) || ticket.fallbackUsed || ticket.route?.useBackup !== true) return null;
      ticket.fallbackUsed = true;
      const route = reportFailure(ticket.source);
      // Return only the exact original anonymous URL. Never accept a fresh arbitrary fallback endpoint.
      ticket.url = route?.url === ticket.source ? route.url : ticket.source;
      return ticket.url;
    },
    invalidate() { generation++; },
    dispose() { disposed = true; generation++; }
  });
}
