// Shared test helpers for the coach tests (not a test file itself).
import { Chess } from '../vendor/chess.js';
import { hangingPieces } from '../js/coach.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const START = new Chess().fen();
export const key = (fen) => fen.split(' ').slice(0, 4).join(' ');
export const uciOf = (m) => m.from + m.to + (m.promotion || '');

export function play(fen, uci) {
  const c = new Chess(fen);
  c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return c.fen();
}
export function fenAfterHistory(hist) {
  const c = new Chess();
  for (const u of hist) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  return c.fen();
}
function matDiff(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}
function bestCaptureUci(chess, sq) {
  const caps = chess.moves({ verbose: true }).filter((m) => m.to === sq).sort((a, b) => VAL[a.piece] - VAL[b.piece]);
  return caps.length ? uciOf(caps[0]) : null;
}

/** Deterministic fake engine: overrides by FEN, else a 2-ply material search. */
export function fakeEngine(overrides = {}) {
  const calls = [];
  const analyse = async (fen, opts = {}) => {
    calls.push({ fen, opts });
    const o = overrides[key(fen)];
    if (o) {
      const lines = o.lines.map((l, i) => ({ multipv: i + 1, depth: 12, pv: l.pv || [l.move], move: l.move,
        cp: l.mate != null ? null : (l.cp ?? 0), mate: l.mate ?? null }));
      return { fen, depth: 12, bestMove: lines[0] ? lines[0].move : null, lines };
    }
    const c = new Chess(fen);
    const me = c.turn();
    const moves = c.moves({ verbose: true });
    if (!moves.length) return { fen, depth: 0, bestMove: null, lines: [] };
    const scored = moves.map((m) => {
      const a = new Chess(fen);
      a.move(m);
      if (a.isCheckmate()) return { m, mate: 1, s: 1e6 };
      const threats = hangingPieces(a.fen(), me);
      const oppGain = threats.length ? threats[0].gain : 0;
      const replyUci = threats.length ? bestCaptureUci(a, threats[0].square) : null;
      const s = matDiff(a, me) - oppGain;
      return { m, s, cp: s * 100, replyUci };
    }).sort((x, y) => y.s - x.s);
    const lines = scored.slice(0, opts.multipv || 1).map((x, i) => ({
      multipv: i + 1, depth: 8, move: uciOf(x.m), pv: [uciOf(x.m), ...(x.replyUci ? [x.replyUci] : [])],
      cp: x.mate ? null : x.cp, mate: x.mate || null,
    }));
    return { fen, depth: 8, bestMove: lines[0].move, lines };
  };
  return { analyse, calls };
}

/** Engine whose promises resolve only when flush() is called. */
export function deferredEngine() {
  const pending = [];
  const analyse = (fen, opts) => new Promise((resolve, reject) => pending.push({ fen, opts, resolve, reject }));
  const flush = async () => {
    for (let round = 0; round < 6; round++) {
      const batch = pending.splice(0);
      for (const p of batch) p.resolve(await fakeEngine().analyse(p.fen, p.opts));
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { analyse, pending, flush };
}

export async function reviewHistory(coach, hist) {
  const fenBefore = fenAfterHistory(hist.slice(0, -1));
  return coach.reviewMove({ fenBefore, uci: hist[hist.length - 1], historyUci: hist });
}

/* ------------------------------------------------------------ French quality checks */

// English words, with Unicode-aware word boundaries (so "forçant" is not "for")
const ENGLISH = /(?<!\p{L})(the|your|you|with|and|is|was|this|that|engine|better|pawn|knight|bishop|rook|queen|king|checkmate|after|piece|pieces|attacks?|attacked|defended|castle|castling|opening|accuracy|blunder|mistake|winning|from|move|moves|before|good|great|best|book|when|not|have|has|had|it|its|of|for|only|still|player|look|then)(?!\p{L})/iu;
// a piece letter only English SAN uses: Nf3, Bxe5, Qh5+, Kxd2 (R is the rook in English but the king in French)
const ENGLISH_SAN = /(^|[\s(. ])[KQBN][a-h1-8]?x?[a-h][1-8]/;
// missing elision or contraction: "de e5", "le attaque", "que il", "à le", "de les"
const ELISION = /(^|[\s'( ])(de|le|la|que|je|ne|se|me|te|ce|lorsque|puisque|jusque) [aeiouyéèêëàâîïôûœ]/i;
const CONTRACTION = /(^|[\s( ])(à (le|les)|de les|de le (roi|fou|cavalier|pion|centre|coup|moteur))(?!\p{L})/iu;
// French typography: no-break space before : ; ! ? and %
const TYPO = /[^\s ][:;!?%]|[^ ][!?;](?=\s|$)/;

/** Returns a list of problems in a French text (empty when fine). */
export function frenchProblems(text) {
  const t = String(text);
  const out = [];
  let m;
  if ((m = t.match(ENGLISH))) out.push(`English word "${m[0]}"`);
  if ((m = t.match(ENGLISH_SAN))) out.push(`English piece letter "${m[0].trim()}"`);
  if ((m = t.match(ELISION))) out.push(`missing elision "${m[0].trim()}"`);
  if ((m = t.match(CONTRACTION))) out.push(`missing contraction "${m[0].trim()}"`);
  // typography: ignore "..." of move numbers and ratios like h3/h6
  const typo = t.replace(/\.\.\./g, '').match(TYPO);
  if (typo) out.push(`French spacing "${typo[0]}"`);
  return out;
}
