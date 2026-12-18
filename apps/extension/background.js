/**
 * Background worker. A picker running inside a page cannot reach the service itself (the page's own
 * rules apply to it), so it sends its requests here.
 */
import { call, serviceOrigin } from './service.js';

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  const answer = async () => {
    if (message?.type === 'datakiln:sites') {
      const { registry } = await call('/selectors');
      return { origin: await serviceOrigin(), sites: Object.entries(registry.sites).map(([id, site]) => ({ id, name: site.name, base_url: site.base_url, aliases: site.aliases ?? [], keys: Object.keys(site.keys) })) };
    }
    if (message?.type === 'datakiln:save-key') {
      const saved = await call('/selectors/keys', { body: message.key });
      return { target: saved.target, created: saved.created, origin: await serviceOrigin() };
    }
    throw new Error('Unknown request.');
  };
  answer().then(
    (value) => respond({ ok: true, value }),
    (error) => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
  return true;
});
