// Tiny node adapter around the lite Stockfish (copied to the OS temp dir as .cjs). Not a test file.
import { spawn } from 'node:child_process';
import { mkdtempSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_JS = join(root, 'engine', 'stockfish-19-lite-single.js');
const SRC_WASM = join(root, 'engine', 'stockfish-19-lite-single.wasm');
const MOVETIME = 250;
export const engineAvailable = existsSync(SRC_JS) && existsSync(SRC_WASM);

export class NodeEngine {
  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'chess-coach-sf-'));
    copyFileSync(SRC_JS, join(this.dir, 'sf.cjs'));
    copyFileSync(SRC_WASM, join(this.dir, 'sf.wasm'));
    this.proc = spawn(process.execPath, ['sf.cjs'], { cwd: this.dir, stdio: ['pipe', 'pipe', 'ignore'] });
    this.buf = '';
    this.queue = Promise.resolve();
    this.onLine = null;
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString();
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (this.onLine) this.onLine(line);
      }
    });
  }
  send(cmd) { this.proc.stdin.write(cmd + '\n'); }
  waitFor(pred, ms = 20000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.onLine = null; reject(new Error('engine timeout')); }, ms);
      this.onLine = (l) => { if (pred(l)) { clearTimeout(t); this.onLine = null; resolve(l); } };
    });
  }
  async init() {
    const p = this.waitFor((l) => l === 'uciok');
    this.send('uci');
    await p;
    const q = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    await q;
  }
  analyse(fen, { movetime = MOVETIME, multipv = 1 } = {}) {
    const run = async () => {
      const lines = new Map();
      let depth = 0;
      const done = new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('engine timeout')), 30000);
        this.onLine = (l) => {
          if (l.startsWith('info') && l.includes(' pv ') && !l.includes('bound')) {
            const tok = l.split(/\s+/);
            const get = (k) => tok[tok.indexOf(k) + 1];
            const mp = tok.includes('multipv') ? Number(get('multipv')) : 1;
            const d = Number(get('depth'));
            const si = tok.indexOf('score');
            const kind = tok[si + 1];
            const val = Number(tok[si + 2]);
            const pv = tok.slice(tok.indexOf('pv') + 1);
            lines.set(mp, { multipv: mp, depth: d, move: pv[0], pv, cp: kind === 'cp' ? val : null, mate: kind === 'mate' ? val : null });
            depth = Math.max(depth, d);
          } else if (l.startsWith('bestmove')) {
            clearTimeout(t);
            this.onLine = null;
            const bm = l.split(/\s+/)[1];
            resolve(bm === '(none)' ? null : bm);
          }
        };
      });
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}`);
      this.send(`go movetime ${movetime}`);
      const bestMove = await done;
      const sorted = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
      return { fen, depth, bestMove, lines: bestMove ? sorted : [] };
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
  async destroy() {
    const exited = new Promise((r) => { this.proc.once('exit', r); setTimeout(r, 3000); });
    try { this.send('quit'); } catch { /* ignore */ }
    try { this.proc.kill(); } catch { /* ignore */ }
    await exited;
    try { rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
  }
}

