import { isAnonymousPublicMediaCandidate } from './public-media-consumer.mjs';

// Component-local projection only. The source HTML is never inserted into the live DOM here.
export function createPublicHtmlMediaProjection({ getContext, resolve, reportFailure, getDocument = () => globalThis.document }) {
  let generation = 0, disposed = false, active = null;
  const identity = () => JSON.stringify(getContext());
  const current = ticket => !disposed && ticket.generation === generation && ticket.identity === identity();
  function eligible(node) {
    if (node.hasAttribute('srcset') || node.closest('picture')) return false;
    for (let parent = node; parent?.getAttribute; parent = parent.parentElement) {
      if (parent.hasAttribute('data-limit') && parent.getAttribute('data-limit') !== 'false') return false;
      for (const name of ['data-private', 'data-is-private'])
        if (parent.hasAttribute(name) && parent.getAttribute(name) !== 'false') return false;
    }
    return isAnonymousPublicMediaCandidate(node.getAttribute('src'));
  }
  return Object.freeze({
    current,
    async project(value, { allowPublic = false } = {}) {
      const original = typeof value === 'string' ? value : '';
      const ticket = { generation: ++generation, identity: identity(), html: original, replacements: new Map(), fallbacks: new Map(), failedElements: new WeakSet() };
      active = null;
      if (disposed) return null;
      if (!allowPublic || !original || original.length > 2 * 1024 * 1024) { active = ticket; return ticket; }
      const document = getDocument();
      if (!document?.createElement) { active = ticket; return ticket; }
      const template = document.createElement('template');
      if (!template.content || template.content.ownerDocument?.defaultView !== null) { active = ticket; return ticket; }
      // HTML Standard assigns template contents a separate, inert owner document.
      // Do not substitute DOMParser or a div, and never append this template/content to the page.
      try { template.innerHTML = original; } catch { active = ticket; return ticket; }
      const nodes = Array.from(template.content.querySelectorAll('img[src],video[src],video > source[src]')).filter(eligible);
      const urls = [...new Set(nodes.map(node => node.getAttribute('src')))];
      if (!urls.length || urls.length > 100) { active = ticket; return ticket; }
      const routes = new Map(await Promise.all(urls.map(async source => {
        try { return [source, await resolve(source)]; } catch { return [source, null]; }
      })));
      if (!current(ticket)) return null;
      for (const node of nodes) {
        const source = node.getAttribute('src'), route = routes.get(source);
        if (!route || route.useBackup !== true || typeof route.url !== 'string' || !route.url || route.primaryUrl !== source) continue;
        const previous = ticket.replacements.get(route.url);
        if (previous && previous !== source) continue;
        node.setAttribute('src', route.url);
        ticket.replacements.set(route.url, source);
        ticket.fallbacks.set(route.url, source);
      }
      // Existing sanitizers still run after projection. No new event handler or data attribute is emitted.
      ticket.html = ticket.replacements.size ? template.innerHTML : original;
      active = ticket;
      return ticket;
    },
    fallback(element, container) {
      const ticket = active;
      if (!ticket || !current(ticket) || !element || !container?.contains(element) || ticket.failedElements.has(element)) return null;
      if (!['IMG', 'VIDEO', 'SOURCE'].includes(element.tagName)) return null;
      if (element.tagName === 'SOURCE' && element.parentElement?.tagName !== 'VIDEO') return null;
      const selected = element.getAttribute('src'), source = ticket.fallbacks.get(selected);
      if (!source) return null;
      ticket.failedElements.add(element);
      try { reportFailure(source); } catch { /* Failure reporting cannot change the exact fallback target. */ }
      element.setAttribute('src', source);
      if (element.tagName === 'SOURCE') element.parentElement.load?.();
      return { from: selected, to: source };
    },
    invalidate() { generation++; active = null; },
    dispose() { disposed = true; generation++; active = null; }
  });
}
