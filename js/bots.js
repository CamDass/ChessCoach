// The seven opponents, weakest first, and the move picker used by the beginner levels.
//
// mode 'human': shallow search of every legal move, then a weighted random pick with deliberate
//               human-like mistakes (see chooseMove). Stockfish's own UCI_Elo stops at 1320,
//               which is far too strong for a beginner.
// mode 'elo':   Stockfish's built-in strength limiter (UCI_LimitStrength / UCI_Elo).
// mode 'max':   no limit, full network.
//
// `elo` is an approximate label, `rating` the same figure as a number. Neither is a FIDE or
// online rating: the levels are estimates, ordered and spaced by self-play matches. `uciElo` is
// an engine setting and does not equal the label.
import { Chess } from '../vendor/chess.js';

export const BOTS = [
  {
    id: 'pip', name: 'Pip', elo: '~350', rating: 350, initial: 'P', color: '#f2994a', variant: 'lite',
    tagline: 'Just learned how the pieces move',
    description: 'Looks one move ahead, grabs whatever catches the eye and often leaves pieces hanging. A good first win.',
    mode: 'human', depth: 1, temperature: 230, maxLoss: 900,
    blunderChance: 0.3, blunderMinLoss: 100, blunderMaxLoss: Infinity,
    takesFreePiece: 0.45, seesMateInOne: 0.35,
  },
  {
    id: 'mia', name: 'Mia', elo: '~600', rating: 600, initial: 'M', color: '#e0607e', variant: 'lite',
    tagline: 'Keen beginner, easily distracted',
    description: 'Takes most free pieces but still blunders regularly and misses simple threats.',
    mode: 'human', depth: 2, temperature: 130, maxLoss: 550,
    blunderChance: 0.2, blunderMinLoss: 100, blunderMaxLoss: 900,
    takesFreePiece: 0.72, seesMateInOne: 0.65,
  },
  {
    id: 'leo', name: 'Leo', elo: '~900', rating: 900, initial: 'L', color: '#27a387', variant: 'lite',
    tagline: 'Knows the basics, forgets them sometimes',
    description: 'Plays sensible moves for a while, then drops material when the position gets sharp.',
    mode: 'human', depth: 3, temperature: 75, maxLoss: 350,
    blunderChance: 0.11, blunderMinLoss: 100, blunderMaxLoss: 600,
    takesFreePiece: 0.88, seesMateInOne: 0.88,
  },
  {
    id: 'nora', name: 'Nora', elo: '~1200', rating: 1200, initial: 'N', color: '#3d7dd8', variant: 'lite',
    tagline: 'Solid club newcomer',
    description: 'Rarely gives anything away for free. Beat her with simple tactics and patience.',
    mode: 'human', depth: 4, temperature: 55, maxLoss: 280,
    blunderChance: 0.09, blunderMinLoss: 100, blunderMaxLoss: 400,
    takesFreePiece: 0.95, seesMateInOne: 1,
  },
  {
    id: 'viktor', name: 'Viktor', elo: '~1600', rating: 1600, initial: 'V', color: '#8b5fd6', variant: 'lite',
    tagline: 'Club player who likes to attack',
    description: 'Sees short tactics and punishes loose pieces, with the occasional strategic slip.',
    mode: 'elo', uciElo: 1900, movetime: 500,
  },
  {
    id: 'sofia', name: 'Sofia', elo: '~2000', rating: 2000, initial: 'S', color: '#b03a48', variant: 'lite',
    tagline: 'Expert with few weaknesses',
    description: 'Calculates well and converts small advantages. You will need a real plan.',
    mode: 'elo', uciElo: 2300, movetime: 800,
  },
  {
    id: 'max', name: 'Max', elo: '3500+', rating: 3500, initial: 'X', color: '#2b303b', variant: 'full',
    tagline: 'Stockfish 19 with no handicap',
    description: 'The full Stockfish 19 network (about 99 MB, downloaded when first chosen). Far stronger than any human. If it cannot load, the lite engine plays at full strength instead.',
    mode: 'max', movetime: 3000,
  },
];

export function getBot(id) {
  return BOTS.find((bot) => bot.id === id);
}

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const toUci = (move) => move.from + move.to + (move.promotion || '');

/** Comparable centipawn figure for an engine line (side to move's view). */
function lineScore(line) {
  if (line.mate !== null && line.mate !== undefined) {
    const distance = Math.min(Math.abs(line.mate), 40) * 10;
    return line.mate > 0 ? 2500 - distance : -2500 + distance;
  }
  return Math.max(-2000, Math.min(2000, line.cp ?? 0));
}

/** How tempting a move looks to a beginner, regardless of its quality. */
function appeal(move, moveNumber) {
  let weight = 1;
  if (move.captured) weight += 1.5;
  if (move.san.includes('+')) weight += 0.8;
  if (move.san.startsWith('O-O')) weight += 0.8;
  if ('cdef'.includes(move.to[0]) && '3456'.includes(move.to[1])) weight += 0.4;
  if (moveNumber <= 10) {
    const homeRank = move.color === 'w' ? '1' : '8';
    if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === homeRank) weight += 0.8;
    const doubleStep = move.piece === 'p' && Math.abs(Number(move.to[1]) - Number(move.from[1])) === 2;
    if (move.piece === 'p' && (move.from[0] === 'd' || move.from[0] === 'e')) weight += doubleStep ? 1.8 : 0.5;
    if (move.piece === 'p' && move.from[0] === 'f') weight *= 0.5;
    if (move.piece === 'k' && !move.san.startsWith('O-O')) weight *= 0.15;
    if (move.piece === 'r') weight *= 0.5;
    // Flank pawns and knights on the rim: even beginners rarely open that way.
    if (move.piece === 'p' && 'ah'.includes(move.from[0])) weight *= 0.3;
    if (move.piece === 'p' && 'bg'.includes(move.from[0])) weight *= doubleStep ? 0.2 : 0.5;
    if (move.piece === 'n' && 'ah'.includes(move.to[0])) weight *= 0.3;
  }
  return weight;
}

function weightedPick(items, weightOf, random) {
  const weights = items.map(weightOf);
  const total = weights.reduce((sum, w) => sum + w, 0);
  let target = random() * total;
  for (let i = 0; i < items.length; i += 1) {
    target -= weights[i];
    if (target < 0) return items[i];
  }
  return items[items.length - 1];
}

/** A capture of a piece (not a pawn) that is either undefended or worth much more than the capturer. */
function isObviousWin(move) {
  if (!move.captured || PIECE_VALUE[move.captured] < 3) return false;
  if (PIECE_VALUE[move.captured] - PIECE_VALUE[move.piece] >= 3 && move.piece !== 'k') return true;
  const after = new Chess(move.after);
  return !after.isAttacked(move.to, after.turn());
}

/**
 * Pick a move for a 'human' bot.
 * @param {object} args
 * @param {object} args.bot       entry of BOTS with mode 'human'
 * @param {string} args.fen
 * @param {Array}  args.lines     engine lines [{ move, cp, mate }], ideally one per legal move
 * @param {string} [args.bestMove]
 * @param {() => number} [args.random]
 * @returns {string|null} UCI move
 */
export function chooseMove({ bot, fen, lines, bestMove = null, random = Math.random }) {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (legal.length === 0) return null;
  if (legal.length === 1) return toUci(legal[0]);

  const scores = new Map(lines.map((line) => [line.move, lineScore(line)]));
  if (scores.size === 0) return bestMove ?? toUci(legal[Math.floor(random() * legal.length)]);
  const floor = Math.min(...scores.values()) - 200;
  const moveNumber = chess.moveNumber();
  let pool = legal.map((move) => {
    const uci = toUci(move);
    // Very shallow searches love early flank pawn lunges (g4, b4...): correct for that.
    const lunge = moveNumber <= 8 && move.piece === 'p' && 'abgh'.includes(move.from[0])
      && Math.abs(Number(move.to[1]) - Number(move.from[1])) === 2;
    return { move, uci, score: (scores.get(uci) ?? floor) - (lunge ? 120 : 0) };
  });

  // Checkmate in one: either the bot sees it, or it really does miss it.
  const mates = pool.filter((c) => c.move.san.endsWith('#'));
  if (mates.length > 0) {
    if (random() < bot.seesMateInOne) return mates[0].uci;
    const rest = pool.filter((c) => !c.move.san.endsWith('#'));
    if (rest.length > 0) pool = rest;
  }

  // A piece left for free: same idea.
  let best = Math.max(...pool.map((c) => c.score));
  const gifts = pool
    .filter((c) => best - c.score <= 150 && isObviousWin(c.move))
    .sort((a, b) => PIECE_VALUE[b.move.captured] - PIECE_VALUE[a.move.captured] || b.score - a.score);
  if (gifts.length > 0) {
    if (random() < bot.takesFreePiece) return gifts[0].uci;
    const rest = pool.filter((c) => !gifts.includes(c));
    if (rest.length > 0) {
      pool = rest;
      best = Math.max(...pool.map((c) => c.score));
    }
  }

  // Occasional blunder: a natural-looking move that is clearly worse than the best one.
  if (random() < bot.blunderChance) {
    const bad = pool.filter((c) => best - c.score >= bot.blunderMinLoss && best - c.score <= bot.blunderMaxLoss);
    if (bad.length > 0) return weightedPick(bad, (c) => appeal(c.move, moveNumber), random).uci;
  }

  // Normal move: softmax over the centipawn loss.
  const playable = pool.filter((c) => best - c.score <= bot.maxLoss);
  return weightedPick(
    playable,
    (c) => Math.exp(-(best - c.score) / bot.temperature) * appeal(c.move, moveNumber),
    random,
  ).uci;
}
