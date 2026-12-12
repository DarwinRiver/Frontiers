// Serves site/ for trying the game locally (#7, #11).
// node tools/serve.ts [port] [--pages]
//
// By default it sends the headers that make the page cross-origin isolated,
// so the fleet can share memory (an endless loop then names its drone).
// With --pages it serves like GitHub Pages: under /Frontiers/ and without
// those headers, so the page has to isolate itself with its service worker.
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.png': 'image/png',
};

export interface ServeOptions {
  port: number;
  /** Where the site is served from: '/' or, like GitHub Pages, '/Frontiers/' */
  base?: string;
  /** Send the cross-origin isolation headers (GitHub Pages doesn't) */
  isolate?: boolean;
  dir?: string;
}

export function serve({ port, base = '/', isolate = true, dir = new URL('../site/', import.meta.url).pathname }: ServeOptions): Promise<Server> {
  const server = createServer(async (req, res) => {
    let path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (path === base.replace(/\/$/, '')) { res.writeHead(301, { Location: base }).end(); return; }
    if (!path.startsWith(base)) { res.writeHead(404).end('not found'); return; }
    path = normalize('/' + path.slice(base.length)).replace(/^(\.\.[/\\])+/, '');
    try {
      const file = join(dir, path.endsWith('/') ? path + 'index.html' : path);
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store',
        ...(isolate ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {}),
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise(resolve => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pages = process.argv.includes('--pages');
  const port = Number(process.argv.slice(2).find(a => /^\d+$/.test(a)) ?? 8080);
  const base = pages ? '/Frontiers/' : '/';
  await serve({ port, base, isolate: !pages });
  console.log(`Frontiers: http://localhost:${port}${base}${pages ? ' (as GitHub Pages serves it)' : ''}`);
}
