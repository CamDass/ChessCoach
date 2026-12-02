// Puzzle training controller: rated puzzles, spaced repetition of the failed ones, and the
// positions taken from the player's own mistakes.
//
// Concurrency rules:
//  - `run` changes with every load; late data, timers and answers are dropped.
//  - `judgeSeq` invalidates the engine check of a move that was taken back or left behind.
//  - A puzzle on the board is a unique object: results apply only while it is still current.
//  - This controller never calls engine.cancel(); analyses aborted by the game are re-run.

import { Chess } from '../vendor/chess.js';
import { createAssist, createChat, retryAborted } from './chat.js';
import { checkSquareOf, legalMovesOf } from './game.js';
import { localizeSan, normalizeLang } from './lang.js';
import { PUZZLE_THEMES, drawOrder, labelOf, practise, themesOf, weakPoints } from './weakness.js';
import {
  PUZZLE_HISTORY_LIMIT, PUZZLE_MODES, QUEUE_LIMIT, RATING_START, REVIEW_DAYS, SOLVED_LIMIT,
  emptyPuzzleStats, snapTarget,
} from './storage.js';

const START_FEN = new Chess().fen();
const DAY = 24 * 60 * 60 * 1000;
// In "my mistakes", any move the engine rates this well counts as a solution.
const ACCEPTED = new Set(['brilliant', 'great', 'best', 'excellent', 'forced']);
const PICK_ATTEMPTS = 8;
// A position of the player's own that was solved comes back after this long, while the point is weak.
const OWN_AGAIN = 7 * 24 * 60 * 60 * 1000;

const TEXTS = {
  en: {
    good: 'Good move. Keep calculating.',
    solved: 'Solved!',
    solvedWithHelp: 'You got there. This one will come back for review.',
    wrong: 'Not the best move. Try again.',
    wrongReply: (san) => `Not the best move: the reply is ${san}.`,
    solution: 'Here is the solution. Play through it move by move.',
    shown: 'The move is shown, so this puzzle counts as failed.',
    simFailed: 'The engine could not reply. Step back and try again.',
    checkFailed: 'The engine could not check that move. Try again.',
    loadFailed: 'The puzzles could not be loaded.',
    adviceFailed: 'No advice is available right now.',
    hintMove: (san) => `The move is ${san}.`,
    played: (san, what) => `In your game you played ${san} here (${what}).`,
    classes: { mistake: 'a mistake', blunder: 'a blunder', miss: 'a missed chance' },
  },
  fr: {
    good: 'Bon coup. Continue à calculer.',
    solved: 'Résolu !',
    solvedWithHelp: 'Tu y es arrivé. Ce problème reviendra en révision.',
    wrong: 'Ce n’est pas le meilleur coup. Réessaie.',
    wrongReply: (san) => `Ce n’est pas le meilleur coup : la réponse est ${san}.`,
    solution: 'Voici la solution. Rejoue-la coup par coup.',
    shown: 'Le coup est montré : ce problème compte comme raté.',
    simFailed: 'Le moteur n’a pas pu répondre. Reviens en arrière et réessaie.',
    checkFailed: 'Le moteur n’a pas pu vérifier ce coup. Réessaie.',
    loadFailed: 'Impossible de charger les problèmes.',
    adviceFailed: 'Aucun conseil n’est disponible pour le moment.',
    hintMove: (san) => `Le coup est ${san}.`,
    played: (san, what) => `Dans ta partie, tu avais joué ${san} ici (${what}).`,
    classes: { mistake: 'une erreur', blunder: 'une gaffe', miss: 'une occasion manquée' },
  },
};

const isAbort = (error) => error?.name === 'AbortError';
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const parseUci = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });

function tryMove(chess, move) {
  try {
    return chess.move(move);
  } catch {
    return null;
  }
}

const moveRecord = (m) => ({ uci: m.from + m.to + (m.promotion ?? ''), san: m.san, from: m.from, to: m.to });

/** Plays a list of moves (UCI or SAN) and records every position; stops at the first illegal one. */
function replay(fen, list, parse) {
  const chess = new Chess(fen);
  const fens = [chess.fen()];
  const line = [];
  for (const item of list) {
    const played = tryMove(chess, parse(item));
    if (!played) break;
    line.push(moveRecord(played));
    fens.push(chess.fen());
  }
  return { fens, line };
}

/** Rating change for a puzzle; large at first so that the level is found quickly. */
export function ratingDelta(user, puzzle, success, played) {
  const expected = 1 / (1 + 10 ** ((puzzle - user) / 400));
  const k = played < 10 ? 64 : played < 30 ? 40 : 24;
  const delta = Math.round(k * ((success ? 1 : 0) - expected));
  return success ? Math.max(1, delta) : Math.min(-1, delta);
}

const rawFromPuzzle = (p) => ({
  source: 'lichess',
  key: `l:${p.id}`,
  id: p.id,
  fen: p.fen,
  moves: p.moves,
  line: [],
  rating: p.rating,
  themes: p.themes ?? [],
  played: null,
  classification: null,
});

const rawFromMistake = (m) => ({
  source: 'mistake',
  key: `m:${m.key}`,
  id: null,
  fen: m.fen,
  moves: [m.best.uci],
  line: m.line,
  rating: null,
  themes: m.themes,
  played: m.played,
  classification: m.classification,
});

/** Builds the puzzle on the board from its raw data, or null when the data is unusable. */
function prepare(raw) {
  try {
    const lichess = raw.source === 'lichess';
    const main = replay(raw.fen, raw.moves, parseUci);
    if (main.line.length !== raw.moves.length) return null;
    // Lichess: the opponent's setup move, then pairs ending on a player move.
    if (lichess ? raw.moves.length < 2 || raw.moves.length % 2 !== 0 : raw.moves.length !== 1) return null;
    const setup = lichess ? 1 : 0;
    let solution = { fens: main.fens.slice(setup), line: main.line.slice(setup) };
    if (!lichess) {
      const long = replay(raw.fen, raw.line, (san) => san);
      if (long.line[0]?.uci === main.line[0].uci) solution = long;
    }
    const turn = new Chess(raw.fen).turn();
    return {
      raw,
      key: raw.key,
      source: raw.source,
      rating: raw.rating,
      themes: raw.themes,
      playerColor: lichess ? (turn === 'w' ? 'b' : 'w') : turn,
      setup,
      expected: main.line,
      expectedFens: main.fens,
      solution,
      board: { fens: [main.fens[0]], moves: [] },
      mode: 'rated',
      scored: false,
      missed: false,
      delta: null,
      outcome: null,
      weak: raw.weak ?? null, // the weak point this puzzle trains
      wrong: null,
      lastReview: null,
    };
  } catch {
    return null; // invalid position
  }
}

/**
 * @param {object} deps
 * @param deps.data     createPuzzleData()
 * @param deps.coach    Coach (shared with the game; its language is switched by the game controller)
 * @param deps.storage  createStorage()
 * @param deps.claude   createClaude()
 * @param [deps.engine] only plays the opponent in free play; every analysis goes through the coach
 * @param [deps.opponentDelay] [deps.wrongDelay] pauses in ms: before an opponent move, on a wrong move
 */
export function createPuzzles({
  data,
  engine,
  coach,
  storage,
  claude,
  lang = 'en',
  now = Date.now,
  random = Math.random,
  opponentDelay = 600,
  wrongDelay = 2200,
}) {
  const subscribers = new Set();
  const saved = storage.loadPuzzles();
  let language = normalizeLang(lang);
  let mistakes = storage.loadMistakes();
  let memory = storage.loadWeakness();
  let focus = null; // the one weak point asked for, or null for all of them
  let lastWeakOwn = false; // "weak" mode alternates the player's own positions and similar ones

  let status = 'idle';
  let current = null;
  let themes = [];
  let solution = null; // { index }
  let view = null; // index of an older position being looked at; null = live
  // Free play from a finished puzzle: { fens, moves, view, thinking }. Never scored or saved.
  // Any change of line makes a new object, so late engine replies are dropped.
  let sim = null;
  let feedback = null; // { kind, key?, evaluation?, lang? }
  let error = null; // key in TEXTS
  let notice = null; // key in TEXTS, shown as feedback when advice failed

  let run = 0;
  let judgeSeq = 0;
  let timer = null;
  let lastKey = null;
  const skipped = new Set(); // left unsolved during this session
  let destroyed = false;
  let snapshot = null;

  const texts = () => TEXTS[language];

  const assist = createAssist({
    coach,
    onChange: () => emit(),
    onError: () => {
      notice = 'adviceFailed';
    },
  });

  const chat = createChat({
    coach,
    claude,
    getLang: () => language,
    onChange: () => emit(),
    getContext() {
      if (!current) return null;
      const { fen } = boardState();
      return {
        fen,
        historySan: [], // a puzzle does not start from the first move
        playerColor: current.playerColor,
        mode: 'puzzle',
        lastReview: solution || view !== null ? null : current.lastReview,
      };
    },
  });

  // =========================================================================
  // State
  // =========================================================================
  /** The explanation of a wrong move must never name the solution. */
  function wrongText(evaluation, sameLanguage) {
    const expected = current.expected[current.board.moves.length]?.san;
    const reply = evaluation?.reply?.san;
    const spoils = (text) => [expected, evaluation?.bestSan]
      .filter(Boolean)
      .some((san) => text.includes(san) || text.includes(localizeSan(san, language)));
    if (sameLanguage && evaluation?.text && !spoils(evaluation.text)) return evaluation.text;
    return reply ? texts().wrongReply(localizeSan(reply, language)) : texts().wrong;
  }

  function feedbackState() {
    if (notice) return { kind: 'info', text: texts()[notice], refutation: null };
    if (!feedback || !current) return null;
    if (feedback.kind !== 'wrong') return { kind: feedback.kind, text: texts()[feedback.key], refutation: null };
    const reply = feedback.evaluation?.reply;
    return {
      kind: 'wrong',
      text: wrongText(feedback.evaluation, feedback.lang === language),
      // Only drawn while the wrong move is on the board.
      refutation: current.wrong && reply
        ? { from: reply.uci.slice(0, 2), to: reply.uci.slice(2, 4), san: reply.san }
        : null,
    };
  }

  function boardState() {
    if (!current) return { fen: START_FEN, orientation: 'w', lastMove: null, checkSquare: null, legal: {} };
    if (sim) {
      const index = sim.view ?? sim.moves.length;
      const shown = sim.fens[index];
      const played = sim.moves[index - 1];
      const mine = !sim.thinking && shown.split(' ')[1] === current.playerColor;
      return {
        fen: shown,
        orientation: current.playerColor,
        lastMove: played ? { from: played.from, to: played.to } : null,
        checkSquare: checkSquareOf(shown),
        legal: mine ? legalMovesOf(shown) : {},
      };
    }
    let fen = current.board.fens.at(-1);
    let last = current.board.moves.at(-1);
    if (solution) {
      fen = current.solution.fens[solution.index];
      last = solution.index > 0 ? current.solution.line[solution.index - 1] : current.expected[current.setup - 1];
    } else if (view !== null) {
      fen = current.board.fens[view];
      last = view > 0 ? current.board.moves[view - 1] : null;
    } else if (current.wrong) {
      fen = current.wrong.fen;
      last = current.wrong.move;
    }
    return {
      fen,
      orientation: current.playerColor,
      lastMove: last ? { from: last.from, to: last.to } : null,
      checkSquare: checkSquareOf(fen),
      legal: status === 'solving' && !solution && view === null ? legalMovesOf(fen) : {},
    };
  }

  /** Where the board stands among the moves that can be browsed (solution moves once it is shown). */
  function historyState() {
    if (!current) return { index: 0, max: 0 };
    if (sim) return { index: sim.view ?? sim.moves.length, max: sim.moves.length };
    if (solution) return { index: solution.index, max: current.solution.line.length };
    const max = current.board.moves.length;
    return { index: view ?? max, max };
  }

  function progressState() {
    if (!current) return { done: 0, total: 0 };
    const total = Math.ceil((current.expected.length - current.setup) / 2);
    const done = current.outcome === 'solved'
      ? total
      : clamp(Math.ceil((current.board.moves.length - current.setup) / 2), 0, total);
    return { done, total };
  }

  function simState() {
    if (!sim) return null;
    const chess = new Chess(sim.fens.at(-1));
    let over = null;
    if (chess.isCheckmate()) over = chess.turn() === current.playerColor ? 'loss' : 'win';
    else if (chess.isGameOver()) over = 'draw';
    return { thinking: sim.thinking, over };
  }

  function puzzleState() {
    if (!current) return null;
    const { played, classification } = current.raw;
    return {
      key: current.key,
      source: current.source,
      rating: current.rating,
      themes: current.outcome ? [...current.themes] : [], // they would give the idea away
      playerColor: current.playerColor,
      info: current.source === 'mistake' && played
        ? texts().played(
          localizeSan(played.san, language),
          texts().classes[classification] ?? texts().classes.mistake,
        )
        : null,
    };
  }

  function buildState() {
    const time = now();
    const byTheme = Object.entries(saved.stats.byTheme)
      .filter(([theme]) => !themes.length || themes.includes(theme))
      .map(([theme, v]) => ({ theme, ...v }))
      .sort((a, b) => b.attempted - a.attempted);
    return {
      status,
      mode: saved.mode,
      themeFilter: saved.theme,
      themes: [...themes],
      puzzle: puzzleState(),
      ...boardState(),
      progress: progressState(),
      history: historyState(),
      sim: simState(),
      canPlayOn: Boolean(current?.outcome && !sim && !new Chess(boardState().fen).isGameOver()),
      missed: current?.missed ?? false,
      feedback: feedbackState(),
      assist: assist.state,
      chat: chat.getState(),
      solution: current && solution
        ? { index: solution.index, line: current.solution.line.map(({ uci, san }) => ({ uci, san })) }
        : null,
      rating: { user: saved.user, target: saved.target, auto: saved.auto, delta: current?.delta ?? null },
      stats: { ...saved.stats, byTheme, history: [...saved.stats.history] },
      review: { due: saved.queue.filter((e) => e.due <= time).length, total: saved.queue.length },
      mistakes: { count: mistakes.length },
      weak: {
        points: weakPoints(memory, { now: time, lang: language })
          .map(({ keys, score, ...point }) => point),
        focus,
        // Named only once the puzzle is over: it would give the idea away.
        current: current?.weak && current.outcome ? { theme: current.weak, label: labelOf(current.weak, language) } : null,
        own: current?.weak ? current.source === 'mistake' : null,
      },
      error: error ? texts()[error] : null,
    };
  }

  function getState() {
    snapshot ??= buildState();
    return snapshot;
  }

  function emit() {
    if (destroyed) return;
    snapshot = null;
    for (const fn of [...subscribers]) {
      try {
        fn(getState());
      } catch (problem) {
        console.error(problem);
      }
    }
  }

  function save() {
    saved.active = current
      ? {
        mode: current.mode,
        ply: current.board.moves.length,
        scored: current.scored,
        missed: current.missed,
        outcome: current.outcome,
        delta: current.delta,
        raw: current.raw,
      }
      : null;
    storage.savePuzzles(saved);
  }

  // =========================================================================
  // Board flow
  // =========================================================================
  function clearTimer() {
    clearTimeout(timer);
    timer = null;
  }

  function later(ms, fn) {
    clearTimer();
    const mine = run;
    timer = setTimeout(() => {
      timer = null;
      if (!destroyed && mine === run) fn();
    }, ms);
  }

  function apply(move, fen) {
    current.board.moves.push(move);
    current.board.fens.push(fen);
  }

  /** Sets the status for the current board and lets the opponent move when it is their turn. */
  function continuePlay() {
    if (current.outcome) {
      status = current.outcome;
      return;
    }
    const ply = current.board.moves.length;
    const opponent = ply < current.setup || (ply - current.setup) % 2 === 1;
    if (!opponent) {
      status = 'solving';
      return;
    }
    status = 'opponent';
    later(opponentDelay, () => {
      apply(current.expected[ply], current.expectedFens[ply + 1]);
      continuePlay();
      save();
      emit();
    });
  }

  function activate(puzzle) {
    current = puzzle;
    continuePlay();
    save();
    emit();
  }

  // =========================================================================
  // Scoring and spaced repetition
  // =========================================================================
  function markSolved() {
    if (current.source === 'mistake') {
      saved.mistakeSolved[current.key] = now();
    } else if (!saved.solved.includes(current.raw.id)) {
      saved.solved = [...saved.solved, current.raw.id].slice(-SOLVED_LIMIT);
    }
  }

  function schedule(success) {
    const time = now();
    const index = saved.queue.findIndex((e) => e.key === current.key);
    const entry = saved.queue[index];
    if (!success) {
      const next = {
        key: current.key,
        source: current.source,
        id: current.raw.id,
        rating: current.rating,
        step: 0,
        due: time + REVIEW_DAYS[0] * DAY,
      };
      if (entry) saved.queue[index] = next;
      else saved.queue = [...saved.queue, next].slice(-QUEUE_LIMIT);
      delete saved.mistakeSolved[current.key];
    } else if (!entry) {
      markSolved();
    } else if (entry.due <= time) {
      // Solving it again before it is due proves nothing, so only due reviews advance.
      const step = entry.step + 1;
      if (step >= REVIEW_DAYS.length) {
        saved.queue.splice(index, 1);
        markSolved();
      } else {
        saved.queue[index] = { ...entry, step, due: time + REVIEW_DAYS[step] * DAY };
      }
    }
  }

  /** Counts the puzzle, once: at the first wrong move or revealed move, or at a clean solve. */
  function score(success) {
    if (current.scored) return;
    current.scored = true;
    const { stats } = saved;
    stats.attempted++;
    if (success) {
      stats.solved++;
      stats.streak++;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
    } else {
      stats.streak = 0;
    }
    for (const theme of current.themes) {
      const entry = stats.byTheme[theme] ?? { attempted: 0, solved: 0 };
      stats.byTheme[theme] = { attempted: entry.attempted + 1, solved: entry.solved + (success ? 1 : 0) };
    }
    let delta = null;
    if (current.mode === 'rated' && current.source === 'lichess' && current.rating !== null) {
      delta = ratingDelta(saved.user, current.rating, success, saved.ratedCount);
      saved.user = clamp(saved.user + delta, 100, 4000);
      saved.ratedCount++;
      if (saved.auto) saved.target = snapTarget(saved.user);
    }
    current.delta = delta;
    stats.history = [...stats.history, {
      date: new Date(now()).toISOString(),
      key: current.key,
      rating: current.rating,
      result: success ? 'solved' : 'failed',
      delta,
    }].slice(-PUZZLE_HISTORY_LIMIT);
    schedule(success);
    if (current.weak) {
      memory = storage.loadWeakness();
      practise(memory, current.weak, success);
      storage.saveWeakness(memory);
    } else if (current.source === 'mistake') {
      memory = storage.loadWeakness();
      for (const theme of themesOf(current.themes)) practise(memory, theme, success);
      storage.saveWeakness(memory);
    }
  }

  function fail() {
    current.missed = true;
    score(false);
  }

  function finish() {
    clearTimer();
    assist.reset();
    current.wrong = null;
    current.lastReview = null;
    current.outcome = 'solved';
    status = 'solved';
    score(true);
    feedback = { kind: 'solved', key: current.missed ? 'solvedWithHelp' : 'solved' };
  }

  // =========================================================================
  // Choosing the next puzzle
  // =========================================================================
  async function chooseRated(wanted) {
    const theme = saved.theme;
    const rating = saved.target;
    for (let attempt = 0; attempt < PICK_ATTEMPTS; attempt++) {
      const exclude = new Set([...saved.solved, ...saved.queue.map((e) => e.id).filter(Boolean)]);
      for (const key of skipped) if (key.startsWith('l:')) exclude.add(key.slice(2));
      const found = await data.pick({ rating, theme, exclude, random });
      if (!wanted()) return null;
      if (!found) {
        if (!skipped.size) return null;
        skipped.clear(); // nothing else left: offer the skipped ones again
        continue;
      }
      const puzzle = prepare(rawFromPuzzle(found));
      if (puzzle) return puzzle;
      skipped.add(`l:${found.id}`);
    }
    return null;
  }

  /** Puzzles just left come after the others. */
  const rank = (key) => (key === lastKey ? 2 : skipped.has(key) ? 1 : 0);

  async function chooseReview(wanted) {
    const time = now();
    const due = saved.queue
      .filter((e) => e.due <= time)
      .sort((a, b) => rank(a.key) - rank(b.key) || a.due - b.due);
    for (const entry of due) {
      let raw = null;
      if (entry.source === 'lichess') {
        const found = await data.byId(entry.id, entry.rating);
        if (!wanted()) return null;
        if (found) raw = rawFromPuzzle(found);
      } else {
        const mistake = mistakes.find((m) => `m:${m.key}` === entry.key);
        if (mistake) raw = rawFromMistake(mistake);
      }
      const puzzle = raw && prepare(raw);
      if (puzzle) return puzzle;
      saved.queue = saved.queue.filter((e) => e.key !== entry.key); // it no longer exists
    }
    return null;
  }

  function chooseMistake() {
    const queued = new Set(saved.queue.map((e) => e.key));
    const order = (m) => {
      const key = `m:${m.key}`;
      return key === lastKey ? 3 : queued.has(key) ? 2 : skipped.has(key) ? 1 : 0;
    };
    const open = mistakes
      .filter((m) => !(saved.mistakeSolved[`m:${m.key}`] >= Date.parse(m.date)))
      .reverse() // newest first
      .sort((a, b) => order(a) - order(b));
    for (const mistake of open) {
      const puzzle = prepare(rawFromMistake(mistake));
      if (puzzle) return puzzle;
    }
    return null;
  }

  /** The player's own position for a weak point, if one is waiting to be played (again). */
  function ownPosition(point) {
    const time = now();
    const keys = new Set(point.keys);
    const open = mistakes.filter((m) => {
      if (!keys.has(m.key) || `m:${m.key}` === lastKey || skipped.has(`m:${m.key}`)) return false;
      const solvedAt = saved.mistakeSolved[`m:${m.key}`];
      return !solvedAt || time - solvedAt >= OWN_AGAIN || solvedAt < Date.parse(m.date);
    }).reverse(); // newest first
    for (const mistake of open) {
      const puzzle = prepare({ ...rawFromMistake(mistake), weak: point.theme });
      if (puzzle) return puzzle;
    }
    return null;
  }

  /** A different puzzle with the same idea, near the player's level. */
  async function similarPuzzle(point, wanted) {
    const exclude = new Set([...saved.solved, ...saved.queue.map((e) => e.id).filter(Boolean)]);
    for (const key of skipped) if (key.startsWith('l:')) exclude.add(key.slice(2));
    if (lastKey?.startsWith('l:')) exclude.add(lastKey.slice(2));
    const trained = [...PUZZLE_THEMES[point.theme]];
    while (trained.length) {
      const [theme] = trained.splice(Math.floor(random() * trained.length), 1);
      const found = await data.pick({ rating: saved.target, theme, exclude, random });
      if (!wanted()) return null;
      const puzzle = found && prepare({ ...rawFromPuzzle(found), weak: point.theme });
      if (puzzle) return puzzle;
    }
    return null;
  }

  async function chooseWeak(wanted) {
    memory = storage.loadWeakness();
    const points = weakPoints(memory, { now: now(), lang: language });
    const asked = points.filter((p) => p.theme === focus);
    for (const point of asked.length ? asked : drawOrder(points, random)) {
      const own = ownPosition(point);
      if (own && !lastWeakOwn) {
        lastWeakOwn = true;
        return own;
      }
      const similar = await similarPuzzle(point, wanted);
      if (!wanted()) return null;
      if (similar) {
        lastWeakOwn = false;
        return similar;
      }
      if (own) return own;
    }
    return null;
  }

  async function loadThemes() {
    if (themes.length) return;
    try {
      themes = await data.themes();
      emit();
    } catch {
      // Without the list there is no theme filter; loading a puzzle reports the real problem.
    }
  }

  function leaveCurrent() {
    run++;
    judgeSeq++;
    clearTimer();
    assist.reset();
    chat.clear({ silent: true });
    current = null;
    solution = null;
    view = null;
    sim = null;
    feedback = null;
    notice = null;
    error = null;
  }

  async function load() {
    leaveCurrent();
    const mine = run;
    const wanted = () => !destroyed && mine === run;
    const mode = saved.mode;
    status = 'loading';
    mistakes = storage.loadMistakes();
    save();
    emit();
    loadThemes();
    let puzzle;
    try {
      if (mode === 'rated') puzzle = await chooseRated(wanted);
      else if (mode === 'review') puzzle = await chooseReview(wanted);
      else if (mode === 'weak') puzzle = await chooseWeak(wanted);
      else puzzle = chooseMistake();
    } catch (problem) {
      if (!wanted()) return;
      console.error(problem);
      status = 'error';
      error = 'loadFailed';
      emit();
      return;
    }
    if (!wanted()) return;
    if (!puzzle) {
      status = 'empty';
      save();
      emit();
      return;
    }
    puzzle.mode = mode;
    activate(puzzle);
  }

  /** Puts the saved puzzle back on the board; false when there is none for this mode. */
  function resume() {
    const active = saved.active;
    if (!active || active.mode !== saved.mode) return false;
    const puzzle = prepare(active.raw);
    if (!puzzle) return false;
    Object.assign(puzzle, {
      mode: active.mode,
      scored: active.scored,
      missed: active.missed,
      outcome: active.outcome,
      delta: active.delta,
    });
    const ply = Math.min(active.ply, active.outcome ? puzzle.expected.length : puzzle.expected.length - 1);
    puzzle.board = { fens: puzzle.expectedFens.slice(0, ply + 1), moves: puzzle.expected.slice(0, ply) };
    run++;
    activate(puzzle);
    return true;
  }

  // =========================================================================
  // Moves
  // =========================================================================
  /** Asks the engine about a move that is not the expected one. */
  async function judge(puzzle, fen, wrong) {
    const mine = ++judgeSeq;
    const spoken = language; // the coach writes in the language of the moment it is asked
    const wanted = () => !destroyed && mine === judgeSeq && current === puzzle && puzzle.wrong === wrong;
    let evaluation = null;
    try {
      const job = retryAborted(() => coach.evaluateMove(fen, wrong.move.uci), wanted);
      emit();
      evaluation = await job;
    } catch (problem) {
      if (!isAbort(problem)) console.error(problem);
    }
    if (!wanted()) return;

    if (puzzle.source === 'mistake') {
      if (!evaluation) {
        puzzle.wrong = null;
        status = 'solving';
        feedback = { kind: 'info', key: 'checkFailed' };
        emit();
        return;
      }
      if (evaluation.legal !== false && ACCEPTED.has(evaluation.verdict)) {
        apply(wrong.move, wrong.fen);
        finish();
        save();
        emit();
        return;
      }
      fail();
    }
    // Lets the chat explain the move; the solution stays out of it.
    const [, turn, , , , moveNumber] = fen.split(' ');
    // No `ply`: it would be mistaken for a move of the game the coach also holds.
    puzzle.lastReview = evaluation && {
      moveNumber: Number(moveNumber) || 1,
      color: turn,
      uci: wrong.move.uci,
      san: wrong.move.san,
      classification: evaluation.verdict,
      comment: wrongText(evaluation, spoken === language),
      reply: evaluation.reply ?? null,
      best: null,
      bestLine: [],
      themes: [],
    };
    feedback = { kind: 'wrong', evaluation, lang: spoken };
    save();
    emit();
    later(wrongDelay, () => takeBack());
  }

  function takeBack() {
    if (!current?.wrong) return;
    clearTimer();
    judgeSeq++;
    current.wrong = null;
    status = 'solving';
    emit();
  }

  function move({ from, to, promotion } = {}) {
    if (sim) return simMove({ from, to, promotion });
    if (status !== 'solving' || !current || solution || view !== null) return false;
    const fen = current.board.fens.at(-1);
    const chess = new Chess(fen);
    const played = tryMove(chess, { from, to, promotion: promotion?.toLowerCase() });
    if (!played) return false;
    const record = moveRecord(played);
    const after = chess.fen();
    const mate = chess.isCheckmate();
    assist.reset();
    feedback = null;
    notice = null;

    // Any checkmate solves the puzzle.
    if (mate || record.uci === current.expected[current.board.moves.length].uci) {
      apply(record, after);
      current.lastReview = null;
      if (mate || current.board.moves.length === current.expected.length) {
        finish();
      } else {
        feedback = { kind: 'good', key: 'good' };
        continuePlay();
      }
      save();
      emit();
      return true;
    }

    if (current.source === 'lichess') fail();
    current.wrong = { move: record, fen: after };
    status = 'checking';
    save();
    judge(current, fen, current.wrong);
    return true;
  }

  // =========================================================================
  // Free play after a puzzle: nothing here counts.
  // =========================================================================
  async function simReply() {
    const line = sim;
    const fen = line.fens.at(-1);
    const chess = new Chess(fen);
    if (chess.isGameOver() || chess.turn() === current.playerColor) return;
    const wanted = () => !destroyed && sim === line;
    line.thinking = true;
    emit();
    let record = null;
    try {
      const pause = new Promise((resolve) => setTimeout(resolve, opponentDelay));
      const [analysis] = await Promise.all([
        retryAborted(() => engine.analyse(fen, { movetime: 600 }), wanted),
        pause,
      ]);
      const best = analysis?.bestMove && tryMove(chess, parseUci(analysis.bestMove));
      if (best) record = moveRecord(best);
    } catch (problem) {
      if (!isAbort(problem)) console.error(problem);
    }
    if (!wanted()) return;
    line.thinking = false;
    if (record) {
      line.moves.push(record);
      line.fens.push(chess.fen());
    } else {
      feedback = { kind: 'info', key: 'simFailed' };
    }
    emit();
  }

  /** Plays on from the position on the board, against the engine. */
  function playOn() {
    if (!current?.outcome || sim) return;
    const { fen } = boardState();
    if (new Chess(fen).isGameOver()) return;
    solution = null;
    view = null;
    feedback = null;
    notice = null;
    assist.reset();
    sim = { fens: [fen], moves: [], view: null, thinking: false };
    status = 'sim';
    emit();
    simReply();
  }

  function stopPlayOn() {
    if (!sim) return;
    sim = null;
    feedback = null;
    status = current.outcome;
    emit();
  }

  /** A move from an earlier position of the free line replaces what followed it. */
  function simMove({ from, to, promotion }) {
    if (sim.thinking) return false;
    const index = sim.view ?? sim.moves.length;
    const chess = new Chess(sim.fens[index]);
    if (chess.turn() !== current.playerColor) return false;
    const played = tryMove(chess, { from, to, promotion: promotion?.toLowerCase() });
    if (!played) return false;
    sim = {
      fens: [...sim.fens.slice(0, index + 1), chess.fen()],
      moves: [...sim.moves.slice(0, index), moveRecord(played)],
      view: null,
      thinking: false,
    };
    feedback = null;
    emit();
    simReply();
    return true;
  }

  // =========================================================================
  // Public actions
  // =========================================================================
  async function open() {
    mistakes = storage.loadMistakes();
    memory = storage.loadWeakness();
    if (status === 'idle') {
      loadThemes();
      if (!resume()) await load();
    } else if (status === 'empty' || status === 'error') {
      await load();
    } else {
      emit();
    }
  }

  function rememberLeft() {
    if (!current) return;
    lastKey = current.key;
    if (!current.outcome) skipped.add(current.key);
  }

  function next() {
    rememberLeft();
    return load();
  }

  function retry() {
    if (!current) {
      if (status === 'idle') open();
      else if (status !== 'loading') load();
      return;
    }
    if (current.wrong) {
      takeBack();
      return;
    }
    if (!current.outcome) return;
    // Replays the puzzle for practice: it has been counted already.
    current.outcome = null;
    current.lastReview = null;
    current.board = { fens: [current.expectedFens[0]], moves: [] };
    solution = null;
    view = null;
    sim = null;
    feedback = null;
    notice = null;
    assist.reset();
    continuePlay();
    save();
    emit();
  }

  function requestAdvice() {
    if (status !== 'solving' || !current || solution || view !== null) return Promise.resolve(false);
    const puzzle = current;
    const ply = puzzle.board.moves.length;
    const fen = puzzle.board.fens.at(-1);
    const expected = puzzle.expected[ply];
    notice = null;
    return assist.request({
      fen,
      stillValid: () => current === puzzle && status === 'solving' && puzzle.board.moves.length === ply,
      // The arrow must show the puzzle's move, whatever a quick search prefers.
      async hint() {
        let hint = null;
        try {
          hint = await coach.hint(fen);
        } catch (problem) {
          if (isAbort(problem)) throw problem;
        }
        if (hint?.uci === expected.uci) return hint;
        const { from, to, uci, san } = expected;
        return { from, to, uci, san, text: texts().hintMove(localizeSan(san, language)) };
      },
      onReveal() {
        fail();
        feedback = { kind: 'info', key: 'shown' };
        save();
      },
    });
  }

  function showSolution() {
    if (!current || solution) return;
    clearTimer();
    judgeSeq++;
    assist.reset();
    current.wrong = null;
    view = null;
    sim = null;
    notice = null;
    const length = current.solution.line.length;
    const index = current.outcome === 'solved'
      ? length
      : clamp(current.board.moves.length - current.setup, 0, length);
    if (!current.outcome) {
      fail();
      current.outcome = 'failed';
    }
    status = current.outcome;
    solution = { index };
    feedback = { kind: 'info', key: 'solution' };
    save();
    emit();
  }

  function solutionStep(delta) {
    if (!current?.outcome || !Number.isInteger(delta)) return;
    showSolution();
    solution.index = clamp(solution.index + delta, 0, current.solution.line.length);
    emit();
  }

  /** Looks at an earlier position of the puzzle without changing it; null returns to the live one. */
  function goTo(index) {
    if (!current || (index !== null && !Number.isInteger(index))) return;
    if (solution) {
      solutionStep((index ?? current.solution.line.length) - solution.index);
      return;
    }
    if (sim) {
      const end = sim.moves.length;
      const target = index === null ? end : clamp(index, 0, end);
      sim.view = target === end ? null : target;
      emit();
      return;
    }
    // A wrong move still on the board is taken back first.
    takeBack();
    const max = current.board.moves.length;
    const wanted = index === null ? max : clamp(index, 0, max);
    view = wanted === max ? null : wanted;
    emit();
  }

  function step(delta) {
    if (!current || !Number.isInteger(delta)) return;
    if (current.wrong && !solution) {
      takeBack(); // one step back from a wrong move is the position it was played in
      return;
    }
    goTo(historyState().index + delta);
  }

  /** A new target applies from the next puzzle, or at once when none is on the board. */
  function targetChanged() {
    storage.savePuzzles(saved);
    if (saved.mode === 'rated' && (status === 'loading' || status === 'empty')) load();
    else emit();
  }

  function setTargetRating(value) {
    if (!Number.isFinite(value)) return;
    saved.target = snapTarget(value);
    saved.auto = false;
    targetChanged();
  }

  function setAutoRating(value) {
    saved.auto = Boolean(value);
    if (saved.auto) saved.target = snapTarget(saved.user);
    targetChanged();
  }

  /** Trains one weak point, or all of them when `theme` is null. */
  function trainWeak(theme = null) {
    focus = Object.hasOwn(PUZZLE_THEMES, theme ?? '') ? theme : null;
    rememberLeft();
    saved.mode = 'weak';
    load();
  }

  function setMode(mode) {
    if (!PUZZLE_MODES.includes(mode) || mode === saved.mode) return;
    focus = null;
    rememberLeft();
    saved.mode = mode;
    if (status === 'idle') {
      storage.savePuzzles(saved);
      emit();
    } else {
      load();
    }
  }

  function setTheme(theme) {
    const next = typeof theme === 'string' && theme ? theme : null;
    if (next === saved.theme) return;
    saved.theme = next;
    if (saved.mode === 'rated' && status !== 'idle') {
      rememberLeft();
      load();
    } else {
      storage.savePuzzles(saved);
      emit();
    }
  }

  function resetStats() {
    saved.user = RATING_START;
    saved.ratedCount = 0;
    saved.stats = emptyPuzzleStats();
    if (saved.auto) saved.target = snapTarget(saved.user);
    if (current) {
      current.delta = null;
      save();
    } else {
      storage.savePuzzles(saved);
    }
    emit();
  }

  function setLanguage(value) {
    const next = normalizeLang(value, language);
    if (next === language) return;
    language = next;
    assist.reset();
    chat.stop();
    notice = null;
    emit();
  }

  /** Call when the saved mistakes changed (the game adds them). */
  function refresh() {
    mistakes = storage.loadMistakes();
    memory = storage.loadWeakness();
    emit();
  }

  claude?.ready?.then(() => emit()).catch(() => {});

  return {
    getState,
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    open,
    next,
    retry,
    move,
    requestAdvice,
    showSolution,
    solutionStep,
    goTo,
    step,
    playOn,
    stopPlayOn,
    setTargetRating,
    setAutoRating,
    setMode,
    trainWeak,
    setTheme,
    askCoach: (text, board) => chat.ask(text, board),
    stopCoach: () => chat.stop(),
    clearChat: () => chat.clear(),
    resetStats,
    setLanguage,
    refresh,
    destroy() {
      destroyed = true;
      clearTimer();
      chat.destroy();
      subscribers.clear();
    },
  };
}
