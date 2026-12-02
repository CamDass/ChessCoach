// Optional speed-up: when the app runs from the local server and the Stockfish program is installed
// next to it, searches go to that program (all the power levels of Settings) instead of the built-in
// engine. Any failure falls back to the built-in engine, so the app never depends on it.
import { getBot } from './bots.js';

export const POWERS = ['auto', 'quiet', 'balanced', 'max'];
// The native engine searches several times deeper in the same time: shorter searches give the same quality.
const SCALE = 0.3;
const MIN_MOVETIME = 150;

const abortError = () => Object.assign(new Error('Engine request cancelled'), { name: 'AbortError' });

/**
 * Wraps `engine` (analyse / botMove / cancel) in place and returns the status object for Settings.
 * @param {object} engine EngineService
 * @param {{fetchFn?: typeof fetch, power?: string}} [options]
 */
export function createNative(engine, { fetchFn = (...a) => globalThis.fetch(...a), power = 'auto' } = {}) {
  let info = null; // the answer of /api/engine/status when usable
  let state = 'checking'; // checking | on | off
  let level = POWERS.includes(power) ? power : 'auto';
  let failures = 0;
  const watchers = new Set();
  const running = new Set();
  const notify = () => { for (const fn of [...watchers]) fn(); };

  const wasm = {
    analyse: engine.analyse.bind(engine),
    botMove: engine.botMove.bind(engine),
    cancel: engine.cancel.bind(engine),
  };

  const usable = () => state === 'on' && failures < 3;

  async function post(fen, options) {
    const controller = new AbortController();
    running.add(controller);
    try {
      const response = await fetchFn('api/engine/analyse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fen, ...options, power: level }),
        signal: controller.signal,
        cache: 'no-store',
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.proxy !== 'chess-coach' || !data.result) throw new Error('native engine failed');
      return data.result;
    } catch (error) {
      if (controller.signal.aborted) throw abortError();
      throw error;
    } finally {
      running.delete(controller);
    }
  }

  engine.analyse = async (fen, options = {}) => {
    if (!usable()) return wasm.analyse(fen, options);
    const { movetime = 700, depth, multipv = 1 } = options;
    try {
      const time = Number.isFinite(depth) ? movetime : Math.max(MIN_MOVETIME, Math.round(movetime * SCALE));
      const result = await post(fen, { movetime: time, multipv, ...(Number.isFinite(depth) ? { depth } : {}) });
      failures = 0;
      return result;
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      failures += 1;
      return wasm.analyse(fen, options);
    }
  };

  engine.botMove = async (fen, botId) => {
    const bot = getBot(botId);
    // Only the unlimited bot: the others rely on the weaker built-in engine on purpose.
    if (!usable() || bot?.mode !== 'max') return wasm.botMove(fen, botId);
    try {
      const result = await post(fen, { movetime: Math.max(500, Math.round(bot.movetime * 0.6)), multipv: 1 });
      if (!result.bestMove) return wasm.botMove(fen, botId);
      failures = 0;
      return { move: result.bestMove, variant: 'full', fallback: false };
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      failures += 1;
      return wasm.botMove(fen, botId);
    }
  };

  engine.cancel = () => {
    for (const controller of [...running]) controller.abort();
    wasm.cancel();
  };

  async function check() {
    state = 'checking';
    notify();
    try {
      const response = await fetchFn('api/engine/status', { cache: 'no-store' });
      const data = response.ok ? await response.json() : null;
      if (data?.proxy === 'chess-coach' && data.available) {
        info = data;
        state = 'on';
        failures = 0;
      } else {
        state = 'off';
        info = data?.proxy === 'chess-coach' ? data : null;
      }
    } catch {
      state = 'off';
      info = null;
    }
    notify();
  }

  const ready = check();
  return {
    ready,
    refresh: check,
    get status() {
      return { state: state === 'on' && failures >= 3 ? 'off' : state, info, power: level };
    },
    setPower(next) {
      if (!POWERS.includes(next) || next === level) return;
      level = next;
      notify();
    },
    subscribe(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
}
