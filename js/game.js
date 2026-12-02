// Game controller: the only owner of game state.
//
// Concurrency rules (engine and coach are asynchronous and share one queue):
//  - `gameId` changes with every new/restored game; a result for another game is dropped.
//  - A move record is a unique object. A review or evaluation applies only while
//    that exact object is still in `moves` (an undo removes it for good).
//  - `botSeq` invalidates the pending bot reply; the advice is reset on every position change.
//  - `cancelEpoch` counts our own engine.cancel() calls: a review that failed because
//    of one of them is simply run again.
//  - Reviews run one at a time, oldest first, so the coach sees moves in order.
//  - Only the answer to the latest coach.setLanguage() is applied (`syncCall`). A review
//    that overlapped a language switch (`langSeq`) is re-rendered once it arrives.

import { Chess } from '../vendor/chess.js';
import {
  MISTAKE_CLASSES, emptyProfile, fingerprint, sanitizeProfile, sanitizeRecord, sanitizeSettings,
} from './storage.js';
import { claudeMessage } from './claude.js';
import { createAssist, createChat } from './chat.js';

const START_FEN = new Chess().fen();
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_ORDER = ['p', 'n', 'b', 'r', 'q'];
const MAX_ABORT_RETRIES = 2; // aborts we did not ask for
const MAX_REVIEW_FAILURES = 2; // after that, the move is left unreviewed
const EVAL_MOVETIME = 300;

// Texts written by the controller.
const TEXTS = {
  en: {
    bot: 'The bot',
    player: 'Player',
    results: {
      checkmate: (bot, won) => `Checkmate. ${won ? 'You win.' : `${bot} wins.`}`,
      resignation: (bot) => `You resigned. ${bot} wins.`,
      stalemate: () => 'Draw by stalemate.',
      'insufficient-material': () => 'Draw: neither side has enough material to checkmate.',
      threefold: () => 'Draw by threefold repetition.',
      'fifty-move': () => 'Draw by the fifty-move rule.',
    },
    notices: {
      fallback: 'The full-strength network could not load, so the lighter engine is playing at full strength.',
      counted: 'This game is already counted in your progress. Playing on after a take-back will not count again.',
      resigned: 'You resigned this game. Start a new one to keep playing.',
      noAdvice: 'No advice is available right now.',
    },
  },
  fr: {
    bot: 'Le bot',
    player: 'Joueur',
    results: {
      checkmate: (bot, won) => `Échec et mat. ${won ? 'Tu gagnes.' : `${bot} gagne.`}`,
      resignation: (bot) => `Tu as abandonné. ${bot} gagne.`,
      stalemate: () => 'Partie nulle par pat.',
      'insufficient-material': () => 'Partie nulle : aucun camp n’a assez de matériel pour mater.',
      threefold: () => 'Partie nulle par triple répétition.',
      'fifty-move': () => 'Partie nulle par la règle des cinquante coups.',
    },
    notices: {
      fallback: 'Le réseau à pleine puissance n’a pas pu être chargé : c’est le moteur allégé qui joue à pleine force.',
      counted: 'Cette partie est déjà comptée dans ta progression. La continuer après avoir repris un coup ne la comptera pas une seconde fois.',
      resigned: 'Tu as abandonné cette partie. Lances-en une nouvelle pour continuer à jouer.',
      noAdvice: 'Aucun conseil n’est disponible pour le moment.',
    },
  },
};

const other = (color) => (color === 'w' ? 'b' : 'w');
const isAbort = (error) => error?.name === 'AbortError';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseUci(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined };
}

/** Plays a move on `chess`; returns the chess.js move or null when illegal. */
function tryMove(chess, move) {
  try {
    return chess.move(move);
  } catch {
    return null;
  }
}

/** Engine analysis (side to move) -> { cp, mate } from White's point of view. */
function whiteEval(analysis, fen) {
  const line = analysis?.lines?.[0];
  if (!line || (line.cp == null && line.mate == null)) return null;
  const sign = fen.split(' ')[1] === 'b' ? -1 : 1;
  return {
    cp: line.cp == null ? null : line.cp * sign + 0,
    mate: line.mate == null ? null : line.mate * sign + 0,
  };
}

/** The square of the king in check, or null. */
export function checkSquareOf(fen) {
  const board = new Chess(fen);
  return board.inCheck() ? board.findPiece({ type: 'k', color: board.turn() })[0] ?? null : null;
}

/** { [from]: [{ to, promotion }] } for the side to move. */
export function legalMovesOf(fen) {
  const map = {};
  for (const m of new Chess(fen).moves({ verbose: true })) {
    const list = (map[m.from] ??= []);
    if (!list.some((x) => x.to === m.to)) list.push({ to: m.to, promotion: Boolean(m.promotion) });
  }
  return map;
}

/** PGN text through chess.js, used when no writer is injected. */
function plainPgn({ headers, san }) {
  const chess = new Chess();
  const tags = {
    Event: headers.event,
    Site: headers.site,
    Date: headers.date?.replaceAll('-', '.'),
    Round: '-',
    White: headers.white,
    Black: headers.black,
    Result: headers.result,
    WhiteElo: headers.whiteElo,
    BlackElo: headers.blackElo,
    Termination: headers.termination,
  };
  for (const [name, value] of Object.entries(tags)) {
    if (value !== null && value !== undefined) chess.setHeader(name, String(value));
  }
  for (const move of san) chess.move(move);
  return `${chess.pgn({ maxWidth: 80 })}\n`;
}

/**
 * @param {object} deps
 * @param deps.engine   EngineService (see SPEC.md)
 * @param deps.coach    Coach
 * @param deps.storage  createStorage()
 * @param deps.claude   createClaude()
 * @param [deps.bots]   BOTS, used for names and to validate ids
 * @param [deps.minBotDelay] minimum time before the bot's reply appears (ms)
 * @param [deps.onMistake] called after a new training position was saved from the game
 * @param [deps.toPgn] PGN writer of js/pgn.js
 * @param [deps.random] [deps.now] injectable for tests
 */
export function createGame({
  engine,
  coach,
  storage,
  claude,
  bots = [],
  minBotDelay = 500,
  random = Math.random,
  now = Date.now,
  onMistake,
  toPgn,
}) {
  const subscribers = new Set();
  let settings = sanitizeSettings(storage.loadSettings());
  let profile = storage.loadProfile() ?? emptyProfile();

  // --- current game --------------------------------------------------------
  let status = 'setup';
  let botId = profile.history.findLast((e) => e.botId)?.botId ?? bots[0]?.id ?? 'pip';
  let playerColor = 'w';
  let orientation = 'w';
  let chess = new Chess();
  let moves = []; // { ply, san, uci, from, to, color, fenAfter, captured, review, reviewLang, eval, synced, skip, failures }
  let viewPly = null;
  let advice = [];
  let adviceMeta = new Map(); // advice id -> { coachId, lang }
  let result = null;
  let summary = null;
  let summaryLang = null; // language the summary was built in; null: to be rebuilt
  let finalized = false; // the summary step has run for the current end of game
  let profileSaved = false; // stays true through take-backs: one game counts once
  let hasGame = false;
  let startedAt = null; // identifies the game in the history and in the training positions

  // --- transient -----------------------------------------------------------
  let botThinking = false;
  let notice = null; // key in TEXTS.*.notices, so that it follows the language
  let engineState = { variant: 'lite', status: 'loading', progress: 0, message: 'Loading the chess engine...' };

  let gameId = 0;
  let botSeq = 0;
  let retrySeq = 0;
  let cancelEpoch = 0;
  let langSeq = 0;
  let syncCall = 0;
  let switching = false; // the coach has not confirmed the latest language change yet
  let pumping = false;
  let reviewsBlocked = false;
  let destroyed = false;

  let claudeLoadingId = null;
  let claudeAnswers = {};
  let claudeError = null;
  let claudeAbort = null;

  const assist = createAssist({
    coach,
    onChange: () => emit(),
    onError: () => {
      notice = 'noAdvice';
    },
  });

  const chat = createChat({
    coach,
    claude,
    getLang: () => settings.lang,
    onChange: () => emit(),
    getContext: chatContext,
  });

  // =========================================================================
  // Snapshot and notifications
  // =========================================================================
  let positionCache = new Map();

  function positionInfo(fen) {
    let info = positionCache.get(fen);
    if (info) return info;
    let material = 0;
    for (const row of new Chess(fen).board()) {
      for (const piece of row) {
        if (piece) material += (piece.color === 'w' ? 1 : -1) * PIECE_VALUES[piece.type];
      }
    }
    info = { material, checkSquare: checkSquareOf(fen), legal: null };
    if (positionCache.size > 600) positionCache = new Map();
    positionCache.set(fen, info);
    return info;
  }

  function legalMoves(fen) {
    const info = positionInfo(fen);
    info.legal ??= legalMovesOf(fen);
    return info.legal;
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

  function isPlayerRecord(record) {
    return record.color === playerColor;
  }

  /** Does the coach still have to review this move? */
  function needsWork(record) {
    if (status === 'setup' || !isPlayerRecord(record) || record.skip) return false;
    if (!record.review) return true;
    // Restored games: the saved review is shown, but the coach has to see the move again,
    // also when only its text or the summary must change language.
    return !record.synced && (status === 'playing' || !finalized
      || summaryLang !== settings.lang || record.reviewLang !== settings.lang);
  }

  function isReviewing() {
    if (reviewsBlocked) return false;
    return moves.some((r) => needsWork(r) && (!r.review || (status === 'over' && !finalized)));
  }

  function buildState() {
    const fen = chess.fen();
    const ply = viewPly ?? moves.length;
    const displayFen = ply === 0 ? START_FEN : moves[ply - 1].fenAfter;
    const info = positionInfo(displayFen);
    const mayMove = status === 'playing' && viewPly === null && !botThinking && chess.turn() === playerColor;

    const captured = { w: [], b: [] };
    for (let i = 0; i < ply; i++) {
      if (moves[i].captured) captured[other(moves[i].color)].push(moves[i].captured);
    }
    for (const list of Object.values(captured)) {
      list.sort((a, b) => PIECE_ORDER.indexOf(a) - PIECE_ORDER.indexOf(b));
    }

    return {
      status,
      botId,
      playerColor,
      orientation,
      fen,
      turn: chess.turn(),
      viewPly,
      displayFen,
      moves: moves.map((r) => ({
        ply: r.ply,
        san: r.san,
        uci: r.uci,
        from: r.from,
        to: r.to,
        color: r.color,
        fenAfter: r.fenAfter,
        review: r.review,
      })),
      lastMove: ply > 0 ? { from: moves[ply - 1].from, to: moves[ply - 1].to } : null,
      checkSquare: info.checkSquare,
      legal: mayMove ? legalMoves(fen) : {},
      captured,
      material: info.material,
      evaluation: evaluationAt(ply),
      botThinking,
      reviewing: isReviewing(),
      engine: { ...engineState },
      hint: viewPly === null ? assist.state.hint : null,
      hintLoading: assist.state.loading,
      assist: assist.state,
      chat: chat.getState(),
      result,
      advice: [...advice],
      summary,
      settings: { ...settings },
      profile: { ...profile, history: [...profile.history] },
      claude: {
        available: Boolean(claude?.available),
        loadingId: claudeLoadingId,
        answers: { ...claudeAnswers },
        error: claudeError,
      },
      notice: notice ? TEXTS[settings.lang].notices[notice] : null,
    };
  }

  let snapshot = null;

  function emit() {
    if (destroyed) return;
    snapshot = null;
    for (const fn of [...subscribers]) {
      try {
        fn(getState());
      } catch (error) {
        // A rendering bug must not stop the game logic.
        console.error(error);
      }
    }
  }

  function getState() {
    snapshot ??= buildState();
    return snapshot;
  }

  // =========================================================================
  // Persistence
  // =========================================================================
  function save() {
    // While choosing a new opponent the previous game stays stored as it was.
    if (!hasGame || status === 'setup') return;
    storage.saveGame({
      botId,
      playerColor,
      orientation,
      status,
      moves: moves.map((r) => ({ uci: r.uci, review: r.review, eval: r.eval, lang: r.reviewLang })),
      advice: advice.map((a) => ({ ...a, lang: adviceMeta.get(a.id)?.lang ?? null })),
      result,
      summary,
      summaryLang,
      profileSaved,
      startedAt,
    });
  }

  // =========================================================================
  // Engine helpers
  // =========================================================================
  function engineFailed(error) {
    engineState = {
      variant: engineState.variant,
      status: 'error',
      progress: 0,
      message: error?.message || 'The chess engine stopped working.',
    };
  }

  function engineRecovered(variant = engineState.variant) {
    if (engineState.status === 'error') {
      engineState = { variant, status: 'ready', progress: 1, message: '' };
    }
  }

  function onEngineStatus(next) {
    if (!next) return;
    engineState = {
      variant: next.variant ?? engineState.variant,
      status: next.status ?? engineState.status,
      progress: next.progress ?? 0,
      message: next.message ?? '',
    };
    emit();
  }

  /** Drops the pending bot reply and advice, and aborts everything queued in the engine. */
  function cancelWork() {
    botSeq++;
    botThinking = false;
    assist.reset();
    cancelEpoch++;
    try {
      engine.cancel();
    } catch (error) {
      console.error(error);
    }
  }

  /** Evaluates the live position when no review will provide it (bot moves). */
  function ensureEval() {
    const record = moves.at(-1);
    if (!record || status === 'setup' || isPlayerRecord(record)) return;
    if (record.eval || record.evalEpoch === cancelEpoch) return;
    record.evalEpoch = cancelEpoch;
    const game = gameId;
    new Promise((resolve) => resolve(engine.analyse(record.fenAfter, { movetime: EVAL_MOVETIME })))
      .then((analysis) => {
        if (destroyed || game !== gameId || moves[record.ply - 1] !== record) return;
        const value = whiteEval(analysis, record.fenAfter);
        if (!value) return;
        record.eval = value;
        save();
        emit();
      })
      .catch(() => {
        // The eval bar is optional; engine failures surface through the bot and the reviews.
      });
  }

  // =========================================================================
  // Moves and end of game
  // =========================================================================
  function addRecord(played) {
    const record = {
      ply: moves.length + 1,
      san: played.san,
      uci: played.from + played.to + (played.promotion ?? ''),
      from: played.from,
      to: played.to,
      color: played.color,
      captured: played.captured ?? null,
      fenAfter: chess.fen(),
      review: null,
      reviewLang: null,
      eval: null,
      terminal: chess.isCheckmate() || chess.isDraw(), // the board alone gives the evaluation
      synced: false,
      skip: false,
      failures: 0,
      evalEpoch: -1,
    };
    if (record.terminal) record.eval = chess.isCheckmate() ? { cp: null, mate: 0 } : { cp: 0, mate: null };
    moves.push(record);
    return record;
  }

  function makeResult(winner, reason) {
    const texts = TEXTS[settings.lang];
    const bot = bots.find((b) => b.id === botId)?.name ?? texts.bot;
    return { winner, reason, text: texts.results[reason](bot, winner === playerColor) };
  }

  /** The result dictated by the position on the board, or null. */
  function boardResult() {
    if (chess.isCheckmate()) return makeResult(other(chess.turn()), 'checkmate');
    if (chess.isStalemate()) return makeResult(null, 'stalemate');
    if (chess.isInsufficientMaterial()) return makeResult(null, 'insufficient-material');
    if (chess.isThreefoldRepetition()) return makeResult(null, 'threefold');
    if (chess.isDrawByFiftyMoves()) return makeResult(null, 'fifty-move');
    return null;
  }

  function endGame(ending) {
    status = 'over';
    result = ending;
    summary = null;
    finalized = false;
    botThinking = false;
    assist.reset();
    maybeFinalize();
    save();
  }

  const appGameId = () => `bot:${startedAt}`;
  const botName = () => bots.find((b) => b.id === botId)?.name ?? TEXTS[settings.lang].bot;

  /** PGN headers of the current game. */
  function pgnHeaders() {
    const me = storage.loadUsername?.() || TEXTS[settings.lang].player;
    const rating = bots.find((b) => b.id === botId)?.rating ?? null;
    const white = playerColor === 'w';
    const day = new Date(startedAt);
    const two = (n) => String(n).padStart(2, '0');
    const scores = { w: '1-0', b: '0-1' };
    return {
      white: white ? me : botName(),
      black: white ? botName() : me,
      whiteElo: white ? null : rating,
      blackElo: white ? rating : null,
      result: result ? scores[result.winner] ?? '1/2-1/2' : '*',
      date: `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`,
      event: 'Chess Coach',
      site: 'Chess Coach',
      link: null,
      timeControl: null,
      termination: result?.text ?? null,
      eco: null,
    };
  }

  /** The coach's record of this game, used to find the mistakes that come back. */
  function buildRecord(entry, history) {
    // The coach must have seen every move, or the record would understate the mistakes.
    if (typeof coach.gameReport !== 'function') return null;
    if (moves.some((r) => isPlayerRecord(r) && !(r.synced && r.review))) return null;
    try {
      const report = coach.gameReport({
        moves: moves.map((r) => r.uci),
        playerColor,
        headers: pgnHeaders(),
        clocks: [],
        past: history.map((e) => e.record).filter((r) => r && r.id !== entry.id),
        source: 'bot',
      });
      if (!report?.record) return null;
      return sanitizeRecord({
        ...report.record,
        id: entry.id,
        date: entry.date,
        source: 'bot',
        result: entry.result,
        playerColor,
        opponent: entry.opponent,
      });
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  function recordProfile() {
    const outcome = result.winner === null ? 'draw' : result.winner === playerColor ? 'win' : 'loss';
    // Re-read: analysed games and other tabs write to the same history.
    const base = storage.loadProfile();
    const entry = {
      date: new Date(now()).toISOString(),
      botId,
      source: 'bot',
      id: appGameId(),
      opponent: botName(),
      result: outcome,
      accuracy: summary?.accuracy ?? null,
      counts: { ...(summary?.counts ?? {}) },
      // Stable ids, so that the history can be shown in either language.
      weaknesses: [...(summary?.weaknessKeys ?? summary?.weaknesses ?? [])],
      record: null,
      fingerprint: fingerprint(moves.map((r) => r.uci)), // recognises this game if imported back
    };
    entry.record = buildRecord(entry, base.history);
    const key = { win: 'wins', loss: 'losses', draw: 'draws' }[outcome];
    profile = sanitizeProfile({
      ...base,
      games: base.games + 1,
      [key]: base[key] + 1,
      history: [...base.history, entry],
    });
    storage.saveProfile(profile);
  }

  function buildSummary() {
    try {
      return coach.summary({ result }) ?? null;
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  /** Builds the summary and counts the game. Runs once per end of game. */
  function finalize() {
    if (status !== 'over' || finalized) return;
    finalized = true;
    summary = buildSummary();
    summaryLang = switching ? null : settings.lang;
    if (!profileSaved) {
      profileSaved = true;
      recordProfile();
    }
    save();
  }

  function maybeFinalize() {
    if (status === 'over' && !finalized && !moves.some(needsWork)) finalize();
  }

  /** Rebuilds the summary in the current language. Never touches the profile. */
  function refreshSummary() {
    if (status !== 'over' || !finalized) return;
    if (switching || summaryLang === settings.lang) return;
    // The coach must know every reviewed move, or the new summary would be incomplete.
    if (moves.some((r) => isPlayerRecord(r) && r.review && !r.synced)) return;
    summary = buildSummary() ?? summary;
    summaryLang = settings.lang;
    save();
  }

  // =========================================================================
  // Bot
  // =========================================================================
  async function botTurn(aborts = 0) {
    if (destroyed || botThinking || status !== 'playing' || chess.turn() === playerColor) return;
    const game = gameId;
    const seq = ++botSeq;
    const epoch = cancelEpoch;
    const stale = () => destroyed || game !== gameId || seq !== botSeq || status !== 'playing';
    botThinking = true;

    let reply;
    try {
      const request = Promise.resolve(engine.botMove(chess.fen(), botId));
      emit();
      [reply] = await Promise.all([request, sleep(minBotDelay)]);
    } catch (error) {
      if (stale()) return;
      botThinking = false;
      if (isAbort(error) && epoch === cancelEpoch && aborts < MAX_ABORT_RETRIES) {
        botTurn(aborts + 1);
        return;
      }
      engineFailed(isAbort(error) ? null : error);
      emit();
      return;
    }
    if (stale()) return;
    botThinking = false;

    const played = reply?.move ? tryMove(chess, parseUci(reply.move)) : null;
    if (!played) {
      engineFailed(new Error('The engine did not return a legal move.'));
      emit();
      return;
    }
    addRecord(played);
    assist.reset();
    engineRecovered(reply.variant);
    if (reply.fallback) {
      notice = 'fallback';
      // The failed download must not stay on screen: the lite engine is playing.
      if (engineState.status !== 'ready' || engineState.variant === 'full') {
        engineState = { variant: 'lite', status: 'ready', progress: 1, message: '' };
      }
    }
    // The engine answers again, so a stalled review queue can be tried again.
    reviewsBlocked = false;
    const ending = boardResult();
    if (ending) endGame(ending);
    else save();
    emit();
    ensureEval();
    pump();
  }

  // =========================================================================
  // Reviews
  // =========================================================================
  function addAdvice(item, lang) {
    let id = item.id;
    // Ids must stay unique, also across a reload.
    for (let n = 2; advice.some((a) => a.id === id); n++) id = `${item.id}~${n}`;
    advice.push(id === item.id ? item : { ...item, id });
    adviceMeta.set(id, { coachId: item.id, lang });
  }

  /** Replaces the content of a listed advice; the id the UI knows does not change. */
  function replaceAdvice(index, item) {
    const { id } = advice[index];
    advice[index] = { ...item, id };
    adviceMeta.get(id).lang = settings.lang;
  }

  /**
   * Handles the advice that follows a review. A restored advice gets linked to the coach's
   * copy; for a move reviewed before, nothing new is added (it may have been dismissed).
   */
  function receiveAdvice(item, { fresh, stable }) {
    const lang = stable ? settings.lang : null;
    const index = advice.findIndex((a) => a.ply === item.ply && !adviceMeta.get(a.id)?.coachId);
    if (index < 0) {
      if (fresh) addAdvice(item, lang);
      return;
    }
    const meta = adviceMeta.get(advice[index].id);
    meta.coachId = item.id;
    if (stable && meta.lang !== lang) replaceAdvice(index, item);
  }

  /** Keeps a position where the player went wrong, to train it later. */
  function rememberMistake(record, review) {
    const best = review.best;
    if (!MISTAKE_CLASSES.includes(review.classification) || !best?.uci || best.uci === record.uci) return;
    const fen = record.ply === 1 ? START_FEN : moves[record.ply - 2].fenAfter;
    const key = fen.split(' ').slice(0, 4).join(' '); // the same position, whatever the move number
    const mistake = {
      key,
      fen,
      played: { uci: record.uci, san: record.san },
      best: { uci: best.uci, san: best.san },
      line: [...(review.bestLine ?? [])],
      classification: review.classification,
      themes: [...(review.themes ?? [])],
      date: new Date(now()).toISOString(),
      botId,
      gameId: appGameId(),
    };
    try {
      storage.saveMistakes([...storage.loadMistakes().filter((m) => m.key !== key), mistake]);
      onMistake?.();
    } catch (error) {
      console.error(error);
    }
  }

  // =========================================================================
  // Language
  // =========================================================================
  /** Applies what the coach re-rendered to what is still listed. Never adds anything. */
  function applyTranslation(data) {
    for (const review of data?.reviews ?? []) {
      const record = moves[review.ply - 1];
      if (!record?.synced || !record.review || record.uci !== review.uci) continue;
      record.review = review;
      record.reviewLang = settings.lang;
    }
    for (const item of data?.advice ?? []) {
      const index = advice.findIndex(
        (a) => a.ply === item.ply && adviceMeta.get(a.id)?.coachId === item.id,
      );
      if (index >= 0) replaceAdvice(index, item);
    }
  }

  /** Switches the coach to the current language and shows what it re-rendered. */
  async function syncLanguage() {
    const call = ++syncCall;
    const game = gameId;
    const lang = settings.lang;
    let data;
    try {
      data = await coach.setLanguage(lang); // called synchronously, before any await
    } catch (error) {
      console.error(error);
      return;
    }
    if (destroyed || call !== syncCall) return; // a later request is on its way
    switching = false;
    if (game === gameId) applyTranslation(data);
    refreshSummary();
    save();
    emit();
    pump();
  }

  function changeLanguage() {
    langSeq++;
    switching = true;
    summaryLang = null;
    // Texts that cannot be re-rendered are dropped.
    assist.reset();
    chat.stop({ silent: true });
    stopClaude();
    claudeAnswers = {};
    claudeError = null;
    if (result) result = makeResult(result.winner, result.reason);
    save();
    syncLanguage();
    pump(); // a restored game may have to show the coach its moves again
  }

  async function pump() {
    if (pumping || destroyed) return;
    pumping = true;
    let aborts = 0;
    try {
      while (!destroyed && !reviewsBlocked) {
        const record = moves.find(needsWork);
        if (!record) break;
        const game = gameId;
        const epoch = cancelEpoch;
        const language = langSeq;
        const midSwitch = switching;
        const present = () => !destroyed && game === gameId && moves[record.ply - 1] === record;

        let review;
        try {
          review = await coach.reviewMove({
            fenBefore: record.ply === 1 ? START_FEN : moves[record.ply - 2].fenAfter,
            uci: record.uci,
            historyUci: moves.slice(0, record.ply).map((r) => r.uci),
          });
          if (!review) throw new Error('The coach returned no review.');
        } catch (error) {
          if (!present() || epoch !== cancelEpoch) continue; // gone, or cancelled by us
          if (isAbort(error)) {
            if (++aborts > MAX_ABORT_RETRIES) {
              reviewsBlocked = true;
              engineFailed(null);
            }
            continue;
          }
          console.error(error);
          record.failures++;
          if (record.failures >= MAX_REVIEW_FAILURES) {
            record.skip = true;
            maybeFinalize();
            refreshSummary();
          } else {
            reviewsBlocked = true;
            engineFailed(error);
          }
          emit();
          continue;
        }

        if (!present()) {
          // The coach may have stored a move that no longer exists.
          coach.removeFromPly(record.ply);
          continue;
        }
        aborts = 0;
        const fresh = !record.review;
        // false: possibly written in the previous language, so it is re-rendered below.
        const stable = !midSwitch && language === langSeq;
        if (fresh || (stable && record.reviewLang !== settings.lang)) {
          record.review = review;
          record.reviewLang = stable ? settings.lang : null;
        }
        record.synced = true;
        record.failures = 0;
        if (fresh) rememberMistake(record, review);
        // Called once per resolved review; replayed moves already have their advice.
        let next = null;
        try {
          next = coach.nextAdvice();
        } catch (error) {
          console.error(error);
        }
        if (next) receiveAdvice(next, { fresh, stable });
        if (!stable) {
          switching = true;
          syncLanguage();
        }
        maybeFinalize();
        refreshSummary();
        save();
        emit();
      }
    } catch (error) {
      console.error(error);
    } finally {
      pumping = false;
    }
  }

  // =========================================================================
  // Claude
  // =========================================================================
  function stopClaude() {
    claudeAbort?.abort();
    claudeAbort = null;
    claudeLoadingId = null;
  }

  async function askClaude(adviceId) {
    const item = advice.find((a) => a.id === adviceId);
    if (!item || !claude?.available || claudeLoadingId !== null) return;
    const controller = new AbortController();
    claudeAbort = controller;
    claudeLoadingId = adviceId;
    claudeError = null;
    const current = () => !destroyed && claudeAbort === controller;
    const setAnswer = (text) => {
      if (!current()) return;
      if (text) claudeAnswers[adviceId] = text;
      else delete claudeAnswers[adviceId];
    };
    try {
      // Started synchronously: sampling must come straight from the user's click.
      const prompt = coach.buildPrompt({ ...item, id: adviceMeta.get(item.id)?.coachId ?? item.id });
      const request = claude.ask(prompt, {
        lang: settings.lang,
        signal: controller.signal,
        onText: (text) => {
          setAnswer(text);
          if (current()) emit();
        },
      });
      emit();
      const answer = await request;
      setAnswer(answer.text);
    } catch (error) {
      if (!current()) return;
      setAnswer(error?.text ?? '');
      claudeError = error?.hide || error?.code === 'cancelled'
        ? null
        : error?.message || claudeMessage(error?.code, settings.lang);
    }
    if (!current()) return;
    claudeAbort = null;
    claudeLoadingId = null;
    emit();
  }

  /** What a chat question is about: the position displayed when it is sent. */
  function chatContext() {
    if (!hasGame || status === 'setup') return null;
    const ply = viewPly ?? moves.length;
    const shown = moves.slice(0, ply);
    return {
      fen: ply === 0 ? START_FEN : moves[ply - 1].fenAfter,
      historySan: shown.map((r) => r.san),
      playerColor,
      mode: 'game',
      lastReview: shown.findLast(isPlayerRecord)?.review ?? null,
      reviews: shown.filter(isPlayerRecord).map((r) => r.review).filter(Boolean),
      evals: shown.map((r) => {
        const e = r.terminal ? r.eval : r.review?.evalWhite ?? r.eval;
        return e ? (e.mate != null ? `#${e.mate}` : e.cp) : null;
      }),
      opponent: (() => {
        const b = bots.find((x) => x.id === botId);
        return b ? `${b.name}, ~${b.rating} Elo` : null;
      })(),
    };
  }

  // =========================================================================
  // Public actions
  // =========================================================================
  function resetTransient() {
    viewPly = null;
    notice = null;
    reviewsBlocked = false;
    claudeAnswers = {};
    claudeError = null;
  }

  function newGame({ botId: requested = botId, color = 'w' } = {}) {
    finalize(); // a finished game still waiting for reviews is counted now
    gameId++;
    cancelWork();
    stopClaude();
    chat.clear({ silent: true });
    resetTransient();
    if (!bots.length || bots.some((b) => b.id === requested)) botId = requested;
    playerColor = color === 'random' ? (random() < 0.5 ? 'w' : 'b') : color === 'b' ? 'b' : 'w';
    orientation = playerColor;
    chess = new Chess();
    moves = [];
    advice = [];
    adviceMeta = new Map();
    result = null;
    summary = null;
    summaryLang = null;
    finalized = false;
    profileSaved = false;
    hasGame = true;
    startedAt = now();
    status = 'playing';
    coach.reset({ playerColor, botId });
    coach.setFrequency(settings.frequency);
    save();
    emit();
    botTurn();
  }

  function move({ from, to, promotion } = {}) {
    if (status !== 'playing' || viewPly !== null || botThinking || chess.turn() !== playerColor) return false;
    const played = tryMove(chess, { from, to, promotion: promotion?.toLowerCase() });
    if (!played) return false;
    addRecord(played);
    assist.reset();
    notice = null;
    reviewsBlocked = false; // give a failed review another chance
    const ending = boardResult();
    if (ending) {
      endGame(ending);
      emit();
    } else {
      save();
      botTurn(); // queued in the engine before the review, so the reply stays quick
    }
    pump();
    return true;
  }

  function undo() {
    if (status === 'setup') return false;
    if (status === 'over' && result?.reason === 'resignation') {
      notice = 'resigned';
      emit();
      return false;
    }
    let index = moves.length - 1;
    while (index >= 0 && !isPlayerRecord(moves[index])) index--;
    if (index < 0) return false;

    finalize(); // the first ending counts, whatever happens after the take-back
    cancelWork();
    const removedFrom = index + 1;
    while (moves.length > index) {
      moves.pop();
      chess.undo();
    }
    coach.removeFromPly(removedFrom);
    const kept = advice.filter((a) => a.ply < removedFrom);
    if (claudeLoadingId !== null && !kept.some((a) => a.id === claudeLoadingId)) stopClaude();
    for (const a of advice) {
      if (kept.includes(a)) continue;
      delete claudeAnswers[a.id];
      adviceMeta.delete(a.id);
    }
    advice = kept;
    status = 'playing';
    result = null;
    summary = null;
    finalized = false;
    viewPly = null;
    notice = profileSaved ? 'counted' : null;
    save();
    emit();
    ensureEval();
    pump();
    return true;
  }

  /** First call: the strategy for the position. Second call: the move. */
  function requestAdvice() {
    if (status !== 'playing' || botThinking || chess.turn() !== playerColor) return Promise.resolve(false);
    const jumped = viewPly !== null;
    viewPly = null;
    if (assist.state.loading || assist.state.stage >= 2) {
      if (jumped) emit();
      return Promise.resolve(false);
    }
    const game = gameId;
    const length = moves.length;
    notice = null;
    return assist.request({
      fen: chess.fen(),
      stillValid: () => !destroyed && game === gameId && moves.length === length && status === 'playing',
    });
  }

  function resign() {
    if (status !== 'playing') return;
    cancelWork();
    viewPly = null;
    notice = null;
    endGame(makeResult(other(playerColor), 'resignation'));
    emit();
    ensureEval();
    pump();
  }

  function flip() {
    orientation = other(orientation);
    save();
    emit();
  }

  function goTo(ply) {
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

  function openSetup() {
    if (status === 'setup') return;
    finalize();
    cancelWork();
    stopClaude();
    chat.stop({ silent: true });
    viewPly = null;
    notice = null;
    status = 'setup';
    emit();
  }

  function setSettings(patch) {
    const previous = settings;
    settings = sanitizeSettings(patch, settings);
    if (settings.frequency !== previous.frequency) coach.setFrequency(settings.frequency);
    storage.saveSettings(settings);
    if (settings.lang !== previous.lang) changeLanguage();
    emit();
  }

  function dismissAdvice(id) {
    if (!advice.some((a) => a.id === id)) return;
    if (claudeLoadingId === id) stopClaude();
    delete claudeAnswers[id];
    adviceMeta.delete(id);
    advice = advice.filter((a) => a.id !== id);
    save();
    emit();
  }

  async function loadEngine() {
    const token = ++retrySeq;
    try {
      await engine.load('lite');
    } catch (error) {
      if (destroyed || token !== retrySeq) return false;
      if (isAbort(error)) return false;
      engineFailed(error);
      emit();
      return false;
    }
    if (destroyed || token !== retrySeq) return false;
    // Normally onStatus reported it already; an error that happened meanwhile is kept.
    if (engineState.variant === 'lite' && engineState.status === 'loading') {
      engineState = { variant: 'lite', status: 'ready', progress: 1, message: '' };
      emit();
    }
    return true;
  }

  async function retryEngine() {
    cancelWork(); // also frees a request that is stuck
    reviewsBlocked = true; // wait for the engine before reviewing again
    engineState = { variant: 'lite', status: 'loading', progress: 0, message: 'Restarting the chess engine...' };
    emit();
    if (!(await loadEngine())) return;
    reviewsBlocked = false;
    emit();
    botTurn();
    ensureEval();
    pump();
  }

  function resetProfile() {
    profile = emptyProfile();
    storage.saveProfile(profile);
    emit();
  }

  /** Call when something else changed the saved history (an analysed game). */
  function refreshProfile() {
    profile = storage.loadProfile();
    emit();
  }

  /** The current game as PGN text, also once it is over; '' before the first move. */
  function exportPgn() {
    if (!hasGame || !moves.length) return '';
    const data = {
      id: appGameId(),
      headers: pgnHeaders(),
      moves: moves.map((r) => r.uci),
      san: moves.map((r) => r.san),
      clocks: moves.map(() => null),
    };
    if (toPgn) {
      try {
        return toPgn(data);
      } catch (error) {
        console.error(error);
      }
    }
    return plainPgn(data);
  }

  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  function destroy() {
    destroyed = true;
    subscribers.clear();
    claudeAbort?.abort();
    chat.destroy();
  }

  // =========================================================================
  // Startup
  // =========================================================================
  function restore(saved) {
    const board = new Chess();
    const previous = { chess, playerColor, botId };
    chess = board;
    playerColor = saved.playerColor;
    botId = saved.botId;
    for (const entry of saved.moves) {
      const played = tryMove(chess, parseUci(entry.uci));
      if (!played) {
        // Corrupted save: start fresh.
        ({ chess, playerColor, botId } = previous);
        moves = [];
        return;
      }
      const record = addRecord(played);
      record.review = entry.review ? { ...entry.review } : null;
      record.reviewLang = entry.review ? entry.lang : null;
      record.eval ??= entry.eval;
    }
    if (bots.length && !bots.some((b) => b.id === botId)) botId = bots[0].id;
    orientation = saved.orientation;
    advice = [];
    for (const { lang, ...item } of saved.advice) {
      if (item.ply > moves.length) continue;
      advice.push(item);
      adviceMeta.set(item.id, { coachId: null, lang });
    }
    profileSaved = saved.profileSaved;
    startedAt = saved.startedAt ?? now();
    hasGame = true;
    gameId++;

    const resigned = saved.status === 'over' && saved.result?.reason === 'resignation';
    const ending = boardResult() ?? (resigned ? makeResult(saved.result.winner, 'resignation') : null);
    status = ending ? 'over' : 'playing';
    result = ending;
    summary = ending && saved.summary ? saved.summary : null;
    summaryLang = saved.summaryLang;
    finalized = Boolean(summary) && profileSaved;
    coach.reset({ playerColor, botId });
  }

  const saved = storage.loadGame();
  if (saved) restore(saved);
  coach.setFrequency(settings.frequency);
  syncLanguage(); // main.js already gave the coach this language; this confirms it

  claude?.ready?.then(() => emit()).catch(() => {});

  // Deferred so that the caller can finish wiring (status forwarding, UI) first.
  queueMicrotask(() => {
    if (destroyed) return;
    loadEngine();
    botTurn();
    ensureEval();
    maybeFinalize();
    pump();
    emit();
  });

  return {
    getState,
    subscribe,
    newGame,
    move,
    undo,
    requestAdvice,
    requestHint: requestAdvice,
    askCoach: (text, board) => chat.ask(text, board),
    stopCoach: () => chat.stop(),
    clearChat: () => chat.clear(),
    resign,
    flip,
    goTo,
    openSetup,
    setSettings,
    dismissAdvice,
    askClaude,
    retryEngine,
    resetProfile,
    refreshProfile,
    exportPgn,
    onEngineStatus,
    destroy,
  };
}
