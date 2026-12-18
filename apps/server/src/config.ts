import { resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  libraryDir: string;
  /** The built workbench. Served when it exists. */
  webDir: string;
  /** True when the operator has asked the service to listen beyond the local machine. */
  exposed: boolean;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export function loadConfig(env: Readonly<Record<string, string | undefined>> = process.env, root = resolve(import.meta.dir, '../../..')): Config {
  const host = env.DATAKILN_HOST?.trim() || '127.0.0.1';
  const port = Number(env.DATAKILN_PORT ?? env.PORT ?? 4777);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`DATAKILN_PORT must be a port number, not "${env.DATAKILN_PORT ?? env.PORT}".`);
  return {
    host,
    port,
    dataDir: resolve(env.DATAKILN_DATA?.trim() || resolve(root, 'data')),
    libraryDir: resolve(env.DATAKILN_LIBRARY?.trim() || resolve(root, 'library')),
    webDir: resolve(env.DATAKILN_WEB?.trim() || resolve(root, 'apps/web/build')),
    exposed: !LOOPBACK.has(host),
  };
}
