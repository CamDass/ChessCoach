// Rich context and engine tools for the "Ask the coach" chat with Claude.
// Stockfish calculates; this module turns its lines into plain facts (what each move does,
// what the opponent wants, the structure, how the game went), and Claude explains them.

import { Chess } from '../vendor/chess.js';
import { localizeSan } from './lang.js';
import { findOpening } from './openings.js';
import { formatLine } from './coach-text.js';
import { _internals as I, hangingPieces, detectFork, detectLineTactic, phaseOf, withTurn, seeOnSquare } from './coach.js';

const START_FEN = new Chess().fen();
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const DEEP_MS = 1500; // main search for the chat
const THREAT_MS = 800; // "what would the opponent play if it were their move"
const LINE_PLIES = 8;

const deepCache = new Map();

/** Deeper search than the coach's reviews, cached per position. */
function deep(coach, fen, multipv = 3, movetime = DEEP_MS) {
  const key = `${String(fen).split(' ').slice(0, 4).join(' ')}|${multipv}|${movetime}`;
  if (deepCache.has(key)) return deepCache.get(key);
  const p = Promise.resolve().then(() => coach._analyseFn(fen, { multipv, movetime }));
  p.catch(() => deepCache.delete(key));
  deepCache.set(key, p);
  while (deepCache.size > 60) deepCache.delete(deepCache.keys().next().value);
  return p;
}

function evalOf(line, sideToMove) {
  if (!line) return null;
  const s = I.lineScore(line);
  const sign = sideToMove === 'w' ? 1 : -1;
  return s.mate != null ? { mate: s.mate * sign } : { cp: Math.round(s.cp * sign) };
}

const evalText = (e) => {
  if (!e) return null;
  if (e.mate != null) return e.mate > 0 ? `White mates in ${e.mate}` : `Black mates in ${-e.mate}`;
  return `${e.cp > 0 ? '+' : ''}${(e.cp / 100).toFixed(2)} (White's view)`;
};

const pieceAt = (p, sq) => `${p.color === 'w' ? 'White' : 'Black'} ${NAMES[p.type]} ${sq}`;

/** Plain description of what one move does, from the position right after it. */
function describeMove(before, m, after) {
  const me = m.color;
  const them = I.opp(me);
  const what = [];
  if (m.flags.includes('k') || m.flags.includes('q')) what.push(m.flags.includes('k') ? 'castles kingside' : 'castles queenside');
  if (m.captured) what.push(`captures the ${NAMES[m.captured]} on ${m.to}`);
  if (m.promotion) what.push(`promotes to a ${NAMES[m.promotion]}`);
  if (after.isCheckmate()) what.push('CHECKMATE');
  else if (after.inCheck()) what.push('gives check');
  // Pieces the moved piece now attacks that it did not attack before.
  const attacked = [];
  for (const row of after.board()) for (const x of row) {
    if (!x || x.color !== them || x.type === 'k') continue;
    if (after.attackers(x.square, me).includes(m.to)) attacked.push(x);
  }
  if (attacked.length) what.push(`attacks ${attacked.map((x) => `${NAMES[x.type]} ${x.square}`).join(', ')}`);
  const fork = detectFork(after, m.to);
  if (fork) what.push(`FORK on ${fork.targets.map((t) => `${NAMES[t.type]} ${t.square}`).join(' + ')}`);
  const lt = detectLineTactic(after, m.to);
  if (lt) what.push(`${lt.type.toUpperCase()}: ${NAMES[lt.front.type]} ${lt.front.square} in front of ${NAMES[lt.back.type]} ${lt.back.square}`);
  // New loose enemy pieces (winnable if it were our move again).
  const wasLoose = new Set((withTurn(before.fen(), me) ? hangingPieces(before.fen(), them, 1) : []).map((x) => x.square));
  const loose = hangingPieces(after.fen(), them, 1).filter((h) => !wasLoose.has(h.square));
  if (loose.length) what.push(`threatens to win ${loose.map((h) => `${NAMES[h.type]} ${h.square} (+${h.gain})`).join(', ')}`);
  // Did it leave something of its own en prise?
  const wasMine = new Set((withTurn(before.fen(), them) ? hangingPieces(before.fen(), me, 1) : []).map((x) => x.square));
  const mine = hangingPieces(after.fen(), me, 1).filter((h) => !wasMine.has(h.square) || h.square === m.to);
  if (mine.length) what.push(`leaves ${mine.map((h) => `${NAMES[h.type]} ${h.square}`).join(', ')} capturable`);
  if (!what.length) {
    if (m.piece === 'p') what.push(['d', 'e'].includes(m.to[0]) ? 'pawn move in the centre' : 'pawn move');
    else what.push(`repositions the ${NAMES[m.piece]} (${m.from}→${m.to})`);
  }
  return what.join('; ');
}

/** The engine line, one entry per ply, with what each move does and who plays it. */
function annotateLine(fen, pv, playerColor, plies = LINE_PLIES, light = false) {
  const c = I.loadChess(fen);
  const out = [];
  const m0 = I.material(c, 'w') - I.material(c, 'b');
  for (const u of (pv || []).slice(0, plies)) {
    const before = I.loadChess(c.fen());
    const m = I.playUci(c, u);
    if (!m) break;
    out.push({
      by: m.color === playerColor ? 'player' : 'opponent',
      color: m.color,
      san: m.san,
      does: light ? '' : describeMove(before, m, c),
      materialWhite: I.material(c, 'w') - I.material(c, 'b') - m0,
    });
  }
  return out;
}

/** Pawn structure, king safety, open files, development and the least active pieces, per side. */
function positionalFacts(c) {
  const files = { w: Array(8).fill(0), b: Array(8).fill(0) };
  const pawns = { w: [], b: [] };
  for (const row of c.board()) for (const p of row) if (p && p.type === 'p') {
    files[p.color][p.square.charCodeAt(0) - 97]++;
    pawns[p.color].push(p.square);
  }
  const fileName = (f) => String.fromCharCode(97 + f);
  const side = (color) => {
    const them = I.opp(color);
    const own = files[color], opp = files[them];
    const doubled = [], isolated = [], passed = [];
    own.forEach((n, f) => {
      if (n >= 2) doubled.push(fileName(f));
      if (n && !own[f - 1] && !own[f + 1]) isolated.push(fileName(f));
    });
    const dir = color === 'w' ? 1 : -1;
    for (const sq of pawns[color]) {
      const f = sq.charCodeAt(0) - 97, r = Number(sq[1]);
      if (!pawns[them].some((e) => Math.abs(e.charCodeAt(0) - 97 - f) <= 1 && (Number(e[1]) - r) * dir > 0)) passed.push(sq);
    }
    const k = I.kingSquare(c, color);
    let shield = 0, attackersNear = 0, openNearKing = [];
    if (k) {
      const kf = k.charCodeAt(0) - 97, kr = Number(k[1]);
      for (let df = -1; df <= 1; df++) {
        const f = kf + df;
        if (f < 0 || f > 7) continue;
        for (let dr = 1; dr <= 2; dr++) {
          const sq = fileName(f) + (kr + dr * dir);
          const p = /[1-8]$/.test(sq) && Number(sq.slice(1)) >= 1 && Number(sq.slice(1)) <= 8 ? c.get(sq) : null;
          if (p && p.type === 'p' && p.color === color) shield++;
        }
        if (!own[f]) openNearKing.push(fileName(f));
        for (let dr = -1; dr <= 2; dr++) {
          const r = kr + dr * dir;
          if (r < 1 || r > 8) continue;
          attackersNear += c.attackers(fileName(f) + r, them).length;
        }
      }
    }
    // Least mobile pieces (excluding pawns and king): candidates to improve.
    const mobility = [];
    for (const row of c.board()) for (const p of row) {
      if (c.inCheck()) break;
      if (!p || p.color !== color || p.type === 'p' || p.type === 'k') continue;
      const t = withTurn(c.fen(), color);
      if (!t) continue;
      let safe = 0;
      for (const m of t.moves({ square: p.square, verbose: true })) {
        t.move(m);
        if (seeOnSquare(t, m.to) === 0) safe++;
        t.undo();
      }
      mobility.push({ piece: `${NAMES[p.type]} ${p.square}`, safeMoves: safe });
    }
    mobility.sort((a, b) => a.safeMoves - b.safeMoves);
    const home = color === 'w' ? { b1: 'n', g1: 'n', c1: 'b', f1: 'b' } : { b8: 'n', g8: 'n', c8: 'b', f8: 'b' };
    const undeveloped = Object.entries(home).filter(([sq, t]) => { const p = c.get(sq); return p && p.type === t && p.color === color; }).map(([sq, t]) => `${NAMES[t]} ${sq}`);
    return {
      material: I.material(c, color),
      pawns: { doubled, isolated, passed },
      king: { square: k, castled: k ? 'abcgh'.includes(k[0]) && k[1] === (color === 'w' ? '1' : '8') : false,
        pawnShield: shield, ownPawnlessFilesNearKing: openNearKing, enemyAttacksOnKingZone: attackersNear },
      undevelopedMinors: undeveloped,
      leastActivePieces: mobility.slice(0, 3),
    };
  };
  const open = [], semi = { w: [], b: [] };
  for (let f = 0; f < 8; f++) {
    if (!files.w[f] && !files.b[f]) open.push(fileName(f));
    else if (!files.w[f]) semi.w.push(fileName(f));
    else if (!files.b[f]) semi.b.push(fileName(f));
  }
  // Centre control: attackers of d4, e4, d5, e5.
  const centre = { w: 0, b: 0 };
  for (const sq of ['d4', 'e4', 'd5', 'e5']) { centre.w += c.attackers(sq, 'w').length; centre.b += c.attackers(sq, 'b').length; }
  return { white: side('w'), black: side('b'), openFiles: open, halfOpenFilesFor: { white: semi.w, black: semi.b }, centreControl: centre };
}

/** How the game went: the player's reviewed moves, the eval curve and simple style statistics. */
function gameFacts(ctx) {
  const sans = ctx.historySan || [];
  if (!sans.length) return null;
  const c = new Chess();
  const moves = [];
  for (const s of sans) { try { moves.push(c.move(s)); } catch { break; } }
  const mine = moves.filter((m) => m.color === ctx.playerColor);
  const stat = (f) => (mine.length ? Math.round((100 * mine.filter(f).length) / mine.length) : 0);
  const castle = mine.findIndex((m) => m.flags.includes('k') || m.flags.includes('q'));
  const earlyQueen = mine.slice(0, 6).filter((m) => m.piece === 'q').length;
  const uciList = moves.map((m) => m.from + m.to + (m.promotion || ''));
  const opening = findOpening(uciList, 'en');
  const reviews = (ctx.reviews || []).filter(Boolean).map((r) => ({
    move: `${r.moveNumber}${r.color === 'w' ? '.' : '...'}${r.san}`,
    verdict: r.classification,
    engineBest: r.best?.san && r.best.san !== r.san ? r.best.san : undefined,
    winChanceLost: r.winBefore != null && r.winAfter != null ? Math.max(0, Math.round(r.winBefore - r.winAfter)) : undefined,
    themes: r.themes?.length ? r.themes : undefined,
  }));
  const counts = {};
  for (const r of reviews) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
  return {
    opening: opening ? opening.name : null,
    playerMoves: mine.length,
    style: {
      capturesPct: stat((m) => m.captured), checksPct: stat((m) => m.san.includes('+')), pawnMovesPct: stat((m) => m.piece === 'p'),
      queenMovesInFirst6: earlyQueen, castledOnMove: castle >= 0 ? castle + 1 : null,
    },
    verdictCounts: counts,
    playerMoveReviews: reviews.slice(-14),
    evalCurveWhite: (ctx.evals || []).slice(-20),
  };
}

/** Everything Claude gets about the position and the game, computed before the question is sent. */
export async function buildChatContext(coach, ctx) {
  const fen = ctx.fen;
  const c = I.loadChess(fen);
  const stm = c.turn();
  const player = ctx.playerColor || stm;
  const legal = c.moves().length;
  const out = {
    fen, sideToMove: stm === 'w' ? 'White' : 'Black', playerColor: player === 'w' ? 'White' : 'Black',
    playerToMove: stm === player, moveNumber: Number(String(fen).split(' ')[5]) || 1,
    phase: phaseOf(c, (Number(String(fen).split(' ')[5]) - 1) * 2 + (stm === 'w' ? 1 : 2)),
    inCheck: c.inCheck(), checkmate: c.isCheckmate(), stalemate: c.isStalemate(), legalMoves: legal,
  };
  if (legal) {
    const An = await deep(coach, fen, 3);
    const lines = (An && An.lines) || [];
    out.engineDepth = An?.depth ?? null;
    out.evaluation = evalText(evalOf(lines[0], stm));
    out.winChanceSideToMove = lines[0] ? Math.round(I.scoreWin(I.lineScore(lines[0]))) : null;
    out.candidates = lines.map((l) => {
      const pv = l.pv && l.pv.length ? l.pv : [l.move];
      return { line: annotateLine(fen, pv, player, 4, true).map((x) => x.san), evaluation: evalText(evalOf(l, stm)) };
    });
    const pv0 = lines[0] ? (lines[0].pv && lines[0].pv.length ? lines[0].pv : [lines[0].move]) : [];
    out.mainLineExplained = annotateLine(fen, pv0, player, LINE_PLIES);
    out.opponentExpectedMoves = out.mainLineExplained.filter((x) => x.by === 'opponent').slice(0, 4).map((x) => `${x.san}: ${x.does}`);
  }
  // What the opponent of the side to move would do with a free move: their idea / threat.
  const nm = !c.inCheck() ? withTurn(fen, I.opp(stm)) : null;
  if (nm && nm.moves().length) {
    try {
      const T = await deep(coach, nm.fen(), 1, THREAT_MS);
      const tl = T?.lines?.[0];
      if (tl) {
        const pv = tl.pv && tl.pv.length ? tl.pv : [tl.move];
        const ann = annotateLine(nm.fen(), pv, player, 4);
        const before = evalOf(T.lines[0], I.opp(stm));
        out.threatIfSideToMovePasses = { by: I.opp(stm) === 'w' ? 'White' : 'Black', line: ann.map((x) => `${x.san}: ${x.does}`), evaluationThen: evalText(before) };
      }
    } catch { /* optional */ }
  }
  out.hanging = { sideToMove: hangingPieces(fen, stm, 1), opponent: hangingPieces(fen, I.opp(stm), 1) };
  out.structure = positionalFacts(c);
  out.game = gameFacts({ ...ctx, playerColor: player });
  if (ctx.variation) {
    const v = ctx.variation;
    out.exploredVariation = {
      startedFromFen: v.startFen,
      movesFromThereToTheBoard: v.moves.map((san, i) => (v.verdicts?.[i] ? `${san} (${v.verdicts[i]})` : san)),
      allVariationsTried: String(v.tree || '').slice(0, 1500),
    };
  }
  return out;
}

/** The standing instructions plus the context, in the app's language. */
export function chatInstructions(context, { mode = 'game', lang = 'en', opponent = null } = {}) {
  const fr = lang === 'fr';
  const moves = context.historySan?.length ? formatLine(START_FEN, context.historySan, 'en') : '';
  const L = [];
  if (fr) {
    L.push('Tu es un coach d\'échecs expert et bienveillant, au niveau d\'un entraîneur de club fort. Tu tutoies le joueur, débutant ou intermédiaire, qui veut vraiment progresser.');
    L.push(mode === 'puzzle'
      ? 'Contexte : un problème d\'entraînement. Le joueur doit trouver la suite lui-même : guide-le vers l\'idée (quoi regarder, quelle pièce est faible, quel motif) sans jamais écrire le coup solution, sauf s\'il demande explicitement la solution.'
      : `Contexte : une partie contre l'ordinateur${opponent ? ` (${opponent})` : ''}.`);
  } else {
    L.push('You are an expert, friendly chess coach, at the level of a strong club trainer, talking to a beginner or intermediate player who really wants to improve.');
    L.push(mode === 'puzzle'
      ? 'Context: a training puzzle. The player must find the line: guide them toward the idea (what to look at, which piece is weak, which motif) without writing the solution move unless they explicitly ask for it.'
      : `Context: a game against the computer${opponent ? ` (${opponent})` : ''}.`);
  }
  if (moves) L.push(`Moves so far (English SAN): ${moves}`);
  if (context.analysis?.exploredVariation) {
    L.push(fr
      ? 'IMPORTANT : le joueur essaie une variante sur l\'échiquier. La position à l\'écran est celle de "fen", après les coups de "exploredVariation" joués à partir de "startedFromFen" ; ce ne sont pas des coups de la vraie partie. Toute l\'analyse porte sur cette position. Pour revenir plus tôt dans la variante, utilise analyse_line avec "after" (nombre de coups de la variante à garder, 0 = son début).'
      : 'IMPORTANT: the player is trying a variation on the board. The position on screen is "fen", reached by the moves of "exploredVariation" from "startedFromFen"; they are not moves of the real game. All the analysis is about this position. To go back earlier in the variation, call analyse_line with "after" (how many variation moves to keep, 0 = its start).');
  }
  L.push(`Analysis computed by Stockfish for the position on screen (JSON, English SAN, evaluations from White's view):\n${JSON.stringify(context.analysis)}`);
  const rules = fr ? [
    'Comment lire ces données : "mainLineExplained" est la meilleure suite du moteur, coup par coup, avec ce que fait chaque coup ("does"). "opponentExpectedMoves" sont les prochains coups attendus de l\'adversaire et pourquoi. "threatIfSideToMovePasses" est l\'idée de l\'adversaire s\'il pouvait jouer maintenant (sa menace). "candidates" sont les 3 meilleurs coups. "structure" donne pions, sécurité du roi, colonnes, pièces peu actives. "game" résume la partie : ouverture, style, verdict de chaque coup du joueur, courbe d\'évaluation.',
    'L\'ordinateur adverse peut être réglé plus faible que Stockfish : ses vrais coups peuvent différer de la ligne du moteur. Présente la ligne comme « le meilleur jeu », pas comme une certitude.',
    'Réponds en français, avec des mots simples, en 3 à 8 phrases (plus seulement si on te demande une analyse détaillée). Explique chaque terme technique.',
    'Pour tout coup, variante ou évaluation concrète, appuie-toi uniquement sur ces données et sur les outils. Si la question porte sur un coup ou une suite absente des données, appelle un outil (evaluate_move, analyse_line, best_moves, compare_moves, threats) avant de répondre. N\'invente jamais un coup, une variante ou une évaluation.',
    'Explique le pourquoi : l\'idée derrière les coups de l\'adversaire, le plan pour améliorer sa position (pièce peu active, faiblesse de pions, roi exposé, colonne ouverte), les motifs tactiques présents.',
    'Quand c\'est utile, relie à la partie : erreurs récurrentes, style de jeu, ce qu\'il faut retenir.',
    'Écris les coups en notation française (R, D, T, F, C ; les pions sans lettre). Les données sont en notation anglaise (K, Q, R, B, N) : convertis-les.',
  ] : [
    'How to read the data: "mainLineExplained" is the engine\'s best line, move by move, with what each move does ("does"). "opponentExpectedMoves" are the opponent\'s next expected moves and why. "threatIfSideToMovePasses" is the opponent\'s idea if they could move now (their threat). "candidates" are the 3 best moves. "structure" covers pawns, king safety, files and inactive pieces. "game" summarises the game: opening, style, verdict of each of the player\'s moves, eval curve.',
    'The computer opponent may be set weaker than Stockfish: its real moves can differ from the engine line. Present the line as "best play", not as a certainty.',
    'Answer in English, in plain words, in 3 to 8 sentences (more only when asked for a detailed analysis). Explain any chess term.',
    'For any concrete move, line or evaluation, rely only on this data and the tools. If the question is about a move or line not in the data, call a tool (evaluate_move, analyse_line, best_moves, compare_moves, threats) before answering. Never invent a move, variation or evaluation.',
    'Explain the why: the idea behind the opponent\'s moves, the plan to improve the position (inactive piece, pawn weakness, exposed king, open file), the tactical motifs present.',
    'When useful, connect to the game: recurring mistakes, playing style, what to remember.',
  ];
  L.push((fr ? 'Règles :\n' : 'Rules:\n') + rules.map((r) => `- ${r}`).join('\n'));
  return L.join('\n\n');
}

/* ------------------------------------------------------------------ tools */

function parseAny(chess, move) {
  const raw = String(move || '').trim().replace(/[!?]+$/, '').replace(/^0-0(-0)?$/, (x) => x.replace(/0/g, 'O'));
  if (!raw) return null;
  const tries = [];
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(raw)) tries.push({ from: raw.slice(0, 2), to: raw.slice(2, 4), promotion: raw[4]?.toLowerCase() });
  tries.push(raw);
  tries.push(raw.replace(/^[RDTFC]/, (x) => ({ R: 'K', D: 'Q', T: 'R', F: 'B', C: 'N' })[x]).replace(/=([DTFC])/, (_, x) => '=' + ({ D: 'Q', T: 'R', F: 'B', C: 'N' })[x]));
  for (const t of tries) { try { const m = chess.move(t); if (m) return m; } catch { /* next */ } }
  return null;
}

/** Engine tools bound to the position of the question. `run` handles cancellation. */
export function chatTools(coach, fen, playerColor, run, variation = null) {
  const stm = I.loadChess(fen).turn();
  return [
    {
      name: 'analyse_line',
      description: 'Plays a sequence of moves from the current position (SAN or UCI, English or French letters), then lets Stockfish evaluate the result. '
        + 'Returns what each move does, whether a move is illegal, the evaluation and the best continuation. Use it to check any "what if ... then ..." idea.',
      inputSchema: {
        type: 'object',
        properties: {
          moves: { type: 'array', items: { type: 'string' }, maxItems: 10 },
          ...(variation ? { after: { type: 'integer', minimum: 0, description: 'Start from the explored variation after this many of its moves (0 = its start) instead of the position on screen.' } } : {}),
        },
        required: ['moves'],
      },
      async execute(input, context) {
        let c = I.loadChess(fen);
        if (variation && Number.isInteger(input?.after)) {
          c = I.loadChess(variation.startFen);
          for (const san of variation.moves.slice(0, Math.max(0, input.after))) if (!parseAny(c, san)) break;
        }
        const played = [];
        for (const mv of (input?.moves || []).slice(0, 10)) {
          const before = I.loadChess(c.fen());
          const m = parseAny(c, mv);
          if (!m) return { played, illegal: String(mv), legalMovesHere: c.moves().slice(0, 40) };
          played.push({ san: m.san, by: m.color === playerColor ? 'player' : 'opponent', does: describeMove(before, m, c) });
        }
        if (c.isGameOver()) return { played, result: c.isCheckmate() ? 'checkmate' : 'draw' };
        const An = await run(context, () => deep(coach, c.fen(), 1, 1000));
        const l = An?.lines?.[0];
        return { played, evaluation: evalText(evalOf(l, c.turn())),
          bestContinuation: l ? annotateLine(c.fen(), l.pv?.length ? l.pv : [l.move], playerColor, 6).map((x) => `${x.san}: ${x.does}`) : [] };
      },
    },
    {
      name: 'evaluate_move',
      description: 'Judges one move in the current position: legality, verdict (best, good, mistake, blunder...), evaluation, the best reply and the line that follows.',
      inputSchema: { type: 'object', properties: { move: { type: 'string' } }, required: ['move'] },
      async execute(input, context) {
        const r = await run(context, () => coach.evaluateMove(fen, String(input?.move ?? '').slice(0, 12)));
        return { legal: r.legal, san: r.san, verdict: r.verdict, evaluation: evalText(r.evalWhite), engineBest: r.bestSan, bestReply: r.replySan,
          lineAfter: r.line?.slice(0, 8), comment: r.text?.slice(0, 400) };
      },
    },
    {
      name: 'best_moves',
      description: 'The N best moves for the side to move (1 to 5), each with its evaluation and a short explained line.',
      inputSchema: { type: 'object', properties: { count: { type: 'integer', minimum: 1, maximum: 5 } } },
      async execute(input, context) {
        const n = Math.max(1, Math.min(5, Number(input?.count) || 3));
        const An = await run(context, () => deep(coach, fen, n));
        return (An?.lines || []).map((l) => ({ evaluation: evalText(evalOf(l, stm)),
          line: annotateLine(fen, l.pv?.length ? l.pv : [l.move], playerColor, 5).map((x) => `${x.san}: ${x.does}`) }));
      },
    },
    {
      name: 'compare_moves',
      description: 'Compares 2 to 4 moves in the current position with the engine and returns each verdict and evaluation, best first.',
      inputSchema: { type: 'object', properties: { moves: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 } }, required: ['moves'] },
      async execute(input, context) {
        const res = [];
        for (const mv of (input?.moves || []).slice(0, 4)) {
          const r = await run(context, () => coach.evaluateMove(fen, String(mv).slice(0, 12)));
          res.push({ move: r.san || mv, legal: r.legal, verdict: r.verdict, evaluation: evalText(r.evalWhite), bestReply: r.replySan,
            cp: r.evalWhite ? (r.evalWhite.mate != null ? Math.sign(r.evalWhite.mate) * 100000 : r.evalWhite.cp) : null });
        }
        const sign = stm === 'w' ? 1 : -1;
        return res.sort((a, b) => sign * ((b.cp ?? -1e9 * sign) - (a.cp ?? -1e9 * sign))).map(({ cp, ...x }) => x);
      },
    },
    {
      name: 'threats',
      description: 'What a side threatens: its best move if it could play now, explained, plus pieces it could win. side: "player" or "opponent".',
      inputSchema: { type: 'object', properties: { side: { type: 'string', enum: ['player', 'opponent'] } }, required: ['side'] },
      async execute(input, context) {
        const color = input?.side === 'player' ? playerColor : I.opp(playerColor);
        const t = withTurn(fen, color);
        if (!t) return { note: 'That side cannot move now (the other king is in check).' };
        const An = await run(context, () => deep(coach, t.fen(), 1, THREAT_MS));
        const l = An?.lines?.[0];
        return { side: color === 'w' ? 'White' : 'Black', winnablePieces: hangingPieces(fen, I.opp(color), 1),
          bestIdea: l ? annotateLine(t.fen(), l.pv?.length ? l.pv : [l.move], playerColor, 4).map((x) => `${x.san}: ${x.does}`) : [],
          evaluationIfFreeMove: evalText(evalOf(l, color)) };
      },
    },
  ];
}

/* ------------------------------------------------------------------ answer check */

const MOVE_TOKEN = /(?<![A-Za-z0-9])(O-O(?:-O)?|0-0(?:-0)?|[KQRBNDTFC][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBNDTFC])?|[a-h]x[a-h][1-8](?:=[QRBNDTFC])?|[a-h][1-8]=[QRBNDTFC])[+#]?(?![A-Za-z0-9])/g;

/**
 * Piece moves and captures named in `text` that neither side can play now and that are not among the
 * known moves (those already played in the game, engine lines, tool results). Plain squares like
 * "e4" are not checked.
 */
export function unknownMoves(text, fen, knownSans) {
  const known = new Set();
  const norm = (s) => String(s).replace(/[+#!?]/g, '').replace(/^0-0(-0)?$/, (x) => x.replace(/0/g, 'O'));
  for (const s of knownSans) { known.add(norm(s)); known.add(norm(localizeSan(s, 'fr'))); }
  const c = I.loadChess(fen);
  // Both sides: an answer often speaks of what the opponent could play.
  for (const position of [c, withTurn(fen, I.opp(c.turn()))]) {
    if (!position) continue;
    for (const m of position.moves()) { known.add(norm(m)); known.add(norm(localizeSan(m, 'fr'))); }
  }
  const bad = [];
  for (const [tok] of String(text).matchAll(MOVE_TOKEN)) {
    const t = norm(tok);
    if (known.has(t)) continue;
    // Accept disambiguation-free variants (Nbd2 vs Nd2).
    const loose = t.replace(/^([KQRBNDTFC])[a-h1-8](?=x?[a-h][1-8])/, '$1');
    if ([...known].some((k) => k.replace(/^([KQRBNDTFC])[a-h1-8](?=x?[a-h][1-8])/, '$1') === loose)) continue;
    if (!bad.includes(tok)) bad.push(tok);
  }
  return bad;
}

/** Every SAN appearing in a JSON-able value (lines in the context or tool results). */
export function collectSans(value, into = new Set()) {
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') {
      for (const [tok] of v.matchAll(MOVE_TOKEN)) into.add(tok);
      for (const part of v.split(/[\s:,]+/)) if (/^(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?$/.test(part)) into.add(part);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);
  return into;
}

export { evalText as _evalText, annotateLine as _annotateLine, positionalFacts as _positionalFacts, gameFacts as _gameFacts };
