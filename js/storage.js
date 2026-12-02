// Persistence for settings, progress profile, the game in progress, personal mistakes, puzzles,
// analysed games and the chess.com username. Everything stays on this device.
// Everything goes through try/catch: localStorage may be missing or throw
// (private windows, blocked site data, quota). Loaded data is never trusted.

import { rememberMistakes, sanitizeWeakness } from './weakness.js';
import { LANGS, detectLang, normalizeLang } from './lang.js';

export const STORAGE_VERSION = 1;
export const STORAGE_PREFIX = 'chess-coach:';
export const HISTORY_LIMIT = 50;
export const MISTAKE_LIMIT = 100;
export const MISTAKE_CLASSES = ['mistake', 'blunder', 'miss'];
export const PUZZLE_MODES = ['rated', 'review', 'mistakes', 'weak'];
export const REVIEW_DAYS = [1, 3, 7, 21];
export const PUZZLE_HISTORY_LIMIT = 200;
export const SOLVED_LIMIT = 20000;
export const QUEUE_LIMIT = 500;
export const RATING_START = 1200;
export const TARGET_MIN = 800;
export const TARGET_MAX = 2800;
export const TARGET_STEP = 50;
export const LIBRARY_LIMIT = 30; // analysed games kept for reopening
export const LIBRARY_BUDGET = 3_000_000; // characters (browsers allow about 5 million per site)
export const IMPORTED_LIMIT = 5000; // ids of imported games already counted
export const USERNAME_LIMIT = 50;
const RECORD_MISTAKES_LIMIT = 200;

export const DEFAULT_SETTINGS = Object.freeze({
  frequency: 'auto',
  evalBar: true,
  moveBadges: true,
  theme: 'system',
  boardTheme: 'green',
  power: 'auto',
});

/** All default settings. The language follows the browser until the player chooses one. */
export function defaultSettings(nav) {
  return { ...DEFAULT_SETTINGS, lang: detectLang(nav) };
}

// Language of a saved text: data saved before French existed is English; null means "to be re-rendered".
const textLang = (v) => (v === null ? null : normalizeLang(v));

const FREQUENCIES = ['auto', 3, 5, 10];
const THEMES = ['system', 'light', 'dark'];
const BOARD_THEMES = ['green', 'blue', 'wood', 'graphite'];
const POWER_LEVELS = ['auto', 'quiet', 'balanced', 'max'];
const SEVERITIES = ['good', 'info', 'warning', 'critical'];
const RESULTS = ['win', 'loss', 'draw'];
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isString = (v) => typeof v === 'string';
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const numberOrNull = (v) => (isNumber(v) ? v : null);
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const strings = (v) => (Array.isArray(v) ? v.filter(isString) : []);
const isColor = (v) => v === 'w' || v === 'b';

/** Returns a complete, valid settings object. Invalid fields keep the value from `base`. */
export function sanitizeSettings(input, base = defaultSettings()) {
  const out = { ...defaultSettings(), ...base };
  if (!isObject(input)) return out;
  if (LANGS.includes(input.lang)) out.lang = input.lang;
  const frequency = input.frequency === 'auto' ? 'auto' : Number(input.frequency);
  if (FREQUENCIES.includes(frequency)) out.frequency = frequency;
  if (typeof input.evalBar === 'boolean') out.evalBar = input.evalBar;
  if (typeof input.moveBadges === 'boolean') out.moveBadges = input.moveBadges;
  if (THEMES.includes(input.theme)) out.theme = input.theme;
  if (BOARD_THEMES.includes(input.boardTheme)) out.boardTheme = input.boardTheme;
  if (POWER_LEVELS.includes(input.power)) out.power = input.power;
  return out;
}

export function emptyProfile() {
  return { games: 0, wins: 0, losses: 0, draws: 0, history: [] };
}

/** Stable short id of a list of strings (FNV-1a). */
export function fingerprint(parts) {
  let h = 2166136261;
  for (const ch of parts.join(' ')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function sanitizeCounts(input) {
  const out = {};
  if (!isObject(input)) return out;
  for (const [key, value] of Object.entries(input)) {
    if (Number.isInteger(value) && value >= 0) out[key] = value;
  }
  return out;
}

const stringOrNull = (v) => (isString(v) ? v : null);

/** A GameRecord (see SPEC.md) as the pattern analysis may rely on it, or null. */
export function sanitizeRecord(r) {
  if (!isObject(r) || !isString(r.id) || !isString(r.date)) return null;
  const phases = {};
  for (const [phase, value] of Object.entries(isObject(r.phases) ? r.phases : {})) phases[phase] = numberOrNull(value);
  const mistakes = (Array.isArray(r.mistakes) ? r.mistakes : [])
    .filter((m) => isObject(m) && Number.isInteger(m.ply) && m.ply > 0 && isString(m.classification))
    .slice(0, RECORD_MISTAKES_LIMIT)
    .map((m) => ({
      ply: m.ply,
      phase: stringOrNull(m.phase),
      classification: m.classification,
      themes: strings(m.themes),
      cpLoss: numberOrNull(m.cpLoss),
      clock: numberOrNull(m.clock),
    }));
  return {
    id: r.id,
    date: r.date,
    source: r.source === 'import' ? 'import' : 'bot',
    result: RESULTS.includes(r.result) ? r.result : null,
    playerColor: isColor(r.playerColor) ? r.playerColor : null,
    opponent: stringOrNull(r.opponent),
    accuracy: numberOrNull(r.accuracy),
    acpl: numberOrNull(r.acpl),
    counts: sanitizeCounts(r.counts),
    weaknesses: strings(r.weaknesses),
    phases,
    opening: stringOrNull(r.opening),
    mistakes,
  };
}

/**
 * One finished game of the history. Entries saved before imports existed are games
 * against a bot without a record: nothing is invented for them.
 */
function sanitizeHistoryEntry(e) {
  if (!isObject(e) || !isString(e.date)) return null;
  const source = e.source === 'import' ? 'import' : 'bot';
  const result = RESULTS.includes(e.result) ? e.result : null;
  // An imported game has an id and may be unfinished or without a known result.
  if (source === 'bot' ? !isString(e.botId) || !result : !isString(e.id) || !e.id) return null;
  return {
    date: e.date,
    botId: source === 'bot' ? e.botId : null,
    source,
    id: stringOrNull(e.id),
    opponent: stringOrNull(e.opponent),
    result,
    accuracy: numberOrNull(e.accuracy),
    counts: sanitizeCounts(e.counts),
    weaknesses: strings(e.weaknesses),
    record: sanitizeRecord(e.record),
    fingerprint: stringOrNull(e.fingerprint),
  };
}

export function sanitizeProfile(input) {
  if (!isObject(input)) return emptyProfile();
  const history = (Array.isArray(input.history) ? input.history : [])
    .map(sanitizeHistoryEntry)
    .filter(Boolean)
    .slice(-HISTORY_LIMIT);
  const profile = {
    games: count(input.games),
    wins: count(input.wins),
    losses: count(input.losses),
    draws: count(input.draws),
    history,
  };
  // Present only once a game has been imported: id -> the result counted in the totals.
  const imported = Object.entries(isObject(input.imported) ? input.imported : {})
    .filter(([, result]) => result === null || RESULTS.includes(result))
    .slice(-IMPORTED_LIMIT);
  if (imported.length) profile.imported = Object.fromEntries(imported);
  return profile;
}

const TOTAL_KEY = { win: 'wins', loss: 'losses', draw: 'draws' };

/** Takes an imported game's result out of the totals, if it was counted. */
function uncount(profile, id) {
  const out = { ...profile, imported: { ...(profile.imported ?? {}) } };
  if (!Object.hasOwn(out.imported, id)) return out;
  const result = out.imported[id];
  delete out.imported[id];
  if (result) {
    out.games = Math.max(0, out.games - 1);
    out[TOTAL_KEY[result]] = Math.max(0, out[TOTAL_KEY[result]] - 1);
  }
  return out;
}

/**
 * Adds an analysed game, or replaces it when the same id was analysed before: it counts once.
 * The history stays in date order; a game without a known result is listed but not counted
 * in the totals, so that games = wins + losses + draws.
 */
export function addImportedGame(profile, entry) {
  const out = uncount(profile, entry.id);
  if (entry.result) {
    out.games++;
    out[TOTAL_KEY[entry.result]]++;
  }
  out.imported[entry.id] = entry.result ?? null;
  const history = out.history.filter((e) => !(e.source === 'import' && e.id === entry.id));
  const later = history.findIndex((e) => e.date > entry.date);
  history.splice(later < 0 ? history.length : later, 0, entry);
  // The oldest games leave first, but never the one just analysed.
  while (history.length > HISTORY_LIMIT) history.splice(history[0] === entry ? 1 : 0, 1);
  out.history = history;
  return sanitizeProfile(out);
}

export function removeImportedGame(profile, id) {
  const out = uncount(profile, id);
  out.history = out.history.filter((e) => !(e.source === 'import' && e.id === id));
  return sanitizeProfile(out);
}

function sanitizeEval(input) {
  if (!isObject(input)) return null;
  const cp = numberOrNull(input.cp);
  const mate = numberOrNull(input.mate);
  return cp === null && mate === null ? null : { cp, mate };
}

const isShortMove = (v) => isObject(v) && isString(v.uci) && isString(v.san);

/** A review is kept as is when it has the expected shape, otherwise dropped (it gets recomputed). */
function sanitizeReview(review, uci, ply) {
  if (!isObject(review)) return null;
  const ok = review.ply === ply
    && review.uci === uci
    && isString(review.san)
    && isString(review.classification)
    && isString(review.label)
    && isString(review.comment)
    && isNumber(review.accuracy)
    && isObject(review.evalWhite)
    && (review.best === null || isShortMove(review.best))
    && (review.reply === null || isShortMove(review.reply))
    && Array.isArray(review.bestLine)
    && Array.isArray(review.themes);
  return ok ? review : null;
}

function sanitizeAdvice(a) {
  const ok = isObject(a)
    && isString(a.id)
    && Number.isInteger(a.ply)
    && isString(a.kind)
    && SEVERITIES.includes(a.severity)
    && isString(a.title)
    && isString(a.summary);
  if (!ok) return null;
  const arrow = isObject(a.arrow) && isString(a.arrow.from) && isString(a.arrow.to) ? a.arrow : null;
  return {
    ...a,
    points: strings(a.points),
    drill: isString(a.drill) ? a.drill : '',
    fen: isString(a.fen) ? a.fen : null,
    arrow,
    lang: textLang(a.lang),
  };
}

function sanitizeResult(r) {
  if (!isObject(r) || !isString(r.reason) || !isString(r.text)) return null;
  if (r.winner !== null && !isColor(r.winner)) return null;
  return { winner: r.winner, reason: r.reason, text: r.text };
}

function sanitizeSummary(s) {
  const ok = isObject(s)
    && isObject(s.counts)
    && isObject(s.phases)
    && Array.isArray(s.strengths)
    && Array.isArray(s.weaknesses)
    && Array.isArray(s.nextSteps);
  return ok ? s : null;
}

/** Structural validation only; the controller checks that the moves are legal. */
export function sanitizeGame(input) {
  if (!isObject(input)) return null;
  const { botId, playerColor, orientation, status, moves } = input;
  if (!isString(botId) || !botId || !isColor(playerColor)) return null;
  if (status !== 'playing' && status !== 'over') return null;
  if (!Array.isArray(moves)) return null;
  if (!moves.every((m) => isObject(m) && isString(m.uci) && UCI.test(m.uci))) return null;
  return {
    botId,
    playerColor,
    orientation: isColor(orientation) ? orientation : playerColor,
    status,
    moves: moves.map((m, i) => ({
      uci: m.uci,
      review: sanitizeReview(m.review, m.uci, i + 1),
      eval: sanitizeEval(m.eval),
      lang: textLang(m.lang),
    })),
    advice: (Array.isArray(input.advice) ? input.advice : []).map(sanitizeAdvice).filter(Boolean),
    result: sanitizeResult(input.result),
    summary: sanitizeSummary(input.summary),
    summaryLang: textLang(input.summaryLang),
    profileSaved: input.profileSaved === true,
    startedAt: numberOrNull(input.startedAt),
  };
}

// ---------------------------------------------------------------------------
// Analysed games
// ---------------------------------------------------------------------------
const HEADER_KEYS = [
  'white', 'black', 'whiteElo', 'blackElo', 'result', 'date', 'event', 'site', 'link', 'timeControl',
  'termination', 'eco',
];

/** ImportedGame headers: every known key, with a short string, a number or null. */
export function sanitizeHeaders(input) {
  const out = {};
  for (const key of HEADER_KEYS) {
    const value = isObject(input) ? input[key] : null;
    out[key] = isNumber(value) ? value : isString(value) && value ? value.slice(0, 300) : null;
  }
  out.result ??= '*';
  return out;
}

function sanitizeLibraryEntry(e) {
  const ok = isObject(e)
    && isString(e.id) && e.id
    && isColor(e.playerColor)
    && isString(e.analyzedAt)
    && isObject(e.game)
    && Array.isArray(e.game.moves) && e.game.moves.length > 0
    && e.game.moves.every((m) => isString(m) && UCI.test(m));
  if (!ok) return null;
  return {
    id: e.id,
    game: {
      id: e.id,
      headers: sanitizeHeaders(e.game.headers),
      moves: [...e.game.moves],
      san: strings(e.game.san),
      clocks: e.game.moves.map((_, i) => numberOrNull(e.game.clocks?.[i])),
    },
    playerColor: e.playerColor,
    result: RESULTS.includes(e.result) ? e.result : null,
    accuracy: numberOrNull(e.accuracy),
    analyzedAt: e.analyzedAt,
    evals: e.game.moves.map((_, i) => sanitizeEval(e.evals?.[i])),
    coachState: isObject(e.coachState) ? e.coachState : null,
    opponentState: isObject(e.opponentState) ? e.opponentState : null,
  };
}

/** Newest first, one entry per game, capped. */
export function sanitizeLibrary(input) {
  const byId = new Map();
  for (const item of Array.isArray(input) ? input : []) {
    const entry = sanitizeLibraryEntry(item);
    if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return [...byId.values()].slice(0, LIBRARY_LIMIT);
}

// ---------------------------------------------------------------------------
// Personal training positions taken from the player's own games
// ---------------------------------------------------------------------------
function sanitizeMistake(m) {
  const ok = isObject(m)
    && isString(m.key) && m.key
    && isString(m.fen)
    && isShortMove(m.played) && UCI.test(m.played.uci)
    && isShortMove(m.best) && UCI.test(m.best.uci)
    && MISTAKE_CLASSES.includes(m.classification)
    && isString(m.date);
  if (!ok) return null;
  return {
    key: m.key,
    fen: m.fen,
    played: { uci: m.played.uci, san: m.played.san },
    best: { uci: m.best.uci, san: m.best.san },
    line: strings(m.line),
    classification: m.classification,
    themes: strings(m.themes),
    date: m.date,
    botId: isString(m.botId) ? m.botId : null,
    gameId: isString(m.gameId) ? m.gameId : null, // to forget it with its analysed game
  };
}

/** Oldest first; one entry per position (the latest wins); capped. */
export function sanitizeMistakes(input) {
  const byKey = new Map();
  for (const item of Array.isArray(input) ? input : []) {
    const mistake = sanitizeMistake(item);
    if (!mistake) continue;
    byKey.delete(mistake.key);
    byKey.set(mistake.key, mistake);
  }
  return [...byKey.values()].slice(-MISTAKE_LIMIT);
}

// ---------------------------------------------------------------------------
// Puzzle training
// ---------------------------------------------------------------------------
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** A target rating: 800..2800 in steps of 50. */
export function snapTarget(value) {
  return clamp(Math.round(value / TARGET_STEP) * TARGET_STEP, TARGET_MIN, TARGET_MAX);
}

export function emptyPuzzleStats() {
  return { attempted: 0, solved: 0, streak: 0, bestStreak: 0, byTheme: {}, history: [] };
}

export function emptyPuzzles() {
  return {
    user: RATING_START,
    target: RATING_START,
    auto: true,
    mode: 'rated',
    theme: null,
    ratedCount: 0,
    solved: [], // lichess ids never to be offered again
    mistakeSolved: {}, // mistake key -> time it was solved
    queue: [], // failed puzzles waiting for their next review
    stats: emptyPuzzleStats(),
    active: null, // the puzzle on the board, so that a reload resumes it
  };
}

function sanitizeQueueEntry(e) {
  const ok = isObject(e)
    && isString(e.key) && e.key
    && (e.source === 'lichess' || e.source === 'mistake')
    && (e.source === 'mistake' || isString(e.id))
    && Number.isInteger(e.step) && e.step >= 0 && e.step < REVIEW_DAYS.length
    && isNumber(e.due);
  if (!ok) return null;
  return {
    key: e.key,
    source: e.source,
    id: isString(e.id) ? e.id : null,
    rating: numberOrNull(e.rating),
    step: e.step,
    due: e.due,
  };
}

function sanitizePuzzleStats(s) {
  if (!isObject(s)) return emptyPuzzleStats();
  const byTheme = {};
  for (const [theme, v] of Object.entries(isObject(s.byTheme) ? s.byTheme : {})) {
    if (isObject(v)) byTheme[theme] = { attempted: count(v.attempted), solved: count(v.solved) };
  }
  const history = (Array.isArray(s.history) ? s.history : [])
    .filter((h) => isObject(h) && isString(h.date) && isString(h.key) && (h.result === 'solved' || h.result === 'failed'))
    .map((h) => ({
      date: h.date,
      key: h.key,
      rating: numberOrNull(h.rating),
      result: h.result,
      delta: numberOrNull(h.delta),
    }))
    .slice(-PUZZLE_HISTORY_LIMIT);
  return {
    attempted: count(s.attempted),
    solved: count(s.solved),
    streak: count(s.streak),
    bestStreak: count(s.bestStreak),
    byTheme,
    history,
  };
}

/** The raw puzzle data needed to rebuild the board; the controller checks that the moves are legal. */
function sanitizeActive(a) {
  if (!isObject(a) || !PUZZLE_MODES.includes(a.mode) || !isObject(a.raw)) return null;
  const r = a.raw;
  const ok = (r.source === 'lichess' || r.source === 'mistake')
    && isString(r.key) && isString(r.fen)
    && Array.isArray(r.moves) && r.moves.every((m) => isString(m) && UCI.test(m));
  if (!ok) return null;
  return {
    mode: a.mode,
    ply: count(a.ply),
    scored: a.scored === true,
    missed: a.missed === true,
    outcome: a.outcome === 'solved' || a.outcome === 'failed' ? a.outcome : null,
    delta: numberOrNull(a.delta),
    raw: {
      source: r.source,
      key: r.key,
      id: isString(r.id) ? r.id : null,
      fen: r.fen,
      moves: [...r.moves],
      line: strings(r.line),
      rating: numberOrNull(r.rating),
      themes: strings(r.themes),
      played: isShortMove(r.played) ? { uci: r.played.uci, san: r.played.san } : null,
      classification: isString(r.classification) ? r.classification : null,
      weak: isString(r.weak) ? r.weak : null, // the weak point this puzzle trains
    },
  };
}

export function sanitizePuzzles(input) {
  const out = emptyPuzzles();
  if (!isObject(input)) return out;
  if (isNumber(input.user)) out.user = Math.round(clamp(input.user, 100, 4000));
  if (isNumber(input.target)) out.target = snapTarget(input.target);
  if (typeof input.auto === 'boolean') out.auto = input.auto;
  if (PUZZLE_MODES.includes(input.mode)) out.mode = input.mode;
  if (isString(input.theme) && input.theme) out.theme = input.theme;
  out.ratedCount = count(input.ratedCount);
  out.solved = strings(input.solved).slice(-SOLVED_LIMIT);
  if (isObject(input.mistakeSolved)) {
    out.mistakeSolved = Object.fromEntries(Object.entries(input.mistakeSolved).filter(([, v]) => isNumber(v)));
  }
  out.queue = (Array.isArray(input.queue) ? input.queue : []).map(sanitizeQueueEntry).filter(Boolean).slice(-QUEUE_LIMIT);
  out.stats = sanitizePuzzleStats(input.stats);
  out.active = sanitizeActive(input.active);
  return out;
}

/**
 * @param {{ backend?: Pick<Storage, 'getItem'|'setItem'|'removeItem'>, nav?: Navigator }} [options]
 * `nav` is only used to pick the default language.
 * Each entry is stored as { v: STORAGE_VERSION, data } under its own key.
 * Save methods return false when nothing could be written; the value is then kept in
 * memory, so that this visit still reads what it saved.
 */
export function createStorage({ backend, nav } = {}) {
  // Reading `localStorage` itself can throw, so it is resolved on every use.
  const store = () => backend ?? globalThis.localStorage;
  const unwritten = new Map(); // name -> text that could not be written (null: removed)

  function read(name) {
    try {
      const raw = unwritten.has(name) ? unwritten.get(name) : store()?.getItem(STORAGE_PREFIX + name);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      return isObject(entry) && entry.v === STORAGE_VERSION ? entry.data : null;
    } catch {
      return null;
    }
  }

  function write(name, data) {
    let text = null;
    try {
      if (data !== null) text = JSON.stringify({ v: STORAGE_VERSION, data });
      const target = store();
      if (!target) throw new Error('no storage');
      if (text === null) target.removeItem(STORAGE_PREFIX + name);
      else target.setItem(STORAGE_PREFIX + name, text);
      unwritten.delete(name);
      return true;
    } catch {
      unwritten.set(name, text);
      return false;
    }
  }

  /** Saves as many of the newest analyses as fit; returns the list that is now in force. */
  function saveLibrary(input) {
    const full = sanitizeLibrary(input);
    let size = 0;
    const fitting = full.filter((entry, index) => {
      size += JSON.stringify(entry).length;
      return index === 0 || size <= LIBRARY_BUDGET;
    });
    let list = fitting;
    for (;;) {
      if (write('library', list)) return list;
      if (list.length <= 1) break;
      list = list.slice(0, -1);
    }
    // Nothing can be written at all: keep everything for this visit.
    write('library', fitting);
    return fitting;
  }

  return {
    loadSettings: () => sanitizeSettings(read('settings'), defaultSettings(nav)),
    saveSettings: (settings) => write('settings', sanitizeSettings(settings, defaultSettings(nav))),
    loadProfile: () => sanitizeProfile(read('profile')),
    saveProfile: (profile) => write('profile', sanitizeProfile(profile)),
    loadGame: () => sanitizeGame(read('game')),
    saveGame: (game) => write('game', game),
    loadMistakes: () => sanitizeMistakes(read('mistakes')),
    saveMistakes: (mistakes) => {
      const list = sanitizeMistakes(mistakes);
      const memory = sanitizeWeakness(read('weakness'));
      if (rememberMistakes(memory, list)) write('weakness', sanitizeWeakness(memory));
      return write('mistakes', list);
    },
    // The memory of weak points outlives the list of positions, which is capped.
    loadWeakness: () => {
      const memory = sanitizeWeakness(read('weakness'));
      // Positions saved before the memory existed belong to it too.
      if (rememberMistakes(memory, sanitizeMistakes(read('mistakes')))) write('weakness', sanitizeWeakness(memory));
      return memory;
    },
    saveWeakness: (memory) => write('weakness', sanitizeWeakness(memory)),
    loadPuzzles: () => sanitizePuzzles(read('puzzles')),
    savePuzzles: (puzzles) => write('puzzles', sanitizePuzzles(puzzles)),
    loadLibrary: () => sanitizeLibrary(read('library')),
    saveLibrary,
    loadUsername: () => {
      const name = read('username');
      return isString(name) ? name.trim().slice(0, USERNAME_LIMIT) : '';
    },
    saveUsername: (name) => write('username', String(name ?? '').trim().slice(0, USERNAME_LIMIT)),
    loadFavorite: () => {
      const name = read('favorite');
      return isString(name) ? name.trim().slice(0, USERNAME_LIMIT) : '';
    },
    saveFavorite: (name) => write('favorite', String(name ?? '').trim().slice(0, USERNAME_LIMIT)),
  };
}
