import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { getCachedStatsReportHtml } from './src/analysis/nodeStats';
import { deleteSavedMatchFile } from './src/bench/chainCli';

/** Local dev-server endpoints for deleting saved matches and serving live HTML statistical reports. */
function benchResultsApiPlugin(): Plugin {
  return {
    name: 'aoecmp-bench-results-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url ?? '';
        const [pathname, queryString = ''] = rawUrl.split('?');

        if (req.method === 'GET' && pathname === '/api/stats-report.html') {
          try {
            const params = new URLSearchParams(queryString);
            const includeBots = params.get('includeBots') === '1';
            const download = params.get('download') === '1';
            const { html, matches, models } = getCachedStatsReportHtml('bench-results', includeBots);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Stats-Matches', String(matches));
            res.setHeader('X-Stats-Models', String(models));
            if (download) {
              res.setHeader('Content-Disposition', 'attachment; filename="aoecmp-stats-report.html"');
            }
            res.end(html);
          } catch (e) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.end(e instanceof Error ? e.message : String(e));
          }
          return;
        }

        const prefix = '/api/bench-results/';
        if (req.method !== 'DELETE' || !pathname.startsWith(prefix)) {
          next();
          return;
        }
        const encoded = pathname.slice(prefix.length);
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
