// Spot-check the puzzle set with Stockfish 19: is every player move of a sampled solution really best?
// Usage: node tools/verify-puzzles.js [puzzlesPerBucket=15] [seed=1]
//
// Each position is searched with the lite engine; whatever it does not confirm is searched again
// with the full network. Reads only puzzles/ and the engines.
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Chess } from '../vendor/chess.js';
import { EngineService } from '../js/engine.js';
import { createNodeEngines } from '../tests/engine-adapter.js';

const PER_BUCKET = Number(process.argv[2] ?? 15);
const SEED = Number(process.argv[3] ?? 1);
const LITE_MS = 1000;
const FULL_MS = 4000;
const ONLY_MOVE_GAP = 0.1; // winning chances lost by the second-best move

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

const winChance = (line) => {
  if (line.mate !== null) return line.mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * line.cp));
};
const play = (chess, uci) => chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

const random = seeded(SEED);
const base = new URL('../puzzles/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', base), 'utf8'));

const positions = [];
const sample = [];
for (const bucket of index.buckets) {
  const records = JSON.parse(await readFile(new URL(bucket.file, base), 'utf8'));
  for (let i = 0; i < PER_BUCKET && records.length; i += 1) {
    const [id, fen, line, rating] = records.splice(Math.floor(random() * records.length), 1)[0];
    sample.push({ id, rating });
    const moves = line.split(' ');
    const chess = new Chess(fen);
    moves.forEach((uci, ply) => {
      if (ply % 2 === 1) positions.push({ id, rating, ply, fen: chess.fen(), solution: uci });
      play(chess, uci);
    });
  }
}
console.log(`${sample.length} puzzles, ${positions.length} player moves to check`);

const engines = createNodeEngines();

async function pool(items, size, factory, task) {
  const services = Array.from({ length: Math.min(size, items.length) },
    () => new EngineService({ workerFactory: factory, fetch: engines.fetch, caches: null }));
  let next = 0;
  await Promise.all(services.map(async (service) => {
    while (next < items.length) {
      const item = items[next++];
      await task(service, item);
      if (next % 100 === 0) console.log(`  ${next} / ${items.length}`);
    }
    service.destroy();
  }));
}

async function check(service, position, movetime) {
  const analysis = await service.analyse(position.fen, { movetime, multipv: 2 });
  const [first, second] = analysis.lines;
  if (analysis.bestMove === position.solution) {
    return { status: 'best', onlyMove: !second || winChance(first) - winChance(second) >= ONLY_MOVE_GAP };
  }
  const after = new Chess(position.fen);
  play(after, position.solution);
  if (after.isCheckmate()) return { status: 'best', onlyMove: false };
  let mine = analysis.lines.find((l) => l.move === position.solution);
  let chance;
  if (mine) chance = winChance(mine);
  else if (after.isGameOver()) chance = 0.5;
  else {
    [mine] = (await service.analyse(after.fen(), { movetime })).lines;
    chance = 1 - winChance(mine);
  }
  const loss = winChance(first) - chance;
  return { status: loss <= 0.05 ? 'equivalent' : 'disputed', loss, engineMove: analysis.bestMove };
}

const liteSize = Math.max(1, Math.min(8, availableParallelism() - 2));
await pool(positions, liteSize, engines.workerFactory, async (service, position) => {
  position.lite = await check(service, position, LITE_MS);
});

const doubtful = positions.filter((p) => p.lite.status !== 'best');
console.log(`${doubtful.length} moves not confirmed by the lite engine: checking with the full network`);
const folder = await mkdtemp(join(tmpdir(), 'cc-verify-'));
try {
  const loader = join(folder, 'stockfish-19-single.js');
  for (const name of ['stockfish-19-single.js', 'stockfish-19-single.wasm']) {
    await copyFile(new URL(`../engine-src/${name}`, import.meta.url), join(folder, name));
  }
  const url = `${pathToFileURL(loader).href}#${encodeURIComponent(pathToFileURL(loader.replace(/js$/, 'wasm')).href)}`;
  await pool(doubtful, Math.min(4, liteSize), () => engines.workerFactory(url), async (service, position) => {
    position.full = await check(service, position, FULL_MS);
  });
} finally {
  await engines.cleanup();
  await rm(folder, { recursive: true, force: true }).catch(() => {});
}

const final = (p) => p.full ?? p.lite;
const percent = (n, total) => `${n} / ${total} (${((n / total) * 100).toFixed(1)} %)`;
const best = positions.filter((p) => final(p).status === 'best');
const equivalent = positions.filter((p) => final(p).status === 'equivalent');
const disputed = positions.filter((p) => final(p).status === 'disputed');
const goodPuzzles = sample.filter((s) => !disputed.some((p) => p.id === s.id));
console.log('lite engine, first pass: solution is the best move ',
  percent(positions.filter((p) => p.lite.status === 'best').length, positions.length));
console.log('after the full-network recheck: best           ', percent(best.length, positions.length));
console.log('                               as good (<=5 %) ', percent(equivalent.length, positions.length));
console.log('                               disputed        ', percent(disputed.length, positions.length));
console.log('puzzles with no disputed move                  ', percent(goodPuzzles.length, sample.length));
console.log('confirmed best moves that are clearly the only good one',
  percent(best.filter((p) => final(p).onlyMove).length, best.length));
for (const p of [...equivalent, ...disputed]) {
  console.log(`  ${final(p).status} ${p.id} (${p.rating}) ply ${p.ply}: solution ${p.solution}, engine ${final(p).engineMove},`
    + ` loses ${(final(p).loss * 100).toFixed(1)} % | ${p.fen}`);
}
