// Optional speed-up: runs the Stockfish program installed on this computer (all cores, low priority)
// and answers the local page over HTTP. Never served to the browser. Without the program, the page keeps
// using its built-in engine.
import { spawn, execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from './vendor/chess.js';
import { parseInfo } from './js/engine.js';

export const ENGINE_STATUS_PATH = '/api/engine/status';
export const ENGINE_ANALYSE_PATH = '/api/engine/analyse';

const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 2_000;
const MAX_MOVETIME = 10_000;
const IDLE_MS = 90_000;
export const POWERS = ['auto', 'quiet', 'balanced', 'max'];

/** The Stockfish program: CHESS_COACH_STOCKFISH, engine-native/**.exe, then PATH. */
export function findStockfish(env = process.env, exists = existsSync, root = HERE) {
  if (env.CHESS_COACH_STOCKFISH) return exists(env.CHESS_COACH_STOCKFISH) ? env.CHESS_COACH_STOCKFISH : null;
  const folder = path.join(root, 'engine-native');
  try {
    const stack = [folder];
    while (stack.length) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (/^stockfish.*\.exe$/i.test(entry.name) || (process.platform !== 'win32' && /^stockfish/i.test(entry.name))) return full;
      }
    }
  } catch { /* no folder */ }
  for (const dir of String(env.Path ?? env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const name of ['stockfish.exe', 'stockfish']) {
      if (exists(path.join(dir, name))) return path.join(dir, name);
    }
  }
  return null;
}

/** Threads for a power level: quiet 2, balanced about a quarter of the processor, max all but two. */
export function powerThreads(power, { threads = 4 }, onBattery = false) {
  const level = power === 'auto' ? (onBattery ? 'quiet' : 'balanced') : power;
  const cap = Math.max(1, threads);
  if (level === 'quiet') return Math.min(2, cap);
  if (level === 'max') return Math.max(1, cap - 2);
  return Math.max(1, Math.min(cap, Math.round(cap * 0.28)));
}

const powershell = (script) => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: 8000, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout)));
});

/** Cores, graphics cards and battery state. Never throws. */
export async function detectHardware({ run = powershell, platform = process.platform } = {}) {
  const cpus = os.cpus();
  const hardware = {
    cpu: cpus[0]?.model?.replace(/\s+/g, ' ').trim() ?? 'CPU',
    threads: cpus.length || 4,
    gpus: [],
    onBattery: false,
  };
  if (platform === 'win32') {
    const gpu = await run('(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join "|"');
    hardware.gpus = gpu.trim().split('|').map((name) => name.trim()).filter(Boolean);
    const battery = await run('(Get-CimInstance Win32_Battery | Select-Object -First 1).BatteryStatus');
    hardware.onBattery = battery.trim() === '1';
  }
  return hardware;
}

/** One Stockfish process that runs one search at a time. */
function createProcessEngine({ binary, spawnFn, threads, hash }) {
  let child = null;
  let ready = false;
  let current = null; // { onLine, fail }
  let dead = false;

  function start() {
    const proc = spawnFn(binary, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    child = proc;
    try { os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed */ }
    let buffer = '';
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) current?.onLine(line);
      }
    });
    proc.stdin.on('error', () => {});
    const died = () => {
      dead = true;
      current?.fail(new Error('Native engine stopped'));
    };
    proc.on('error', died);
    proc.on('exit', died);
  }

  const send = (text) => child?.stdin.write(`${text}\n`);
  const cancelled = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

  const waitFor = (isAnswer, signal, timeout) => new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      current = null;
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('Native engine timeout')), timeout);
    const abort = () => finish(reject, cancelled());
    current = { onLine: (line) => { if (isAnswer(line)) finish(resolve, line); }, fail: (error) => finish(reject, error) };
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });

  async function search(fen, { movetime = 700, depth, multipv = 1 }, signal) {
    if (dead) throw new Error('Native engine stopped');
    if (!child) start();
    if (!ready) {
      const answer = waitFor((line) => line === 'uciok', signal, 20_000);
      send('uci');
      await answer;
      send(`setoption name Threads value ${threads}`);
      send(`setoption name Hash value ${hash}`);
      ready = true;
    }
    send(`setoption name MultiPV value ${multipv}`);
    send('setoption name UCI_LimitStrength value false');
    const sync = waitFor((line) => line === 'readyok', signal, 20_000);
    send('isready');
    await sync;
    const lines = new Map();
    let bestMove = null;
    const limit = Number.isFinite(depth) ? `depth ${Math.max(1, Math.floor(depth))} ` : '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => send('stop'), movetime + 3000);
      const abort = () => send('stop');
      signal?.addEventListener('abort', abort, { once: true });
      const end = (fn, value) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); current = null; fn(value); };
      current = {
        onLine(line) {
          if (line.startsWith('info ')) {
            const info = parseInfo(line);
            if (info && !info.bound) lines.set(info.multipv, info);
          } else if (line.startsWith('bestmove')) {
            const move = line.split(/\s+/)[1];
            bestMove = move && move !== '(none)' ? move : null;
            end(resolve);
          }
        },
        fail: (error) => end(reject, error),
      };
    });
    send(`position fen ${fen}`);
    send(`go ${limit}movetime ${Math.max(10, Math.floor(movetime))}`);
    await done;
    if (signal?.aborted) throw cancelled();
    const sorted = [...lines.values()].sort((a, b) => a.multipv - b.multipv)
      .map((info, index) => ({ multipv: index + 1, move: info.pv[0], pv: info.pv, cp: info.cp, mate: info.mate, depth: info.depth }));
    if (bestMove && sorted[0]?.move !== bestMove) {
      const found = sorted.find((line) => line.move === bestMove) ?? { multipv: 1, move: bestMove, pv: [bestMove], cp: null, mate: null, depth: 0 };
      sorted.splice(0, sorted.length, { ...found, multipv: 1 }, ...sorted.filter((line) => line.move !== bestMove).map((line, i) => ({ ...line, multipv: i + 2 })));
    }
    return {
      fen,
      depth: sorted.reduce((max, line) => Math.max(max, line.depth ?? 0), 0),
      bestMove,
      lines: sorted,
    };
  }

  return {
    search,
    get dead() { return dead; },
    stop() {
      dead = true;
      const old = child;
      child = null;
      if (old) { try { old.stdin.write('quit\n'); } catch { /* gone */ } setTimeout(() => old.kill(), 500).unref?.(); }
    },
  };
}

/** Parallel searches for a power level: quiet 1, balanced 2, maximum 4 processes, sharing the threads. */
export function powerPlan(power, hardware, onBattery = false) {
  const level = power === 'auto' ? (onBattery ? 'quiet' : 'balanced') : power;
  const total = powerThreads(level, hardware, onBattery);
  const workers = Math.max(1, Math.min(level === 'max' ? 4 : level === 'balanced' ? 3 : 1, total));
  return { workers, threads: Math.max(1, Math.floor(total / workers)), total };
}

/** Several Stockfish processes, started on demand and stopped when idle; searches are spread over them. */
export function createNativeEngine({
  binary = findStockfish(), spawnFn = spawn, detect = detectHardware, idleMs = IDLE_MS,
} = {}) {
  let hardware = null;
  let hardwareAt = 0;
  let pool = []; // { proc, busy }
  let plan = null;
  let idleTimer = null;
  const waiting = []; // { run, plan }
  const hash = 128;
  const cancelled = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

  const hardwareNow = async () => {
    if (!hardware || Date.now() - hardwareAt > 60_000) {
      hardware = await detect();
      hardwareAt = Date.now();
    }
    return hardware;
  };

  function stopAll() {
    clearTimeout(idleTimer);
    for (const slot of pool) slot.proc.stop();
    pool = [];
    plan = null;
  }

  function armIdle() {
    clearTimeout(idleTimer);
    if (pool.some((slot) => slot.busy) || waiting.length) return;
    idleTimer = setTimeout(stopAll, idleMs);
    idleTimer.unref?.();
  }

  function pump() {
    while (waiting.length) {
      const job = waiting[0];
      const key = `${job.plan.workers}x${job.plan.threads}`;
      if (plan && plan.key !== key) {
        // Another power level: rebuild the pool once the current searches are over.
        if (pool.some((slot) => slot.busy)) return;
        stopAll();
      }
      if (!plan) plan = { ...job.plan, key };
      pool = pool.filter((slot) => !slot.proc.dead);
      let slot = pool.find((candidate) => !candidate.busy);
      if (!slot && pool.length < plan.workers) {
        slot = { proc: createProcessEngine({ binary, spawnFn, threads: plan.threads, hash }), busy: false };
        pool.push(slot);
      }
      if (!slot) return;
      waiting.shift();
      slot.busy = true;
      job.run(slot.proc).finally(() => { slot.busy = false; pump(); armIdle(); });
    }
  }

  return {
    available: () => Boolean(binary),
    async status() {
      const hw = await hardwareNow();
      return {
        proxy: 'chess-coach',
        available: Boolean(binary),
        name: 'Stockfish',
        cpu: hw.cpu,
        cores: hw.threads,
        gpus: hw.gpus,
        onBattery: hw.onBattery,
        hash,
        powers: Object.fromEntries(POWERS.map((p) => [p, powerThreads(p, hw, hw.onBattery)])),
        workers: Object.fromEntries(POWERS.map((p) => [p, powerPlan(p, hw, hw.onBattery).workers])),
      };
    },
    /** Searches run at the same time, up to the number of processes of the power level. */
    async analyse(fen, options = {}, signal) {
      if (!binary) throw new Error('No native engine');
      const hw = await hardwareNow();
      const jobPlan = powerPlan(options.power ?? 'auto', hw, hw.onBattery);
      return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(cancelled()); return; }
        clearTimeout(idleTimer);
        const job = {
          plan: jobPlan,
          run: async (proc) => {
            try {
              if (signal?.aborted) throw cancelled();
              resolve(await proc.search(fen, options, signal));
            } catch (error) {
              reject(error);
            }
          },
        };
        signal?.addEventListener('abort', () => {
          const index = waiting.indexOf(job);
          if (index >= 0) { waiting.splice(index, 1); reject(cancelled()); }
        }, { once: true });
        waiting.push(job);
        pump();
      });
    },
    close: stopAll,
  };
}

function validFen(fen) {
  if (typeof fen !== 'string' || fen.length > 100) return null;
  try {
    const chess = new Chess(fen);
    const waiting = chess.turn() === 'w' ? 'b' : 'w';
    const [king] = chess.findPiece({ type: 'k', color: waiting });
    if (!king || chess.isAttacked(king, chess.turn()) || chess.moves().length === 0) return null;
    return chess.fen();
  } catch {
    return null;
  }
}

/** HTTP side: GET status, POST analyse. Same guards as the Claude bridge. */
export function createNativeHandler(engine = createNativeEngine()) {
  const send = (response, status, body) => {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify({ proxy: 'chess-coach', ...body }));
  };
  return {
    engine,
    async handle(request, response, pathname) {
      const host = request.headers.host ?? '';
      const origin = request.headers.origin;
      if (!LOCAL_HOST.test(host) || request.headers['sec-fetch-site'] === 'cross-site'
        || (origin && origin !== `http://${host}`)) {
        send(response, 403, { error: 'forbidden' });
        return;
      }
      if (pathname === ENGINE_STATUS_PATH) {
        if (request.method !== 'GET') { send(response, 405, { error: 'method' }); return; }
        send(response, 200, await engine.status());
        return;
      }
      if (request.method !== 'POST' || !/^application\/json/i.test(request.headers['content-type'] ?? '')) {
        send(response, 400, { error: 'bad-request' });
        return;
      }
      let raw = '';
      for await (const chunk of request) {
        raw += chunk;
        if (raw.length > MAX_BODY) { send(response, 413, { error: 'too-large' }); return; }
      }
      let body;
      try { body = JSON.parse(raw); } catch { send(response, 400, { error: 'bad-request' }); return; }
      const fen = validFen(body?.fen);
      if (!fen) { send(response, 400, { error: 'bad-fen' }); return; }
      const movetime = Math.min(MAX_MOVETIME, Math.max(10, Number(body.movetime) || 700));
      const multipv = Math.min(5, Math.max(1, Math.floor(Number(body.multipv)) || 1));
      const depth = Number.isFinite(body.depth) ? Math.min(60, Math.max(1, Math.floor(body.depth))) : undefined;
      const power = POWERS.includes(body.power) ? body.power : 'auto';
      const gone = new AbortController();
      response.on('close', () => gone.abort());
      try {
        const result = await engine.analyse(fen, { movetime, multipv, depth, power }, gone.signal);
        if (!response.destroyed) send(response, 200, { result });
      } catch (error) {
        if (!response.destroyed) send(response, error?.name === 'AbortError' ? 499 : 502, { error: 'failed' });
      }
    },
  };
}
