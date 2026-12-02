// Pure helpers (no DOM) so they can be unit tested with node --test.

export const FILES = 'abcdefgh';

/** Map square -> piece code ('wp', 'bk', ...) from a FEN. */
export function parseFen(fen) {
  const map = new Map();
  if (!fen) return map;
  const rows = fen.split(' ')[0].split('/');
  for (let i = 0; i < 8 && i < rows.length; i++) {
    let f = 0;
    for (const ch of rows[i]) {
      if (/\d/.test(ch)) { f += Number(ch); continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      map.set(FILES[f] + (8 - i), color + ch.toLowerCase());
      f++;
    }
  }
  return map;
}

export function sqCoords(sq) {
  return { f: FILES.indexOf(sq[0]), r: Number(sq[1]) - 1 };
}

/** Display column/row (0..7, row 0 at top) of a square for an orientation. */
export function displayPos(sq, orientation = 'w') {
  const { f, r } = sqCoords(sq);
  return orientation === 'b' ? { col: 7 - f, row: r } : { col: f, row: 7 - r };
}

export function squareAt(col, row, orientation = 'w') {
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return orientation === 'b' ? FILES[7 - col] + (row + 1) : FILES[col] + (8 - row);
}

export function isLightSquare(sq) {
  const { f, r } = sqCoords(sq);
  return (f + r) % 2 === 1;
}

/**
 * Pair the pieces that left squares with the ones that appeared, so they can be animated.
 * Returns { moves: [{from,to,code}], adds: [{sq,code}], removes: [{sq,code}] }.
 */
export function diffPositions(prev, next) {
  const removed = [];
  const added = [];
  for (const [sq, code] of prev) if (next.get(sq) !== code) removed.push({ sq, code });
  for (const [sq, code] of next) if (prev.get(sq) !== code) added.push({ sq, code });
  const moves = [];
  const adds = [];
  for (const a of added) {
    let best = -1;
    let bestD = Infinity;
    const ac = sqCoords(a.sq);
    removed.forEach((r, i) => {
      if (r.code !== a.code) return;
      const rc = sqCoords(r.sq);
      const d = Math.hypot(rc.f - ac.f, rc.r - ac.r);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best >= 0) {
      moves.push({ from: removed[best].sq, to: a.sq, code: a.code });
      removed.splice(best, 1);
    } else adds.push(a);
  }
  return { moves, adds, removes: removed };
}

/** Lichess-style win probability for White from centipawns. */
export function winPercent(cp) {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Fraction (0..1) of the eval bar that belongs to White. */
export function evalFraction(evaluation, turn = 'w') {
  if (!evaluation) return 0.5;
  const { cp, mate } = evaluation;
  if (mate != null) {
    if (mate > 0) return 1;
    if (mate < 0) return 0;
    return turn === 'w' ? 0 : 1; // mate 0: side to move is checkmated
  }
  if (cp == null) return 0.5;
  return Math.min(0.97, Math.max(0.03, winPercent(cp) / 100));
}

export function formatEval(evaluation, turn = 'w') {
  if (!evaluation) return '';
  const { cp, mate } = evaluation;
  if (mate != null) {
    if (mate === 0) return turn === 'w' ? '0-1' : '1-0';
    return `M${Math.abs(mate)}`;
  }
  if (cp == null) return '';
  const v = Math.abs(cp) / 100;
  return v >= 10 ? v.toFixed(0) : v.toFixed(1);
}

/** Which side is better (for the label position): 'w' | 'b'. */
export function evalLeader(evaluation, turn = 'w') {
  if (!evaluation) return 'w';
  const { cp, mate } = evaluation;
  if (mate != null) return mate > 0 ? 'w' : mate < 0 ? 'b' : turn === 'w' ? 'b' : 'w';
  return (cp || 0) >= 0 ? 'w' : 'b';
}

/** Rows of a two-column move list. */
export function pairMoves(moves) {
  const rows = [];
  for (const m of moves) {
    const n = Math.ceil(m.ply / 2);
    let row = rows[rows.length - 1];
    if (!row || row.n !== n) { row = { n, w: null, b: null }; rows.push(row); }
    row[m.color === 'b' ? 'b' : 'w'] = m;
  }
  return rows;
}

/** Split SAN into a leading piece letter (for a figurine) and the rest. */
export function sanParts(san) {
  const m = /^([KQRBN])(.*)$/.exec(san || '');
  return m ? { piece: m[1].toLowerCase(), rest: m[2] } : { piece: null, rest: san || '' };
}

/** Most frequent weaknesses across the profile history. */
export function topWeaknesses(history, limit = 5) {
  const counts = new Map();
  for (const g of history || []) {
    for (const w of new Set(g.weaknesses || [])) counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit)
    .map(([text, count]) => ({ text, count }));
}

export function average(nums) {
  const v = nums.filter((n) => typeof n === 'number' && Number.isFinite(n));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Piece values for sorting captured pieces. */
export const PIECE_ORDER = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };

export function sortCaptured(list) {
  return [...(list || [])].sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);
}

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
