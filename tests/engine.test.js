import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { Chess } from '../vendor/chess.js';
import { EngineService, parseInfo } from '../js/engine.js';
import { BOTS, getBot, chooseMove } from '../js/bots.js';
import { createNodeEngines } from './engine-adapter.js';

const START = new Chess().fen();
const MATE_IN_ONE = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'; // Ra8#
const HANGING_QUEEN = '4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1'; // Rxd5
const CHECKMATED = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
const STALEMATE = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isLegal = (fen, uci) => new Chess(fen).moves({ verbose: true }).some((m) => m.from + m.to + (m.promotion || '') === uci);
const abort = { name: 'AbortError' };

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A scripted engine. `hang` makes it silent, `auto: false` leaves searches open until finish(). */
function fakeEngines({ auto = true, hang = () => false, bestMove = 'e2e4' } = {}) {
  const workers = [];
  function factory(url) {
    const worker = {
      url,
      sent: [],
      terminated: false,
      searching: false,
      onmessage: null,
      onerror: null,
      emit(line) { if (!this.terminated) this.onmessage?.({ data: line }); },
      finish(move = bestMove) {
        this.searching = false;
        this.emit(`info depth 5 multipv 1 score cp 20 pv ${move}`);
        this.emit(`bestmove ${move}`);
      },
      terminate() { this.terminated = true; },
      postMessage(command) {
        this.sent.push(command);
        if (hang(this, command)) return;
        queueMicrotask(() => {
          if (command === 'uci') this.emit('uciok');
          else if (command === 'isready') this.emit('readyok');
          else if (command.startsWith('go')) {
            this.searching = true;
            if (auto) this.finish();
          } else if (command === 'stop' && this.searching) this.finish('a2a3');
        });
      },
    };
    workers.push(worker);
    return worker;
  }
  return { factory, workers };
}

const until = async (condition) => {
  for (let i = 0; i < 500 && !condition(); i += 1) await sleep(2);
  assert.ok(condition(), 'condition never became true');
};
const noFetch = async () => new Response('nope', { status: 404 });

describe('bots', () => {
  test('seven bots, weakest first, with complete metadata', () => {
    assert.deepEqual(BOTS.map((b) => b.id), ['pip', 'mia', 'leo', 'nora', 'viktor', 'sofia', 'max']);
    for (const bot of BOTS) {
      for (const key of ['name', 'elo', 'tagline', 'description', 'color', 'initial', 'variant']) {
        assert.ok(typeof bot[key] === 'string' && bot[key], `${bot.id}.${key}`);
      }
      assert.match(bot.color, /^#[0-9a-f]{6}$/);
      assert.equal(getBot(bot.id), bot);
    }
    assert.deepEqual(BOTS.map((b) => b.rating), [...BOTS.map((b) => b.rating)].sort((a, b) => a - b));
    assert.deepEqual(BOTS.filter((b) => b.variant === 'full').map((b) => b.id), ['max']);
    assert.equal(getBot('nobody'), undefined);
  });

  const linesFor = (fen, scoreOf) => new Chess(fen).moves({ verbose: true }).map((m) => {
    const move = m.from + m.to + (m.promotion || '');
    return { move, cp: scoreOf(move), mate: null };
  });

  test('chooseMove is always legal and varied', () => {
    const random = seeded(1);
    for (const bot of BOTS.filter((b) => b.mode === 'human')) {
      const seen = new Set();
      for (let i = 0; i < 60; i += 1) {
        const move = chooseMove({ bot, fen: START, lines: linesFor(START, (m) => (m === 'e2e4' ? 40 : 0)), random });
        assert.ok(isLegal(START, move));
        seen.add(move);
      }
      assert.ok(seen.size > 3, `${bot.id} always plays the same moves`);
    }
  });

  test('obvious wins: nora almost always takes them, pip sometimes misses', () => {
    const rates = {};
    for (const id of ['pip', 'nora']) {
      const random = seeded(7);
      for (const [fen, winner] of [[HANGING_QUEEN, 'd1d5'], [MATE_IN_ONE, 'a1a8']]) {
        const lines = linesFor(fen, (m) => (m === winner ? 900 : 0));
        let hits = 0;
        for (let i = 0; i < 300; i += 1) if (chooseMove({ bot: getBot(id), fen, lines, random }) === winner) hits += 1;
        rates[`${id}:${winner}`] = hits / 300;
      }
    }
    assert.ok(rates['nora:d1d5'] > 0.9 && rates['nora:a1a8'] === 1, JSON.stringify(rates));
    assert.ok(rates['pip:d1d5'] > 0.3 && rates['pip:d1d5'] < 0.7, JSON.stringify(rates));
    assert.ok(rates['pip:a1a8'] > 0.2 && rates['pip:a1a8'] < 0.5, JSON.stringify(rates));
  });
});

describe('protocol (scripted engine)', () => {
  test('parseInfo', () => {
    const info = parseInfo('info depth 12 seldepth 18 multipv 2 score cp -35 nodes 10 pv e7e5 g1f3');
    assert.deepEqual(info, { multipv: 2, depth: 12, cp: -35, mate: null, bound: false, pv: ['e7e5', 'g1f3'] });
    assert.equal(parseInfo('info depth 3 score mate -2 pv a1a2').mate, -2);
    assert.equal(parseInfo('info depth 3 currmove a1a2'), null);
    assert.equal(parseInfo('info string NNUE evaluation using something'), null);
    assert.equal(parseInfo('readyok'), null);
  });

  test('loader URL carries the wasm location, relative to the module', async () => {
    const { factory, workers } = fakeEngines();
    const service = new EngineService({ workerFactory: factory });
    await service.load();
    await service.load();
    assert.equal(workers.length, 1);
    const [loader, hash] = workers[0].url.split('#');
    assert.equal(loader, new URL('../engine/stockfish-19-lite-single.js', import.meta.url).href);
    assert.equal(decodeURIComponent(hash), loader.replace(/\.js$/, '.wasm'));
    service.destroy();
    assert.ok(workers[0].terminated);
  });

  test('one search at a time, in order, with options reset after a weak bot', async () => {
    const { factory, workers } = fakeEngines({ auto: false });
    const service = new EngineService({ workerFactory: factory });
    const order = [];
    const first = service.botMove(START, 'viktor').then(() => order.push(1));
    const second = service.analyse(START, { multipv: 3, depth: 8 }).then(() => order.push(2));
    await until(() => workers[0]?.searching);
    assert.equal(workers[0].sent.filter((c) => c.startsWith('go')).length, 1);
    assert.ok(workers[0].sent.includes('setoption name UCI_LimitStrength value true'));
    assert.ok(workers[0].sent.includes('setoption name UCI_Elo value 1900'));
    assert.ok(workers[0].sent.includes('ucinewgame'));
    const mark = workers[0].sent.length;
    workers[0].finish();
    await until(() => workers[0].searching);
    const next = workers[0].sent.slice(mark);
    assert.ok(next.includes('setoption name UCI_LimitStrength value false'));
    assert.ok(next.includes('setoption name Skill Level value 20'));
    assert.ok(next.includes('setoption name MultiPV value 3'));
    assert.ok(!next.includes('ucinewgame'));
    assert.equal(next.at(-1), 'go depth 8 movetime 700');
    workers[0].finish();
    await Promise.all([first, second]);
    assert.deepEqual(order, [1, 2]);
    service.destroy();
  });

  test('cancel rejects everything, drains the stale bestmove, then works again', async () => {
    const { factory, workers } = fakeEngines({ auto: false });
    const service = new EngineService({ workerFactory: factory });
    const running = assert.rejects(service.analyse(START, { movetime: 5000 }), abort);
    const queued = assert.rejects(service.botMove(START, 'leo'), abort);
    await until(() => workers[0]?.searching);
    service.cancel();
    const fresh = service.analyse(START);
    await Promise.all([running, queued]);
    assert.ok(workers[0].sent.includes('stop'));
    await until(() => workers[0].sent.filter((c) => c.startsWith('go')).length === 2);
    workers[0].finish('d2d4');
    assert.equal((await fresh).bestMove, 'd2d4'); // not the a2a3 of the cancelled search
    assert.equal(workers.length, 1);
    service.destroy();
  });

  test('cancel while the engine is still loading', async () => {
    const { factory } = fakeEngines();
    const service = new EngineService({ workerFactory: factory });
    const pending = assert.rejects(service.analyse(START), abort);
    service.cancel();
    await pending;
    assert.equal((await service.analyse(START)).bestMove, 'e2e4');
    service.destroy();
  });

  test('a dead worker times out, reports an error and is replaced on retry', async () => {
    const { factory, workers } = fakeEngines({ hang: (w, c) => workers[0] === w && (c.startsWith('go') || c === 'stop') });
    const statuses = [];
    const service = new EngineService({
      workerFactory: factory,
      onStatus: (s) => statuses.push(s.status),
      timeouts: { searchSlack: 20, stopGrace: 20 },
    });
    await assert.rejects(service.analyse(START, { movetime: 10 }), /stopped responding/);
    assert.ok(workers[0].terminated);
    assert.equal(statuses.at(-1), 'error');
    assert.equal((await service.analyse(START, { movetime: 10 })).bestMove, 'e2e4');
    assert.equal(workers.length, 2);
    assert.equal(statuses.at(-1), 'ready');
    service.destroy();
  });

  test('a worker that crashes while searching rejects the request', async () => {
    const { factory, workers } = fakeEngines({ auto: false });
    const service = new EngineService({ workerFactory: factory });
    const pending = assert.rejects(service.analyse(START), /boom/);
    await until(() => workers[0]?.searching);
    workers[0].onerror({ message: 'boom' });
    await pending;
    service.destroy();
  });

  test('failed direct load falls back to a typed blob; total failure can be retried', async () => {
    const { factory, workers } = fakeEngines({ hang: (w) => !w.url.includes(encodeURIComponent('blob:')) });
    let online = false;
    const service = new EngineService({
      workerFactory: factory,
      fetch: async () => new Response(new Uint8Array(8), { status: online ? 200 : 503 }),
      timeouts: { liteInit: 20, fullInit: 200 },
    });
    await assert.rejects(service.load(), /HTTP 503/);
    online = true;
    await service.load();
    assert.ok(workers.at(-1).url.includes(encodeURIComponent('blob:')));
    service.destroy();
  });

  test('max falls back to lite at full strength when the big network cannot load', async () => {
    const { factory, workers } = fakeEngines();
    let fetches = 0;
    const statuses = [];
    const service = new EngineService({
      workerFactory: factory,
      fetch: async () => { fetches += 1; return noFetch(); },
      onStatus: (s) => statuses.push(`${s.variant}:${s.status}`),
    });
    assert.deepEqual(await service.botMove(START, 'max'), { move: 'e2e4', variant: 'lite', fallback: true });
    assert.ok(statuses.includes('full:error'));
    assert.equal(statuses.at(-1), 'lite:ready');
    assert.ok(workers[0].sent.includes('go movetime 3000'));
    assert.ok(!workers[0].sent.includes('setoption name UCI_LimitStrength value true'));
    const before = fetches;
    assert.equal((await service.botMove(START, 'max')).fallback, true);
    assert.equal(fetches, before, 'no new download attempt right after a failure');
    await assert.rejects(service.load('full'), /manifest unavailable/);
    assert.ok(fetches > before, 'an explicit load retries');
    service.destroy();
  });

  test('chunks are downloaded, reported, cached and reused', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../engine/full/manifest.json', import.meta.url)));
    const small = { loader: manifest.loader, chunks: [0, 1, 2, 3].map((i) => ({ file: `p${i}.wasm`, size: 100, sha256: `h${i}` })) };
    const store = new Map();
    const caches = {
      open: async () => ({
        match: async (key) => store.get(key)?.clone(),
        put: async (key, response) => { store.set(key, response); },
        keys: async () => [...store.keys()].map((url) => ({ url })),
        delete: async (request) => store.delete(request.url),
      }),
    };
    const requested = [];
    let flaky = true;
    const fetch = async (url) => {
      requested.push(url);
      if (url.endsWith('manifest.json')) return new Response(JSON.stringify(small));
      if (url.endsWith('p2.wasm') && flaky) { flaky = false; return new Response(new Uint8Array(3)); } // truncated once
      return new Response(new Uint8Array(100));
    };
    for (let run = 0; run < 2; run += 1) {
      const progress = [];
      const { factory } = fakeEngines();
      const service = new EngineService({
        workerFactory: factory, fetch, caches,
        onStatus: (s) => progress.push(s.progress),
      });
      await service.load('full');
      assert.deepEqual(progress, [...progress].sort((a, b) => a - b));
      assert.equal(progress.at(-1), 1);
      service.destroy();
    }
    assert.equal(requested.filter((u) => u.endsWith('.wasm')).length, 5);
    assert.equal(store.size, 4);
  });

  test('a throwing Cache API is ignored', async () => {
    const { factory } = fakeEngines();
    const service = new EngineService({
      workerFactory: factory,
      caches: { open: async () => { throw new Error('SecurityError'); } },
      fetch: async (url) => new Response(url.endsWith('json')
        ? JSON.stringify({ loader: 'x.js', chunks: [{ file: 'a.wasm', size: 4 }] }) : new Uint8Array(4)),
    });
    await service.load('full');
    service.destroy();
  });

  test('terminal, malformed and illegal positions never reach the engine', async () => {
    const { factory, workers } = fakeEngines();
    const service = new EngineService({ workerFactory: factory });
    for (const fen of [CHECKMATED, STALEMATE]) {
      assert.deepEqual(await service.analyse(fen), { fen, depth: 0, bestMove: null, lines: [] });
      assert.deepEqual(await service.botMove(fen, 'max'), { move: null, variant: 'full', fallback: false });
    }
    await assert.rejects(service.analyse('garbage'));
    await assert.rejects(service.analyse('4k3/4R3/8/8/8/8/8/4K3 w - - 0 1'), /Illegal position/);
    await assert.rejects(service.botMove(START, 'nobody'), /Unknown bot/);
    await assert.rejects(service.load('huge'), /Unknown engine variant/);
    assert.equal(workers.length, 0);
    service.destroy();
  });

  test('destroy aborts pending work and refuses new work', async () => {
    const { factory, workers } = fakeEngines({ hang: (w, c) => c === 'uci' });
    const service = new EngineService({ workerFactory: factory });
    const loading = assert.rejects(service.load(), abort);
    const pending = assert.rejects(service.analyse(START), abort);
    await until(() => workers.length === 1);
    service.destroy();
    await Promise.all([loading, pending]);
    assert.ok(workers[0].terminated);
    await assert.rejects(service.analyse(START), abort);
    await assert.rejects(service.load(), abort);
  });
});

describe('split files', () => {
  test('chunks respect the size limit and rebuild the original', () => {
    const base = new URL('../engine/full/', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('manifest.json', base)));
    const hash = createHash('sha256');
    for (const chunk of manifest.chunks) {
      assert.ok(chunk.size <= 14_000_000);
      assert.equal(statSync(new URL(chunk.file, base)).size, chunk.size);
      hash.update(readFileSync(new URL(chunk.file, base)));
    }
    assert.equal(manifest.size, manifest.chunks.reduce((sum, chunk) => sum + chunk.size, 0));
    // The original file (engine-src/) is not part of the public repository: compare only when it is there.
    const sourceUrl = new URL('../engine-src/stockfish-19-single.wasm', import.meta.url);
    if (!existsSync(sourceUrl)) return;
    const original = readFileSync(sourceUrl);
    assert.equal(hash.digest('hex'), createHash('sha256').update(original).digest('hex'));
    assert.equal(manifest.size, original.length);
  });
});

describe('real Stockfish 19', { timeout: 180000 }, () => {
  const engines = createNodeEngines();
  const statuses = [];
  const service = new EngineService({
    workerFactory: engines.workerFactory,
    fetch: engines.fetch,
    caches: null,
    onStatus: (s) => statuses.push(s),
    random: seeded(3),
  });
  after(async () => { service.destroy(); await engines.cleanup(); });

  test('lite analysis: multipv lines, mate, black to move', async () => {
    const analysis = await service.analyse(START, { movetime: 600, multipv: 3 });
    assert.equal(analysis.lines.length, 3);
    assert.deepEqual(analysis.lines.map((l) => l.multipv), [1, 2, 3]);
    assert.equal(analysis.lines[0].move, analysis.bestMove);
    assert.ok(analysis.depth >= 8, `depth ${analysis.depth}`);
    for (const line of analysis.lines) assert.ok(isLegal(START, line.move) && (line.cp !== null) !== (line.mate !== null));
    const mate = await service.analyse(MATE_IN_ONE, { depth: 6 });
    assert.equal(mate.bestMove, 'a1a8');
    assert.equal(mate.lines[0].mate, 1);
    const black = await service.analyse('4k3/8/8/8/8/8/q7/4K3 b - - 0 1', { depth: 6 });
    assert.ok(black.lines[0].mate > 0 || black.lines[0].cp > 500, 'score is for the side to move');
  });

  test('every lite bot answers with a legal move', async () => {
    for (const bot of BOTS.filter((b) => b.variant === 'lite')) {
      const result = await service.botMove(START, bot.id);
      assert.deepEqual([result.variant, result.fallback], ['lite', false]);
      assert.ok(isLegal(START, result.move), `${bot.id}: ${result.move}`);
      assert.ok(isLegal(HANGING_QUEEN, (await service.botMove(HANGING_QUEEN, bot.id)).move));
    }
  });

  test('analysis is full strength again after weak bots', async () => {
    await service.botMove(START, 'pip');
    const analysis = await service.analyse(HANGING_QUEEN, { depth: 10, multipv: 2 });
    assert.equal(analysis.bestMove, 'd1d5');
    assert.equal(analysis.lines.length, 2);
  });

  test('cancel on the real engine drains and keeps working', async () => {
    const long = assert.rejects(service.analyse(START, { movetime: 20000 }), abort);
    await sleep(300);
    const started = Date.now();
    service.cancel();
    await long;
    const next = await service.analyse(MATE_IN_ONE, { depth: 5 });
    assert.equal(next.bestMove, 'a1a8');
    assert.ok(Date.now() - started < 3000);
  });

  test('full engine: chunked load with progress, max bot moves', async () => {
    statuses.length = 0;
    const result = await service.botMove(START, 'max');
    assert.deepEqual([result.variant, result.fallback], ['full', false]);
    assert.ok(isLegal(START, result.move), result.move);
    const full = statuses.filter((s) => s.variant === 'full');
    assert.equal(full.at(-1).status, 'ready');
    assert.ok(full.filter((s) => s.progress > 0 && s.progress < 1).length >= 5, 'progress was reported');
    const progress = full.map((s) => s.progress);
    assert.deepEqual(progress, [...progress].sort((a, b) => a - b));
    assert.ok(engines.urls.at(-1).includes(encodeURIComponent('blob:')));
    assert.equal((await service.botMove(MATE_IN_ONE, 'max')).move, 'a1a8');
  });
});
