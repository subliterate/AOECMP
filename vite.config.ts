import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { deleteSavedMatchFile } from './src/bench/chainCli';

/** Local dev-server endpoint so saved matches can be deleted directly from the webpage. */
function benchResultsApiPlugin(): Plugin {
  return {
    name: 'aoecmp-bench-results-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url ?? '';
        const prefix = '/api/bench-results/';
        if (req.method !== 'DELETE' || !rawUrl.startsWith(prefix)) {
          next();
          return;
        }
        const encoded = rawUrl.slice(prefix.length).split('?')[0];
        let filename: string;
        try {
          filename = decodeURIComponent(encoded);
        } catch {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Invalid filename encoding' }));
          return;
        }
        try {
          const result = deleteSavedMatchFile(filename, 'bench-results');
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true, deleted: result.deleted, remaining: result.remaining.length }));
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          res.statusCode = message.includes('does not exist') ? 404 : 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: message }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), benchResultsApiPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
