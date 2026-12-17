/**
 * Element picker. Injected into the current page when the operator asks for it; nothing runs in a
 * page otherwise. It highlights the element under the pointer, and on a click offers alternative
 * selectors for it to save under a site and key in the DataKiln selector registry.
 */
(() => {
  if (globalThis.__dataKilnPicker) {
    globalThis.__dataKilnPicker.restart();
    return;
  }

  const host = document.createElement('datakiln-picker');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .box { position: fixed; border: 2px solid #f39a4a; background: rgba(243, 154, 74, 0.14); border-radius: 3px; pointer-events: none; transition: all 60ms linear; }
      .hint, .panel { font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #f1e9df; background: #1d1713; border: 1px solid #4a3d33; box-shadow: 0 18px 48px rgba(0, 0, 0, 0.5); }
      .hint { position: fixed; left: 50%; top: 14px; transform: translateX(-50%); padding: 8px 14px; border-radius: 999px; pointer-events: none; white-space: nowrap; }
      .hint b { color: #f39a4a; font-weight: 600; }
      .panel { position: fixed; right: 16px; top: 16px; width: 380px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow: auto; padding: 16px; border-radius: 10px; pointer-events: auto; }
      h1 { margin: 0 0 4px; font-size: 16px; font-weight: 650; }
      p { margin: 0 0 12px; color: #b9aa9b; font-size: 13px; }
      label { display: block; margin: 10px 0 4px; font-size: 12px; font-weight: 600; color: #d8cabb; }
      input[type="text"], select { width: 100%; height: 34px; padding: 0 10px; border: 1px solid #4a3d33; border-radius: 6px; background: #14100d; color: #f1e9df; font: inherit; }
      input[type="text"]:focus-visible, select:focus-visible, button:focus-visible, input[type="checkbox"]:focus-visible { outline: 2px solid #f39a4a; outline-offset: 2px; }
      ol { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; }
      input[type="checkbox"] { width: 16px; height: 16px; margin: 2px 0 0; accent-color: #f39a4a; }
      .panel.left { right: auto; left: 16px; }
      li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: start; padding: 7px 8px; border: 1px solid #3a2f27; border-radius: 6px; background: #14100d; }
      code { font: 12px/1.4 ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace; overflow-wrap: anywhere; color: #9fd9c3; }
      .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      .acts { display: flex; gap: 8px; margin-top: 14px; }
      button { height: 34px; padding: 0 14px; border: 1px solid #4a3d33; border-radius: 6px; background: #2a211b; color: #f1e9df; font: inherit; font-weight: 600; cursor: pointer; }
      button:hover { border-color: #8a7566; }
      button.primary { border-color: #f39a4a; background: #f39a4a; color: #1d1108; }
      button:disabled { opacity: 0.55; cursor: default; }
      .msg { margin-top: 12px; padding: 8px 10px; border-radius: 6px; font-size: 13px; }
      .msg.bad { border: 1px solid #e0715f; color: #f3b1a6; }
      .msg.ok { border: 1px solid #6fc49f; color: #a9e4c9; }
      a { color: #f39a4a; }
      [hidden] { display: none !important; }
    </style>
    <div class="box" hidden></div>
    <div class="hint" role="status"><b>DataKiln</b> · Click an element to pick it. Esc cancels.</div>
    <form class="panel" hidden aria-label="Save the picked element">
      <h1>Save this element</h1>
      <p class="what"></p>
      <label>Selectors, tried in this order</label>
      <ol class="candidates"></ol>
      <div class="row">
        <div>
          <label for="dk-site">Site</label>
          <select id="dk-site"></select>
        </div>
        <div>
          <label for="dk-key">Key name</label>
          <input id="dk-key" type="text" spellcheck="false" autocomplete="off" placeholder="send_button" />
        </div>
      </div>
      <div class="new-site" hidden>
        <label for="dk-site-id">Name for the new site</label>
        <input id="dk-site-id" type="text" spellcheck="false" autocomplete="off" />
      </div>
      <label for="dk-description">What this element is</label>
      <input id="dk-description" type="text" autocomplete="off" />
      <div class="acts">
        <button type="submit" class="primary">Save key</button>
        <button type="button" class="again">Pick another</button>
        <button type="button" class="close">Close</button>
      </div>
      <div class="msg" hidden role="status"></div>
    </form>`;

  const box = root.querySelector('.box');
  const hint = root.querySelector('.hint');
  const panel = root.querySelector('.panel');
  const list = root.querySelector('.candidates');
  const siteSelect = root.querySelector('#dk-site');
  const siteId = root.querySelector('#dk-site-id');
  const newSite = root.querySelector('.new-site');
  const keyName = root.querySelector('#dk-key');
  const description = root.querySelector('#dk-description');
  const message = root.querySelector('.msg');
  const saveButton = root.querySelector('button.primary');
  let picking = false;
  let candidates = [];

  const slug = (text) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  /** A short name for a site from its host: `www.example.co.uk` gives `example`; an address on this computer gives `local`. */
  const siteGuess = (hostName) => {
    if (/^[\d.]+$/.test(hostName) || hostName.startsWith('[') || hostName === 'localhost' || hostName === '') return 'local';
    const labels = hostName.split('.');
    const index = labels.length >= 3 && labels[labels.length - 2].length <= 3 ? labels.length - 3 : Math.max(0, labels.length - 2);
    return slug(labels[index]) || 'site';
  };
  const ask = (request) =>
    new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(request, (answer) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (!answer?.ok) reject(new Error(answer?.error ?? 'The request failed.'));
        else resolve(answer.value);
      });
    });
  const say = (text, tone, link) => {
    message.hidden = false;
    message.className = `msg ${tone}`;
    message.textContent = text;
    if (link) {
      const a = document.createElement('a');
      a.href = link.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = link.label;
      message.append(' ', a);
    }
  };

  function outline(element) {
    const r = element.getBoundingClientRect();
    box.hidden = false;
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
  }

  const elementAt = (event) => {
    const target = event.composedPath().find((n) => n instanceof Element && n !== host);
    return target instanceof Element ? target : null;
  };

  function onMove(event) {
    if (!picking) return;
    const element = elementAt(event);
    if (element) outline(element);
  }

  function swallow(event) {
    if (!picking || event.composedPath().includes(host)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  async function onClick(event) {
    if (!picking || event.composedPath().includes(host)) return;
    swallow(event);
    const element = elementAt(event);
    if (!element) return;
    picking = false;
    outline(element);
    hint.hidden = true;
    candidates = globalThis.DataKilnSelectors.candidatesFor(element);
    const label = (element.getAttribute('aria-label') || element.getAttribute('title') || element.getAttribute('placeholder') || element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    root.querySelector('.what').textContent = `<${element.localName}>${label ? ` “${label}”` : ''} · ${candidates.length} selector${candidates.length === 1 ? '' : 's'} found, each matching only this element.`;
    list.replaceChildren(
      ...candidates.map((selector, index) => {
        const item = document.createElement('li');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = true;
        check.id = `dk-c-${index}`;
        check.setAttribute('aria-label', `Include ${selector}`);
        const code = document.createElement('code');
        code.textContent = selector;
        item.append(check, code);
        return item;
      }),
    );
    keyName.value = slug(label) || element.localName;
    description.value = label ? `${label} (${element.localName})` : '';
    message.hidden = true;
    saveButton.disabled = false;
    // Keep the panel off the element that was picked.
    const rect = element.getBoundingClientRect();
    panel.classList.toggle('left', rect.left + rect.width / 2 > innerWidth / 2);
    panel.hidden = false;
    try {
      const { sites } = await ask({ type: 'datakiln:sites' });
      const here = location.hostname.replace(/^www\./, '');
      const hostOf = (address) => {
        try {
          return new URL(address).hostname.replace(/^www\./, '');
        } catch {
          return '';
        }
      };
      const match = sites.find((s) => [s.base_url, ...s.aliases].some((a) => hostOf(a) === here));
      siteSelect.replaceChildren(
        ...sites.map((s) => new Option(`${s.name} (${s.id})`, s.id)),
        new Option('A new site…', ''),
      );
      siteSelect.value = match ? match.id : '';
      siteId.value = siteGuess(here);
      newSite.hidden = siteSelect.value !== '';
    } catch (error) {
      say(error.message, 'bad');
      saveButton.disabled = true;
    }
    keyName.focus();
    keyName.select();
  }

  function stop() {
    picking = false;
    for (const [type, handler] of LISTENERS) document.removeEventListener(type, handler, true);
    host.remove();
    globalThis.__dataKilnPicker = undefined;
  }

  function restart() {
    picking = true;
    panel.hidden = true;
    box.hidden = true;
    hint.hidden = false;
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    stop();
  }

  siteSelect.addEventListener('change', () => (newSite.hidden = siteSelect.value !== ''));
  root.querySelector('.again').addEventListener('click', restart);
  root.querySelector('.close').addEventListener('click', stop);
  panel.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = candidates.filter((_, index) => root.querySelector(`#dk-c-${index}`)?.checked);
    const site = siteSelect.value || slug(siteId.value);
    const key = slug(keyName.value);
    if (chosen.length === 0) return say('Keep at least one selector.', 'bad');
    if (!site) return say('Name the site first.', 'bad');
    if (!key) return say('Give the key a name, for example send_button.', 'bad');
    saveButton.disabled = true;
    try {
      const saved = await ask({ type: 'datakiln:save-key', key: { site, key, candidates: chosen, description: description.value.trim(), base_url: location.origin, site_name: siteSelect.value ? undefined : siteId.value.trim() } });
      say(`${saved.created ? 'Saved as' : 'Added to'} ${saved.target}.`, 'ok', { href: `${saved.origin}/selectors?key=${encodeURIComponent(`${site}.${key}`)}&url=${encodeURIComponent(location.href)}`, label: 'Open it in the selector lab' });
    } catch (error) {
      say(error.message, 'bad');
    }
    saveButton.disabled = false;
  });

  const LISTENERS = [
    ['mousemove', onMove],
    ['click', onClick],
    ['mousedown', swallow],
    ['mouseup', swallow],
    ['pointerdown', swallow],
    ['pointerup', swallow],
    ['keydown', onKey],
  ];
  document.documentElement.append(host);
  for (const [type, handler] of LISTENERS) document.addEventListener(type, handler, true);
  globalThis.__dataKilnPicker = { restart, stop };
  restart();
})();
