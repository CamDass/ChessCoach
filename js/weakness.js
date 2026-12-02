// The memory of the player's weak points: what it holds, how serious each one is, and which
// puzzle themes train it. Pure functions: storage.js keeps the data, puzzles.js uses it.
//
// memory = {
//   events: { [position key]: { themes: string[], cls, date /* ISO */, gameId: string|null } },
//   training: { [theme]: { solved, failed, streak } },
// }

import { weaknessLabel } from './coach-text.js';

export const EVENT_LIMIT = 600;
/** Mistakes the coach could not name: the position itself and calculation puzzles train them. */
export const NO_THEME = 'calculation';
/** Training successes in a row after which a weak point counts as mastered. */
export const MASTERED_STREAK = 4;

const HALF_LIFE_DAYS = 45; // old mistakes weigh less and less
const WEIGHT = { blunder: 3, mistake: 2, miss: 2 };
const DAY = 24 * 60 * 60 * 1000;

/** Coach theme -> Lichess puzzle themes that train the same vision. */
export const PUZZLE_THEMES = Object.freeze({
  'hung-piece': ['hangingPiece', 'capturingDefender', 'trappedPiece'],
  'ignored-threat': ['defensiveMove', 'hangingPiece'],
  'bad-trade': ['capturingDefender', 'intermezzo', 'hangingPiece'],
  fork: ['fork'],
  pin: ['pin'],
  skewer: ['skewer', 'xRayAttack'],
  'discovered-attack': ['discoveredAttack', 'discoveredCheck'],
  'allowed-mate': ['defensiveMove', 'backRankMate', 'mate'],
  'back-rank': ['backRankMate'],
  'missed-mate': ['mate', 'backRankMate'],
  'missed-material': ['hangingPiece', 'deflection', 'attraction'],
  'missed-fork': ['fork'],
  'missed-chance': ['intermezzo', 'deflection', 'hangingPiece'],
  'king-safety': ['exposedKing', 'kingsideAttack', 'queensideAttack'],
  'early-queen': ['opening'],
  'same-piece-twice': ['opening'],
  development: ['opening'],
  'king-activity': ['pawnEndgame', 'rookEndgame', 'endgame'],
  'passed-pawn': ['advancedPawn', 'promotion'],
  'trade-when-ahead': ['endgame'],
  [NO_THEME]: ['quietMove', 'defensiveMove', 'middlegame'],
});

const isKnown = (theme) => Object.hasOwn(PUZZLE_THEMES, theme);

/** The weak points a mistake counts for. */
export function themesOf(themes) {
  const known = [...new Set((Array.isArray(themes) ? themes : []).filter(isKnown))];
  return known.length ? known : [NO_THEME];
}

export const emptyWeakness = () => ({ events: {}, training: {} });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

/** Validates stored data; keeps the newest events. */
export function sanitizeWeakness(input) {
  const out = emptyWeakness();
  if (!isObject(input)) return out;
  const events = Object.entries(isObject(input.events) ? input.events : {})
    .filter(([key, e]) => key && isObject(e) && typeof e.date === 'string')
    .map(([key, e]) => [key, {
      themes: themesOf(e.themes),
      cls: Object.hasOwn(WEIGHT, e.cls) ? e.cls : 'mistake',
      date: e.date,
      gameId: typeof e.gameId === 'string' ? e.gameId : null,
    }])
    .sort((a, b) => a[1].date.localeCompare(b[1].date))
    .slice(-EVENT_LIMIT);
  out.events = Object.fromEntries(events);
  for (const [theme, v] of Object.entries(isObject(input.training) ? input.training : {})) {
    if (isKnown(theme) && isObject(v)) {
      out.training[theme] = { solved: count(v.solved), failed: count(v.failed), streak: count(v.streak) };
    }
  }
  return out;
}

/** Adds saved mistakes to the memory; a position counts once. A new mistake ends the training streak. */
export function rememberMistakes(memory, mistakes) {
  let changed = false;
  for (const m of mistakes) {
    if (!m?.key || Object.hasOwn(memory.events, m.key)) continue;
    const themes = themesOf(m.themes);
    memory.events[m.key] = { themes, cls: m.classification, date: m.date, gameId: m.gameId ?? null };
    for (const theme of themes) if (memory.training[theme]) memory.training[theme].streak = 0;
    changed = true;
  }
  return changed;
}

/** Forgets what one analysed game taught (it was deleted or analysed again). */
export function forgetGame(memory, gameId) {
  let changed = false;
  for (const [key, event] of Object.entries(memory.events)) {
    if (gameId && event.gameId === gameId) {
      delete memory.events[key];
      changed = true;
    }
  }
  return changed;
}

/** Counts one training puzzle for a weak point. */
export function practise(memory, theme, success) {
  if (!isKnown(theme)) return;
  const t = memory.training[theme] ?? { solved: 0, failed: 0, streak: 0 };
  memory.training[theme] = success
    ? { ...t, solved: t.solved + 1, streak: t.streak + 1 }
    : { ...t, failed: t.failed + 1, streak: 0 };
}

export function labelOf(theme, lang) {
  if (theme === NO_THEME) return lang === 'fr' ? 'Calculer plus loin' : 'Calculating further';
  return weaknessLabel(theme, lang);
}

/**
 * The weak points, most urgent first:
 * [{ theme, label, count, games, last, solved, failed, streak, level: 'work'|'progress'|'mastered', score, keys }]
 */
export function weakPoints(memory, { now = Date.now(), lang = 'en' } = {}) {
  const points = new Map();
  for (const [key, event] of Object.entries(memory.events)) {
    const age = Math.max(0, now - (Date.parse(event.date) || now)) / DAY;
    const weight = (WEIGHT[event.cls] ?? 2) * 0.5 ** (age / HALF_LIFE_DAYS);
    for (const theme of event.themes) {
      const p = points.get(theme) ?? { theme, count: 0, gameIds: new Set(), last: '', score: 0, keys: [] };
      p.count++;
      if (event.gameId) p.gameIds.add(event.gameId);
      if (event.date > p.last) p.last = event.date;
      p.score += weight;
      p.keys.push(key);
      points.set(theme, p);
    }
  }
  return [...points.values()]
    .map(({ gameIds, score, ...p }) => {
      const t = memory.training[p.theme] ?? { solved: 0, failed: 0, streak: 0 };
      const level = t.streak >= MASTERED_STREAK ? 'mastered' : t.streak > 0 ? 'progress' : 'work';
      // "Calculate further" is what is left over: named weak points come first.
      const urgency = (score / (1 + t.streak)) * (p.theme === NO_THEME ? 0.5 : 1) * (level === 'mastered' ? 0.2 : 1);
      return { ...p, ...t, games: gameIds.size, level, label: labelOf(p.theme, lang), score: urgency };
    })
    .sort((a, b) => b.score - a.score || b.count - a.count);
}

/** The weak points in the order to try them: drawn at random, the urgent ones more often first. */
export function drawOrder(points, random = Math.random) {
  const pool = [...points];
  const order = [];
  while (pool.length) {
    const total = pool.reduce((sum, p) => sum + p.score, 0);
    let left = random() * total;
    let index = pool.findIndex((p) => (left -= p.score) <= 0);
    if (index < 0) index = 0;
    order.push(...pool.splice(index, 1));
  }
  return order;
}
