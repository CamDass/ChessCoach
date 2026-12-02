// Chess coach: judges the player's moves with engine analyses, explains them with concrete,
// position-checked motifs (chess.js), and decides when advice is worth giving.
// Contract: see SPEC.md (js/coach.js section).

import { Chess } from '../vendor/chess.js';
import { normalizeLang } from './lang.js';
import { findOpening, isBookHistory } from './openings.js';
import {
  A, render, variants, themeVariants, classLabel, weaknessLabel, THEME_IDS, promptText, formatLine,
} from './coach-text.js';
import { installV2 } from './coach-v2.js';
import { installV3, gamePatterns } from './coach-v3.js';

/* ------------------------------------------------------------------ constants */

export const CLASSIFICATIONS = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced',
  'inaccuracy', 'mistake', 'miss', 'blunder'];

/** English labels (kept for compatibility; reviews carry the label in the coach's language). */
export const LABELS = Object.fromEntries(CLASSIFICATIONS.map((c) => [c, classLabel(c, 'en')]));
export { classLabel };

const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
export const BOT_IDS = ['pip', 'mia', 'leo', 'nora', 'viktor', 'sofia', 'max'];

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ORDER = { p: 1, n: 3, b: 3.2, r: 5, q: 9, k: 100 }; // capture order for exchanges (king last)
const LINE_DIRS = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };
LINE_DIRS.q = [...LINE_DIRS.b, ...LINE_DIRS.r];

/* ------------------------------------------------------------------ evaluation maths */

/** Win probability (0..100) for a centipawn score from the mover's view (lichess formula). */
export function winPercent(cp) {
  const c = Math.max(-1000, Math.min(1000, cp || 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Score {cp, mate} (mover's view, mate 0 = mover has just mated) to win probability. */
export function scoreWin(s) {
  if (!s) return 50;
  if (s.mate != null) return s.mate < 0 ? 0 : 100; // mate 0 (mover's view) = the mover just mated
  return winPercent(s.cp);
}

function scoreCp(s) {
  if (!s) return 0;
  if (s.mate != null) return s.mate < 0 ? -1000 : 1000;
  return Math.max(-1000, Math.min(1000, s.cp || 0));
}

function lineScore(line) {
  if (!line) return { cp: 0, mate: null };
  if (line.mate != null) return { cp: null, mate: line.mate };
  return { cp: line.cp ?? 0, mate: null };
}

function negate(s) {
  if (s.mate != null) return { cp: null, mate: s.mate === 0 ? 0 : -s.mate };
  return { cp: -s.cp, mate: null };
}

/** A best-line score from the position before the move, expressed after that move (mover's view). */
function afterFromLine(s) {
  if (s.mate != null && s.mate > 0) return { cp: null, mate: s.mate - 1 };
  return s;
}

/** Per-move accuracy from win% before (best play) and after the move (lichess formula). */
export function moveAccuracy(winBefore, winAfter) {
  const diff = Math.max(0, winBefore - winAfter);
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, raw));
}

/** Game accuracy: mean of arithmetic and harmonic means (harmonic punishes blunders). */
export function gameAccuracy(accs) {
  const a = accs.filter((x) => typeof x === 'number' && !Number.isNaN(x));
  if (!a.length) return null;
  const mean = a.reduce((s, x) => s + x, 0) / a.length;
  const harm = a.length / a.reduce((s, x) => s + 1 / Math.max(x, 1), 0);
  return round1((mean + harm) / 2);
}

function round1(x) { return Math.round(x * 10) / 10; }

/** Classification from the loss of win probability (chess.com-like thresholds). */
export function classifyLoss(winLoss) {
  if (winLoss < 2) return 'excellent';
  if (winLoss < 5) return 'good';
  if (winLoss < 10) return 'inaccuracy';
  if (winLoss < 20) return 'mistake';
  return 'blunder';
}

/* ------------------------------------------------------------------ board helpers */

const opp = (c) => (c === 'w' ? 'b' : 'w');
const coords = (sq) => [sq.charCodeAt(0) - 97, Number(sq[1]) - 1];
const sqName = (f, r) => String.fromCharCode(97 + f) + (r + 1);
const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const fenKey = (fen) => String(fen).split(' ').slice(0, 4).join(' ');

function parseUci(uci) {
  const o = { from: uci.slice(0, 2), to: uci.slice(2, 4) };
  if (uci.length > 4) o.promotion = uci[4].toLowerCase();
  return o;
}
function playUci(chess, uci) {
  if (typeof uci !== 'string' || uci.length < 4) return null;
  try { return chess.move(parseUci(uci)); } catch { return null; }
}
const toUci = (m) => m.from + m.to + (m.promotion || '');

function loadChess(fen) {
  try { return new Chess(fen); } catch {
    const c = new Chess();
    c.load(fen, { skipValidation: true });
    return c;
  }
}

/** Copy of the position with `color` to move (en passant cleared). Null if that would be illegal. */
export function withTurn(fen, color) {
  const parts = String(fen).split(' ');
  if (parts[1] === color) return loadChess(fen);
  parts[1] = color;
  parts[3] = '-';
  const c = new Chess();
  try { c.load(parts.join(' '), { skipValidation: true }); } catch { return null; }
  const k = kingSquare(c, opp(color));
  if (k && c.isAttacked(k, color)) return null;
  return c;
}

function allPieces(chess, color) {
  const out = [];
  for (const row of chess.board()) for (const p of row) if (p && (!color || p.color === color)) out.push(p);
  return out;
}
function kingSquare(chess, color) {
  const s = chess.findPiece({ type: 'k', color });
  return s && s.length ? s[0] : null;
}
function material(chess, color) {
  return allPieces(chess, color).reduce((s, p) => s + VAL[p.type], 0);
}
function nonPawnMaterial(chess) {
  return allPieces(chess).reduce((s, p) => s + (p.type === 'p' || p.type === 'k' ? 0 : VAL[p.type]), 0);
}
function hasQueen(chess, color) { return allPieces(chess, color).some((p) => p.type === 'q'); }

/** 'opening' | 'middlegame' | 'endgame' */
export function phaseOf(chess, ply) {
  const npm = nonPawnMaterial(chess);
  const queens = allPieces(chess).some((p) => p.type === 'q');
  if ((!queens && npm <= 26) || npm <= 18) return 'endgame';
  if (ply <= 20 && npm >= 46) return 'opening';
  return 'middlegame';
}

/**
 * Static exchange on `sq`: best material gain (pawn units, >= 0) for the side to move by starting
 * captures on that square, least valuable attacker first, each side free to stop. Uses legal moves,
 * so pins and x-rays are respected.
 */
export function seeOnSquare(chess, sq, depth = 0) {
  const target = chess.get(sq);
  if (!target || target.color === chess.turn() || depth > 12) return 0;
  const caps = chess.moves({ verbose: true }).filter((m) => m.to === sq);
  if (!caps.length) return 0;
  caps.sort((a, b) => ORDER[a.piece] - ORDER[b.piece]);
  const m = caps[0];
  chess.move({ from: m.from, to: m.to, promotion: m.promotion });
  const promo = m.promotion ? VAL[m.promotion] - 1 : 0;
  const gain = VAL[target.type] + promo - seeOnSquare(chess, sq, depth + 1);
  chess.undo();
  return Math.max(0, gain);
}

/** Material the opponent of `color` could win by capturing on `sq` if it were their move. */
export function threatOn(fen, color, sq) {
  const c = withTurn(fen, opp(color));
  return c ? seeOnSquare(c, sq) : 0;
}

/** Pieces of `color` that the opponent could win right now (if it were their move). */
export function hangingPieces(fen, color, minGain = 1) {
  const c = withTurn(fen, opp(color));
  if (!c) return [];
  const out = [];
  for (const p of allPieces(c, color)) {
    if (p.type === 'k') continue;
    const gain = seeOnSquare(c, p.square);
    if (gain >= minGain) {
      out.push({ square: p.square, type: p.type, gain,
        attackers: c.attackers(p.square, opp(color)).length, defenders: c.attackers(p.square, color).length });
    }
  }
  return out.sort((a, b) => b.gain - a.gain);
}

/**
 * Fork by the piece on `sq` (position: the victim to move). Returns { square, piece, targets } when
 * it attacks two or more worthwhile targets and cannot simply be won itself.
 */
export function detectFork(chess, sq) {
  const P = chess.get(sq);
  if (!P) return null;
  const victim = opp(P.color);
  if (chess.turn() !== victim) return null;
  if (seeOnSquare(chess, sq) > 0) return null;
  const targets = [];
  for (const x of allPieces(chess, victim)) {
    if (!chess.attackers(x.square, P.color).includes(sq)) continue;
    const undefended = chess.attackers(x.square, victim).length === 0;
    if (x.type === 'k' || VAL[x.type] > VAL[P.type] || (VAL[x.type] >= 3 && undefended)) {
      targets.push({ square: x.square, type: x.type });
    }
  }
  if (targets.length < 2) return null;
  targets.sort((a, b) => ORDER[b.type] - ORDER[a.type]);
  return { square: sq, piece: P.type, targets };
}

/** Pin or skewer created by the line piece on `sq` (position: the victim to move). */
export function detectLineTactic(chess, sq) {
  const P = chess.get(sq);
  if (!P || !LINE_DIRS[P.type]) return null;
  const victim = opp(P.color);
  if (chess.turn() === victim && seeOnSquare(chess, sq) > 0) return null;
  const [sf, sr] = coords(sq);
  for (const [df, dr] of LINE_DIRS[P.type]) {
    let first = null, second = null;
    let f = sf + df, r = sr + dr;
    while (onBoard(f, r)) {
      const x = chess.get(sqName(f, r));
      if (x) {
        if (!first) {
          if (x.color !== victim) break;
          first = { ...x, square: sqName(f, r) };
        } else {
          if (x.color === victim) second = { ...x, square: sqName(f, r) };
          break;
        }
      }
      f += df; r += dr;
    }
    if (!first || !second) continue;
    if (first.type !== 'k' && first.type !== 'p' && (second.type === 'k' || VAL[second.type] > VAL[first.type])) {
      return { type: 'pin', absolute: second.type === 'k', piece: P.type, square: sq, front: first, back: second };
    }
    const frontMustMove = first.type === 'k' || VAL[first.type] > VAL[P.type]
      || chess.attackers(first.square, victim).length === 0;
    const backUndefended = chess.attackers(second.square, victim).length === 0;
    if (second.type !== 'k' && (first.type === 'k' || VAL[first.type] > VAL[second.type]) && frontMustMove
      && VAL[second.type] >= 3 && (backUndefended || VAL[second.type] > VAL[P.type])) {
      return { type: 'skewer', piece: P.type, square: sq, front: first, back: second };
    }
  }
  return null;
}

/** Discovered attack created by move `mv` (a line piece unmasked onto a worthwhile target). */
export function detectDiscovered(before, mv, after) {
  const c = mv.color;
  const enemy = opp(c);
  const [ff, fr] = coords(mv.from);
  for (const p of allPieces(after, c)) {
    if (p.square === mv.to || !LINE_DIRS[p.type]) continue;
    const [sf, sr] = coords(p.square);
    const dxf = ff - sf, dxr = fr - sr;
    if (!(dxf === 0 || dxr === 0 || Math.abs(dxf) === Math.abs(dxr))) continue;
    const df = Math.sign(dxf), dr = Math.sign(dxr);
    const diag = df !== 0 && dr !== 0;
    if ((diag && p.type === 'r') || (!diag && p.type === 'b')) continue;
    let f = sf + df, r = sr + dr, clear = true;
    while (f !== ff || r !== fr) {
      if (before.get(sqName(f, r))) { clear = false; break; }
      f += df; r += dr;
    }
    if (!clear) continue;
    f = sf + df; r = sr + dr;
    let hit = null;
    while (onBoard(f, r)) {
      const x = after.get(sqName(f, r));
      if (x) { hit = { ...x, square: sqName(f, r) }; break; }
      f += df; r += dr;
    }
    if (!hit || hit.color !== enemy) continue;
    const undefended = after.attackers(hit.square, enemy).length === 0;
    if (hit.type === 'k' || VAL[hit.type] > VAL[p.type] || (VAL[hit.type] >= 3 && undefended)) {
      return { slider: { type: p.type, square: p.square }, target: { type: hit.type, square: hit.square }, check: hit.type === 'k' };
    }
  }
  return null;
}

/** True if the side to move is checkmated by a rook/queen along its own back rank. */
export function isBackRankMate(chess) {
  if (!chess.isCheckmate()) return false;
  const color = chess.turn();
  const k = kingSquare(chess, color);
  if (!k) return false;
  const back = color === 'w' ? '1' : '8';
  if (k[1] !== back) return false;
  return chess.attackers(k, opp(color)).some((s) => {
    const p = chess.get(s);
    return p && (p.type === 'r' || p.type === 'q') && s[1] === back;
  });
}

function passedPawns(chess, color) {
  const enemy = opp(color);
  const dir = color === 'w' ? 1 : -1;
  const enemyPawns = allPieces(chess, enemy).filter((p) => p.type === 'p').map((p) => coords(p.square));
  return allPieces(chess, color).filter((p) => p.type === 'p').filter((p) => {
    const [f, r] = coords(p.square);
    return !enemyPawns.some(([ef, er]) => Math.abs(ef - f) <= 1 && (er - r) * dir > 0);
  }).map((p) => {
    const r = Number(p.square[1]);
    return { square: p.square, rank: color === 'w' ? r : 9 - r };
  });
}

function pawnIssues(chess, color) {
  const files = new Array(8).fill(0);
  for (const p of allPieces(chess, color)) if (p.type === 'p') files[coords(p.square)[0]]++;
  const doubled = [], isolated = [];
  files.forEach((n, f) => {
    if (n >= 2) doubled.push(String.fromCharCode(97 + f));
    if (n >= 1 && !(files[f - 1] > 0) && !(files[f + 1] > 0)) isolated.push(String.fromCharCode(97 + f));
  });
  return { doubled, isolated };
}

/** Knights/bishops still on their home squares that never moved (movedFrom: squares moves started from). */
function undevelopedMinors(chess, color, movedFrom = null) {
  const home = color === 'w' ? { b1: 'n', g1: 'n', c1: 'b', f1: 'b' } : { b8: 'n', g8: 'n', c8: 'b', f8: 'b' };
  return Object.entries(home).filter(([sq, t]) => {
    const p = chess.get(sq);
    return p && p.type === t && p.color === color && !(movedFrom && movedFrom.has(sq));
  }).map(([sq, t]) => ({ square: sq, type: t }));
}

function isCastled(chess, color) {
  const k = kingSquare(chess, color);
  if (!k) return false;
  const back = color === 'w' ? '1' : '8';
  return k[1] === back && 'abcgh'.includes(k[0]);
}

/** SAN list for a UCI line from fen (stops at the first illegal move). */
export function pvToSan(fen, pv, max = 8) {
  const c = loadChess(fen);
  const sans = [], moves = [];
  for (const u of (pv || []).slice(0, max)) {
    const m = playUci(c, u);
    if (!m) break;
    sans.push(m.san);
    moves.push(m);
  }
  return { sans, moves, chess: c };
}

export { formatLine, weaknessLabel };

const lineOf = (fen, sans, n) => ({ fen, sans: (sans || []).slice(0, n) });
const mvRef = (moveNumber, color, san) => ({ n: moveNumber, c: color, san });
const replyRef = (moveNumber, moverColor, san) => mvRef(moveNumber + (moverColor === 'b' ? 1 : 0), opp(moverColor), san);
const pieceList = (targets) => targets.map((t) => ({ type: t.type, square: t.square }));

/* ------------------------------------------------------------------ the Coach */

export class Coach {
  constructor({ analyse, frequency = 'auto', movetime, lang = 'en' } = {}) {
    if (typeof analyse !== 'function') throw new TypeError('Coach needs an analyse(fen, opts) function');
    this._analyseFn = analyse;
    this._movetime = movetime;
    this._cache = new Map();
    this._gen = 0;
    this._variant = {};
    this.lang = normalizeLang(lang);
    this.setFrequency(frequency);
    this.reset({});
  }

  reset({ playerColor = 'w', botId = null } = {}) {
    this._gen++;
    this.playerColor = playerColor === 'b' ? 'b' : 'w';
    this.botId = botId ?? null;
    this.reviews = new Map();   // ply -> MoveReview (rendered in this.lang)
    this._details = new Map();  // ply -> facts and atoms needed to re-render
    this.advice = [];           // rendered Advice
    this._specs = new Map();    // advice id -> atom spec
    this._fresh = [];
    this._removals = [];
    this._removalSeq = 0;
    this._history = [];
    this._openingDone = false;
    this._sinceAdvice = 0;
    this._recentKeys = [];
    this._adviceSeq = 0;
  }

  setFrequency(v) {
    const n = Number(v);
    this.frequency = v === 'auto' || ![3, 5, 10].includes(n) ? 'auto' : n;
  }

  /**
   * Switch language. Re-renders every review and advice the coach holds (same plies, ids,
   * classifications and numbers) from stored atoms: no engine search.
   */
  setLanguage(lang) {
    this.lang = normalizeLang(lang, this.lang);
    for (const [ply, r] of [...this.reviews]) {
      const d = this._details.get(ply);
      this.reviews.set(ply, { ...r, label: classLabel(r.classification, this.lang), comment: d ? render(d.commentAtoms, this.lang) : r.comment });
    }
    this.advice = this.advice.map((a) => {
      const spec = this._specs.get(a.id);
      return spec ? this._renderAdvice(a.id, spec) : a;
    });
    const snapshot = {
      reviews: [...this.reviews.values()].sort((a, b) => a.ply - b.ply),
      advice: this.advice.slice(),
    };
    return Promise.resolve(snapshot);
  }

  get _interval() { return this.frequency === 'auto' ? 5 : this.frequency; }

  /* ---------- engine access with a FEN cache */

  _analyse(fen, multipv = 1) {
    const key = fenKey(fen);
    const hit = this._cache.get(key);
    if (hit && hit.multipv >= multipv) {
      this._cache.delete(key); // refresh LRU order
      this._cache.set(key, hit);
      return hit.promise;
    }
    const opts = { multipv };
    if (this._movetime) opts.movetime = this._movetime;
    const entry = { multipv, promise: null };
    entry.promise = Promise.resolve().then(() => this._analyseFn(fen, opts));
    entry.promise.catch(() => { if (this._cache.get(key) === entry) this._cache.delete(key); });
    this._cache.set(key, entry);
    while (this._cache.size > 400) this._cache.delete(this._cache.keys().next().value);
    return entry.promise;
  }

  /** Rotating variant index for a key with n wordings. */
  _vi(key, n) {
    const i = this._variant[key] || 0;
    this._variant[key] = (i + 1) % Math.max(1, n);
    return i % Math.max(1, n);
  }
  _var(t, p = {}, extra) { return A(t, p, this._vi(t + (extra || ''), variants(t, p.cls))); }
  _th(id, f) { return A('th', { id, f }, this._vi(`th:${id}:${f}`, themeVariants(id, f))); }

  /* ---------- move review */

  async reviewMove({ fenBefore, uci, historyUci = [] } = {}) {
    const gen = this._gen;
    const startSeq = this._removalSeq;
    const { review, detail } = await this._assess({ fenBefore, uci, historyUci, prevOf: (p) => this.reviews.get(p) });
    const ply = review.ply;
    // --- stale guard: reset() or an undo that covers this ply while we were thinking
    const stale = gen !== this._gen || this._removals.some((r) => r.seq > startSeq && r.ply <= ply);
    if (stale) return review;
    if (review.label !== classLabel(review.classification, this.lang)) {
      // the language changed while we were thinking
      review.label = classLabel(review.classification, this.lang);
      review.comment = render(detail.commentAtoms, this.lang);
    }
    this.reviews.set(ply, review);
    this._details.set(ply, detail);
    if (detail.history.length >= this._history.length) this._history = detail.history;
    this._fresh.push(ply);
    this._sinceAdvice++;
    return review;
  }

  /** Stateless core of a move review: engine lines, classification, facts and rendered comment. */
  async _assess({ fenBefore, uci, historyUci = [], prevOf = () => null }) {
    const before = loadChess(fenBefore);
    const color = before.turn();
    const fenParts = String(fenBefore).split(' ');
    const moveNumber = Number(fenParts[5]) || 1;
    const history = Array.isArray(historyUci) ? historyUci.slice() : [];
    const ply = history.length || (moveNumber - 1) * 2 + (color === 'w' ? 1 : 2);

    // Rebuild the game for history-aware facts (repetition, opening principles).
    let game = null;
    if (history.length && history[history.length - 1] === uci) {
      game = new Chess();
      for (const u of history.slice(0, -1)) if (!playUci(game, u)) { game = null; break; }
      if (game && fenKey(game.fen()) !== fenKey(fenBefore)) game = null;
    }
    const pastMoves = game ? game.history({ verbose: true }) : [];

    const legal = before.moves({ verbose: true });
    const after = loadChess(fenBefore);
    const mv = playUci(after, uci);
    if (!mv) throw new Error(`Illegal move ${uci} in ${fenBefore}`);
    if (game) playUci(game, uci);
    const fenAfter = after.fen();
    const san = mv.san;
    const mated = after.isCheckmate();
    const drawn = !mated && (after.isStalemate() || after.isInsufficientMaterial() || (game ? game.isDraw() : after.isDraw()));
    const forced = legal.length === 1;
    const phase = phaseOf(before, ply);

    // --- engine work (cached by FEN, multipv 2 only on the position before the move)
    let A0 = null;
    if (!forced) A0 = await this._analyse(fenBefore, 2);
    const lines = (A0 && A0.lines) || [];
    const bestUci = (lines[0] && lines[0].move) || (A0 && A0.bestMove) || (forced ? uci : null);
    const bestScore = lines[0] ? lineScore(lines[0]) : null;

    let afterScore = null;
    let afterPv = [];
    if (mated) afterScore = { cp: null, mate: 0 };
    else if (drawn) afterScore = { cp: 0, mate: null };
    else {
      const same = lines.find((l) => l.move === uci && Array.isArray(l.pv) && l.pv.length >= 2);
      if (same) {
        afterScore = afterFromLine(lineScore(same));
        afterPv = same.pv.slice(1);
      } else {
        const B = await this._analyse(fenAfter, 1);
        const l0 = B && B.lines && B.lines[0];
        afterScore = l0 ? negate(lineScore(l0)) : { cp: 0, mate: null };
        afterPv = (l0 && l0.pv && l0.pv.length ? l0.pv : (B && B.bestMove ? [B.bestMove] : [])).slice();
      }
    }

    const winAfter = scoreWin(afterScore);
    let winBest = bestScore ? scoreWin(bestScore) : winAfter;
    if (forced || uci === bestUci) winBest = Math.max(winBest, winAfter);
    const bestAfter = bestScore ? afterFromLine(bestScore) : afterScore;
    const winLoss = Math.max(0, winBest - winAfter);
    const cpLoss = uci === bestUci || forced ? 0 : Math.max(0, Math.round(scoreCp(bestAfter) - scoreCp(afterScore)));

    // --- base classification
    let classification;
    if (forced) classification = 'forced';
    else if (uci === bestUci || (cpLoss === 0 && winLoss < 0.5)) classification = 'best';
    else classification = classifyLoss(winLoss);

    // --- best move info
    let bestMv = null;
    let bestAfterChess = null;
    if (bestUci) {
      bestAfterChess = loadChess(fenBefore);
      bestMv = playUci(bestAfterChess, bestUci);
      if (!bestMv) bestAfterChess = null;
    }
    const bestPv = lines[0] && Array.isArray(lines[0].pv) && lines[0].pv.length ? lines[0].pv : (bestUci ? [bestUci] : []);
    const bestLine = pvToSan(fenBefore, bestPv, 8).sans;
    const afterLine = pvToSan(fenAfter, afterPv, 8);
    const replyMv = afterLine.moves[0] || null;

    const ctx = {
      fenBefore, fenAfter, before, after, mv, san, color, ply, moveNumber, phase, pastMoves,
      bestMv, bestAfterChess, bestScore, afterScore, winBest, winAfter, winLoss, bestLine,
      afterPv, afterSans: afterLine.sans, replyMv, mated, drawn, legalCount: legal.length,
      second: lines[1] || null, history,
    };

    // --- facts about mistakes (also used for 'miss')
    const missedMateAny = bestScore && bestScore.mate > 0 && !(afterScore.mate != null && afterScore.mate >= 0);
    const badFacts = BAD.has(classification) || missedMateAny ? explainBad(ctx) : [];
    const factThemes = new Set(badFacts.map((f) => f.theme));

    // --- missed chance ('miss'): failed to punish the opponent or missed mate / free material
    if (!forced && classification !== 'best') {
      const prev = prevOf(ply - 2);
      const missedMate = bestScore && bestScore.mate > 0 && bestScore.mate <= 3 && !(afterScore.mate != null && afterScore.mate >= 0);
      const opponentErred = prev && typeof prev.winAfter === 'number' && winBest - prev.winAfter >= 15;
      const missedMaterial = factThemes.has('missed-material') || factThemes.has('missed-fork');
      const collapsed = classification === 'blunder' && winAfter < 35;
      if (missedMate && winAfter >= 50) classification = 'miss';
      else if (!collapsed && winLoss >= 10 && (opponentErred || missedMaterial)
        && (!prev || typeof prev.winAfter !== 'number' || winAfter >= prev.winAfter - 10)) classification = 'miss';
      if (classification === 'miss' && !factThemes.has('missed-mate') && !factThemes.has('missed-material')
        && !factThemes.has('missed-fork')) {
        badFacts.push({ theme: 'missed-chance', weight: 50, best: true, a: A('missedChance', { best: bestMv ? bestMv.san : null }) });
        factThemes.add('missed-chance');
      }
    }

    // --- great / brilliant (conservative)
    let sacrifice = null;
    if (!forced && !mated && (classification === 'best' || (classification === 'excellent' && winLoss <= 1))) {
      sacrifice = sacrificeInfo(ctx);
      if (sacrifice && winAfter >= 50 && winLoss <= 2 && !before.inCheck()) classification = 'brilliant';
      else if (classification === 'best' && isGreat(ctx)) classification = 'great';
    }

    // --- book
    if (!forced && history.length && isBookHistory(history) && winLoss < 8
      && ['best', 'excellent', 'good', 'inaccuracy'].includes(classification)) classification = 'book';

    const goodFacts = BAD.has(classification) ? [] : explainGood(ctx, classification, sacrifice, history);
    const themes = BAD.has(classification) ? [...new Set(badFacts.map((f) => f.theme))] : goodFacts.map((f) => f.theme).filter(Boolean);
    const commentAtoms = this._commentAtoms(ctx, classification, badFacts, goodFacts);

    const sign = color === 'w' ? 1 : -1;
    const evalWhite = afterScore.mate != null
      ? { cp: null, mate: afterScore.mate === 0 ? 0 : afterScore.mate * sign }
      : { cp: Math.round(afterScore.cp * sign), mate: null };

    const accuracy = forced ? 100 : moveAccuracy(winBest, winAfter);
    const review = {
      ply, moveNumber, color, uci, san,
      classification, label: classLabel(classification, this.lang),
      cpLoss, winBefore: round1(winBest), winAfter: round1(winAfter), accuracy: round1(accuracy),
      evalWhite,
      best: bestMv ? { uci: toUci(bestMv), san: bestMv.san } : (forced ? { uci, san } : null),
      bestLine: bestLine.length ? bestLine : (forced ? [san] : []),
      reply: replyMv ? { uci: toUci(replyMv), san: replyMv.san } : null,
      comment: render(commentAtoms, this.lang), themes, phase,
    };

    const detail = { fenBefore, fenAfter, badFacts, goodFacts, commentAtoms, afterSans: afterLine.sans,
      bestLine, sacrifice, pastMoves, history };
    return { review, detail };
  }

  _commentAtoms(ctx, cls, badFacts, goodFacts) {
    const { bestMv, afterSans, fenAfter } = ctx;
    if (BAD.has(cls)) {
      const top = topFacts(badFacts, 2);
      const parts = top.map((f) => f.a);
      if (!top.length) {
        parts.push(bestMv ? A('enginePrefers', { best: bestMv.san }) : A('engineBetter'));
        if (afterSans.length) parts.push(A('strongestAnswer', { line: lineOf(fenAfter, afterSans, 4) }));
      } else if (bestMv && !top.some((f) => f.best)) {
        parts.push(this._var('better', { best: bestMv.san }));
      }
      return parts;
    }
    const parts = [goodFacts.length ? goodFacts[0].a : A('labelOnly', { cls })];
    if (cls === 'good' && bestMv && !(goodFacts[0] && goodFacts[0].best)) parts.push(A('slightlyStronger', { best: bestMv.san }));
    return parts;
  }

  /* ---------- advice */

  nextAdvice() {
    if (!this._fresh.length) return null;
    const plies = this._fresh.splice(0);
    const ply = Math.max(...plies.filter((p) => this.reviews.has(p)), -Infinity);
    if (!Number.isFinite(ply)) return null;
    const r = this.reviews.get(ply);
    const spec = this._immediate(r) || this._opening(r)
      || (this._sinceAdvice >= this._interval ? this._periodic(r) : null);
    return spec ? this._emit(spec) : null;
  }

  _renderAdvice(id, s) {
    const L = this.lang;
    return {
      id, ply: s.ply, kind: s.kind, severity: s.severity,
      title: render(s.title, L), summary: render(s.summary, L),
      points: (s.points || []).map((p) => render(p, L)).filter(Boolean).slice(0, 4),
      drill: s.drill ? render(s.drill, L) : '',
      fen: s.fen ?? null, arrow: s.arrow ?? null,
    };
  }

  _emit(spec) {
    const id = `a${this._gen}-${spec.ply}-${++this._adviceSeq}`;
    this._specs.set(id, spec);
    const out = this._renderAdvice(id, spec);
    this.advice.push(out);
    this._recentKeys.push(spec.key);
    if (this._recentKeys.length > 3) this._recentKeys.shift();
    this._sinceAdvice = 0;
    return out;
  }

  _recentlySaid(key) { return this._recentKeys.includes(key); }
  _lastKey() { return this._recentKeys[this._recentKeys.length - 1]; }

  _immediate(r) {
    const d = this._details.get(r.ply);
    if (!d) return null;
    const cls = r.classification;
    const themes = r.themes;
    const critical = cls === 'blunder' || themes.includes('allowed-mate') || themes.includes('missed-mate');
    const concrete = themes.some((t) => ['hung-piece', 'ignored-threat', 'bad-trade', 'fork', 'pin', 'skewer',
      'discovered-attack', 'missed-material', 'missed-fork'].includes(t));
    const mistakeNow = cls === 'mistake' && concrete && this.frequency !== 10 && this._sinceAdvice >= 2;
    if (critical || cls === 'miss' || mistakeNow) return this._mistakeAdvice(r, d);
    if (cls === 'brilliant' || cls === 'great') {
      const lastPraise = [...this.advice].reverse().find((a) => a.kind === 'praise');
      if (!lastPraise || r.ply - lastPraise.ply >= 12) return this._praiseMove(r);
    }
    return null;
  }

  _mistakeAdvice(r, d) {
    const top = topFacts(d.badFacts, 2);
    const main = top[0] && THEME_IDS.includes(top[0].theme) ? top[0].theme : null;
    const cls = r.classification;
    const move = mvRef(r.moveNumber, r.color, r.san);
    const kind = r.themes.includes('missed-mate') ? 'missed-mate' : cls;
    const severity = cls === 'blunder' || r.themes.includes('allowed-mate') ? 'critical' : 'warning';
    const title = main ? this._th(main, 'titles') : A('defTitle', { cls }, this._vi('defTitle:' + cls, variants('defTitle', cls)));
    const pts = [];
    if (d.afterSans.length && !r.themes.includes('allowed-mate')) pts.push(A('whatAllows', { line: lineOf(d.fenAfter, d.afterSans, 4) }));
    if (r.best && r.best.uci !== r.uci) pts.push(A('betterWas', { best: r.best.san, line: lineOf(d.fenBefore, d.bestLine, 4) }));
    pts.push(A('chances', { from: r.winBefore, to: r.winAfter }));
    const drill = main ? this._th(main, 'drills') : this._var('genericDrill');
    const best = r.best && r.best.uci !== r.uci ? parseUci(r.best.uci) : null;
    return {
      key: 'mistake:' + (main || cls), ply: r.ply, kind, severity,
      title: A('titleWithMove', { title, move }), summary: d.commentAtoms, points: pts, drill,
      fen: d.fenBefore, arrow: best ? { from: best.from, to: best.to } : null,
    };
  }

  _praiseMove(r) {
    const d = this._details.get(r.ply);
    const brilliant = r.classification === 'brilliant';
    const title = this._var(brilliant ? 'praiseBrilliant' : 'praiseGreat');
    const mv = parseUci(r.uci);
    return {
      key: 'praise:move', ply: r.ply, kind: 'praise', severity: 'good',
      title: A('titleWithMove', { title, move: mvRef(r.moveNumber, r.color, r.san) }),
      summary: d ? d.commentAtoms : A('labelOnly', { cls: r.classification }),
      points: d && d.bestLine.length > 1 ? [A('ideaContinues', { line: lineOf(d.fenBefore, d.bestLine, 5) })] : [],
      drill: A(brilliant ? 'drillBrilliant' : 'drillGreat'), fen: d ? d.fenAfter : null, arrow: { from: mv.from, to: mv.to },
    };
  }

  _opening(r) {
    if (this._openingDone) return null;
    if (r.moveNumber < 6) return null;
    if (r.moveNumber > 14) { this._openingDone = true; return null; }
    const d = this._details.get(r.ply);
    if (!d) return null;
    this._openingDone = true;
    const color = r.color;
    const pos = loadChess(d.fenAfter);
    const hist = this._history.slice(0, r.ply);
    const undeveloped = undevelopedMinors(pos, color, movedFromSet(d, r));
    const castled = isCastled(pos, color);
    const queenMoves = d.pastMoves.filter((m) => m.color === color && m.piece === 'q').length + (r.san[0] === 'Q' ? 1 : 0);
    const centerPawns = ['d', 'e'].filter((f) => {
      const p = pos.get(f + (color === 'w' ? '2' : '7'));
      return !(p && p.type === 'p' && p.color === color);
    }).length;
    const pts = [];
    let issues = 0;
    if (findOpening(hist)) pts.push(A('openingIdea', { o: { hist } }));
    pts.push(undeveloped.length === 0 ? A('allDeveloped') : A('stillHome', { pieces: undeveloped }));
    if (undeveloped.length >= 2) issues++;
    if (castled) pts.push(A('kingCastled'));
    else {
      const rights = pos.getCastlingRights(color);
      pts.push(A(rights.k || rights.q ? 'castleSoon' : 'castleLost'));
      issues++;
    }
    if (queenMoves >= 2) { pts.push(A('queenMoved', { n: queenMoves })); issues++; }
    if (centerPawns === 0) { pts.push(A('noCenterPawn')); issues++; }
    const acc = gameAccuracy([...this.reviews.values()].filter((x) => x.ply <= r.ply).map((x) => x.accuracy));
    const good = issues === 0;
    return {
      key: 'opening', ply: r.ply, kind: 'opening', severity: good ? 'good' : 'info',
      title: this._var(good ? 'openingGoodTitle' : 'openingTitle'),
      summary: A('openingSummary', { good, acc }),
      points: pts.slice(0, 4),
      drill: good ? A('openingGoodDrill')
        : (undeveloped.length >= 2 ? A('th', { id: 'development', f: 'drills' }) : (!castled ? A('th', { id: 'king-safety', f: 'drills' }) : A('th', { id: 'early-queen', f: 'drills' }))),
      fen: d.fenAfter, arrow: null,
    };
  }

  _periodic(r) {
    const recent = [...this.reviews.values()].filter((x) => x.color === r.color && x.ply <= r.ply)
      .sort((a, b) => a.ply - b.ply).slice(-10);
    // 1. recurring weakness pattern
    const counts = new Map();
    for (const x of recent) {
      if (!BAD.has(x.classification)) continue;
      for (const t of new Set(x.themes)) if (THEME_IDS.includes(t)) counts.set(t, (counts.get(t) || 0) + 1);
    }
    const ranked = [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
    for (const [theme, n] of ranked) {
      const key = 'pattern:' + theme;
      if (this._recentlySaid(key)) continue;
      const examples = recent.filter((x) => x.themes.includes(theme)).slice(-3).map((x) => {
        const dx = this._details.get(x.ply);
        return A('example', { move: mvRef(x.moveNumber, x.color, x.san), text: dx && dx.commentAtoms[0] ? dx.commentAtoms[0] : '' });
      });
      return {
        key, ply: r.ply, kind: 'pattern', severity: 'warning',
        title: this._var('patternTitle', { label: A('th', { id: theme, f: 'label' }) }),
        summary: A('patternSummary', { n, m: recent.length, lesson: A('th', { id: theme, f: 'lesson' }) }),
        points: examples, drill: this._th(theme, 'drills'), fen: null, arrow: null,
      };
    }
    // 2. something concrete about the current position
    const d = this._details.get(r.ply);
    if (d) {
      for (const cand of positionalCandidates(loadChess(d.fenAfter), r.color, r.moveNumber, r.ply, movedFromSet(d, r))) {
        if (this._recentlySaid(cand.key)) continue;
        return { ...cand, ply: r.ply, fen: d.fenAfter };
      }
    }
    // 3. praise a good stretch
    const window = recent.filter((x) => x.ply > this._lastAdvicePly());
    const stretch = window.length >= 3 ? window : recent.slice(-this._interval);
    const acc = gameAccuracy(stretch.map((x) => x.accuracy));
    const errors = stretch.filter((x) => BAD.has(x.classification)).length;
    const ownMoves = stretch.filter((x) => x.classification !== 'book' && x.classification !== 'forced').length;
    if (acc != null && acc >= 85 && errors === 0 && ownMoves >= 3 && this._lastKey() !== 'praise:stretch') {
      const strong = stretch.filter((x) => ['brilliant', 'great', 'best'].includes(x.classification)).length;
      return {
        key: 'praise:stretch', ply: r.ply, kind: 'praise', severity: 'good',
        title: this._var('stretchTitle'),
        summary: A('stretchSummary', { n: stretch.length, acc }),
        points: [strong ? A('stretchStrong', { n: strong }) : A('stretchHealthy')],
        drill: this._var('keepDrill'), fen: null, arrow: null,
      };
    }
    // 4. scheduled check-in (fixed frequency only): a short honest status
    if (this.frequency !== 'auto' && ownMoves >= 2) {
      const worst = stretch.filter((x) => x.winBefore - x.winAfter >= 5).sort((a, b) => (b.winBefore - b.winAfter) - (a.winBefore - a.winAfter))[0];
      const key = 'checkin:' + (worst ? worst.ply : 'none');
      if (this._recentlySaid(key)) return null;
      const wd = worst && this._details.get(worst.ply);
      return {
        key, ply: r.ply, kind: 'checkin', severity: 'info',
        title: this._var('checkinTitle'),
        summary: A('checkinSummary', { n: stretch.length, acc }),
        points: [worst ? A('biggestSlip', { move: mvRef(worst.moveNumber, worst.color, worst.san), cls: worst.classification,
          text: wd && wd.commentAtoms[0] ? A('first', { a: wd.commentAtoms[0] }) : '' }) : A('noSlips')],
        drill: this._var('checkinDrill'), fen: null, arrow: null,
      };
    }
    return null;
  }

  _lastAdvicePly() {
    return this.advice.length ? this.advice[this.advice.length - 1].ply : 0;
  }

  /* ---------- hint */

  async hint(fen) {
    const c = loadChess(fen);
    const color = c.turn();
    if (!c.moves().length) return null;
    const lang = this.lang;
    const A1 = await this._analyse(fen, 2);
    const line = A1 && A1.lines && A1.lines[0];
    const uci = (line && line.move) || (A1 && A1.bestMove);
    if (!uci) return null;
    const after = loadChess(fen);
    const m = playUci(after, uci);
    if (!m) return null;
    const score = lineScore(line);
    const ply = (Number(String(fen).split(' ')[5]) - 1) * 2 + (color === 'w' ? 1 : 2);
    const phase = phaseOf(c, ply);
    const gain = m.captured ? VAL[m.captured] + (m.promotion ? VAL[m.promotion] - 1 : 0) - seeOnSquare(after, m.to) : 0;
    const fork = !after.isCheckmate() ? detectFork(after, m.to) : null;
    const lt = !after.isCheckmate() ? detectLineTactic(after, m.to) : null;
    const threatened = hangingPieces(fen, color, 2);
    const rescues = threatened.length > 0 && !hangingPieces(after.fen(), color, 2)
      .some((h) => h.square === (threatened[0].square === m.from ? m.to : threatened[0].square) && h.gain >= threatened[0].gain);
    let idea;
    if (after.isCheckmate()) idea = A('hintMateNow');
    else if (score.mate != null && score.mate > 0) idea = A('hintMateIn', { n: score.mate });
    else if (m.captured && gain >= 2) idea = A('hintWin', { piece: m.captured, sq: m.to });
    else if (fork) idea = A('hintFork', { targets: pieceList(fork.targets) });
    else if (lt && lt.type === 'pin') idea = A('hintPin', { front: lt.front, back: lt.back });
    else if (lt && lt.type === 'skewer') idea = A('hintSkewer', { front: lt.front });
    else if (rescues) {
      const t = threatened[0];
      idea = A('hintDanger', { piece: t.type, sq: t.square, a: t.attackers, d: t.defenders });
    } else if (m.flags.includes('k') || m.flags.includes('q')) idea = A('hintCastle');
    else if (phase === 'opening' && (m.piece === 'n' || m.piece === 'b') && m.from[1] === (color === 'w' ? '1' : '8')) idea = A('hintDevelop');
    else if (m.san.includes('+')) idea = A('hintCheck');
    else if (phase === 'endgame' && m.piece === 'k') idea = A('hintKing');
    else if (m.piece === 'p' && passedPawns(c, color).some((p) => p.square === m.from)) idea = A('hintPasser', { sq: m.from });
    else if (threatened.length === 0 && m.captured) idea = A('hintCapture');
    else idea = this._var('hintQuiet');
    const pvSans = pvToSan(fen, line && line.pv && line.pv.length ? line.pv : [uci], 6).sans;
    const parts = [A('hintSuggest', { idea, san: m.san })];
    if (pvSans.length >= 2) parts.push(A('hintLine', { line: { fen, sans: pvSans } }));
    return { from: m.from, to: m.to, uci: toUci(m), san: m.san, text: render(parts, lang) };
  }

  /* ---------- undo */

  removeFromPly(ply) {
    const p = Number(ply);
    if (!Number.isFinite(p)) return;
    this._removals.push({ seq: ++this._removalSeq, ply: p });
    for (const k of [...this.reviews.keys()]) if (k >= p) { this.reviews.delete(k); this._details.delete(k); }
    for (const a of this.advice) if (a.ply >= p) this._specs.delete(a.id);
    this.advice = this.advice.filter((a) => a.ply < p);
    this._fresh = this._fresh.filter((x) => x < p);
    this._history = this._history.slice(0, Math.max(0, p - 1));
    if (!this.advice.some((a) => a.kind === 'opening')) this._openingDone = false;
    const last = this._lastAdvicePly();
    this._sinceAdvice = [...this.reviews.keys()].filter((k) => k > last).length;
    this._recentKeys = this.advice.slice(-3).map((a) => (this._specs.get(a.id) || {}).key || a.kind);
  }

  /* ---------- summary */

  summary({ result } = {}) {
    const L = this.lang;
    const R = (t, p) => render(A(t, p), L);
    const revs = [...this.reviews.values()].sort((a, b) => a.ply - b.ply);
    const counts = Object.fromEntries(CLASSIFICATIONS.map((c) => [c, 0]));
    for (const r of revs) counts[r.classification]++;
    const accuracy = gameAccuracy(revs.map((r) => r.accuracy));
    const acpl = revs.length ? Math.round(revs.reduce((s, r) => s + Math.min(r.cpLoss, 1000), 0) / revs.length) : null;
    const phases = {};
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      const a = revs.filter((r) => r.phase === ph).map((r) => r.accuracy);
      phases[ph] = a.length ? gameAccuracy(a) : null;
    }
    const n = revs.length;
    // Elo guess from the player's own decisions only (book and forced moves say little about strength)
    const own = revs.filter((r) => r.classification !== 'book' && r.classification !== 'forced');
    const ownAcc = gameAccuracy(own.map((r) => r.accuracy));
    const estimatedElo = own.length >= 6 && ownAcc != null ? estimateElo(ownAcc, counts, own.length) : null;

    // weaknesses from themes of bad moves
    const themeCount = new Map();
    for (const r of revs) if (BAD.has(r.classification)) for (const t of new Set(r.themes)) if (THEME_IDS.includes(t)) themeCount.set(t, (themeCount.get(t) || 0) + 1);
    const topThemes = [...themeCount.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    const weak = topThemes.slice(0, 3).map((t) => ({ key: t, text: weaknessLabel(t, L) }));
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      const cnt = revs.filter((r) => r.phase === ph).length;
      if (weak.length < 3 && phases[ph] != null && phases[ph] < 60 && cnt >= 4) weak.push({ key: 'phase-' + ph, text: R('weakPhase', { phase: ph, acc: phases[ph] }) });
    }
    if (!weak.length && counts.blunder >= 1) weak.push({ key: 'blunders', text: R('weakBlunders', { n: counts.blunder }) });

    const strengths = [];
    if (n >= 10 && counts.blunder === 0) strengths.push(R('strNoBlunders'));
    if (counts.brilliant + counts.great > 0) strengths.push(R('strStrongMoves', { n: counts.brilliant + counts.great }));
    const goodThemes = new Set(revs.filter((r) => !BAD.has(r.classification)).flatMap((r) => r.themes));
    for (const t of ['checkmate', 'won-material', 'fork-made', 'castled']) if (goodThemes.has(t) && strengths.length < 3) strengths.push(R('str.' + t));
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      const cnt = revs.filter((r) => r.phase === ph).length;
      if (strengths.length < 3 && phases[ph] != null && phases[ph] >= 85 && cnt >= 4) strengths.push(R('strPhase', { phase: ph, acc: phases[ph] }));
    }
    if (!strengths.length && accuracy != null && accuracy >= 75) strengths.push(R('strSolid'));
    if (!strengths.length && n) strengths.push(R('strFinished'));

    // key moment: biggest drop in winning chances
    let keyMoment = null;
    const worst = revs.filter((r) => r.winBefore - r.winAfter >= 10).sort((a, b) => (b.winBefore - b.winAfter) - (a.winBefore - a.winAfter))[0];
    const commentOf = (r) => { const d = this._details.get(r.ply); return d ? render(d.commentAtoms, L) : r.comment; };
    if (worst) {
      keyMoment = { ply: worst.ply, text: R('keyMoment', { move: mvRef(worst.moveNumber, worst.color, worst.san), cls: worst.classification,
        comment: commentOf(worst), from: worst.winBefore, to: worst.winAfter }) };
    } else {
      const top = revs.find((r) => r.classification === 'brilliant') || revs.find((r) => r.classification === 'great');
      if (top) keyMoment = { ply: top.ply, text: R('keyMoment', { move: mvRef(top.moveNumber, top.color, top.san), cls: top.classification, comment: commentOf(top), from: null }) };
    }

    const nextSteps = [];
    for (const t of topThemes) if (nextSteps.length < 2) nextSteps.push(render(A('th', { id: t, f: 'step' }), L));
    if (worst && nextSteps.length < 3) nextSteps.push(R('stepReplay', { move: mvRef(worst.moveNumber, worst.color, worst.san) }));
    for (let i = 0; i < 3; i++) {
      const f = render(A('stepFill', {}, i), L);
      if (nextSteps.length < 3 && !nextSteps.includes(f)) nextSteps.push(f);
    }

    const suggestedBotId = suggestBot(this.botId, result, accuracy, counts, estimatedElo, this.playerColor);
    return {
      accuracy, acpl, counts, estimatedElo,
      eloNote: estimatedElo != null ? R('eloNote') : null,
      phases, strengths: strengths.slice(0, 3),
      weaknesses: weak.slice(0, 3).map((w) => w.text), weaknessKeys: weak.slice(0, 3).map((w) => w.key),
      nextSteps: nextSteps.slice(0, 3), suggestedBotId, keyMoment,
    };
  }

  /* ---------- LLM prompt */

  buildPrompt(advice) {
    if (!advice) return '';
    const L = this.lang;
    const spec = advice.id ? this._specs.get(advice.id) : null;
    const a = spec ? this._renderAdvice(advice.id, spec) : advice;
    const r = this.reviews.get(advice.ply);
    const d = this._details.get(advice.ply);
    const hist = this._history.slice(0, advice.ply || this._history.length);
    const start = new Chess().fen();
    const sans = pvToSan(start, hist, hist.length).sans;
    const data = {
      color: this.playerColor, botId: this.botId, moves: formatLine(start, sans, L),
      title: a.title, summary: a.summary, points: a.points || [], drill: a.drill, fen: a.fen,
      review: r && d ? {
        fenBefore: d.fenBefore, fenAfter: d.fenAfter, move: mvRef(r.moveNumber, r.color, r.san), cls: r.classification,
        winBefore: r.winBefore, winAfter: r.winAfter,
        best: r.best && r.best.uci !== r.uci ? r.best.san : null, bestLine: { fen: d.fenBefore, sans: d.bestLine },
        afterLine: { fen: d.fenAfter, sans: d.afterSans },
      } : null,
    };
    return promptText(data, L);
  }
}

/* ------------------------------------------------------------------ explanation engines */

function topFacts(facts, n) {
  const seen = new Set();
  return [...facts].sort((a, b) => b.weight - a.weight).filter((f) => {
    if (seen.has(f.theme)) return false;
    seen.add(f.theme);
    return true;
  }).slice(0, n);
}

/**
 * Truthful reasons why a move was worse than the engine's choice.
 * Returns facts { theme, weight, a: atom, best?: true when the text names the better move }.
 */
export function explainBad(ctx) {
  const { fenBefore, fenAfter, before, after, mv, color, bestMv, bestAfterChess, bestScore, afterScore,
    afterPv, replyMv, phase, moveNumber, pastMoves, bestLine } = ctx;
  const enemy = opp(color);
  const facts = [];
  const reply = replyMv ? replyRef(moveNumber, color, replyMv.san) : null;

  // 1. allowed mate
  if (afterScore && afterScore.mate != null && afterScore.mate < 0 && !(bestScore && bestScore.mate != null && bestScore.mate < 0)) {
    const n = -afterScore.mate;
    const line = pvToSan(fenAfter, afterPv, n * 2);
    const a = n === 1 && replyMv ? A('allowedMate1', { reply }) : A('allowedMateN', { n, line: lineOf(fenAfter, line.sans, n * 2) });
    facts.push({ theme: 'allowed-mate', weight: 100, a });
    if (line.chess.isCheckmate() && isBackRankMate(line.chess)) facts.push({ theme: 'back-rank', weight: 90, a: A('backRank') });
  }

  // 2. missed mate
  if (bestScore && bestScore.mate != null && bestScore.mate > 0 && !(afterScore.mate != null && afterScore.mate >= 0) && bestMv) {
    const n = bestScore.mate;
    facts.push({ theme: 'missed-mate', weight: 95, best: true,
      a: n === 1 ? A('missedMate1', { best: bestMv.san }) : A('missedMateN', { n, line: lineOf(fenBefore, bestLine, n * 2 - 1) }) });
  }

  // 3. material lost to the reply
  if (replyMv && replyMv.captured && !ctx.mated) {
    const sq = replyMv.to;
    const gain = seeOnSquare(loadChess(fenAfter), sq);
    const piece = after.get(sq);
    if (gain >= 1 && piece && piece.color === color) {
      const a = after.attackers(sq, enemy).length;
      const dfn = after.attackers(sq, color).length;
      const wins = gain >= VAL[piece.type] ? A('winsIt', { piece: piece.type }) : A('winsSome', { gain });
      const base = { piece: piece.type, sq, reply, wins, a, d: dfn };
      if (sq === mv.to && mv.captured) {
        const net = gain - VAL[mv.captured];
        if (net >= 1) facts.push({ theme: 'bad-trade', weight: 80 + net, a: A('badTrade', { ...base, net }) });
      } else if (sq === mv.to) {
        facts.push({ theme: 'hung-piece', weight: 80 + gain, a: A(dfn === 0 ? 'hungFree' : 'hungMoved', base) });
      } else {
        const beforePiece = before.get(sq);
        const wasThreat = beforePiece && beforePiece.type === piece.type && beforePiece.color === color && threatOn(fenBefore, color, sq) >= gain;
        const wasDefender = before.attackers(sq, color).includes(mv.from);
        if (wasThreat) facts.push({ theme: 'ignored-threat', weight: 82 + gain, a: A('ignoredThreat', base) });
        else if (wasDefender) facts.push({ theme: 'hung-piece', weight: 80 + gain, a: A('removedDefender', { ...base, mover: mv.piece }) });
        else facts.push({ theme: 'hung-piece', weight: 78 + gain, a: A('underDefended', base) });
      }
    }
  }

  // 4. tactic created by the reply
  if (replyMv && !ctx.mated) {
    const afterReply = loadChess(fenAfter);
    playUci(afterReply, toUci(replyMv));
    if (!afterReply.isCheckmate()) {
      const fork = detectFork(afterReply, replyMv.to);
      const lt = fork ? null : detectLineTactic(afterReply, replyMv.to);
      const disc = fork || lt ? null : detectDiscovered(after, replyMv, afterReply);
      if (fork) facts.push({ theme: 'fork', weight: 76, a: A('allowedFork', { reply, forker: fork.piece, targets: pieceList(fork.targets) }) });
      else if (lt && lt.type === 'pin') facts.push({ theme: 'pin', weight: 70, a: A('allowedPin', { reply, front: lt.front, back: lt.back, absolute: lt.absolute }) });
      else if (lt && lt.type === 'skewer') facts.push({ theme: 'skewer', weight: 72, a: A('allowedSkewer', { reply, front: lt.front, back: lt.back }) });
      else if (disc) facts.push({ theme: 'discovered-attack', weight: 70, a: A('allowedDiscovery', { reply, slider: disc.slider, target: disc.target }) });
    }
  }

  // 5. opportunities the best move had
  if (bestMv && bestAfterChess && toUci(bestMv) !== toUci(mv)) {
    const bestGain = captureGain(bestMv, bestAfterChess);
    const playedGain = captureGain(mv, loadChess(fenAfter));
    if (bestMv.captured && bestGain >= 2 && playedGain < bestGain - 1 && !bestAfterChess.isCheckmate()) {
      facts.push({ theme: 'missed-material', weight: 68 + bestGain, best: true,
        a: A('missedMaterial', { full: bestGain >= VAL[bestMv.captured], piece: bestMv.captured, sq: bestMv.to, best: bestMv.san }) });
    } else if (!bestAfterChess.isCheckmate()) {
      const fork = detectFork(bestAfterChess, bestMv.to);
      const playedFork = detectFork(loadChess(fenAfter), mv.to);
      if (fork && !playedFork) facts.push({ theme: 'missed-fork', weight: 66, best: true, a: A('missedFork', { best: bestMv.san, targets: pieceList(fork.targets) }) });
    }
  }

  // 6. king safety: pawn shield, king walks, castling
  const isCastle = mv.flags.includes('k') || mv.flags.includes('q');
  if (mv.piece === 'p' && isCastled(before, color)) {
    const kf = coords(kingSquare(before, color))[0];
    const pf = coords(mv.from)[0];
    const homeRank = color === 'w' ? '2' : '7';
    if (Math.abs(kf - pf) <= 1 && (mv.from[1] === homeRank || mv.from[1] === (color === 'w' ? '3' : '6')) && !mv.captured) {
      facts.push({ theme: 'king-safety', weight: 40, a: A('pawnShield', { file: mv.from[0] }) });
    }
  }
  if (mv.piece === 'k' && !isCastle && !before.inCheck() && phase !== 'endgame') {
    const rights = before.getCastlingRights(color);
    if (rights.k || rights.q) facts.push({ theme: 'king-safety', weight: 45, a: A('kingWalk') });
  }
  if (bestMv && (bestMv.flags.includes('k') || bestMv.flags.includes('q')) && !isCastle) {
    facts.push({ theme: 'king-safety', weight: 32, best: true, a: A('castleBest', { best: bestMv.san }) });
  }

  // 7. opening principles (not when the move answered a check)
  if (phase === 'opening' && !before.inCheck()) {
    const undeveloped = undevelopedMinors(before, color).length;
    if (mv.piece === 'q' && moveNumber <= 7 && !mv.captured && undeveloped >= 2) {
      facts.push({ theme: 'early-queen', weight: 35, a: A('earlyQueen') });
    }
    const movedBefore = pastMoves.some((m) => m.color === color && m.to === mv.from);
    if ((mv.piece === 'n' || mv.piece === 'b') && movedBefore && !mv.captured && undeveloped >= 2
      && threatOn(fenBefore, color, mv.from) === 0 && !attackedByPawn(before, mv.from, color)) {
      facts.push({ theme: 'same-piece-twice', weight: 30, a: A('samePiece', { piece: mv.piece }) });
    }
    if (mv.piece === 'p' && 'abgh'.includes(mv.from[0]) && moveNumber <= 8 && undeveloped >= 3) {
      facts.push({ theme: 'development', weight: 25, a: A('edgePawn') });
    }
    if (bestMv && (bestMv.piece === 'n' || bestMv.piece === 'b') && bestMv.from[1] === (color === 'w' ? '1' : '8')
      && !(mv.piece === 'n' || mv.piece === 'b')) {
      facts.push({ theme: 'development', weight: 22, best: true, a: A('developBest', { best: bestMv.san }) });
    }
  }

  // 8. endgame principles
  if (phase === 'endgame' && bestMv && toUci(bestMv) !== toUci(mv)) {
    if (bestMv.piece === 'k' && mv.piece !== 'k') {
      facts.push({ theme: 'king-activity', weight: 30, best: true, a: A('kingActivity', { best: bestMv.san }) });
    }
    if (bestMv.piece === 'p' && passedPawns(before, color).some((p) => p.square === bestMv.from) && mv.piece !== 'p') {
      facts.push({ theme: 'passed-pawn', weight: 30, best: true, a: A('passedPawn', { sq: bestMv.from, best: bestMv.san }) });
    }
  }

  // 9. trade when ahead
  if (bestMv && phase !== 'opening' && bestMv.captured && !mv.captured && material(before, color) - material(before, enemy) >= 2) {
    const g = captureGain(bestMv, bestAfterChess);
    if (VAL[bestMv.captured] >= 3 && g >= 0 && g < 2) {
      facts.push({ theme: 'trade-when-ahead', weight: 20, best: true, a: A('tradeAhead', { best: bestMv.san }) });
    }
  }
  return facts;
}

function attackedByPawn(chess, sq, color) {
  return chess.attackers(sq, opp(color)).some((s) => { const p = chess.get(s); return p && p.type === 'p'; });
}

/** Net material won by a move: captured value minus what the opponent wins back on that square. */
function captureGain(m, afterChess) {
  if (!m) return 0;
  const got = (m.captured ? VAL[m.captured] : 0) + (m.promotion ? VAL[m.promotion] - 1 : 0);
  if (!afterChess) return got;
  return got - seeOnSquare(afterChess, m.to);
}

/** Sound-sacrifice detection: the move offers material (>= 2 points net). */
function sacrificeInfo(ctx) {
  const { fenBefore, after, mv, color } = ctx;
  if (after.isCheckmate()) return null;
  const got = (mv.captured ? VAL[mv.captured] : 0) + (mv.promotion ? VAL[mv.promotion] - 1 : 0);
  let given = 0, square = null, type = null;
  for (const p of allPieces(after, color)) {
    if (p.type === 'k') continue;
    const g = seeOnSquare(after, p.square);
    if (!g) continue;
    const prior = p.square === mv.to ? 0 : threatOn(fenBefore, color, p.square);
    const fresh = g - prior;
    if (fresh > given) { given = fresh; square = p.square; type = p.type; }
  }
  const net = got - given;
  if (net <= -2) return { square, type, amount: -net };
  return null;
}

/** "Only good move": the second-best line is much worse, and it is not an obvious recapture. */
function isGreat(ctx) {
  const { second, winBest, winAfter, legalCount, before, mv, pastMoves, after } = ctx;
  if (!second || legalCount <= 2 || before.inCheck() || after.isCheckmate()) return false;
  const winSecond = scoreWin(lineScore(second));
  if (winBest - winSecond < 20 || winAfter < 35) return false;
  const prev = pastMoves[pastMoves.length - 1];
  if (prev && prev.captured && mv.captured && prev.to === mv.to) return false; // simple recapture
  if (mv.captured && captureGain(mv, after) >= VAL[mv.captured] && VAL[mv.captured] >= 3) return false; // taking a free piece
  // simply saving a piece that was attacked (e.g. retreating from a pawn) is not a "great" find
  if (mv.piece !== 'k' && (threatOn(ctx.fenBefore, mv.color, mv.from) >= 2 || attackedByPawn(before, mv.from, mv.color))) return false;
  return true;
}

/** Short positive comment facts for good moves: { theme, a, best? }. */
function explainGood(ctx, cls, sacrifice, history) {
  const { mv, after, phase, color, bestMv, mated } = ctx;
  const facts = [];
  if (mated) return [{ theme: 'checkmate', a: A('checkmate') }];
  if (cls === 'forced') return [{ theme: null, a: A('forcedOnly') }];
  if (cls === 'book') {
    const o = findOpening(history);
    const prev = history.length > 2 ? findOpening(history.slice(0, -2)) : null;
    if (o && prev && prev.name === o.name) return [{ theme: null, a: A('bookStill', { o: { hist: history } }) }];
    return [{ theme: null, a: o ? A('bookNew', { o: { hist: history } }) : A('bookUnknown') }];
  }
  if (cls === 'brilliant' && sacrifice) facts.push({ theme: 'sacrifice', a: A('brilliant', { piece: sacrifice.type, sq: sacrifice.square }) });
  if (cls === 'great') facts.push({ theme: null, a: A(ctx.winAfter >= 60 ? 'greatKeep' : 'greatHold') });
  const gain = captureGain(mv, loadChess(after.fen()));
  if (mv.captured && gain >= 2) facts.push({ theme: 'won-material', a: A('wonMaterial', { piece: mv.captured, sq: mv.to }) });
  const fork = after.isCheckmate() ? null : detectFork(after, mv.to);
  if (fork) facts.push({ theme: 'fork-made', a: A('forkMade', { forker: fork.piece, targets: pieceList(fork.targets) }) });
  if (mv.flags.includes('k') || mv.flags.includes('q')) facts.push({ theme: 'castled', a: A('castled') });
  if (phase === 'opening' && (mv.piece === 'n' || mv.piece === 'b') && mv.from[1] === (color === 'w' ? '1' : '8')) {
    facts.push({ theme: 'developed', a: A('developed') });
  }
  if (cls === 'best') facts.push({ theme: null, a: A('bestMove') });
  else if (cls === 'excellent') facts.push({ theme: null, a: A('excellentMove') });
  else if (cls === 'good') facts.push(bestMv ? { theme: null, best: true, a: A('goodFine', { best: bestMv.san }) } : { theme: null, a: A('goodReasonable') });
  return facts;
}

function movedFromSet(d, r) {
  const s = new Set((d.pastMoves || []).filter((m) => m.color === r.color).map((m) => m.from));
  s.add(r.uci.slice(0, 2));
  return s;
}

/** Concrete things worth saying about the player's current position (atom specs). */
function positionalCandidates(pos, color, moveNumber, ply, movedFrom = null) {
  const out = [];
  const enemy = opp(color);
  const phase = phaseOf(pos, ply);
  const k = kingSquare(pos, color);
  const startK = color === 'w' ? 'e1' : 'e8';
  const cand = (key, severity, t, summary, points, drill) => ({ key, kind: 'position', severity, title: A(t), summary, points, drill, arrow: null });
  const th = (id) => A('th', { id, f: 'drills' });
  if (phase !== 'endgame' && moveNumber >= 10 && k === startK && hasQueen(pos, enemy)) {
    const r = pos.getCastlingRights(color);
    out.push(cand('pos:castle', 'info', 'posCastleTitle', A('posCastleSummary'), [A(r.k || r.q ? 'posCastleCan' : 'posCastleCannot')], th('king-safety')));
  }
  const und = undevelopedMinors(pos, color, movedFrom);
  if (phase !== 'endgame' && moveNumber >= 8 && und.length >= 2) {
    out.push(cand('pos:develop', 'info', 'posDevelopTitle', A('posDevelopSummary', { pieces: und }), [A('posDevelopPoint')], th('development')));
  }
  if (phase === 'endgame') {
    const back = color === 'w' ? '1' : '8';
    if (k && k[1] === back && !hasQueen(pos, enemy)) {
      out.push(cand('pos:king', 'info', 'posKingTitle', A('posKingSummary'), [A('posKingPoint', { sq: k })], th('king-activity')));
    }
  }
  const mine = passedPawns(pos, color).filter((p) => p.rank >= 5).sort((a, b) => b.rank - a.rank);
  if (mine.length && phase !== 'opening') {
    out.push(cand('pos:passer', 'info', 'posPasserTitle', A('posPasserSummary', { sq: mine[0].square }), [A('posPasserPoint')], th('passed-pawn')));
  }
  const theirs = passedPawns(pos, enemy).filter((p) => p.rank >= 5).sort((a, b) => b.rank - a.rank);
  if (theirs.length && phase !== 'opening') {
    out.push(cand('pos:block', 'warning', 'posBlockTitle', A('posBlockSummary', { sq: theirs[0].square }), [A('posBlockPoint')], A('posBlockDrill')));
  }
  const diff = material(pos, color) - material(pos, enemy);
  if (phase !== 'opening' && diff >= 3) {
    out.push(cand('pos:ahead', 'good', 'posAheadTitle', A('posAheadSummary', { n: diff }), [A('posAheadPoint')], th('trade-when-ahead')));
  } else if (phase !== 'opening' && diff <= -3) {
    out.push(cand('pos:behind', 'info', 'posBehindTitle', A('posBehindSummary', { n: -diff }), [A('posBehindPoint1'), A('posBehindPoint2')], A('posBehindDrill')));
  }
  if (phase === 'middlegame') {
    const rim = allPieces(pos, color).filter((p) => p.type === 'n' && 'ah'.includes(p.square[0]));
    if (rim.length) out.push(cand('pos:rim', 'info', 'posRimTitle', A('posRimSummary', { sq: rim[0].square }), [A('posRimPoint')], A('posRimDrill')));
  }
  const pi = pawnIssues(pos, color);
  if (phase !== 'opening' && pi.doubled.length + pi.isolated.length >= 3) {
    const pts = [];
    if (pi.doubled.length) pts.push(A('posDoubled', { files: pi.doubled }));
    if (pi.isolated.length) pts.push(A('posIsolated', { files: pi.isolated }));
    out.push(cand('pos:pawns', 'info', 'posPawnsTitle', A('posPawnsSummary'), pts, A('posPawnsDrill')));
  }
  return out;
}

function estimateElo(accuracy, counts, n) {
  const pts = [[0, 100], [40, 400], [50, 600], [60, 850], [70, 1150], [80, 1500], [85, 1750], [90, 2050], [95, 2400], [100, 2800]];
  let elo = pts[pts.length - 1][1];
  for (let i = 1; i < pts.length; i++) {
    if (accuracy <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      elo = y0 + (y1 - y0) * (accuracy - x0) / (x1 - x0);
      break;
    }
  }
  elo -= Math.max(0, counts.blunder - Math.floor(n / 20)) * 40;
  return Math.max(100, Math.min(2800, Math.round(elo / 50) * 50));
}

function suggestBot(botId, result, accuracy, counts, elo, playerColor) {
  const idx = BOT_IDS.indexOf(botId);
  if (idx === -1) {
    if (elo == null) return null;
    const cuts = [700, 1000, 1300, 1600, 1900, 2300];
    let i = cuts.findIndex((c) => elo < c);
    if (i === -1) i = BOT_IDS.length - 1;
    return BOT_IDS[i];
  }
  const won = result && result.winner === playerColor;
  const lost = result && result.winner && result.winner !== playerColor;
  let step = 0;
  if (won && (accuracy == null || accuracy >= 60)) step = 1;
  else if (lost && ((accuracy != null && accuracy < 45) || counts.blunder >= 4)) step = -1;
  else if (result && result.winner === null && accuracy != null && accuracy >= 80) step = 1;
  return BOT_IDS[Math.max(0, Math.min(BOT_IDS.length - 1, idx + step))];
}

/* ------------------------------------------------------------------ Version 2 */

/** Internal helpers shared with js/coach-v2.js (not part of the public contract). */
export const _internals = {
  loadChess, playUci, toUci, lineScore, scoreWin, VAL, passedPawns, undevelopedMinors, isCastled, material,
  kingSquare, captureGain, allPieces, opp, fenKey, attackedByPawn, coords,
};
installV2(Coach);
installV3(Coach);
export { gamePatterns };
