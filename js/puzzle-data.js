// Loader for the puzzle set in puzzles/ (built by tools/build-puzzles.js from the CC0 Lichess database).
//
// Record: [id, fen, "uci uci ...", rating, "theme theme ..."]. Lichess convention: `fen` is the position
// before the opponent's setup move moves[0]; the player plays the odd indices and ends the line.

/** Themes a player can choose to train, in a sensible display order. */
export const TRAINABLE_THEMES = Object.freeze([
  // calculation and positional vision
  'quietMove', 'defensiveMove', 'intermezzo', 'zugzwang',
  // tactics
  'fork', 'pin', 'skewer', 'discoveredAttack', 'discoveredCheck', 'doubleCheck', 'deflection', 'attraction',
  'interference', 'clearance', 'xRayAttack', 'capturingDefender', 'trappedPiece', 'hangingPiece', 'sacrifice',
  // attack and pawns
  'exposedKing', 'kingsideAttack', 'queensideAttack', 'advancedPawn', 'promotion',
  // phases and endgames
  'opening', 'middlegame', 'endgame', 'pawnEndgame', 'knightEndgame', 'bishopEndgame', 'rookEndgame',
  'queenEndgame', 'queenRookEndgame',
  // mates
  'mate', 'backRankMate',
]);

const MIN_PUZZLES_PER_THEME = 20;
const RADII = [50, 100, 200, 400, 800, Infinity];
const MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

const BASE = new URL('../puzzles/', import.meta.url);

async function defaultFetchJson(path) {
  const response = await fetch(new URL(path, BASE));
  if (!response.ok) throw new Error(`Could not load puzzles (${path}: HTTP ${response.status})`);
  return response.json();
}

function toPuzzle(record) {
  if (!Array.isArray(record)) return null;
  const [id, fen, line, rating, themes] = record;
  if (typeof id !== 'string' || typeof fen !== 'string' || typeof line !== 'string'
    || !Number.isInteger(rating) || typeof themes !== 'string') return null;
  const moves = line.split(' ');
  if (moves.length < 6 || moves.length % 2 !== 0 || !moves.every((move) => MOVE.test(move))) return null;
  return { id, fen, moves, rating, themes: themes ? themes.split(' ') : [] };
}

const copy = (puzzle) => ({ ...puzzle, moves: [...puzzle.moves], themes: [...puzzle.themes] });

/** Distance between a rating and a bucket's range (0 inside it). */
const distance = (bucket, rating) => Math.max(bucket.min - rating, rating - bucket.max, 0);

/**
 * @param {object} [options]
 * @param {(path: string) => Promise<any>} [options.fetchJson]  receives a path relative to puzzles/
 *   ('index.json', then each bucket's `file`) and resolves to the parsed JSON.
 */
export function createPuzzleData({ fetchJson = defaultFetchJson } = {}) {
  const cache = new Map(); // path -> promise; failures are forgotten so they can be retried

  function cached(path, transform) {
    if (!cache.has(path)) {
      const promise = Promise.resolve()
        .then(() => fetchJson(path))
        .then(transform);
      promise.catch(() => cache.delete(path));
      cache.set(path, promise);
    }
    return cache.get(path);
  }

  const loadIndex = () => cached('index.json', (index) => {
    if (index?.version !== 1 || !Array.isArray(index.buckets)) throw new Error('Unsupported puzzle index');
    return index;
  });

  const loadBucket = (bucket) => cached(bucket.file, (records) => {
    if (!Array.isArray(records)) throw new Error(`Invalid puzzle file: ${bucket.file}`);
    return records.map(toPuzzle).filter(Boolean);
  });

  async function pick({ rating = 1200, theme = null, exclude = new Set(), random = Math.random } = {}) {
    const target = Number.isFinite(rating) ? rating : 1200;
    const { buckets } = await loadIndex();
    // index.json lists the themes of each bucket, which avoids downloading buckets that cannot match.
    const useful = buckets.filter((b) => b.count > 0 && (!theme || !b.themes || b.themes[theme] > 0));
    for (const radius of RADII) {
      const near = useful.filter((b) => distance(b, target) <= radius);
      if (near.length === 0) continue;
      const lists = await Promise.all(near.map(loadBucket));
      const candidates = lists.flat().filter((p) => Math.abs(p.rating - target) <= radius
        && (!theme || p.themes.includes(theme))
        && !exclude?.has(p.id));
      if (candidates.length > 0) {
        const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
        return copy(candidates[index]);
      }
    }
    return null;
  }

  async function byId(id, rating) {
    const { buckets } = await loadIndex();
    const ordered = Number.isFinite(rating)
      ? [...buckets].sort((a, b) => distance(a, rating) - distance(b, rating))
      : buckets;
    for (const bucket of ordered) {
      const found = (await loadBucket(bucket)).find((p) => p.id === id);
      if (found) return copy(found);
    }
    return null;
  }

  async function themes() {
    const index = await loadIndex();
    let counts = index.themes;
    if (!counts) {
      counts = {};
      for (const list of await Promise.all(index.buckets.map(loadBucket))) {
        for (const puzzle of list) for (const theme of puzzle.themes) counts[theme] = (counts[theme] ?? 0) + 1;
      }
    }
    return TRAINABLE_THEMES.filter((theme) => counts[theme] >= MIN_PUZZLES_PER_THEME);
  }

  return { loadIndex, pick, byId, themes };
}
