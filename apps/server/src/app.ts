/**
 * The HTTP surface. Every route here is a thin layer over the store, the run
 * manager and the shared schema package; none of them knows about a site or a
 * particular workflow.
 */
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { type BrowserHost, BrowserSession, SESSION_NAME, detectBarrier, isInside, probe } from '@datakiln/executor';
import {
  ATOM_IDS,
  GENERATOR,
  type Issue,
  type IssueCounts,
  type Molecule,
  type MoleculeSummary,
  type PlanResponse,
  type RunRequest,
  type SelectorTestRequest,
  type SelectorTestResult,
  type ServiceInfo,
  type SessionInfo,
  type Workflow,
  type WorkflowBundle,
  type WorkflowSummary,
  compileWorkflow,
  formula,
  getAtom,
  hasErrors,
  isPlainObject,
  registryDocument,
  registryHash,
  rewriteUrl,
  shapeMolecule,
  shapeSelectors,
  shapeWorkflow,
  topologicalOrder,
  validateMolecule,
  validateSelectors,
  validateWorkflow,
} from '@datakiln/schema';
import { type Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Config } from './config.ts';
import { ApiFailure, badRequest, notFound } from './errors.ts';
import { practice } from './practice/index.ts';
import { type RunManager, summarize } from './runs.ts';
import type { Store } from './store.ts';

export interface AppDeps {
  config: Config;
  store: Store;
  runs: RunManager;
  host: BrowserHost;
  origin: () => string;
  env?: Readonly<Record<string, string | undefined>>;
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function counts(issues: readonly Issue[]): IssueCounts {
  return { errors: issues.filter((i) => i.severity === 'error').length, warnings: issues.filter((i) => i.severity === 'warning').length };
}

function hostName(value: string): string {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return '';
  }
}

async function body(c: Context): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await c.req.json();
  } catch {
    throw badRequest('The request body is not valid JSON.');
  }
  if (!isPlainObject(parsed)) throw badRequest('The request body must be a JSON object.');
  return parsed;
}

/** Accept either a bare document or `{ document, force }`. */
function unwrap(value: Record<string, unknown>): { document: unknown; force: boolean } {
  if (isPlainObject(value.document)) return { document: value.document, force: value.force === true };
  return { document: value, force: false };
}

export function createApp(deps: AppDeps): Hono {
  const { config, store, runs } = deps;
  const env = deps.env ?? process.env;
  const openSessions = new Map<string, BrowserSession>();
  const app = new Hono();

  // ───────────── guards ─────────────

  // A page on another site must not be able to drive this service through the
  // operator's browser, and a foreign host name must not reach it by re-pointing DNS.
  app.use('*', async (c, next) => {
    if (!config.exposed) {
      const host = hostName(c.req.header('host') ?? '');
      if (host !== '' && !LOCAL_HOSTS.has(host)) return c.json({ error: { code: 'FORBIDDEN_HOST', message: 'This service answers only to its local address.', hint: 'Set DATAKILN_HOST to listen on another address.' } }, 403);
    }
    const origin = c.req.header('origin');
    const extension = origin !== undefined && /^(chrome|moz|edge)-extension:\/\//.test(origin);
    if (origin !== undefined && origin !== 'null' && !extension) {
      const requestOrigin = new URL(c.req.url).origin;
      const sameOrigin = origin === requestOrigin || origin === deps.origin();
      const local = LOCAL_HOSTS.has(hostName(origin));
      if (!sameOrigin && !local) return c.json({ error: { code: 'FORBIDDEN_ORIGIN', message: 'Requests from other sites are not accepted.' } }, 403);
    } else if (origin === 'null' && c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      return c.json({ error: { code: 'FORBIDDEN_ORIGIN', message: 'Requests from other sites are not accepted.' } }, 403);
    }
    if (origin !== undefined && c.req.path.startsWith('/api/')) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
      if (c.req.method === 'OPTIONS') return c.body(null, 204);
    }
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof ApiFailure) return c.json({ error: { code: err.code, message: err.message, ...err.extra } }, err.status);
    console.error('[datakiln]', err);
    return c.json({ error: { code: 'INTERNAL', message: err instanceof Error ? err.message : 'The service failed to answer.' } }, 500);
  });

  const api = new Hono();

  // ───────────── service ─────────────

  api.get('/health', (c) => {
    const info: ServiceInfo = {
      name: GENERATOR.name,
      version: GENERATOR.version,
      registry_hash: registryHash(),
      atoms: ATOM_IDS.length,
      origin: deps.origin(),
      data_dir: config.dataDir,
      providers: {
        gemini: Boolean(env.GEMINI_API_KEY || env.GOOGLE_API_KEY),
        anthropic: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
        openai_compatible: Boolean(env.DATAKILN_OPENAI_BASE_URL || env.DATAKILN_OPENAI_API_KEY || env.OPENAI_API_KEY),
        practice: true,
      },
      secrets: Object.keys(env).filter((k) => k.startsWith('DATAKILN_SECRET_') && env[k]).map((k) => k.slice('DATAKILN_SECRET_'.length)).sort(),
      loopback_only: !config.exposed,
    };
    return c.json(info);
  });

  api.get('/registry', (c) => c.json(registryDocument()));

  // ───────────── workflows ─────────────

  const workflowSummary = (wf: Workflow): WorkflowSummary => {
    const ctx = store.context();
    const order = topologicalOrder(wf);
    const byId = new Map(wf.nodes.map((n) => [n.id, n]));
    const symbols = order.map((id) => {
      const node = byId.get(id);
      if (!node) return '??';
      if (node.kind === 'atom') return getAtom(node.ref)?.symbol ?? '??';
      const mol = ctx.molecules[node.ref];
      return mol ? `[${formula(mol)}]` : '[??]';
    });
    return {
      id: wf.id,
      name: wf.name,
      description: wf.description,
      tags: wf.tags,
      revision: wf.revision,
      updated_at: wf.updated_at,
      nodes: wf.nodes.length,
      inputs: wf.inputs,
      issues: counts(validateWorkflow(wf, ctx)),
      formula: symbols.join('\u00b7'),
    };
  };

  api.get('/workflows', (c) => c.json(store.workflows().map(workflowSummary)));

  const saveWorkflow = async (raw: Record<string, unknown>, expectId?: string) => {
    const { document, force } = unwrap(raw);
    const shaped = shapeWorkflow(document);
    if (!shaped.ok) throw badRequest(shaped.message);
    if (expectId !== undefined && shaped.value.id !== expectId) throw badRequest(`The document's identifier "${shaped.value.id}" does not match the address "${expectId}".`);
    const saved = await store.saveWorkflow(shaped.value, { force });
    return { workflow: saved, issues: validateWorkflow(saved, store.context()) };
  };

  api.post('/workflows', async (c) => {
    const raw = await body(c);
    const { document } = unwrap(raw);
    if (isPlainObject(document) && typeof document.id === 'string' && store.hasWorkflow(document.id)) {
      throw new ApiFailure(409, 'ID_TAKEN', `A workflow with the identifier "${document.id}" already exists.`, { hint: 'Choose another identifier.' });
    }
    return c.json(await saveWorkflow(raw), 201);
  });

  api.post('/workflows/validate', async (c) => {
    const shaped = shapeWorkflow(unwrap(await body(c)).document);
    if (!shaped.ok) throw badRequest(shaped.message);
    return c.json({ issues: validateWorkflow(shaped.value, store.context()) });
  });

  api.post('/workflows/plan', async (c) => {
    const shaped = shapeWorkflow(unwrap(await body(c)).document);
    if (!shaped.ok) throw badRequest(shaped.message);
    const compiled = compileWorkflow(shaped.value, store.context());
    const response: PlanResponse = compiled.ok ? { ok: true, plan: compiled.plan, issues: compiled.issues } : { ok: false, issues: compiled.issues };
    return c.json(response);
  });

  api.post('/workflows/import', async (c) => {
    const raw = await body(c);
    const bundle = raw.schema === 'datakiln.bundle/v1' ? raw : { schema: 'datakiln.bundle/v1', workflow: raw, molecules: [] };
    const shaped = shapeWorkflow(bundle.workflow);
    if (!shaped.ok) throw badRequest(shaped.message);
    const imported: string[] = [];
    const kept: string[] = [];
    for (const m of Array.isArray(bundle.molecules) ? bundle.molecules : []) {
      const mol = shapeMolecule(m);
      if (!mol.ok) throw badRequest(mol.message);
      if (store.hasMolecule(mol.value.id)) {
        kept.push(mol.value.id);
        continue;
      }
      await store.saveMolecule({ ...mol.value, revision: 0 });
      imported.push(mol.value.id);
    }
    let workflow = shaped.value;
    if (store.hasWorkflow(workflow.id)) {
      let n = 2;
      while (store.hasWorkflow(`${workflow.id}-${n}`.slice(-64))) n += 1;
      workflow = { ...workflow, id: `${workflow.id}-${n}`.slice(-64), name: `${workflow.name} (imported)` };
    }
    const saved = await store.saveWorkflow({ ...workflow, revision: 0 });
    return c.json({ workflow: saved, issues: validateWorkflow(saved, store.context()), molecules_imported: imported, molecules_kept: kept }, 201);
  });

  api.get('/workflows/:id', (c) => {
    const workflow = store.workflow(c.req.param('id'));
    return c.json({ workflow, issues: validateWorkflow(workflow, store.context()) });
  });

  api.put('/workflows/:id', async (c) => c.json(await saveWorkflow(await body(c), c.req.param('id'))));

  api.delete('/workflows/:id', async (c) => {
    await store.deleteWorkflow(c.req.param('id'));
    return c.json({ deleted: c.req.param('id') });
  });

  api.get('/workflows/:id/revisions', async (c) => {
    store.workflow(c.req.param('id'));
    return c.json(await store.revisions('workflows', c.req.param('id')));
  });

  api.get('/workflows/:id/revisions/:rev', async (c) => c.json(await store.revision<Workflow>('workflows', c.req.param('id'), Number(c.req.param('rev')))));

  api.get('/workflows/:id/plan', (c) => {
    const compiled = compileWorkflow(store.workflow(c.req.param('id')), store.context());
    const response: PlanResponse = compiled.ok ? { ok: true, plan: compiled.plan, issues: compiled.issues } : { ok: false, issues: compiled.issues };
    return c.json(response);
  });

  api.get('/workflows/:id/export', (c) => {
    const workflow = store.workflow(c.req.param('id'));
    const ctx = store.context();
    const needed = new Set<string>();
    const visit = (id: unknown): void => {
      if (typeof id !== 'string' || needed.has(id) || !ctx.molecules[id]) return;
      needed.add(id);
      for (const step of ctx.molecules[id]!.steps) if (step.atom === 'flow.each') visit(step.params.molecule);
    };
    for (const node of workflow.nodes) {
      if (node.kind === 'molecule') visit(node.ref);
      else if (node.ref === 'flow.each') visit(node.params.molecule);
    }
    const bundle: WorkflowBundle = { schema: 'datakiln.bundle/v1', workflow, molecules: [...needed].sort().map((id) => ctx.molecules[id]!) };
    c.header('Content-Disposition', `attachment; filename="${workflow.id}.datakiln.json"`);
    return c.json(bundle);
  });

  // ───────────── molecules ─────────────

  const moleculeSummary = (mol: Molecule): MoleculeSummary => {
    const summary: MoleculeSummary = {
      id: mol.id,
      name: mol.name,
      description: mol.description,
      tags: mol.tags,
      revision: mol.revision,
      updated_at: mol.updated_at ?? '',
      steps: mol.steps.length,
      params: mol.params.length,
      formula: formula(mol),
      issues: counts(validateMolecule(mol, store.context())),
      used_by: store.usedBy(mol.id),
    };
    if (mol.site) summary.site = mol.site;
    return summary;
  };

  api.get('/molecules', (c) => c.json(c.req.query('full') === '1' ? store.molecules() : store.molecules().map(moleculeSummary)));

  const saveMolecule = async (raw: Record<string, unknown>, expectId?: string) => {
    const { document, force } = unwrap(raw);
    const shaped = shapeMolecule(document);
    if (!shaped.ok) throw badRequest(shaped.message);
    if (expectId !== undefined && shaped.value.id !== expectId) throw badRequest(`The document's identifier "${shaped.value.id}" does not match the address "${expectId}".`);
    const saved = await store.saveMolecule(shaped.value, { force });
    return { molecule: saved, issues: validateMolecule(saved, store.context()), used_by: store.usedBy(saved.id) };
  };

  api.post('/molecules', async (c) => {
    const raw = await body(c);
    const { document } = unwrap(raw);
    if (isPlainObject(document) && typeof document.id === 'string' && store.hasMolecule(document.id)) {
      throw new ApiFailure(409, 'ID_TAKEN', `A molecule with the identifier "${document.id}" already exists.`, { hint: 'Choose another identifier.' });
    }
    return c.json(await saveMolecule(raw), 201);
  });

  api.post('/molecules/validate', async (c) => {
    const shaped = shapeMolecule(unwrap(await body(c)).document);
    if (!shaped.ok) throw badRequest(shaped.message);
    const ctx = store.context();
    return c.json({ issues: validateMolecule(shaped.value, { ...ctx, molecules: { ...ctx.molecules, [shaped.value.id]: shaped.value } }) });
  });

  api.get('/molecules/:id', (c) => {
    const molecule = store.molecule(c.req.param('id'));
    return c.json({ molecule, issues: validateMolecule(molecule, store.context()), used_by: store.usedBy(molecule.id) });
  });

  api.put('/molecules/:id', async (c) => c.json(await saveMolecule(await body(c), c.req.param('id'))));

  api.delete('/molecules/:id', async (c) => {
    await store.deleteMolecule(c.req.param('id'), c.req.query('force') === '1');
    return c.json({ deleted: c.req.param('id') });
  });

  api.get('/molecules/:id/revisions', async (c) => {
    store.molecule(c.req.param('id'));
    return c.json(await store.revisions('molecules', c.req.param('id')));
  });

  api.get('/molecules/:id/revisions/:rev', async (c) => c.json(await store.revision<Molecule>('molecules', c.req.param('id'), Number(c.req.param('rev')))));

  api.post('/library/restore', async (c) => c.json(await store.seed(true)));

  // ───────────── selectors ─────────────

  api.get('/selectors', (c) => c.json({ registry: store.selectors(), stats: store.stats(), issues: validateSelectors(store.selectors()) }));

  api.put('/selectors', async (c) => {
    const raw = await body(c);
    const shaped = shapeSelectors(isPlainObject(raw.registry) ? raw.registry : raw);
    if (!shaped.ok) throw badRequest(shaped.message);
    const issues = validateSelectors(shaped.value);
    if (hasErrors(issues)) throw new ApiFailure(422, 'INVALID_DOCUMENT', 'The selector registry has problems that must be fixed before it can be saved.', { issues });
    const current = store.selectors();
    if (shaped.value.version < current.version && raw.force !== true) {
      throw new ApiFailure(409, 'REVISION_CONFLICT', `The selector registry was saved elsewhere since you opened it (stored version ${current.version}, yours ${shaped.value.version}).`, { hint: 'Reload to take the stored version, or save again to replace it.' });
    }
    return c.json({ registry: await store.saveSelectors(shaped.value), stats: store.stats(), issues });
  });

  /** Add or replace one key. Used by the browser extension's element picker. */
  api.post('/selectors/keys', async (c) => {
    const raw = await body(c);
    const site = typeof raw.site === 'string' ? raw.site.trim().toLowerCase() : '';
    const key = typeof raw.key === 'string' ? raw.key.trim().toLowerCase() : '';
    const candidates = Array.isArray(raw.candidates) ? raw.candidates.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : [];
    if (!/^[a-z0-9_-]{1,40}$/.test(site) || !/^[a-z0-9_-]{1,60}$/.test(key)) throw badRequest('A site name and a key name are needed, made of lower-case letters, digits, hyphens and underscores.');
    if (candidates.length === 0) throw badRequest('At least one selector is needed.');
    const registry = structuredClone(store.selectors());
    const existing = registry.sites[site];
    const entry = existing ?? { name: typeof raw.site_name === 'string' && raw.site_name !== '' ? raw.site_name : site, base_url: typeof raw.base_url === 'string' ? raw.base_url.replace(/\/+$/, '') : '', keys: {} };
    const before = entry.keys[key];
    entry.keys[key] = { description: typeof raw.description === 'string' && raw.description !== '' ? raw.description : (before?.description ?? ''), candidates: [...new Set([...candidates, ...(raw.replace === true ? [] : (before?.candidates ?? []))])], verified_at: new Date().toISOString() };
    registry.sites[site] = entry;
    const issues = validateSelectors(registry);
    if (hasErrors(issues)) throw new ApiFailure(422, 'INVALID_DOCUMENT', 'That key could not be saved.', { issues });
    const saved = await store.saveSelectors(registry);
    return c.json({ registry: saved, target: `@${site}.${key}`, created: before === undefined }, before === undefined ? 201 : 200);
  });

  api.post('/selectors/test', async (c) => {
    const raw = (await body(c)) as unknown as SelectorTestRequest;
    if (typeof raw.url !== 'string' || !/^https?:\/\//i.test(raw.url)) throw badRequest('Give the address of a page to test against, starting with http:// or https://.');
    const candidates = Array.isArray(raw.candidates) ? raw.candidates.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, 30) : [];
    if (candidates.length === 0) throw badRequest('Give at least one selector to test.');
    const profile = typeof raw.profile === 'string' ? raw.profile : store.settings().default_profile;
    const sessionName = typeof raw.session === 'string' ? raw.session : '';
    if (sessionName !== '' && !SESSION_NAME.test(sessionName)) throw badRequest(`"${sessionName}" is not a valid session name.`);
    if (sessionName !== '' && openSessions.has(sessionName)) throw new ApiFailure(409, 'SESSION_BUSY', `The session "${sessionName}" has a sign-in window open. Close it first.`);
    const target = rewriteUrl(store.selectors(), profile || undefined, raw.url, deps.origin()).url;
    const settings = store.settings();
    const session = new BrowserSession({ host: deps.host, sessionsDir: store.sessionsDir, session: sessionName, settings: { headless: settings.browser.headless, channel: settings.browser.channel || undefined } });
    try {
      const page = await session.page();
      const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => undefined);
      const barrier = await detectBarrier(page, response?.status());
      const result: SelectorTestResult = { url: page.url(), title: await page.title(), status: response?.status() ?? 0, results: await probe(page, candidates) };
      if (barrier) result.barrier = barrier;
      return c.json(result);
    } catch (err) {
      throw new ApiFailure(422, 'PAGE_UNAVAILABLE', `The page could not be opened: ${(err as Error).message.split('\n')[0]}`, { hint: 'Check the address, and that the site is reachable from this machine.' });
    } finally {
      await session.close();
    }
  });

  // ───────────── runs ─────────────

  api.post('/runs', async (c) => {
    const record = await runs.create((await body(c)) as RunRequest);
    c.header('Location', `/api/v1/runs/${record.id}`);
    return c.json({ run: record, url: `${deps.origin()}/runs/${record.id}` }, 202);
  });

  api.get('/runs', async (c) => {
    const limit = Number(c.req.query('limit') ?? 100);
    return c.json(await runs.list({ workflow: c.req.query('workflow') || undefined, status: c.req.query('status') || undefined, limit: Number.isFinite(limit) ? limit : 100 }));
  });

  api.get('/queue', (c) => c.json(runs.queueState()));

  api.get('/runs/:id', async (c) => {
    const record = await runs.get(c.req.param('id'));
    return c.json({ run: record, summary: summarize(record), live: runs.isLive(record.id) });
  });

  api.get('/runs/:id/plan', async (c) => c.json(await runs.plan(c.req.param('id'))));

  api.get('/runs/:id/events', async (c) => {
    const after = Number(c.req.query('after') ?? 0);
    return c.json(await runs.events(c.req.param('id'), Number.isFinite(after) ? after : 0));
  });

  api.get('/runs/:id/stream', async (c) => {
    const id = c.req.param('id');
    await runs.get(id);
    const lastId = Number(c.req.header('last-event-id') ?? c.req.query('after') ?? 0);
    return streamSSE(c, async (stream) => {
      let stop: () => void = () => undefined;
      let chain: Promise<void> = Promise.resolve();
      await new Promise<void>((done) => {
        stream.onAbort(() => {
          stop();
          done();
        });
        void runs
          .subscribe(id, Number.isFinite(lastId) ? lastId : 0, (event) => {
            chain = chain
              .then(async () => {
                if (event === null) {
                  const record = await runs.get(id).catch(() => null);
                  await stream.writeSSE({ event: 'end', data: JSON.stringify({ status: record?.status ?? 'unknown' }) });
                  done();
                } else {
                  await stream.writeSSE({ id: String(event.seq), event: 'run', data: JSON.stringify(event) });
                }
              })
              .catch(() => done());
          })
          .then((unsubscribe) => (stop = unsubscribe), () => done());
      });
      stop();
    });
  });

  api.post('/runs/:id/cancel', async (c) => {
    const record = await runs.cancel(c.req.param('id'));
    return c.json({ run: record, live: runs.isLive(record.id) });
  });

  api.delete('/runs/:id', async (c) => {
    await runs.remove(c.req.param('id'));
    return c.json({ deleted: c.req.param('id') });
  });

  api.get('/runs/:id/artifacts', async (c) => c.json((await runs.get(c.req.param('id'))).artifacts));

  api.get('/runs/:id/artifacts/*', async (c) => {
    const id = c.req.param('id');
    await runs.get(id);
    const prefix = `/api/v1/runs/${id}/artifacts/`;
    const name = decodeURIComponent(c.req.path.slice(c.req.path.indexOf(prefix) + prefix.length));
    const root = join(runs.runDir(id), 'artifacts');
    const target = resolve(root, name);
    if (name === '' || !isInside(root, target) || target === resolve(root)) throw notFound('artifact');
    const info = await stat(target).catch(() => null);
    if (!info?.isFile()) throw notFound(`artifact "${name}"`);
    const type = MIME[extname(target).toLowerCase()] ?? 'application/octet-stream';
    // Captured pages are served as text so nothing from a remote site runs in the workbench's origin.
    const safeType = type.startsWith('text/html') || type.startsWith('image/svg') ? 'text/plain; charset=utf-8' : type;
    const headers: Record<string, string> = { 'Content-Type': safeType, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };
    if (c.req.query('download') === '1') headers['Content-Disposition'] = `attachment; filename="${name.split('/').pop()!.replace(/"/g, '')}"`;
    return new Response(await readFile(target), { headers });
  });

  // ───────────── settings and sessions ─────────────

  api.get('/settings', (c) => c.json(store.settings()));

  api.put('/settings', async (c) => {
    const raw = await body(c);
    if (typeof raw.vault_dir === 'string' && raw.vault_dir.trim() !== '') {
      const info = await stat(raw.vault_dir.trim()).catch(() => null);
      if (!info?.isDirectory()) throw new ApiFailure(422, 'VAULT_MISSING', `"${raw.vault_dir.trim()}" is not an existing folder.`, { hint: 'Create the folder first, or clear the field.' });
    }
    if (typeof raw.default_profile === 'string' && raw.default_profile.trim() !== '' && !store.selectors().profiles[raw.default_profile.trim()]) {
      throw new ApiFailure(422, 'UNKNOWN_PROFILE', `There is no selector profile named "${raw.default_profile.trim()}".`);
    }
    const saved = await store.saveSettings(raw);
    deps.host.configure({ headless: saved.browser.headless, channel: saved.browser.channel || undefined, slow_mo_ms: saved.browser.slow_mo_ms || undefined, viewport: { width: 1360, height: 900 } });
    return c.json(saved);
  });

  api.get('/sessions', async (c) => {
    const list: SessionInfo[] = (await store.sessionNames()).map((s) => ({ ...s, open: openSessions.has(s.name) }));
    for (const name of openSessions.keys()) if (!list.some((s) => s.name === name)) list.push({ name, modified_at: new Date().toISOString(), open: true });
    return c.json(list);
  });

  /** Open a visible browser window on a saved session, so the operator can sign in to a site by hand. */
  api.post('/sessions/:name/open', async (c) => {
    const name = c.req.param('name');
    if (!SESSION_NAME.test(name)) throw badRequest(`"${name}" is not a valid session name.`, 'Use lower-case letters, digits, hyphens and underscores.');
    if (openSessions.has(name)) return c.json({ name, open: true });
    const raw = await c.req.json().catch(() => ({}));
    const url = isPlainObject(raw) && typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url) ? raw.url : 'about:blank';
    const settings = store.settings();
    const session = new BrowserSession({ sessionsDir: store.sessionsDir, session: name, settings: { headless: false, channel: settings.browser.channel || undefined } });
    try {
      const page = await session.page();
      page.context().on('close', () => openSessions.delete(name));
      if (url !== 'about:blank') await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
    } catch (err) {
      await session.close();
      throw new ApiFailure(422, 'SESSION_UNAVAILABLE', `A browser window could not be opened: ${(err as Error).message.split('\n')[0]}`, {
        hint: 'A sign-in window needs a display. On a machine without one, sign in on a desktop and copy the session folder into the data folder.',
      });
    }
    openSessions.set(name, session);
    return c.json({ name, open: true });
  });

  api.post('/sessions/:name/close', async (c) => {
    const name = c.req.param('name');
    const session = openSessions.get(name);
    openSessions.delete(name);
    if (session) await session.close();
    return c.json({ name, open: false });
  });

  api.delete('/sessions/:name', async (c) => {
    const name = c.req.param('name');
    if (!SESSION_NAME.test(name)) throw badRequest(`"${name}" is not a valid session name.`);
    if (openSessions.has(name)) throw new ApiFailure(409, 'SESSION_BUSY', 'Close the sign-in window for this session first.');
    await store.deleteSession(name);
    return c.json({ deleted: name });
  });

  api.all('*', (c) => c.json({ error: { code: 'NOT_FOUND', message: `There is no ${c.req.method} ${c.req.path}.` } }, 404));

  app.route('/api/v1', api);
  app.route('/practice', practice);

  // ───────────── the workbench ─────────────

  const serveFile = async (path: string, cache: string): Promise<Response | null> => {
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) return null;
    return new Response(await readFile(path), { headers: { 'Content-Type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache } });
  };

  app.get('*', async (c) => {
    const path = decodeURIComponent(c.req.path);
    const target = resolve(config.webDir, `.${path}`);
    if (isInside(config.webDir, target)) {
      const file = await serveFile(target, path.includes('/_app/immutable/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      if (file) return file;
    }
    if (extname(path) !== '' && !path.endsWith('.html')) return c.text('Not found', 404);
    const shell = (await serveFile(join(config.webDir, 'index.html'), 'no-cache')) ?? (await serveFile(join(config.webDir, '200.html'), 'no-cache'));
    if (shell) return shell;
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>DataKiln</title><body style="font:16px system-ui;background:#16130f;color:#ece4d8;padding:48px;max-width:640px"><h1>DataKiln service is running</h1><p>The workbench has not been built yet. Run <code>bun run build</code> in the project folder, then reload this page.</p><p>The service itself is ready at <a style="color:#f0a05a" href="/api/v1/health">/api/v1/health</a>, and the practice pages are at <a style="color:#f0a05a" href="/practice">/practice</a>.</p></body>`,
    );
  });

  return app;
}
