// EngineService: Stockfish 19 (stockfish.js, single-threaded wasm) over UCI in Web Workers.
//
// Two independent engine instances, each with its own FIFO queue:
//   lite  engine/stockfish-19-lite-single.{js,wasm}  analysis and every bot except max
//   full  engine/full/*  the 99 MB network, split in chunks (tools/split-engine.js), for the max bot
//
// The stock loader reads the wasm URL from the worker's location hash:  loader.js#<encodeURIComponent(url)>.
// It has no support for split files, so the chunks are downloaded here, glued into a Blob and
// handed to the loader as a blob: URL.
import { Chess } from '../vendor/chess.js';
import { getBot, chooseMove } from './bots.js';

const ENGINE_DIR = new URL('../engine/', import.meta.url);
const LITE_JS = new URL('stockfish-19-lite-single.js', ENGINE_DIR);
const LITE_WASM = new URL('stockfish-19-lite-single.wasm', ENGINE_DIR);
const FULL_MANIFEST = new URL('full/manifest.json', ENGINE_DIR);

const CACHE_NAME = 'chess-coach-engine';
const HASH_MB = { lite: 16, full: 64 };
const PARALLEL_DOWNLOADS = 3;
const DOWNLOAD_ATTEMPTS = 3;

const DEFAULT_TIMEOUTS = {
  liteInit: 20000, // worker start until uciok, direct load
  fullInit: 90000, // same, once the 99 MB are already in memory (compilation)
  stall: 30000, // download without a single new byte
  sync: 20000, // isready between searches
  searchSlack: 12000, // allowed on top of movetime
  depthSearch: 90000, // search limited by depth only (beginner bots)
  stopGrace: 5000, // bestmove expected after "stop"
  fullRetry: 120000, // botMove does not retry a failed full engine before this delay (load() always does)
};

function abortError(message = 'Engine request cancelled') {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/** Parse a UCI "info" line. Returns null if it carries no scored principal variation. */
export function parseInfo(text) {
  if (!text.startsWith('info ')) return null;
  const tokens = text.split(/\s+/);
  const info = { multipv: 1, depth: 0, cp: null, mate: null, bound: false, pv: [] };
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === 'string') return null;
    if (token === 'depth') info.depth = Number(tokens[++i]);
    else if (token === 'multipv') info.multipv = Number(tokens[++i]);
    else if (token === 'score') {
      const kind = tokens[++i];
      const value = Number(tokens[++i]);
      if (kind === 'cp') info.cp = value;
      else if (kind === 'mate') info.mate = value;
    } else if (token === 'lowerbound' || token === 'upperbound') info.bound = true;
    else if (token === 'pv') {
      info.pv = tokens.slice(i + 1).filter(Boolean);
      break;
    }
  }
  if (info.pv.length === 0 || (info.cp === null && info.mate === null)) return null;
  return info;
}

/** Turn the collected info lines into the public `lines` array. */
function buildLines(slots, byMove, bestMove) {
  const seen = new Set();
  let lines = [...slots.values()]
    .sort((a, b) => a.multipv - b.multipv)
    .filter((info) => !seen.has(info.pv[0]) && seen.add(info.pv[0]));
  if (bestMove && lines[0]?.pv[0] !== bestMove) {
    // Keep lines[0] consistent with bestmove (the engine may switch right when it stops).
    const found = lines.find((info) => info.pv[0] === bestMove) ?? byMove.get(bestMove)
      ?? { depth: 0, cp: null, mate: null, pv: [bestMove] };
    lines = [found, ...lines.filter((info) => info.pv[0] !== bestMove)].slice(0, Math.max(lines.length, 1));
  }
  return lines.map((info, index) => ({
    multipv: index + 1,
    move: info.pv[0],
    pv: info.pv,
    cp: info.cp,
    mate: info.mate,
    depth: info.depth,
  }));
}

/** One live worker speaking UCI. Once failed it is terminated and never reused. */
class UciConnection {
  constructor(worker) {
    this.worker = worker;
    this.dead = null;
    this.onDead = null;
    this.listeners = new Set();
    worker.onmessage = (event) => {
      const data = event?.data;
      if (typeof data !== 'string') return;
      for (const raw of data.split('\n')) {
        const text = raw.trim();
        if (text) for (const listener of [...this.listeners]) listener.line(text);
      }
    };
    worker.onerror = (event) => {
      event?.preventDefault?.();
      this.fail(new Error(`Engine worker error: ${event?.message || 'the worker could not run'}`));
    };
  }

  send(command) {
    if (this.dead) throw this.dead;
    this.worker.postMessage(command);
  }

  fail(error) {
    if (this.dead) return;
    this.dead = error;
    try { this.worker.terminate(); } catch { /* already gone */ }
    for (const listener of [...this.listeners]) listener.fail(error);
    this.listeners.clear();
    this.onDead?.(error);
  }

  /** Send a command and wait for the line that answers it. */
  request(command, isAnswer, timeout) {
    return new Promise((resolve, reject) => {
      if (this.dead) { reject(this.dead); return; }
      let timer = null;
      const listener = {
        line: (text) => {
          if (!isAnswer(text)) return;
          clearTimeout(timer);
          this.listeners.delete(listener);
          resolve(text);
        },
        fail: (error) => { clearTimeout(timer); reject(error); },
      };
      this.listeners.add(listener);
      timer = setTimeout(() => this.fail(new Error(`Engine did not answer "${command}" in time`)), timeout);
      this.send(command);
    });
  }

  /** Start a search. `stop()` asks for an early bestmove; the promise settles only once it arrives. */
  search(fen, goCommand, { timeout, grace }) {
    let stop = () => {};
    const promise = new Promise((resolve, reject) => {
      if (this.dead) { reject(this.dead); return; }
      const slots = new Map(); // multipv -> latest info
      const byMove = new Map();
      let timer = null;
      let graceTimer = null;
      let finished = false;
      const finish = () => {
        finished = true;
        clearTimeout(timer);
        clearTimeout(graceTimer);
        this.listeners.delete(listener);
      };
      const listener = {
        line: (text) => {
          if (text.startsWith('bestmove')) {
            finish();
            const move = text.split(/\s+/)[1];
            const bestMove = move && move !== '(none)' && move !== '0000' ? move : null;
            resolve({ bestMove, lines: bestMove ? buildLines(slots, byMove, bestMove) : [] });
            return;
          }
          const info = parseInfo(text);
          if (!info) return;
          byMove.set(info.pv[0], info);
          const previous = slots.get(info.multipv);
          if (!info.bound || !previous || previous.bound) slots.set(info.multipv, info);
        },
        fail: (error) => { finish(); reject(error); },
      };
      this.listeners.add(listener);
      stop = () => {
        if (finished || graceTimer !== null || this.dead) return;
        graceTimer = setTimeout(() => this.fail(new Error('Engine stopped responding')), grace);
        this.send('stop');
      };
      timer = setTimeout(() => stop(), timeout);
      this.send(`position fen ${fen}`);
      this.send(goCommand);
    });
    return { promise, stop: () => stop() };
  }
}

/** A public request: rejected immediately on cancel, even while the engine is still draining. */
function createJob(jobs) {
  const job = { aborted: false, onAbort: null };
  job.promise = new Promise((resolve, reject) => {
    job.resolve = (value) => { jobs.delete(job); resolve(value); };
    job.reject = (error) => { jobs.delete(job); reject(error); };
  });
  job.abort = () => {
    if (job.aborted) return;
    job.aborted = true;
    job.reject(abortError());
    job.onAbort?.();
  };
  jobs.add(job);
  return job;
}

/** One engine instance (lite or full): lazy loading plus a FIFO queue. */
class Slot {
  constructor(service, variant) {
    this.service = service;
    this.variant = variant;
    this.connection = null;
    this.loading = null;
    this.queue = [];
    this.running = false;
    this.failedAt = 0;
  }

  load() {
    if (this.service.destroyed) return Promise.reject(abortError('Engine service destroyed'));
    if (this.connection && !this.connection.dead) return Promise.resolve();
    if (!this.loading) {
      this.loading = this.service._start(this.variant).then(
        (connection) => {
          this.loading = null;
          this.connection = connection;
          this.failedAt = 0;
          connection.onDead = (error) => {
            if (this.connection !== connection) return;
            this.connection = null;
            this.failedAt = Date.now();
            this.service._status(this.variant, 'error', 0, error.message);
          };
          this.service._status(this.variant, 'ready', 1, `${this.variant === 'full' ? 'Full' : 'Lite'} engine ready`);
        },
        (error) => {
          this.loading = null;
          this.failedAt = Date.now();
          this.service._status(this.variant, 'error', 0, error.message);
          throw error;
        },
      );
    }
    return this.loading;
  }

  enqueue(job, run, onFail) {
    this.queue.push({ job, run, onFail });
    this._pump();
  }

  async _pump() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length > 0) {
      const { job, run, onFail } = this.queue.shift();
      if (job.aborted) continue;
      try {
        await this.load();
        if (job.aborted) continue;
        if (!this.connection) throw new Error('Engine stopped unexpectedly');
        job.resolve(await run(this.connection));
      } catch (error) {
        if (job.aborted) continue;
        if (onFail) onFail(error);
        else job.reject(error);
      }
    }
    this.running = false;
  }
}

export class EngineService {
  /**
   * @param {object} [options]
   * @param {(status: {variant, status, progress, message}) => void} [options.onStatus]
   * Test hooks (all optional):
   * @param {(url: string, info: {variant: string}) => Worker} [options.workerFactory]
   * @param {typeof fetch} [options.fetch]
   * @param {CacheStorage|null} [options.caches]
   * @param {object} [options.timeouts]  overrides of DEFAULT_TIMEOUTS, in ms
   * @param {() => number} [options.random]
   */
  constructor({ onStatus, workerFactory, fetch: fetchFn, caches: cacheStorage, timeouts, random } = {}) {
    this.destroyed = false;
    this._onStatus = onStatus;
    this._workerFactory = workerFactory ?? ((url) => new Worker(url));
    this._fetch = fetchFn ?? ((url, init) => globalThis.fetch(url, init));
    this._cacheStorage = cacheStorage;
    this._timeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
    this._random = random ?? Math.random;
    this._jobs = new Set();
    this._lifetime = new AbortController();
    this._slots = { lite: new Slot(this, 'lite'), full: new Slot(this, 'full') };
  }

  load(variant = 'lite') {
    const slot = this._slots[variant];
    if (!slot) return Promise.reject(new Error(`Unknown engine variant: ${variant}`));
    return slot.load();
  }

  /** With both `depth` and `movetime` (default 700), the search stops at whichever comes first. */
  async analyse(fen, { movetime = 700, depth, multipv = 1 } = {}) {
    const position = this._position(fen);
    if (position.legalCount === 0) return { fen, depth: 0, bestMove: null, lines: [] };

    const time = Number.isFinite(movetime) ? Math.max(10, Math.floor(movetime)) : 700;
    const limit = Number.isFinite(depth) ? `depth ${Math.max(1, Math.floor(depth))} ` : '';

    const job = createJob(this._jobs);
    this._slots.lite.enqueue(job, async (connection) => {
      const result = await this._search(connection, job, position.fen, {
        multipv: Math.max(1, Math.min(256, Math.floor(multipv) || 1)),
        go: `go ${limit}movetime ${time}`,
        timeout: time + this._timeouts.searchSlack,
      });
      return {
        fen,
        depth: result.lines.reduce((max, line) => Math.max(max, line.depth), 0),
        bestMove: result.bestMove,
        lines: result.lines,
      };
    });
    return job.promise;
  }

  async botMove(fen, botId) {
    const bot = getBot(botId);
    if (!bot) throw new Error(`Unknown bot: ${botId}`);
    const position = this._position(fen);
    if (position.legalCount === 0) return { move: null, variant: bot.variant, fallback: false };

    const job = createJob(this._jobs);
    const runLite = (fallback) => {
      this._slots.lite.enqueue(job, async (connection) => {
        const move = await this._botSearch(connection, job, position, bot);
        if (fallback) this._status('lite', 'ready', 1, 'Full engine unavailable: playing with the lite engine');
        return { move, variant: 'lite', fallback };
      });
    };

    if (bot.variant !== 'full') runLite(false);
    else if (this._fullRecentlyFailed()) runLite(true);
    else {
      this._slots.full.enqueue(
        job,
        async (connection) => ({
          move: await this._botSearch(connection, job, position, bot),
          variant: 'full',
          fallback: false,
        }),
        () => runLite(true),
      );
    }
    return job.promise;
  }

  /** Reject every pending analyse/botMove. Engine downloads and loading carry on. */
  cancel() {
    for (const job of [...this._jobs]) job.abort();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancel();
    this._lifetime.abort();
    for (const slot of Object.values(this._slots)) {
      slot.queue.length = 0;
      const { connection } = slot;
      slot.connection = null;
      connection?.fail(abortError('Engine service destroyed'));
    }
  }

  // ---- searching -----------------------------------------------------------

  _position(fen) {
    if (this.destroyed) throw abortError('Engine service destroyed');
    const chess = new Chess(fen); // throws on a malformed FEN
    // An illegal position (side to move could take the king) would crash the wasm engine.
    const waiting = chess.turn() === 'w' ? 'b' : 'w';
    const [king] = chess.findPiece({ type: 'k', color: waiting });
    if (!king || chess.isAttacked(king, chess.turn())) throw new Error(`Illegal position: ${fen}`);
    return { fen: chess.fen(), legalCount: chess.moves().length };
  }

  /** Every search sets all strength options, so a weakened search can never leak into the next one. */
  async _search(connection, job, fen, { multipv = 1, uciElo = null, fresh = false, go, timeout }) {
    connection.send(`setoption name Skill Level value 20`);
    connection.send(`setoption name UCI_LimitStrength value ${uciElo !== null}`);
    if (uciElo !== null) connection.send(`setoption name UCI_Elo value ${uciElo}`);
    connection.send(`setoption name MultiPV value ${multipv}`);
    // A weakened bot must not profit from what a full-strength analysis left in the hash table.
    if (fresh) connection.send('ucinewgame');
    await connection.request('isready', (text) => text === 'readyok', this._timeouts.sync);
    if (job.aborted) throw abortError();
    const search = connection.search(fen, go, { timeout, grace: this._timeouts.stopGrace });
    job.onAbort = search.stop;
    try {
      return await search.promise;
    } finally {
      job.onAbort = null;
    }
  }

  async _botSearch(connection, job, position, bot) {
    const { fen, legalCount } = position;
    if (bot.mode === 'human') {
      const result = await this._search(connection, job, fen, {
        multipv: Math.min(256, legalCount),
        fresh: true,
        go: `go depth ${bot.depth}`,
        timeout: this._timeouts.depthSearch,
      });
      return chooseMove({ bot, fen, lines: result.lines, bestMove: result.bestMove, random: this._random });
    }
    const limited = bot.mode === 'elo';
    const result = await this._search(connection, job, fen, {
      uciElo: limited ? bot.uciElo : null,
      fresh: limited,
      go: `go movetime ${bot.movetime}`,
      timeout: bot.movetime + this._timeouts.searchSlack,
    });
    if (!result.bestMove) throw new Error('Engine returned no move');
    return result.bestMove;
  }

  _fullRecentlyFailed() {
    const slot = this._slots.full;
    return !slot.connection && !slot.loading && slot.failedAt > 0
      && Date.now() - slot.failedAt < this._timeouts.fullRetry;
  }

  // ---- loading -------------------------------------------------------------

  _status(variant, status, progress, message) {
    if (this.destroyed || !this._onStatus) return;
    try {
      this._onStatus({ variant, status, progress, message });
    } catch (error) {
      console.error(error);
    }
  }

  _start(variant) {
    return variant === 'full' ? this._startFull() : this._startLite();
  }

  async _startLite() {
    this._status('lite', 'loading', 0, 'Loading engine');
    try {
      return await this._boot('lite', LITE_JS, LITE_WASM.href, this._timeouts.liteInit);
    } catch (error) {
      if (this.destroyed) throw error;
      // The stock loader hangs on a slow link or a wrong MIME type: fetch the file ourselves.
      this._status('lite', 'loading', 0, 'Retrying engine download');
      const bytes = await this._download(LITE_WASM.href, null, (loaded) => {
        this._status('lite', 'loading', Math.min(0.9, (loaded / 2e6) * 0.9), 'Downloading engine');
      });
      return this._bootFromBytes('lite', LITE_JS, [bytes], this._timeouts.fullInit);
    }
  }

  async _startFull() {
    this._status('full', 'loading', 0, 'Preparing the full engine');
    let manifest;
    try {
      const bytes = await this._download(FULL_MANIFEST.href, null, () => {});
      manifest = JSON.parse(new TextDecoder().decode(bytes));
    } catch (error) {
      if (this.destroyed) throw error;
      throw new Error(`Full engine manifest unavailable: ${error.message}`);
    }
    if (!manifest?.chunks?.length || !manifest.loader) throw new Error('Full engine manifest is invalid');
    const parts = await this._downloadChunks(manifest);
    this._status('full', 'loading', 0.96, 'Starting the full engine');
    return this._bootFromBytes('full', new URL(manifest.loader, FULL_MANIFEST), parts, this._timeouts.fullInit);
  }

  async _bootFromBytes(variant, loaderUrl, parts, timeout) {
    const blobUrl = URL.createObjectURL(new Blob(parts, { type: 'application/wasm' }));
    parts.length = 0;
    try {
      return await this._boot(variant, loaderUrl, blobUrl, timeout);
    } finally {
      URL.revokeObjectURL(blobUrl); // the wasm is compiled by now (or the attempt failed)
    }
  }

  async _boot(variant, loaderUrl, wasmUrl, timeout) {
    if (this.destroyed) throw abortError('Engine service destroyed');
    const url = `${loaderUrl.href}#${encodeURIComponent(wasmUrl)}`;
    const connection = new UciConnection(this._workerFactory(url, { variant }));
    const stop = () => connection.fail(abortError('Engine service destroyed'));
    this._lifetime.signal.addEventListener('abort', stop);
    try {
      await connection.request('uci', (text) => text === 'uciok', timeout);
      connection.send(`setoption name Hash value ${HASH_MB[variant]}`);
      await connection.request('isready', (text) => text === 'readyok', timeout);
      return connection;
    } catch (error) {
      connection.fail(error);
      throw error;
    } finally {
      this._lifetime.signal.removeEventListener('abort', stop);
    }
  }

  /** Fetch a file with progress and a stall timeout. */
  async _download(url, expectedSize, onProgress) {
    const controller = new AbortController();
    const stop = () => controller.abort(abortError('Engine service destroyed'));
    if (this.destroyed) stop();
    this._lifetime.signal.addEventListener('abort', stop);
    let timer = null;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('Download stalled')), this._timeouts.stall);
    };
    try {
      arm();
      const response = await this._fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status} while downloading ${url.split('/').pop()}`);
      let bytes;
      const reader = response.body?.getReader?.();
      if (reader) {
        const pieces = [];
        let length = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          arm();
          pieces.push(value);
          length += value.byteLength;
          onProgress(length);
        }
        bytes = new Uint8Array(length);
        let offset = 0;
        for (const piece of pieces) {
          bytes.set(piece, offset);
          offset += piece.byteLength;
        }
      } else {
        bytes = new Uint8Array(await response.arrayBuffer());
        onProgress(bytes.byteLength);
      }
      if (expectedSize !== null && bytes.byteLength !== expectedSize) {
        throw new Error(`Incomplete download (${bytes.byteLength} of ${expectedSize} bytes)`);
      }
      return bytes;
    } finally {
      clearTimeout(timer);
      this._lifetime.signal.removeEventListener('abort', stop);
    }
  }

  /** The Cache API is a bonus: absent, forbidden or full, everything still works. */
  async _openCache() {
    try {
      const storage = this._cacheStorage === undefined ? globalThis.caches : this._cacheStorage;
      return storage ? await storage.open(CACHE_NAME) : null;
    } catch {
      return null;
    }
  }

  async _downloadChunks(manifest) {
    const cache = await this._openCache();
    const total = manifest.chunks.reduce((sum, chunk) => sum + chunk.size, 0);
    const loaded = manifest.chunks.map(() => 0);
    let reported = -1;
    let failure = null;
    const report = () => {
      if (failure) return;
      const done = loaded.reduce((sum, n) => sum + n, 0);
      const percent = Math.floor((done / total) * 100);
      if (percent === reported) return;
      reported = percent;
      this._status('full', 'loading', (done / total) * 0.95,
        `Downloading the full engine: ${Math.round(done / 1e6)} of ${Math.round(total / 1e6)} MB`);
    };
    const keyOf = (chunk) => {
      const key = new URL(chunk.file, FULL_MANIFEST);
      key.searchParams.set('v', chunk.sha256?.slice(0, 16) ?? String(chunk.size));
      return key.href;
    };

    // Drop chunks left over from another engine version.
    try {
      const wanted = new Set(manifest.chunks.map(keyOf));
      for (const request of (await cache?.keys()) ?? []) {
        if (!wanted.has(request.url)) await cache.delete(request);
      }
    } catch { /* optional */ }

    const parts = new Array(manifest.chunks.length);
    let next = 0;
    const worker = async () => {
      while (next < parts.length && !failure) {
        const index = next++;
        const chunk = manifest.chunks[index];
        const key = keyOf(chunk);
        try {
          const hit = await cache?.match(key);
          if (hit) {
            const bytes = new Uint8Array(await hit.arrayBuffer());
            if (bytes.byteLength === chunk.size) parts[index] = bytes;
          }
        } catch { /* optional */ }
        for (let attempt = 1; !parts[index]; attempt += 1) {
          try {
            const url = new URL(chunk.file, FULL_MANIFEST).href;
            parts[index] = await this._download(url, chunk.size, (n) => { loaded[index] = n; report(); });
            // Not awaited: a slow or failing cache must not delay the engine.
            try {
              cache?.put(key, new Response(parts[index], { headers: { 'content-type': 'application/octet-stream' } }))
                .catch(() => {});
            } catch { /* optional */ }
          } catch (error) {
            loaded[index] = 0;
            if (this.destroyed || failure || attempt >= DOWNLOAD_ATTEMPTS) {
              failure ??= error;
              throw error;
            }
          }
        }
        loaded[index] = chunk.size;
        report();
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_DOWNLOADS, parts.length) }, worker));
    return parts;
  }
}
