// Build puzzles/ from the Lichess puzzle database (CC0, https://database.lichess.org/#puzzles).
// Usage: node tools/build-puzzles.js [path/to/lichess_db_puzzle.csv.zst]
//
// The dump is untrusted data: every field is checked against a strict pattern, nothing in it is
// executed or used to build a path, and every selected line is replayed with chess.js.
// It is decompressed as a stream; the CSV never touches the disk.
import { open, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createZstdDecompress } from 'node:zlib';
import { Chess } from '../vendor/chess.js';
import { TRAINABLE_THEMES } from '../js/puzzle-data.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_SOURCE = join(ROOT, 'data-src', 'lichess_db_puzzle.csv.zst');
const OUTPUT = join(ROOT, 'puzzles');

const MIN_RATING = 800;
const MAX_RATING = 2799;
const PER_BUCKET = 250;
const MATE_SHARE = 0.1; // contract: at most about 15 %
const ENDGAME_SHARE = 0.4; // endgames are well covered without crowding out middlegames
const MIN_PLAYER_MOVES = 3;
const MAX_PLAYER_MOVES = 7;
// Share of each bucket per number of player moves (6 stands for 6 or 7).
const LENGTH_SHARE = { 3: 0.45, 4: 0.33, 5: 0.17, 6: 0.05 };
// Reliability tiers, best first. Nothing below the last one is ever used.
const TIERS = [
  { deviation: 80, popularity: 90, plays: 1000 },
  { deviation: 90, popularity: 85, plays: 300 },
  { deviation: 100, popularity: 80, plays: 100 },
];
const KEEP_PER_CELL = 40;
const MAX_LINE = 2000;
const MAX_OUTPUT_BYTES = 8e9; // guard against a decompression bomb

// Slots per selection round: quiet, defensive and endgame play come up more often.
const THEME_WEIGHTS = {
  quietMove: 3, defensiveMove: 3, middlegame: 3, intermezzo: 2, fork: 2, pin: 2, discoveredAttack: 2,
  deflection: 2, trappedPiece: 2, mate: 0, backRankMate: 0,
};

const HEADER = 'PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags,DailyDate';
const PATTERNS = {
  id: /^[A-Za-z0-9]{4,8}$/,
  fen: /^(?:[pnbrqkPNBRQK1-8]{1,8}\/){7}[pnbrqkPNBRQK1-8]{1,8} [wb] (?:-|K?Q?k?q?) (?:-|[a-h][36]) \d{1,3} \d{1,4}$/,
  moves: /^[a-h][1-8][a-h][1-8][qrbn]?(?: [a-h][1-8][a-h][1-8][qrbn]?){0,99}$/,
  natural: /^\d{1,9}$/,
  popularity: /^-?\d{1,3}$/,
  themes: /^(?:[A-Za-z0-9]{1,40}(?: [A-Za-z0-9]{1,40}){0,29})?$/,
  url: /^https:\/\/lichess\.org\/[A-Za-z0-9/]{1,20}(?:#\d{1,4})?$/,
  openings: /^[A-Za-z0-9_'\- .]{0,300}$/,
  daily: /^[0-9A-Za-z:+./\- ]{0,40}$/,
};

/** Validate one CSV line. Returns a record, or a string naming the first invalid field. */
export function parseRow(line) {
  if (line.length > MAX_LINE) return 'length';
  const fields = line.split(',');
  if (fields.length !== 11) return 'columns';
  const [id, fen, moves, rating, deviation, popularity, plays, themes, url, openings, daily] = fields;
  if (!PATTERNS.id.test(id)) return 'id';
  if (!PATTERNS.fen.test(fen)) return 'fen';
  if (!PATTERNS.moves.test(moves)) return 'moves';
  if (!PATTERNS.natural.test(rating) || Number(rating) > 4000) return 'rating';
  if (!PATTERNS.natural.test(deviation) || Number(deviation) > 1000) return 'deviation';
  if (!PATTERNS.popularity.test(popularity) || Math.abs(Number(popularity)) > 100) return 'popularity';
  if (!PATTERNS.natural.test(plays)) return 'plays';
  if (!PATTERNS.themes.test(themes)) return 'themes';
  if (!PATTERNS.url.test(url)) return 'url';
  if (!PATTERNS.openings.test(openings)) return 'openings';
  if (!PATTERNS.daily.test(daily)) return 'daily';
  return {
    id, fen, moves,
    rating: Number(rating), deviation: Number(deviation), popularity: Number(popularity), plays: Number(plays),
    themes: themes ? themes.split(' ') : [],
  };
}

/**
 * Decompress a zstd file frame by frame. The Lichess dump is a sequence of frames separated by
 * skippable frames, and node:zlib stops with an error after the first one, so the frame
 * boundaries are walked here (RFC 8878) and each frame gets its own decompressor.
 */
export async function* zstdChunks(path) {
  const file = await open(path, 'r');
  try {
    let buffer = Buffer.alloc(0);
    const input = file.createReadStream({ highWaterMark: 1 << 20, autoClose: false })[Symbol.asyncIterator]();
    /** Exactly `length` bytes, or null at a clean end of file. */
    const take = async (length) => {
      while (buffer.length < length) {
        const { value, done } = await input.next();
        if (done) {
          if (buffer.length === 0) return null;
          throw new Error('Truncated zstd file');
        }
        buffer = buffer.length ? Buffer.concat([buffer, value]) : value;
      }
      const out = buffer.subarray(0, length);
      buffer = buffer.subarray(length);
      return out;
    };
    const must = async (length) => {
      const out = await take(length);
      if (out === null) throw new Error('Truncated zstd file');
      return out;
    };

    for (;;) {
      const magic = await take(4);
      if (magic === null) return;
      const value = magic.readUInt32LE(0);
      if ((value & 0xfffffff0) >>> 0 === 0x184d2a50) { // skippable frame
        const size = (await must(4)).readUInt32LE(0);
        if (size > 1 << 20) throw new Error('Oversized skippable frame');
        if (size) await must(size);
        continue;
      }
      if (value !== 0xfd2fb528) throw new Error('Not a zstd frame');

      const decoder = createZstdDecompress();
      const send = (bytes) => new Promise((done, fail) => {
        decoder.write(bytes, (error) => (error ? fail(error) : done()));
      });
      const feed = (async () => {
        await send(magic);
        const descriptor = await must(1);
        const flags = descriptor[0];
        const single = (flags >> 5) & 1;
        const contentSize = [single, 2, 4, 8][flags >> 6];
        const headerRest = (single ? 0 : 1) + [0, 1, 2, 4][flags & 3] + contentSize;
        await send(descriptor);
        if (headerRest) await send(await must(headerRest));
        for (;;) {
          const header = await must(3);
          const block = header.readUIntLE(0, 3);
          const type = (block >> 1) & 3;
          const size = type === 1 ? 1 : block >> 3; // an RLE block stores a single byte
          await send(header);
          if (size) await send(await must(size));
          if (block & 1) break;
        }
        if ((flags >> 2) & 1) await send(await must(4)); // content checksum
        decoder.end();
      })();
      feed.catch((error) => decoder.destroy(error));
      yield* decoder;
      await feed;
    }
  } finally {
    await file.close();
  }
}

async function* csvLines(path) {
  const text = new StringDecoder('utf8');
  let rest = '';
  let total = 0;
  for await (const chunk of zstdChunks(path)) {
    total += chunk.length;
    if (total > MAX_OUTPUT_BYTES) throw new Error('Decompressed data is implausibly large');
    const lines = (rest + text.write(chunk)).split('\n');
    rest = lines.pop();
    if (rest.length > MAX_LINE) throw new Error('Line too long');
    for (const line of lines) yield line.endsWith('\r') ? line.slice(0, -1) : line;
  }
  rest += text.end();
  if (rest) yield rest;
}

/** Every move must be legal, and the position before it must still be playable. */
export function replay(fen, moves) {
  try {
    const chess = new Chess(fen);
    const waiting = chess.turn() === 'w' ? 'b' : 'w';
    const [king] = chess.findPiece({ type: 'k', color: waiting });
    if (!king || chess.isAttacked(king, chess.turn())) return null;
    for (const uci of moves) {
      const played = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if ((played.promotion ?? '') !== (uci[4] ?? '')) return null;
    }
    return chess;
  } catch {
    return null;
  }
}

function tierOf(row) {
  return TIERS.findIndex((t) => row.deviation <= t.deviation && row.popularity >= t.popularity && row.plays >= t.plays);
}

const isMate = (themes) => themes.some((theme) => theme === 'mate' || theme.endsWith('Mate') || theme.startsWith('mateIn'));
const lengthClass = (playerMoves) => Math.min(playerMoves, 6);

/** Higher is better: tier first, then liked, much played, well measured. */
function quality(row, tier) {
  let hash = 0;
  for (const char of row.id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  const jitter = ((hash >>> 0) % 1000) / 100; // 0..10, keeps the choice varied but reproducible
  return (TIERS.length - tier) * 1000 + row.popularity + 6 * Math.log10(row.plays) - row.deviation * 0.2 + jitter;
}

function keepBest(list, entry) {
  if (list.length < KEEP_PER_CELL) {
    list.push(entry);
    return;
  }
  let worst = 0;
  for (let i = 1; i < list.length; i += 1) if (list[i].score < list[worst].score) worst = i;
  if (entry.score > list[worst].score) list[worst] = entry;
}

async function collect(source) {
  // bucket -> "theme|length|mate" -> best candidates
  const buckets = new Map();
  for (let min = MIN_RATING; min <= MAX_RATING; min += 100) buckets.set(min, new Map());
  const stats = { rows: 0, invalid: {}, eligible: 0 };
  const trainable = new Set(TRAINABLE_THEMES);
  let first = true;
  for await (const line of csvLines(source)) {
    if (first) {
      first = false;
      if (line !== HEADER) throw new Error('Unexpected CSV header');
      continue;
    }
    if (!line) continue;
    stats.rows += 1;
    if (stats.rows % 1_000_000 === 0) console.log(`  ${stats.rows / 1_000_000} million rows read`);
    const row = parseRow(line);
    if (typeof row === 'string') {
      stats.invalid[row] = (stats.invalid[row] ?? 0) + 1;
      continue;
    }
    if (row.rating < MIN_RATING || row.rating > MAX_RATING) continue;
    const tier = tierOf(row);
    if (tier < 0) continue;
    const plies = row.moves.split(' ').length;
    const playerMoves = plies / 2;
    if (plies % 2 !== 0 || playerMoves < MIN_PLAYER_MOVES || playerMoves > MAX_PLAYER_MOVES) continue;
    stats.eligible += 1;
    const mate = isMate(row.themes);
    const entry = {
      id: row.id, fen: row.fen, moves: row.moves, rating: row.rating, themes: row.themes,
      tier, mate, length: lengthClass(playerMoves), score: quality(row, tier),
    };
    const cells = buckets.get(Math.floor(row.rating / 100) * 100);
    for (const theme of row.themes) {
      if (!trainable.has(theme)) continue;
      const key = `${theme}|${entry.length}|${mate}`;
      if (!cells.has(key)) cells.set(key, []);
      keepBest(cells.get(key), entry);
    }
  }
  return { buckets, stats };
}

/** Choose up to PER_BUCKET puzzles: themes take turns, within the length and mate quotas. */
function selectBucket(cells, usedFens, stats) {
  const byTheme = new Map(TRAINABLE_THEMES.map((theme) => [theme, new Map()]));
  for (const [key, list] of cells) {
    const theme = key.slice(0, key.indexOf('|'));
    for (const entry of list) byTheme.get(theme).set(entry.id, entry);
  }
  const queues = new Map([...byTheme].map(([theme, map]) => [
    theme, [...map.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)),
  ]));
  const turns = [];
  for (let round = 0; round < 3; round += 1) {
    for (const theme of TRAINABLE_THEMES) if ((THEME_WEIGHTS[theme] ?? 1) > round) turns.push(theme);
  }

  const chosen = new Map();
  const lengths = { 3: 0, 4: 0, 5: 0, 6: 0 };
  const maxMates = Math.floor(PER_BUCKET * MATE_SHARE);
  let mates = 0;
  const maxEndgames = Math.floor(PER_BUCKET * ENDGAME_SHARE);
  let endgames = 0;
  const rejected = new Set();

  // First pass honours the length quotas; the second fills the gaps where the data runs short.
  for (const strict of [true, false]) {
    let progressed = true;
    while (chosen.size < PER_BUCKET && progressed) {
      progressed = false;
      for (const theme of turns) {
        if (chosen.size >= PER_BUCKET) break;
        const entry = queues.get(theme).find((e) => !chosen.has(e.id) && !rejected.has(e.id)
          && !(e.mate && mates >= maxMates)
          && (!strict || (lengths[e.length] < Math.ceil(LENGTH_SHARE[e.length] * PER_BUCKET)
            && !(e.themes.includes('endgame') && endgames >= maxEndgames))));
        if (!entry) continue;
        const position = entry.fen.split(' ').slice(0, 4).join(' ');
        const end = usedFens.has(position) ? null : replay(entry.fen, entry.moves.split(' '));
        if (!end) {
          rejected.add(entry.id);
          stats[usedFens.has(position) ? 'duplicates' : 'illegal'] += 1;
          progressed = true;
          continue;
        }
        const mate = entry.mate || end.isCheckmate();
        if (mate && mates >= maxMates) {
          rejected.add(entry.id);
          progressed = true;
          continue;
        }
        usedFens.add(position);
        chosen.set(entry.id, { ...entry, mate });
        lengths[entry.length] += 1;
        if (mate) mates += 1;
        if (entry.themes.includes('endgame')) endgames += 1;
        progressed = true;
      }
    }
  }
  // A small bucket must still respect the mate share.
  let list = [...chosen.values()];
  const allowed = Math.floor(((list.length - mates) * MATE_SHARE) / (1 - MATE_SHARE));
  if (mates > allowed) {
    let surplus = mates - allowed;
    list = list.sort((a, b) => a.score - b.score).filter((e) => !(e.mate && surplus > 0 && surplus--));
  }
  return list.sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id));
}

export async function build(source = DEFAULT_SOURCE) {
  console.log(`Reading ${source}`);
  const { buckets, stats } = await collect(source);
  Object.assign(stats, { illegal: 0, duplicates: 0 });

  await mkdir(OUTPUT, { recursive: true });
  for (const file of await readdir(OUTPUT)) {
    if (/^(index|bucket-\d{4})\.json$/.test(file)) await rm(join(OUTPUT, file));
  }

  const index = {
    version: 1,
    source: 'Lichess puzzle database (CC0), https://database.lichess.org/#puzzles',
    total: 0,
    buckets: [],
    themes: {},
  };
  const summary = [];
  const usedFens = new Set();
  let bytes = 0;
  for (const [min, cells] of buckets) {
    const list = selectBucket(cells, usedFens, stats);
    if (list.length === 0) continue;
    const file = `bucket-${String(min).padStart(4, '0')}.json`;
    const themes = {};
    for (const entry of list) {
      for (const theme of entry.themes) {
        themes[theme] = (themes[theme] ?? 0) + 1;
        index.themes[theme] = (index.themes[theme] ?? 0) + 1;
      }
    }
    const lines = list.map((e) => JSON.stringify([e.id, e.fen, e.moves, e.rating, e.themes.join(' ')]));
    const text = `[\n${lines.join(',\n')}\n]\n`;
    await writeFile(join(OUTPUT, file), text);
    bytes += Buffer.byteLength(text);
    index.buckets.push({ min, max: min + 99, file, count: list.length, themes });
    index.total += list.length;
    const count = (test) => list.filter(test).length;
    summary.push({
      bucket: min,
      count: list.length,
      mates: count((e) => e.mate),
      '3 moves': count((e) => e.length === 3),
      '4 moves': count((e) => e.length === 4),
      '5 moves': count((e) => e.length === 5),
      '6-7 moves': count((e) => e.length === 6),
      endgames: count((e) => e.themes.includes('endgame')),
      'tier 1': count((e) => e.tier === 0),
      'tier 2': count((e) => e.tier === 1),
      'tier 3': count((e) => e.tier === 2),
    });
  }
  const indexText = `${JSON.stringify(index)}\n`;
  await writeFile(join(OUTPUT, 'index.json'), indexText);
  bytes += Buffer.byteLength(indexText);

  console.table(summary);
  console.log('rows', stats.rows, '| eligible', stats.eligible, '| invalid', JSON.stringify(stats.invalid),
    '| rejected on replay', stats.illegal, '| duplicate positions', stats.duplicates);
  console.log(`total ${index.total} puzzles, ${(bytes / 1e6).toFixed(2)} MB in ${index.buckets.length} buckets`);
  console.log('themes', TRAINABLE_THEMES.map((t) => `${t}:${index.themes[t] ?? 0}`).join(' '));
  return { index, stats, bytes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await build(process.argv[2]);
}
