import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

interface EsbuildBuildResult {
  outputFiles?: { text: string }[];
}

interface EsbuildModule {
  build(options: Record<string, unknown>): Promise<EsbuildBuildResult>;
}

const bundleCache = new Map<string, Promise<string>>();

/** Number of available logical CPU cores/threads on this machine (at least 1). */
export function defaultParallelism(): number {
  return Math.max(1, availableParallelism());
}

/**
 * Bundles a TypeScript worker entrypoint into self-contained CommonJS code in memory once per
 * process using Vite's installed esbuild. Avoids spawning full vite-node servers per worker thread
 * and creates no temporary files on disk.
 */
export function compileWorkerCode(entryUrl: URL): Promise<string> {
  const entryPath = fileURLToPath(entryUrl);
  const cached = bundleCache.get(entryPath);
  if (cached) return cached;

  const promise = (async () => {
    const require = createRequire(import.meta.url);
    const esbuild = require('esbuild') as EsbuildModule;
    const nodeMajor = process.versions.node.split('.')[0] || '20';
    const result = await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      target: `node${nodeMajor}`,
      packages: 'external',
      keepNames: true,
      logLevel: 'silent',
    });
    const code = result.outputFiles?.[0]?.text;
    if (!code) throw new Error(`Failed to bundle worker entrypoint: ${entryPath}`);
    return code;
  })();

  promise.catch(() => {
    bundleCache.delete(entryPath);
  });
  bundleCache.set(entryPath, promise);
  return promise;
}

/** Spawns a Node worker thread running the cached in-memory bundle for `entryUrl`. */
export async function spawnWorkerThread(entryUrl: URL, workerData?: unknown): Promise<Worker> {
  const code = await compileWorkerCode(entryUrl);
  return new Worker(code, { eval: true, ...(workerData !== undefined ? { workerData } : {}) });
}
