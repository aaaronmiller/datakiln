/**
 * Service entry point. Starts the HTTP service on the local address, refusing
 * to start if the executor and the primitive registry disagree.
 */
import { BrowserHost, assertHandlersComplete } from '@datakiln/executor';
import { GENERATOR, registryHash } from '@datakiln/schema';
import { createApp } from './app.ts';
import { type Config, loadConfig } from './config.ts';
import { RunManager } from './runs.ts';
import { Store } from './store.ts';

export interface Service {
  origin: string;
  port: number;
  config: Config;
  store: Store;
  runs: RunManager;
  stop(): Promise<void>;
}

export async function startService(overrides: Partial<Config> = {}, env: Readonly<Record<string, string | undefined>> = process.env): Promise<Service> {
  assertHandlersComplete();
  const config = { ...loadConfig(env), ...overrides };
  const store = await Store.open(config.dataDir, config.libraryDir);
  const settings = store.settings();
  const host = new BrowserHost({ headless: settings.browser.headless, channel: settings.browser.channel || undefined, slow_mo_ms: settings.browser.slow_mo_ms || undefined, viewport: { width: 1360, height: 900 } });
  let origin = `http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${config.port}`;
  const runs = new RunManager({ store, host, origin: () => origin, env });
  const interrupted = await runs.recover();
  const app = createApp({ config, store, runs, host, origin: () => origin, env });
  const server = Bun.serve({ hostname: config.host, port: config.port, fetch: app.fetch, idleTimeout: 0 });
  const shown = config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host;
  origin = `http://${shown.includes(':') ? `[${shown}]` : shown}:${server.port}`;
  if (interrupted > 0) console.log(`[datakiln] ${interrupted} run(s) were active at the last shutdown and are now marked interrupted.`);
  return {
    origin,
    port: server.port ?? config.port,
    config,
    store,
    runs,
    async stop() {
      await runs.shutdown();
      await host.close();
      await server.stop(true);
    },
  };
}

if (import.meta.main) {
  const service = await startService();
  console.log(`${GENERATOR.name} ${GENERATOR.version} is ready at ${service.origin}`);
  console.log(`  data folder: ${service.config.dataDir}`);
  console.log(`  primitives:  ${registryHash()}`);
  if (service.config.exposed) console.log('  WARNING: listening beyond this machine because DATAKILN_HOST is set. Anyone who can reach this address can run workflows.');
  let stopping = false;
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log('\n[datakiln] stopping…');
    await service.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}
