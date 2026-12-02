import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import http from 'node:http';
import { createNative } from '../js/native.js';
import { createNativeEngine, createNativeHandler, powerThreads } from '../native-engine.js';

const HW = { cpu: 'Test CPU', threads: 16, gpus: ['GPU X'], onBattery: false };
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** A fake UCI program. */
function fakeSpawn(log = []) {
  return () => {
    const proc = new EventEmitter();
    proc.pid = 0;
    proc.stdout = new PassThrough({ encoding: 'utf8' });
    proc.stdin = new PassThrough();
    proc.kill = () => {};
    proc.stdin.on('data', (chunk) => {
      for (const line of String(chunk).split('\n').filter(Boolean)) {
        log.push(line);
        if (line === 'uci') proc.stdout.write('uciok\n');
        else if (line === 'isready') proc.stdout.write('readyok\n');
        else if (line.startsWith('go')) {
          proc.stdout.write('info depth 10 multipv 1 score cp 30 nodes 1 pv e2e4 e7e5\n'
            + 'info depth 10 multipv 2 score cp 20 nodes 1 pv d2d4 d7d5\nbestmove e2e4 ponder e7e5\n');
        }
      }
    });
    return proc;
  };
}

test('power levels map to thread counts', () => {
  assert.equal(powerThreads('quiet', HW), 2);
  assert.equal(powerThreads('balanced', HW), 4);
  assert.equal(powerThreads('max', HW), 14);
  assert.equal(powerThreads('auto', HW, true), 2);
  assert.equal(powerThreads('auto', HW, false), 4);
  assert.equal(powerThreads('max', { threads: 1 }), 1);
});

test('a search returns the shape of the built-in engine and sets threads', async () => {
  const log = [];
  const engine = createNativeEngine({ binary: 'fake', spawnFn: fakeSpawn(log), detect: async () => HW, idleMs: 10_000 });
  const result = await engine.analyse(START, { movetime: 200, multipv: 2, power: 'max' });
  assert.equal(result.bestMove, 'e2e4');
  assert.equal(result.depth, 10);
  assert.deepEqual(result.lines.map((l) => [l.multipv, l.move, l.cp]), [[1, 'e2e4', 30], [2, 'd2d4', 20]]);
  assert.ok(log.includes('setoption name Threads value 3'));
  assert.ok(log.includes('setoption name MultiPV value 2'));
  assert.ok(log.some((l) => l === `position fen ${START}`));
  engine.close();
});

test('without the program the engine reports itself unavailable', async () => {
  const engine = createNativeEngine({ binary: null, detect: async () => HW });
  assert.equal((await engine.status()).available, false);
  await assert.rejects(engine.analyse(START, {}));
});

function listen(handler) {
  const server = http.createServer((req, res) => handler.handle(req, res, req.url.split('?')[0]));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const post = (server, body, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ port: server.address().port, host: '127.0.0.1', path: '/api/engine/analyse', method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
  });
  req.on('error', reject);
  req.end(JSON.stringify(body));
});

test('the HTTP side validates the position and the origin', async () => {
  const engine = createNativeEngine({ binary: 'fake', spawnFn: fakeSpawn(), detect: async () => HW });
  const server = await listen(createNativeHandler(engine));
  try {
    const ok = await post(server, { fen: START, movetime: 100 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.result.bestMove, 'e2e4');
    assert.equal((await post(server, { fen: 'nonsense' })).status, 400);
    assert.equal((await post(server, { fen: START }, { Host: 'evil.example' })).status, 403);
    assert.equal((await post(server, { fen: START }, { Origin: 'http://evil.example' })).status, 403);
    assert.equal((await post(server, { fen: START }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  } finally {
    engine.close();
    server.close();
  }
});

/** A stand-in for EngineService. */
function fakeEngine() {
  const calls = [];
  return {
    calls,
    analyse: async (fen, o) => { calls.push(['wasm', o]); return { fen, depth: 1, bestMove: 'a2a3', lines: [] }; },
    botMove: async () => ({ move: 'wasm', variant: 'lite', fallback: false }),
    cancel() { calls.push(['cancel']); },
  };
}
const answer = (body, ok = true) => ({ ok, json: async () => body });

test('the page uses the native engine when available, scaled movetime, and falls back on failure', async () => {
  const engine = fakeEngine();
  const sent = [];
  let broken = false;
  const fetchFn = async (url, init) => {
    if (url.endsWith('status')) return answer({ proxy: 'chess-coach', available: true, powers: { auto: 4 } });
    sent.push(JSON.parse(init.body));
    if (broken) return answer({}, false);
    return answer({ proxy: 'chess-coach', result: { fen: START, depth: 20, bestMove: 'e2e4', lines: [] } });
  };
  const native = createNative(engine, { fetchFn, power: 'max' });
  await native.ready;
  assert.equal(native.status.state, 'on');
  const result = await engine.analyse(START, { movetime: 1000, multipv: 3 });
  assert.equal(result.depth, 20);
  assert.deepEqual([sent[0].movetime, sent[0].multipv, sent[0].power], [300, 3, 'max']);
  assert.equal((await engine.botMove(START, 'max')).move, 'e2e4');
  assert.equal((await engine.botMove(START, 'club')).move, 'wasm'); // weaker bots stay on the built-in engine
  broken = true;
  assert.equal((await engine.analyse(START, { movetime: 500 })).bestMove, 'a2a3'); // fell back
});

test('the page keeps the built-in engine when the local engine is missing', async () => {
  const engine = fakeEngine();
  const native = createNative(engine, { fetchFn: async () => { throw new Error('offline'); } });
  await native.ready;
  assert.equal(native.status.state, 'off');
  assert.equal((await engine.analyse(START, { movetime: 500 })).bestMove, 'a2a3');
});
