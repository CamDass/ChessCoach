import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer, resolveRequest } from '../server.js';
import { fetchChessComGame, parseChessComLink } from '../js/chesscom.js';

/** Sends the path exactly as written (fetch would normalise ".."). */
function request(port, rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('serves the app, with MIME types, and nothing private', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'chess-coach-'));
  for (const dir of ['js', 'engine', 'engine-src', 'css', 'puzzles', 'data-src']) await mkdir(path.join(root, dir));
  await writeFile(path.join(root, 'puzzles', 'index.json'), '{}');
  await writeFile(path.join(root, 'data-src', 'dump.json'), 'secret');
  await writeFile(path.join(root, 'index.html'), '<title>Chess Coach</title><div id="app"></div>');
  await writeFile(path.join(root, 'js', 'main.js'), 'export {};');
  await writeFile(path.join(root, 'css', 'app.css'), 'a{}');
  await writeFile(path.join(root, 'engine', 'x.wasm'), 'wasm');
  await writeFile(path.join(root, 'engine-src', 'big.wasm'), 'secret');
  await writeFile(path.join(root, 'secret.txt'), 'secret');
  await writeFile(path.join(root, 'js', '.env'), 'secret');

  const server = createServer({ root });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const { port } = server.address();

  const index = await request(port, '/');
  assert.equal(index.status, 200);
  assert.match(index.headers['content-type'], /^text\/html/);
  assert.ok(index.body.startsWith('<!doctype html><html><head><meta charset=utf-8>'));
  assert.ok(index.body.includes('<div id="app"></div></body></html>'));
  assert.equal((await request(port, '/index.html?x=1')).body, index.body);

  const types = { '/puzzles/index.json': 'application/json', '/js/main.js?v=2': 'text/javascript', '/css/app.css': 'text/css', '/engine/x.wasm': 'application/wasm' };
  for (const [url, type] of Object.entries(types)) {
    const res = await request(port, url);
    assert.equal(res.status, 200, url);
    assert.ok(res.headers['content-type'].startsWith(type), url);
  }
  const head = await request(port, '/engine/x.wasm', 'HEAD');
  assert.equal(head.headers['content-length'], '4');
  assert.equal(head.body, '');

  const forbidden = [
    '/engine-src/big.wasm', '/ENGINE-SRC/big.wasm', '/engine-src./big.wasm', '/engine/../engine-src/big.wasm',
    '/engine/%2e%2e/engine-src/big.wasm', '/js/..%2fengine-src%2fbig.wasm', '/js/..%5cengine-src%5cbig.wasm',
    '/js/..\\engine-src\\big.wasm', '/../secret.txt', '/js/../../secret.txt', '//etc/passwd', '/secret.txt',
    '/data-src/dump.json', '/puzzles/../data-src/dump.json', '/DATA-SRC/dump.json', '/js/.env', '/js/main.js::$DATA', '/js/%00', '/js/%E0%A4%A', '/js', '/js/', '/js/missing.js', '/server.js',
  ];
  for (const url of forbidden) {
    const res = await request(port, url);
    assert.equal(res.status, 404, url);
    assert.ok(!res.body.includes('secret'), url);
  }
  assert.equal((await request(port, '/', 'POST')).status, 405);
});

test('resolveRequest only maps public folders', () => {
  assert.equal(resolveRequest('/', '/root'), 'index');
  assert.equal(resolveRequest('/vendor/chess.js', '/root'), path.join('/root', 'vendor', 'chess.js'));
  assert.equal(resolveRequest('/tests/game.test.js', '/root'), null);
  assert.equal(resolveRequest('js/main.js', '/root'), null);
});

// ---- chess.com proxy (chess.com itself is faked) -------------------------------

/** A server whose upstream requests go to `upstream`; returns a getter for the proxy route. */
async function proxy(t, upstream, options = {}) {
  const calls = [];
  const server = createServer({
    ...options,
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return upstream(url, init);
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const { port } = server.address();
  const ask = async (query, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: `/api/chesscom${query}`, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body, json: body.startsWith('{') ? JSON.parse(body) : null }));
    });
    req.on('error', reject);
    req.end();
  });
  return { ask, calls, port };
}

test('proxy: fixed address, nothing forwarded, JSON returned', async (t) => {
  const answer = { game: { moveList: 'mC0K' }, players: {} };
  const { ask, calls, port } = await proxy(t, () => new Response(JSON.stringify(answer), { headers: { 'set-cookie': 'a=b' } }));
  const res = await ask('?kind=live&id=123456', {
    headers: { cookie: 'secret=1', authorization: 'secret', referer: 'http://127.0.0.1/', 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, answer);
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
  assert.equal((await ask('?id=9&kind=daily', { headers: { host: `localhost:${port}` } })).status, 200);
  assert.deepEqual(calls.map((c) => c.url), [
    'https://www.chess.com/callback/live/game/123456', 'https://www.chess.com/callback/daily/game/9',
  ]);
  assert.equal(calls[0].init.redirect, 'error');
  assert.deepEqual(calls[0].init.headers, { Accept: 'application/json', 'User-Agent': 'ChessCoach/1.0' });
});

test('proxy: only a kind and digits, only for this computer', async (t) => {
  const { ask, calls, port } = await proxy(t, () => assert.fail('no upstream request'));
  const bad = [
    '', '?', '?kind=live', '?id=1', '?kind=live&id=', '?kind=live&id=1a', '?kind=live&id=-1', '?kind=live&id=1.5',
    `?kind=live&id=${'1'.repeat(21)}`, '?kind=computer&id=1', '?kind=LIVE&id=1', '?kind=live&id=1&url=https://evil.example',
    '?kind=live&id=1&id=2', '?kind=live&id=1%2F..%2F2', '?kind=live%2Fgame&id=1', '?kind=live&id=%31', '?kind=live&id=1?x=1',
  ];
  for (const query of bad) {
    const res = await ask(query);
    assert.equal(res.status, 400, query);
    assert.deepEqual(res.json, { proxy: 'chess-coach', error: 'bad-request' });
  }
  for (const headers of [{ host: `evil.example:${port}` }, { host: '127.0.0.1.evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await ask('?kind=live&id=1', { headers })).status, 403, JSON.stringify(headers));
  }
  assert.equal((await ask('?kind=live&id=1', { method: 'POST' })).status, 405);
  assert.equal((await ask('?kind=live&id=1', { method: 'HEAD' })).status, 405);
  for (const path of ['/extra?kind=live&id=1', '/..%2f..%2fsecret']) assert.equal((await ask(path)).status, 404, path);
  assert.equal(calls.length, 0);
});

test('proxy: upstream problems become error codes', async (t) => {
  const cases = {
    1: [() => new Response('{}', { status: 404 }), 404, 'not-found'],
    2: [() => new Response('no', { status: 403 }), 502, 'blocked'],
    3: [() => new Response('slow down', { status: 429 }), 502, 'failed'],
    4: [() => new Response('boom', { status: 500 }), 502, 'failed'],
    5: [() => { throw new TypeError('fetch failed'); }, 502, 'blocked'],
    6: [() => { throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') }); }, 502, 'failed'],
    7: [() => new Response('<html>'), 502, 'failed'],
    8: [() => new Response('{"message":"x"}'), 502, 'failed'],
    9: [() => new Response(`{"game":{"x":"${'a'.repeat(5000)}"}}`), 502, 'failed'],
    10: [(url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))), 504, 'blocked'],
    11: [(url, init) => new Response(new ReadableStream({
      start(controller) { init.signal.addEventListener('abort', () => controller.error(init.signal.reason)); },
    })), 504, 'blocked'],
  };
  // AbortSignal.timeout does not keep the process alive by itself.
  const keepAlive = setInterval(() => {}, 50);
  t.after(() => clearInterval(keepAlive));
  const { ask } = await proxy(t, (url, init) => cases[/\d+$/.exec(url)[0]][0](url, init), { timeoutMs: 100, maxBytes: 1000 });
  for (const [id, [, status, error]] of Object.entries(cases)) {
    const res = await ask(`?kind=live&id=${id}`);
    assert.deepEqual([res.status, res.json], [status, { proxy: 'chess-coach', error }], `case ${id}`);
  }
});

test('proxy: the client reads a game through it', async (t) => {
  const { port } = await proxy(t, () => new Response(JSON.stringify({
    game: { moveList: 'mC0K', isFinished: true, pgnHeaders: { White: 'invented', Black: 'invented too', Result: '*' } },
  })));
  const game = await fetchChessComGame(parseChessComLink('https://www.chess.com/game/live/42'), { proxyBase: `http://127.0.0.1:${port}/` });
  assert.deepEqual(game.san, ['e4', 'e5']);
});
