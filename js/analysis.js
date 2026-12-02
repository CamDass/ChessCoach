// Analysis controller: brings in a finished game (chess.com link or PGN), has the coach review
// it, keeps the analyses, and feeds the progress history and the training positions.
//
// Concurrency rules:
//  - `job` changes with every import, analysis, reopening, cancel or reset: late results are dropped.
//  - The coach is this controller's own. It is reset for every game, so it never holds two.
//  - engine.cancel() from the other screens aborts the reviews: they are simply run again.
//  - A game is saved and counted only once its analysis is complete, under its id.

import { Chess } from '../vendor/chess.js';
import { forgetGame } from './weakness.js';
import { createChat, retryAborted } from './chat.js';
import { checkSquareOf } from './game.js';
import { normalizeLang } from './lang.js';
import {
  MISTAKE_CLASSES, USERNAME_LIMIT, addImportedGame, fingerprint, removeImportedGame, sanitizeHeaders,
  sanitizeRecord,
} from './storage.js';

const START_FEN = new Chess().fen();
const RECENT_FIRST = 3;
const RECENT_MORE = 5;
const ABORT_ATTEMPTS = 20; // take-backs and retries elsewhere may abort us many times in a row
const REVIEW_ATTEMPTS = 2;
const APP_NAME = 'Chess Coach'; // the Site tag of games exported by this app

const ERRORS = {
  en: {
    empty: 'Paste a chess.com link or the text of a game first.',
    'no-moves': 'No moves were found in this text.',
    'illegal-move': 'One of the moves is not legal.',
    illegalAt: (number, dots, text) => `Move ${number}${dots} “${text}” is not a legal move.`,
    variant: 'Only standard chess games can be analysed, not variants.',
    'custom-start': 'Only games that start from the normal position can be analysed.',
    'too-large': 'This text is too large. Import fewer games at a time.',
    'unsupported-link': 'This link is not a chess.com game.',
    'not-found': 'This game was not found on chess.com.',
    blocked: 'chess.com cannot be reached from here. Paste the game text (PGN) instead.',
    'need-username': 'Enter your chess.com username, then import the link again.',
    'in-progress': 'This game is not finished yet.',
    failed: 'The import failed. Try again, or paste the game text (PGN).',
    engine: 'The analysis could not be finished. Start it again.',
    'no-player': 'chess.com does not know this username.',
    'no-games': 'No standard games found for this player.',
  },
  fr: {
    empty: 'Colle d’abord un lien chess.com ou le texte d’une partie.',
    'no-moves': 'Aucun coup trouvé dans ce texte.',
    'illegal-move': 'L’un des coups n’est pas légal.',
    illegalAt: (number, dots, text) => `Le coup ${number}${dots} « ${text} » n’est pas un coup légal.`,
    variant: 'Seules les parties d’échecs classiques peuvent être analysées, pas les variantes.',
    'custom-start': 'Seules les parties qui commencent à la position de départ normale peuvent être analysées.',
    'too-large': 'Ce texte est trop volumineux. Importe moins de parties à la fois.',
    'unsupported-link': 'Ce lien n’est pas une partie chess.com.',
    'not-found': 'Cette partie est introuvable sur chess.com.',
    blocked: 'Impossible de joindre chess.com d’ici. Colle plutôt le texte de la partie (PGN).',
    'need-username': 'Indique ton pseudo chess.com, puis importe à nouveau le lien.',
    'in-progress': 'Cette partie n’est pas encore terminée.',
    failed: 'L’importation a échoué. Réessaie, ou colle le texte de la partie (PGN).',
    engine: 'L’analyse n’a pas pu aller au bout. Relance-la.',
    'no-player': 'chess.com ne connaît pas ce pseudo.',
    'no-games': 'Aucune partie classique trouvée pour ce joueur.',
  },
};

const isColor = (v) => v === 'w' || v === 'b';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const parseUci = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });

function tryMove(chess, move) {
  try {
    return chess.move(move);
  } catch {
    return null;
  }
}

/** A PGN tag or a first move: the text is a game, even when it also carries a link. */
const looksLikeGame = (text) => /\[\s*(?:Event|Site|Date|White|Black|Result|FEN|Variant)\s+"/i.test(text)
  || /(?:^|[\s)}\]])1\.\s*(?:[a-h][1-8x]|[KQRBNDTFC][a-h1-8x]|[O0]-[O0])/.test(text);

const cleanEval = (value) => {
  const cp = Number.isFinite(value?.cp) ? value.cp : null;
  const mate = Number.isFinite(value?.mate) ? value.mate : null;
  return cp === null && mate === null ? null : { cp, mate };
};

/** Replays an ImportedGame: { game, records } or { error: { code, detail } }. */
function prepareGame(raw) {
  const list = Array.isArray(raw?.moves) ? raw.moves : [];
  if (!list.length) return { error: { code: 'no-moves' } };
  const chess = new Chess();
  const records = [];
  for (const [index, uci] of list.entries()) {
    const played = typeof uci === 'string' ? tryMove(chess, parseUci(uci)) : null;
    if (!played) {
      return {
        error: {
          code: 'illegal-move',
          detail: { moveNumber: Math.floor(index / 2) + 1, color: index % 2 ? 'b' : 'w', text: String(uci).slice(0, 10) },
        },
      };
    }
    const terminal = chess.isCheckmate() || chess.isDraw();
    let value = null;
    if (terminal) value = chess.isCheckmate() ? { cp: null, mate: 0 } : { cp: 0, mate: null };
    records.push({
      ply: index + 1,
      san: played.san,
      uci: played.from + played.to + (played.promotion ?? ''),
      from: played.from,
      to: played.to,
      color: played.color,
      fenAfter: chess.fen(),
      clock: Number.isFinite(raw.clocks?.[index]) ? raw.clocks[index] : null,
      review: null,
      eval: value,
      terminal,
    });
  }
  const headers = sanitizeHeaders(raw.headers);
  const moves = records.map((r) => r.uci);
  const id = typeof raw.id === 'string' && raw.id
    ? raw.id
    : `g${fingerprint([...moves, headers.white, headers.black, headers.date, headers.link])}`;
  const game = { id, headers, moves, san: records.map((r) => r.san), clocks: records.map((r) => r.clock) };
  return { game, records };
}

/**
 * @param {object} deps
 * @param deps.coach     a Coach used only here
 * @param [deps.opponentCoach]  a second Coach that reviews the opponent's moves the same way
 * @param deps.storage   createStorage()
 * @param deps.claude    createClaude()
 * @param deps.importer  { parseGames, toPgn, parseChessComLink, fetchChessComGame }
 * @param [deps.onMistake] called when the saved training positions changed
 * @param [deps.onProfile] called when the progress history changed
 * @param [deps.now] [deps.retryDelay] injectable for tests
 */
export function createAnalysis({
  coach,
  opponentCoach = null,
  storage,
  claude,
  lang = 'en',
  importer,
  onMistake,
  onProfile,
  now = Date.now,
  retryDelay = 400,
  prefetch = null, // (searches: {fen, multipv}[]) => void: starts engine work ahead of the review
}) {
  const subscribers = new Set();
  let language = normalizeLang(lang);
  let library = storage.loadLibrary();
  let username = storage.loadUsername();

  let status = 'idle';
  let error = null; // { code, detail }
  let candidates = []; // prepared games of a file that holds several
  let game = null;
  let moves = [];
  let playerColor = null;
  let report = null;
  let progress = { done: 0, total: 0 };
  let viewPly = null;

  // The player's latest chess.com games. Independent from the game on screen.
  let recent = { status: 'idle', games: [], cursor: null, error: null };
  let recentRequest = null; // AbortController
  // The account whose last game can be analysed in one tap.
  let favorite = { name: storage.loadFavorite(), status: 'idle', error: null };
  let favoriteRequest = null; // AbortController

  let job = 0;
  let fetching = null; // AbortController of the chess.com request
  let langSeq = 0;
  let syncCall = 0;
  let destroyed = false;
  let snapshot = null;

  const chat = createChat({
    coach,
    claude,
    getLang: () => language,
    onChange: () => emit(),
    getContext() {
      if (!game) return null;
      const ply = viewPly ?? moves.length;
      const shown = moves.slice(0, ply);
      return {
        fen: ply === 0 ? START_FEN : moves[ply - 1].fenAfter,
        historySan: shown.map((r) => r.san),
        playerColor: playerColor ?? guessedColor() ?? 'w',
        mode: 'game',
        lastReview: shown.findLast((r) => r.color === playerColor)?.review ?? null,
        reviews: shown.filter((r) => r.color === (playerColor ?? guessedColor() ?? 'w')).map((r) => r.review).filter(Boolean),
        evals: shown.map((r) => {
          const e = r.review?.evalWhite ?? r.eval;
          return e ? (e.mate != null ? `#${e.mate}` : e.cp) : null;
        }),
      };
    },
  });

  // =========================================================================
  // State
  // =========================================================================
  /** The side the saved username played, or null. */
  function guessedColor() {
    const name = username.toLowerCase();
    if (!game || !name) return null;
    if (String(game.headers.white ?? '').toLowerCase() === name) return 'w';
    if (String(game.headers.black ?? '').toLowerCase() === name) return 'b';
    return null;
  }

  function errorState() {
    if (!error) return null;
    const texts = ERRORS[language];
    const { code, detail } = error;
    const located = code === 'illegal-move' && detail?.moveNumber && detail.text;
    return {
      code,
      message: located
        ? texts.illegalAt(detail.moveNumber, detail.color === 'b' ? '...' : '.', detail.text)
        : texts[code],
    };
  }

  function evaluationAt(ply) {
    // Falls back to the latest known value so the eval bar does not jump while analysing.
    for (let i = ply - 1; i >= 0; i--) {
      const record = moves[i];
      const value = record.terminal ? record.eval : record.review?.evalWhite ?? record.eval;
      if (value) return { cp: value.cp ?? null, mate: value.mate ?? null };
    }
    return null;
  }

  function buildState() {
    const ply = viewPly ?? moves.length;
    const shown = ply > 0 ? moves[ply - 1] : null;
    const fen = shown ? shown.fenAfter : START_FEN;
    const guessed = guessedColor();
    return {
      status,
      error: errorState(),
      candidates: candidates.map((c, index) => ({
        index, headers: { ...c.game.headers }, plies: c.game.moves.length,
      })),
      game: game ? { ...game, headers: { ...game.headers } } : null,
      playerColor,
      guessedColor: guessed,
      progress: { ...progress },
      moves: moves.map((r) => ({
        ply: r.ply,
        san: r.san,
        uci: r.uci,
        from: r.from,
        to: r.to,
        color: r.color,
        fenAfter: r.fenAfter,
        review: r.review,
        clock: r.clock,
      })),
      report,
      viewPly,
      fen,
      lastMove: shown ? { from: shown.from, to: shown.to } : null,
      checkSquare: checkSquareOf(fen),
      orientation: playerColor ?? guessed ?? 'w',
      evaluation: evaluationAt(ply),
      chat: chat.getState(),
      library: library.map((e) => ({
        id: e.id,
        headers: { ...e.game.headers },
        playerColor: e.playerColor,
        accuracy: e.accuracy,
        result: e.result,
        analyzedAt: e.analyzedAt,
      })),
      username,
      favorite: {
        name: favorite.name,
        status: favorite.status,
        error: favorite.error ? { code: favorite.error, message: ERRORS[language][favorite.error] } : null,
      },
      recent: {
        status: recent.status,
        hasMore: Boolean(recent.cursor),
        error: recent.error ? { code: recent.error, message: ERRORS[language][recent.error] } : null,
        games: recent.games.map(({ entry, ...line }) => ({
          ...line,
          analyzed: Boolean(savedByLink(line.url)),
        })),
      },
    };
  }

  const gameNumber = (url) => (url ? importer.parseChessComLink(url)?.id ?? null : null);
  function savedByLink(url) {
    const id = gameNumber(url);
    return id ? library.find((e) => gameNumber(e.game.headers.link) === id) : undefined;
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

  // =========================================================================
  // The game on screen
  // =========================================================================
  /** Drops whatever is being fetched or analysed. */
  function interrupt() {
    job++;
    fetching?.abort();
    fetching = null;
    favoriteRequest?.abort();
    favoriteRequest = null;
    favorite = { ...favorite, status: 'idle', error: null };
  }

  function clearGame() {
    chat.clear({ silent: true });
    game = null;
    moves = [];
    playerColor = null;
    report = null;
    progress = { done: 0, total: 0 };
    viewPly = null;
    error = null;
  }

  const other = (color) => (color === 'w' ? 'b' : 'w');

  function show(prepared) {
    clearGame();
    game = prepared.game;
    moves = prepared.records.map((r) => ({ ...r }));
    // The coaches must not answer questions about this game with the previous one.
    const mine = guessedColor() ?? 'w';
    coach.reset({ playerColor: mine, botId: null });
    opponentCoach?.reset({ playerColor: other(mine), botId: null });
  }

  function clearReviews() {
    for (const record of moves) {
      record.review = null;
      if (!record.terminal) record.eval = null;
    }
    report = null;
    progress = { done: 0, total: 0 };
  }

  /** Takes the reviews a coach rendered for `color`'s moves. `fill`: also for moves without one yet. */
  function applyReviews(data, fill = false, color = playerColor) {
    for (const review of data?.reviews ?? []) {
      const record = moves[review?.ply - 1];
      if (!record || record.color !== color || record.uci !== review.uci) continue;
      if (fill || record.review) record.review = review;
    }
  }

  function fail(code, detail = null) {
    status = 'error';
    error = { code: Object.hasOwn(ERRORS.en, code) ? code : 'failed', detail };
    emit();
    return false;
  }

  function offer(prepared) {
    if (prepared.length === 1) {
      show(prepared[0]);
      status = 'ready';
    } else {
      candidates = prepared;
      status = 'choose';
    }
    emit();
    return true;
  }

  // =========================================================================
  // Import
  // =========================================================================
  async function importLink(link) {
    const mine = job;
    const controller = new AbortController();
    fetching = controller;
    status = 'importing';
    emit();
    let raw;
    try {
      raw = await importer.fetchChessComGame(link, { username: username || undefined, signal: controller.signal });
    } catch (problem) {
      if (destroyed || mine !== job) return false;
      fetching = null;
      return fail(problem?.code, problem?.detail);
    }
    if (destroyed || mine !== job) return false;
    fetching = null;
    const prepared = prepareGame(raw);
    if (!prepared.game) return fail(prepared.error.code, prepared.error.detail);
    return offer([prepared]);
  }

  /** A chess.com link (alone or in a shared message) or the text of one or several games. */
  async function importText(text) {
    interrupt();
    clearGame();
    candidates = [];
    const content = typeof text === 'string' ? text.trim() : '';
    if (!content) return fail('empty');

    let link = null;
    try {
      link = importer.parseChessComLink(content) ?? null;
    } catch (problem) {
      console.error(problem);
    }
    if (link && !looksLikeGame(content)) return importLink(link);

    let parsed;
    try {
      parsed = importer.parseGames(content);
    } catch (problem) {
      console.error(problem);
      return fail('failed');
    }
    const prepared = (parsed?.games ?? []).map(prepareGame);
    const usable = prepared.filter((p) => p.game);
    if (!usable.length) {
      // Something that only looked like moves, around a link and without PGN tags.
      if (link && !/\[\s*\w+\s+"/.test(content)) return importLink(link);
      const first = parsed?.errors?.[0] ?? prepared.find((p) => p.error)?.error;
      return fail(first?.code ?? 'no-moves', first?.detail);
    }
    return offer(usable);
  }

  function chooseGame(index) {
    const chosen = candidates[index];
    if (!chosen) return false;
    interrupt();
    show(chosen);
    status = 'ready';
    emit();
    return true;
  }

  // =========================================================================
  // Analysis
  // =========================================================================
  const isAppExport = () => game.headers.site === APP_NAME && game.moves.length >= 10;

  /** When the game was played (noon, as PGN only gives the day), never in the future. */
  function gameDate() {
    const today = new Date(now()).toISOString();
    const day = String(game.headers.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return today;
    const noon = `${day}T12:00:00.000Z`;
    return noon > today ? today : noon;
  }

  function outcome() {
    const { result } = game.headers;
    if (result === '1/2-1/2') return 'draw';
    if (result === '1-0') return playerColor === 'w' ? 'win' : 'loss';
    if (result === '0-1') return playerColor === 'b' ? 'win' : 'loss';
    // No result written, but the board may settle it.
    const last = moves.at(-1);
    if (!last?.terminal) return null;
    if (last.eval?.mate !== 0) return 'draw';
    return last.color === playerColor ? 'win' : 'loss';
  }

  const opponentName = () => (playerColor === 'w' ? game.headers.black : game.headers.white) ?? null;

  /** The records of the earlier games, to compare this one with. */
  function pastRecords() {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(game.headers.date ?? '') ? game.headers.date : null;
    const same = isAppExport() ? fingerprint(game.moves) : null;
    return storage.loadProfile().history
      .filter((e) => !(same && e.fingerprint === same))
      .map((e) => e.record)
      .filter((r) => r && r.id !== game.id && (!day || r.date.slice(0, 10) <= day))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  function requestReport() {
    return coach.gameReport({
      moves: [...game.moves],
      playerColor,
      headers: { ...game.headers },
      clocks: [...game.clocks],
      past: pastRecords(),
      source: 'import',
    });
  }

  /** How the opponent played: accuracy and the kinds of moves, from the second coach. */
  function opponentSummary() {
    const color = other(playerColor);
    if (!opponentCoach || !moves.some((m) => m.color === color && m.review)) return null;
    try {
      const { summary } = opponentCoach.gameReport({
        moves: [...game.moves], playerColor: color, headers: { ...game.headers }, clocks: [...game.clocks], past: [], source: 'import',
      });
      return {
        name: (color === 'w' ? game.headers.white : game.headers.black) ?? null,
        color,
        accuracy: summary.accuracy ?? null,
        acpl: summary.acpl ?? null,
        estimatedElo: summary.estimatedElo ?? null,
        counts: { ...(summary.counts ?? {}) },
      };
    } catch (problem) {
      console.error(problem);
      return null;
    }
  }

  /** The coach's report with a record that carries this game's identity. */
  function finishReport(raw) {
    const record = raw.record
      ? sanitizeRecord({
        ...raw.record,
        id: game.id,
        date: gameDate(),
        source: 'import',
        result: outcome() ?? raw.record.result,
        playerColor,
        opponent: opponentName(),
      })
      : null;
    return { ...raw, record, opponent: opponentSummary() };
  }

  /** Builds the report in the current language, even when it changes meanwhile. */
  async function buildReport(mine, startLang) {
    let rendered = startLang === langSeq;
    for (;;) {
      const at = langSeq;
      if (!rendered) {
        const [data, opponentData] = await Promise.all([coach.setLanguage(language), opponentCoach?.setLanguage(language)]);
        if (mine !== job) return null;
        applyReviews(data);
        applyReviews(opponentData, false, other(playerColor));
      }
      const raw = await requestReport();
      if (mine !== job) return null;
      if (!raw) throw new Error('The coach returned no report.');
      if (at === langSeq) return finishReport(raw);
      rendered = false;
    }
  }

  async function reviewMove(record, wanted, who = coach) {
    const request = {
      fenBefore: record.ply === 1 ? START_FEN : moves[record.ply - 2].fenAfter,
      uci: record.uci,
      historyUci: moves.slice(0, record.ply).map((r) => r.uci),
    };
    for (let attempt = 1; ; attempt++) {
      try {
        const review = await retryAborted(() => who.reviewMove(request), wanted, ABORT_ATTEMPTS);
        if (!review) throw new Error('The coach returned no review.');
        return review;
      } catch (problem) {
        if (!wanted() || attempt >= REVIEW_ATTEMPTS) throw problem;
        await sleep(retryDelay);
        if (!wanted()) throw problem;
      }
    }
  }

  /** Evaluation after an opponent's move, for the eval bar. Usually already in the coach's cache. */
  async function evaluate(record, wanted) {
    if (!record || record.eval || record.review || record.color === playerColor) return;
    try {
      const facts = await retryAborted(() => coach.positionFacts(record.fenAfter), wanted, ABORT_ATTEMPTS);
      if (wanted()) record.eval = cleanEval(facts?.eval);
    } catch {
      // The eval bar is optional.
    }
  }

  // =========================================================================
  // Saving
  // =========================================================================
  function exportCoachState() {
    try {
      return coach.exportState() ?? null;
    } catch (problem) {
      console.error(problem);
      return null;
    }
  }

  function exportOpponentState() {
    try {
      return opponentCoach?.exportState() ?? null;
    } catch (problem) {
      console.error(problem);
      return null;
    }
  }

  function saveToLibrary() {
    const entry = {
      id: game.id,
      game,
      playerColor,
      result: outcome(),
      accuracy: report.summary?.accuracy ?? null,
      analyzedAt: new Date(now()).toISOString(),
      evals: moves.map((r) => r.eval),
      coachState: exportCoachState(),
      opponentState: exportOpponentState(),
    };
    library = storage.saveLibrary([entry, ...library.filter((e) => e.id !== game.id)]);
  }

  function forgetWeaknesses(gameId) {
    const memory = storage.loadWeakness();
    if (forgetGame(memory, gameId)) storage.saveWeakness(memory);
  }

  /** The player's errors become training positions; a new analysis replaces the earlier ones. */
  function saveMistakes() {
    const saved = storage.loadMistakes();
    const found = [];
    for (const record of moves) {
      const review = record.color === playerColor ? record.review : null;
      const best = review?.best;
      if (!review || !MISTAKE_CLASSES.includes(review.classification)) continue;
      if (!best?.uci || best.uci === record.uci) continue;
      const fen = record.ply === 1 ? START_FEN : moves[record.ply - 2].fenAfter;
      const key = fen.split(' ').slice(0, 4).join(' ');
      found.push({
        key,
        fen,
        played: { uci: record.uci, san: record.san },
        best: { uci: best.uci, san: best.san },
        line: [...(review.bestLine ?? [])],
        classification: review.classification,
        themes: [...(review.themes ?? [])],
        // Kept when analysed again, so that a solved position does not come back by itself.
        date: saved.find((m) => m.gameId === game.id && m.key === key)?.date ?? gameDate(),
        botId: null,
        gameId: game.id,
      });
    }
    const keys = new Set(found.map((m) => m.key));
    const kept = saved.filter((m) => m.gameId !== game.id && !keys.has(m.key));
    // This game's earlier weak points are replaced. Save the others first: loading the memory reads the list.
    storage.saveMistakes(kept);
    forgetWeaknesses(game.id);
    if (!found.length && kept.length === saved.length) return;
    storage.saveMistakes([...kept, ...found]);
    onMistake?.();
  }

  /** Adds the game to the progress history; the same game counts once. */
  function countGame() {
    const profile = storage.loadProfile();
    const print = fingerprint(game.moves);
    // A game played here and imported back is in the history already.
    if (isAppExport() && profile.history.some((e) => e.source === 'bot' && e.fingerprint === print)) return;
    const previous = profile.history.find((e) => e.source === 'import' && e.id === game.id);
    const next = addImportedGame(profile, {
      date: previous?.date ?? gameDate(),
      botId: null,
      source: 'import',
      id: game.id,
      opponent: opponentName(),
      result: outcome(),
      accuracy: report.summary?.accuracy ?? null,
      counts: { ...(report.summary?.counts ?? {}) },
      weaknesses: [...(report.summary?.weaknessKeys ?? [])],
      record: report.record,
      fingerprint: print,
    });
    if (!storage.saveProfile(next) && library.length > 1) {
      library = storage.saveLibrary(library.slice(0, -1)); // make room: the history matters more
      storage.saveProfile(next);
    }
    onProfile?.();
  }

  function save() {
    for (const task of [saveToLibrary, saveMistakes, countGame]) {
      try {
        task();
      } catch (problem) {
        console.error(problem); // saving must never lose the report on screen
      }
    }
  }

  async function run(color) {
    const mine = ++job;
    const wanted = () => !destroyed && mine === job;
    const startLang = langSeq;
    clearReviews();
    playerColor = color;
    status = 'analyzing';
    error = null;
    // Both sides are reviewed, in the order they were played.
    const reviewed = opponentCoach ? moves : moves.filter((r) => r.color === color);
    progress = { done: 0, total: reviewed.length };
    try {
      coach.reset({ playerColor: color, botId: null });
      opponentCoach?.reset({ playerColor: other(color), botId: null });
      emit();
      if (prefetch) {
        // The review asks for these positions one after another: with a fast engine they are searched together.
        // Move by move, so the first reviews can finish (and show) while the later ones are still searched.
        const searches = reviewed.flatMap((r) => [
          { fen: r.ply === 1 ? START_FEN : moves[r.ply - 2].fenAfter, multipv: 2 },
          { fen: r.fenAfter, multipv: 1 },
        ]);
        try { prefetch(searches); } catch (problem) { console.error(problem); }
      }
      for (const record of reviewed) {
        const mine = record.color === color;
        const review = await reviewMove(record, wanted, mine ? coach : opponentCoach);
        if (!wanted()) return false;
        record.review = review;
        if (mine) {
          try {
            coach.nextAdvice(); // once per review, as during a game: it is part of the coach's rhythm
          } catch (problem) {
            console.error(problem);
          }
        }
        progress = { done: progress.done + 1, total: reviewed.length };
        await evaluate(moves[record.ply - 2], wanted);
        if (!wanted()) return false;
        emit();
      }
      await evaluate(moves.at(-1), wanted);
      if (!wanted()) return false;
      const built = await buildReport(mine, startLang);
      if (!wanted()) return false;
      report = built;
    } catch (problem) {
      if (!wanted()) return false;
      console.error(problem);
      // Back to the side choice, from where it can be started again.
      clearReviews();
      status = 'ready';
      error = { code: 'engine', detail: null };
      emit();
      return false;
    }
    status = 'done';
    save();
    emit();
    return true;
  }

  function analyze({ playerColor: requested } = {}) {
    if (!game || status === 'importing' || status === 'choose') return Promise.resolve(false);
    const color = isColor(requested) ? requested : playerColor ?? guessedColor();
    if (!color || (status === 'analyzing' && color === playerColor)) return Promise.resolve(false);
    return run(color);
  }

  function cancel() {
    if (status === 'importing') {
      reset();
    } else if (status === 'analyzing') {
      job++;
      clearReviews();
      status = 'ready';
      emit();
    }
  }

  function reset() {
    interrupt();
    clearGame();
    candidates = [];
    status = 'idle';
    emit();
  }

  // =========================================================================
  // Library
  // =========================================================================
  async function openSaved(id) {
    const entry = library.find((e) => e.id === id);
    if (!entry) return false;
    interrupt();
    clearGame();
    candidates = [];
    const prepared = prepareGame(entry.game);
    if (!prepared.game) {
      library = storage.saveLibrary(library.filter((e) => e !== entry));
      return fail(prepared.error.code, prepared.error.detail);
    }
    show(prepared);
    playerColor = entry.playerColor;
    moves.forEach((r, i) => {
      if (!r.terminal) r.eval = entry.evals[i] ?? null;
    });
    status = 'importing';
    const mine = job;
    const startLang = langSeq;
    const wanted = () => !destroyed && mine === job;
    emit();
    try {
      coach.reset({ playerColor, botId: null });
      opponentCoach?.reset({ playerColor: other(playerColor), botId: null });
      const data = await coach.importState(entry.coachState);
      if (!wanted()) return false;
      applyReviews(data, true);
      if (opponentCoach && entry.opponentState) {
        try {
          // Optional: analyses saved before the opponent was reviewed simply have no such data.
          const opponentData = await opponentCoach.importState(entry.opponentState);
          if (!wanted()) return false;
          applyReviews(opponentData, true, other(playerColor));
        } catch (problem) {
          console.error(problem);
        }
      }
      const own = moves.filter((r) => r.color === playerColor);
      if (own.some((r) => !r.review)) throw new Error('The saved analysis is incomplete.');
      progress = { done: own.length, total: own.length };
      const built = await buildReport(mine, startLang);
      if (!wanted()) return false;
      report = built;
      status = 'done';
    } catch (problem) {
      if (!wanted()) return false;
      console.error(problem);
      // The saved analysis cannot be shown: the game can be analysed again.
      clearReviews();
      status = 'ready';
    }
    emit();
    return status === 'done';
  }

  /** Forgets an analysed game: its analysis, its place in the history and its training positions. */
  function deleteSaved(id) {
    if (!library.some((e) => e.id === id)) return false;
    library = storage.saveLibrary(library.filter((e) => e.id !== id));
    storage.saveProfile(removeImportedGame(storage.loadProfile(), id));
    onProfile?.();
    const saved = storage.loadMistakes();
    const kept = saved.filter((m) => m.gameId !== id);
    if (kept.length !== saved.length) {
      storage.saveMistakes(kept);
    }
    forgetWeaknesses(id);
    onMistake?.();
    if (game?.id === id) reset();
    else emit();
    return true;
  }

  // =========================================================================
  // Other actions
  // =========================================================================
  function goTo(ply) {
    if (!moves.length) return;
    let next = null;
    if (ply !== null && ply !== undefined) {
      if (!Number.isInteger(ply)) return;
      next = Math.max(0, ply);
      if (next >= moves.length) next = null;
    }
    if (next === viewPly) return;
    viewPly = next;
    emit();
  }

  // =========================================================================
  // My latest games
  // =========================================================================
  function dropRecent() {
    recentRequest?.abort();
    recentRequest = null;
    recent = { status: 'idle', games: [], cursor: null, error: null };
  }

  async function fetchRecent(more) {
    if (!username || recent.status === 'loading' || (more && !recent.cursor)) return false;
    if (!more) dropRecent();
    const controller = new AbortController();
    recentRequest = controller;
    recent = { ...recent, status: 'loading', error: null };
    emit();
    let answer;
    try {
      answer = await importer.listRecentGames(username, {
        count: more ? RECENT_MORE : RECENT_FIRST, cursor: more ? recent.cursor : null, signal: controller.signal,
      });
    } catch (problem) {
      if (destroyed || recentRequest !== controller) return false;
      const code = Object.hasOwn(ERRORS.en, problem?.code) ? problem.code : 'failed';
      recent = { ...recent, status: 'error', error: code }; // the games already listed stay
      emit();
      return false;
    }
    if (destroyed || recentRequest !== controller) return false;
    recent = { status: 'ready', games: [...recent.games, ...answer.games], cursor: answer.cursor, error: null };
    emit();
    return true;
  }

  /** Analyses one of the listed games at once (the side is known), or reopens its saved analysis. */
  function openRecent(url) {
    const line = recent.games.find((g) => g.url === url);
    return line ? openLine(line) : Promise.resolve(false);
  }

  function openLine(line) {
    const { url } = line;
    const saved = savedByLink(url);
    if (saved) return openSaved(saved.id);
    interrupt();
    clearGame();
    candidates = [];
    let prepared;
    try {
      prepared = prepareGame(importer.gameFromEntry(line.entry));
    } catch (problem) {
      return Promise.resolve(fail(problem?.code));
    }
    if (!prepared.game) return Promise.resolve(fail(prepared.error.code, prepared.error.detail));
    show(prepared);
    return run(line.color);
  }

  // =========================================================================
  // Favorite account
  // =========================================================================
  /** Saves (or, with an empty name, forgets) the favorite account. */
  function setFavorite(name) {
    const next = String(name ?? '').trim().replace(/^@/, '').slice(0, USERNAME_LIMIT);
    if (favoriteRequest) interrupt();
    favorite = { name: next, status: 'idle', error: null };
    storage.saveFavorite(next);
    if (next && !username) setUsername(next); // most often it is the player's own account
    emit();
  }

  async function analyzeFavorite() {
    if (!favorite.name || favorite.status === 'loading') return false;
    interrupt();
    clearGame();
    candidates = [];
    status = 'idle';
    const controller = new AbortController();
    favoriteRequest = controller;
    favorite = { ...favorite, status: 'loading' };
    emit();
    let answer = null;
    let code = null;
    try {
      answer = await importer.listRecentGames(favorite.name, { count: 1, signal: controller.signal });
      if (!answer.games.length) code = 'no-games';
    } catch (problem) {
      code = Object.hasOwn(ERRORS.en, problem?.code) ? problem.code : 'failed';
    }
    if (destroyed || favoriteRequest !== controller) return false;
    favoriteRequest = null;
    favorite = { ...favorite, status: code ? 'error' : 'idle', error: code };
    if (code) {
      emit();
      return false;
    }
    return openLine(answer.games[0]);
  }

  function setUsername(name) {
    const next = String(name ?? '').trim().slice(0, USERNAME_LIMIT);
    if (next === username) return;
    username = next;
    storage.saveUsername(next);
    dropRecent();
    emit();
  }

  /** PGN text of a saved game, or of the one on screen; '' when there is none. */
  function exportPgn(id) {
    const target = id === undefined || id === null ? game : library.find((e) => e.id === id)?.game;
    if (!target) return '';
    try {
      return importer.toPgn(target);
    } catch (problem) {
      console.error(problem);
      return '';
    }
  }

  async function syncLanguage() {
    const call = ++syncCall;
    const mine = job;
    const current = () => !destroyed && call === syncCall && mine === job;
    try {
      // Both are called synchronously, before any await.
      const [data, opponentData] = await Promise.all([coach.setLanguage(language), opponentCoach?.setLanguage(language)]);
      if (!current()) return;
      applyReviews(data);
      applyReviews(opponentData, false, other(playerColor));
      if (status === 'done') {
        const raw = await requestReport();
        if (!current() || status !== 'done') return;
        if (raw) report = finishReport(raw);
      }
    } catch (problem) {
      console.error(problem);
      return;
    }
    emit();
  }

  function setLanguage(value) {
    const next = normalizeLang(value, language);
    if (next === language) return;
    language = next;
    langSeq++;
    chat.stop({ silent: true });
    emit();
    syncLanguage();
  }

  claude?.ready?.then(() => emit()).catch(() => {});

  return {
    getState,
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    importText,
    importFile: (text) => importText(text),
    chooseGame,
    analyze,
    cancel,
    reset,
    goTo,
    openSaved,
    deleteSaved,
    setUsername,
    loadRecent: () => fetchRecent(false),
    loadMoreRecent: () => fetchRecent(true),
    openRecent,
    setFavorite,
    analyzeFavorite,
    exportPgn,
    askCoach: (text, board) => chat.ask(text, board),
    stopCoach: () => chat.stop(),
    clearChat: () => chat.clear(),
    setLanguage,
    destroy() {
      destroyed = true;
      interrupt();
      recentRequest?.abort();
      chat.destroy();
      subscribers.clear();
    },
  };
}
