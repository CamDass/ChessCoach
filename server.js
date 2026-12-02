// Local static server for Chess Coach. No dependencies.
//   node server.js [--open]        PORT=5000 node server.js
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLAUDE_PATH, STATUS_PATH, createClaudeBridge } from './claude-bridge.js';
import { ENGINE_ANALYSE_PATH, ENGINE_STATUS_PATH, createNativeHandler } from './native-engine.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;

// Only these folders are public. Everything else (engine-src, data-src, tests, tools...) is never served.
const PUBLIC_DIRS = new Set(['js', 'css', 'vendor', 'engine', 'assets', 'puzzles']);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

// The same skeleton the hosting platform puts around index.html.
const HEAD = '<!doctype html><html><head><meta charset=utf-8>'
  + '<meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">'
  + '<link rel=icon type="image/svg+xml" href="assets/favicon.svg">'
  + '<link rel=apple-touch-icon href="assets/apple-touch-icon.png">'
  + '<link rel=manifest href="assets/manifest.webmanifest">'
  + '<meta name=apple-mobile-web-app-capable content=yes><meta name=apple-mobile-web-app-title content="Chess Coach">'
  + '<style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}'
  + 'body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>';
const TAIL = '</body></html>';

export const wrapIndex = (html) => HEAD + html + TAIL;

/** Maps a request URL to 'index', a file path inside a public folder, or null. */
export function resolveRequest(url, root = ROOT) {
  let pathname;
  try {
    // The raw path is used on purpose: URL parsing would silently collapse "..".
    pathname = decodeURIComponent(String(url).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (!pathname.startsWith('/')) return null;
  if (pathname === '/' || pathname === '/index.html') return 'index';
  // iOS asks for these at the site root; they map to one fixed file in assets/.
  if (pathname === '/apple-touch-icon.png' || pathname === '/apple-touch-icon-precomposed.png') {
    return path.join(root, 'assets', 'apple-touch-icon.png');
  }
  const segments = pathname.slice(1).split('/');
  // Rejects "..", hidden files, and Windows aliases (backslashes, "name:stream", "name.").
  const unsafe = (s) => !s || s.startsWith('.') || /[\\:\0]/.test(s) || /[. ]$/.test(s);
  if (segments.length < 2 || !PUBLIC_DIRS.has(segments[0]) || segments.some(unsafe)) return null;
  return path.join(root, ...segments);
}

const inside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

function reply(response, code, body, type = 'text/plain; charset=utf-8', headOnly = false) {
  response.writeHead(code, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(headOnly ? undefined : body);
}

// ---- chess.com proxy -------------------------------------------------------
// chess.com sends no CORS headers on its game address, so the page asks this server for it.
// One fixed host, digits only, no redirects, nothing from the browser is forwarded.

const PROXY_PATH = '/api/chesscom';
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const PROXY_TIMEOUT = 10_000;
const PROXY_MAX_BYTES = 2_000_000;

/** The only address the proxy can reach, or null if the query is not exactly kind + digits. */
export function chessComTarget(url) {
  const query = String(url).split('#')[0].split('?').slice(1).join('?');
  const match = /^(?:kind=(live|daily)&id=(\d{1,20})|id=(\d{1,20})&kind=(live|daily))$/.exec(query);
  if (!match) return null;
  return `https://www.chess.com/callback/${match[1] ?? match[4]}/game/${match[2] ?? match[3]}`;
}

async function readLimited(upstream, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of upstream.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Answer too large'); // leaving the loop cancels the download
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Resolves to [status, JSON body]. */
async function askChessCom(target, { fetchFn, timeoutMs, maxBytes, signal }) {
  const problem = (status, error) => [status, { proxy: 'chess-coach', error }];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  let upstream;
  let text;
  try {
    upstream = await fetchFn(target, {
      redirect: 'error',
      signal: deadline,
      headers: { Accept: 'application/json', 'User-Agent': 'ChessCoach/1.0' },
    });
    if (!upstream.ok) {
      upstream.body?.cancel().catch(() => {});
      if (upstream.status === 404) return problem(404, 'not-found');
      return problem(502, upstream.status === 403 ? 'blocked' : 'failed');
    }
    text = await readLimited(upstream, maxBytes);
  } catch (error) {
    if (deadline.aborted) return problem(504, 'blocked');
    // Before any answer: chess.com is unreachable. After it: the answer is unusable.
    const redirected = /redirect/i.test(`${error?.message} ${error?.cause?.message}`);
    return problem(502, upstream || redirected ? 'failed' : 'blocked');
  }
  try {
    const data = JSON.parse(text);
    if (data?.game && typeof data.game === 'object') return [200, data];
  } catch { /* not JSON */ }
  return problem(502, 'failed');
}

async function proxyChessCom(request, response, options) {
  const send = (status, body) => {
    response.setHeader('Cache-Control', 'no-store');
    response.writeHead(status, {
      'Content-Type': TYPES['.json'],
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify(body));
  };
  // Other web pages must not use this server, including through a DNS name pointing at 127.0.0.1.
  if (!LOCAL_HOST.test(request.headers.host ?? '') || request.headers['sec-fetch-site'] === 'cross-site') {
    send(403, { proxy: 'chess-coach', error: 'forbidden' });
    return;
  }
  const target = chessComTarget(request.url);
  if (!target) {
    send(400, { proxy: 'chess-coach', error: 'bad-request' });
    return;
  }
  const gone = new AbortController();
  response.on('close', () => gone.abort());
  const [status, body] = await askChessCom(target, { ...options, signal: gone.signal });
  if (!response.destroyed) send(status, body);
}

export function createServer({
  root = ROOT, fetchFn = (url, init) => fetch(url, init), timeoutMs = PROXY_TIMEOUT, maxBytes = PROXY_MAX_BYTES,
  claude = createClaudeBridge(), native = createNativeHandler(),
} = {}) {
  return http.createServer(async (request, response) => {
    const headOnly = request.method === 'HEAD';
    const pathname = String(request.url).split(/[?#]/)[0];
    if (pathname === CLAUDE_PATH || pathname === STATUS_PATH) {
      try {
        await claude.handle(request, response, pathname);
      } catch (error) {
        console.error(error);
        if (response.headersSent) response.destroy();
        else reply(response, 500, 'Server error');
      }
      return;
    }
    if (pathname === ENGINE_STATUS_PATH || pathname === ENGINE_ANALYSE_PATH) {
      try {
        await native.handle(request, response, pathname);
      } catch (error) {
        console.error(error);
        if (response.headersSent) response.destroy();
        else reply(response, 500, 'Server error');
      }
      return;
    }
    if (request.method !== 'GET' && !headOnly) {
      response.setHeader('Allow', 'GET, HEAD');
      reply(response, 405, 'Method not allowed');
      return;
    }
    try {
      if (String(request.url).split(/[?#]/)[0] === PROXY_PATH) {
        if (headOnly) reply(response, 405, 'Method not allowed', undefined, true);
        else await proxyChessCom(request, response, { fetchFn, timeoutMs, maxBytes });
        return;
      }
      const target = resolveRequest(request.url, root);
      if (target === null) {
        reply(response, 404, 'Not found', undefined, headOnly);
        return;
      }
      if (target === 'index') {
        const html = await readFile(path.join(root, 'index.html'), 'utf8');
        reply(response, 200, wrapIndex(html), TYPES['.html'], headOnly);
        return;
      }
      // Links must not lead outside the public folder they appear to be in.
      const realRoot = await realpath(root);
      const real = await realpath(target);
      const folder = path.relative(root, target).split(path.sep)[0];
      const info = await stat(real);
      if (!inside(path.join(realRoot, folder), real) || !info.isFile()) {
        reply(response, 404, 'Not found', undefined, headOnly);
        return;
      }
      response.writeHead(200, {
        'Content-Type': TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      if (headOnly) {
        response.end();
        return;
      }
      const stream = createReadStream(real);
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      stream.pipe(response);
    } catch (error) {
      const missing = error?.code === 'ENOENT' || error?.code === 'ENOTDIR';
      if (!missing) console.error(error);
      if (response.headersSent) response.destroy();
      else reply(response, missing ? 404 : 500, missing ? 'Not found' : 'Server error', undefined, headOnly);
    }
  });
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => console.log(`Open ${url} in your browser.`));
  child.unref();
}

function main() {
  const port = process.env.PORT ? Number(process.env.PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid PORT: ${process.env.PORT}`);
    process.exitCode = 1;
    return;
  }
  const server = createServer();
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE'
      ? `Port ${port} is already in use. Chess Coach may already be running at http://${HOST}:${port}/ `
        + '- otherwise set another port with the PORT environment variable.'
      : error.message);
    process.exitCode = 1;
  });
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${server.address().port}/`;
    console.log(`Chess Coach is running at ${url}\nPress Ctrl+C to stop.`);
    if (process.argv.includes('--open')) openBrowser(url);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  main();
}
