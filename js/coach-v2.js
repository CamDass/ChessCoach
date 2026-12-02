// Coach Version 2: strategy step (never reveals the move), move evaluation, position facts,
// chat prompt and offline answers. Installed on Coach.prototype by js/coach.js.

import { Chess } from '../vendor/chess.js';
import { localizeSan } from './lang.js';
import { findOpening } from './openings.js';
import { classLabel, weaknessLabel, render, A } from './coach-text.js';
import { t2, t2list, focusTitle, motifTargets, chatPromptText } from './coach-v2-text.js';
import {
  _internals as I, seeOnSquare, hangingPieces, detectFork, detectLineTactic, detectDiscovered, phaseOf, pvToSan, withTurn,
} from './coach.js';

export const FOCUSES = ['mate', 'defend', 'save-piece', 'win-material', 'tactic', 'trade', 'development', 'king-safety',
  'center', 'attack', 'pawns', 'endgame', 'improve-piece', 'calculate'];

const START_FEN = new Chess().fen();
const dist = (a, b) => {
  const [af, ar] = I.coords(a), [bf, br] = I.coords(b);
  return Math.max(Math.abs(af - bf), Math.abs(ar - br));
};
const plyOf = (fen, color) => (Number(String(fen).split(' ')[5]) - 1) * 2 + (color === 'w' ? 1 : 2);
const matDiff = (chess, color) => I.material(chess, color) - I.material(chess, I.opp(color));

/** Material won by `color` along a UCI line, measured after the opponent's replies (plies 2, 4, 6). */
function lineSwing(fen, pv, color, maxPlies = 6) {
  const c = I.loadChess(fen);
  const d0 = matDiff(c, color);
  let gain = 0, plies = 0, k = 0;
  for (const u of (pv || []).slice(0, maxPlies)) {
    if (!I.playUci(c, u)) break;
    k++;
    if (k % 2 === 0 || k === Math.min(pv.length, maxPlies)) {
      gain = matDiff(c, color) - d0;
      if (gain >= 2 && !plies) plies = k;
    }
  }
  return { gain, plies: plies || k };
}

/** Does `text` reveal the move (its SAN in either language or its destination square)? */
export function leaksMove(text, bm) {
  if (!bm || !text) return false;
  const core = bm.san.replace(/[+#]/g, '');
  if (core.length >= 2 && (text.includes(core) || text.includes(localizeSan(core, 'fr')))) return true;
  return new RegExp(`(^|[^a-z0-9])${bm.to}(?![0-9])`).test(text);
}
function dropLeaks(text, bm) {
  const parts = String(text).split(/(?<=[.!?])\s+/);
  return parts.filter((s) => !leaksMove(s, bm)).join(' ');
}

function parseMove(fen, move, lang) {
  const raw = String(move || '').trim().replace(/[!?]+$/, '');
  if (!raw) return null;
  const tryMove = (m) => { const c = I.loadChess(fen); try { return c.move(m); } catch { return null; } };
  if (/^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/.test(raw)) {
    const m = tryMove({ from: raw.slice(0, 2), to: raw.slice(2, 4), promotion: raw[4] ? raw[4].toLowerCase() : undefined });
    if (m) return m;
  }
  const fromFr = raw.replace(/^[RDTFC]/, (x) => ({ R: 'K', D: 'Q', T: 'R', F: 'B', C: 'N' })[x])
    .replace(/=([DTFC])$/, (_, x) => '=' + ({ D: 'Q', T: 'R', F: 'B', C: 'N' })[x]).replace(/^0-0(-0)?$/, (x) => x.replace(/0/g, 'O'));
  const en = raw.replace(/^0-0(-0)?$/, (x) => x.replace(/0/g, 'O'));
  const order = lang === 'fr' ? [fromFr, en] : [en, fromFr];
  for (const s of order) { const m = tryMove(s); if (m) return m; }
  return null;
}

function historyToUci(historySan) {
  const c = new Chess();
  const out = [];
  for (const s of historySan || []) {
    let m = null;
    try { m = c.move(s); } catch {
      try { m = c.move(String(s).replace(/^[RDTFC]/, (x) => ({ R: 'K', D: 'Q', T: 'R', F: 'B', C: 'N' })[x])); } catch { m = null; }
    }
    if (!m) break;
    out.push(m.from + m.to + (m.promotion || ''));
  }
  return out;
}

/** Number of safe moves of the piece on sq (destination not losing material at once). */
function safeMobility(fen, sq) {
  const c = I.loadChess(fen);
  let n = 0;
  for (const m of c.moves({ square: sq, verbose: true })) {
    c.move(m);
    if (seeOnSquare(c, m.to) === 0) n++;
    c.undo();
  }
  return n;
}

export function installV2(Coach) {
  Object.assign(Coach.prototype, {
    /** First advice step: what kind of thinking the position calls for, never the move itself. */
    async strategy(fen) {
      const lang = this.lang;
      const c = I.loadChess(fen);
      const me = c.turn();
      const them = I.opp(me);
      if (!c.moves().length) return { focus: 'calculate', title: focusTitle('calculate', lang), advice: t2('noMoves.advice', {}, lang), questions: [] };
      const An = await this._analyse(fen, 2);
      const lines = (An && An.lines) || [];
      const l0 = lines[0];
      const bestUci = (l0 && l0.move) || (An && An.bestMove);
      const after = I.loadChess(fen);
      const bm = bestUci ? I.playUci(after, bestUci) : null;
      if (!bm) return { focus: 'calculate', title: focusTitle('calculate', lang), advice: t2('generic.advice', {}, lang), questions: t2list('calc.q', lang) };
      const s0 = I.lineScore(l0);
      const w0 = I.scoreWin(s0);
      const w1 = lines[1] ? I.scoreWin(I.lineScore(lines[1])) : null;
      const onlyMove = w1 != null && w0 - w1 >= 20;
      const ply = plyOf(fen, me);
      const phase = phaseOf(c, ply);
      const pv = l0 && l0.pv && l0.pv.length ? l0.pv : [bestUci];
      const swing = lineSwing(fen, pv, me);
      const direct = I.captureGain(bm, after);
      const enemyK = I.kingSquare(c, them);
      const myK = I.kingSquare(c, me);

      let focus, advice, qKey;
      const set = (f, a, q) => { focus = f; advice = a; qKey = q; };

      if (s0.mate != null && s0.mate > 0) {
        let escapes = 0;
        const [kf, kr] = I.coords(enemyK);
        for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
          if (!df && !dr) continue;
          const f = kf + df, r = kr + dr;
          if (f < 0 || f > 7 || r < 0 || r > 7) continue;
          const sq = String.fromCharCode(97 + f) + (r + 1);
          const p = c.get(sq);
          if (p && p.color === them) continue;
          if (!c.isAttacked(sq, me)) escapes++;
        }
        set('mate', t2('mate.advice', { n: s0.mate, king: enemyK, escapes }, lang), 'mate.q');
      } else if (c.inCheck()) {
        set('defend', t2('check.advice', {}, lang), 'check.q');
      } else {
        // what would the opponent do if it were their move?
        const nm = withTurn(fen, them);
        let threat = { mate: null, gain: 0 };
        if (nm && nm.moves().length) {
          const T = await this._analyse(nm.fen(), 1);
          const tl = T && T.lines && T.lines[0];
          if (tl) {
            const ts = I.lineScore(tl);
            threat = { mate: ts.mate != null && ts.mate > 0 ? ts.mate : null, gain: lineSwing(nm.fen(), tl.pv || [tl.move], them).gain };
          }
        }
        const hanging = hangingPieces(fen, me, 2);
        const tactic = (() => {
          if (after.isCheckmate()) return null;
          const f = detectFork(after, bm.to);
          if (f) return { motif: 'fork', targets: f.targets };
          const lt = detectLineTactic(after, bm.to);
          if (lt) return { motif: lt.type, targets: [lt.front, lt.back] };
          const d = detectDiscovered(c, bm, after);
          if (d) return { motif: 'discovered-attack', targets: [d.target] };
          return null;
        })();
        const gain = Math.max(swing.gain, direct);
        if (gain >= 2 && tactic) {
          set('tactic', t2('tactic.advice', { motif: tactic.motif, gain, targets: motifTargets(tactic.targets, lang),
            motifTip: t2('tactic.' + tactic.motif, {}, lang) }, lang), 'tactic.q');
        } else if (gain >= 2 && bm.captured && direct >= 2) {
          const loose = hangingPieces(fen, them, 1).filter((h) => h.gain >= 2).length;
          set('win-material', t2('win.advice', { loose }, lang), 'win.q');
        } else if (gain >= 2) {
          set('calculate', t2('calc.advice', { gain, mine: Math.ceil(swing.plies / 2) }, lang), 'calc.q');
        } else if (threat.mate) {
          set('defend', t2('threatMate.advice', { n: threat.mate }, lang), 'threatMate.q');
        } else if (hanging.length) {
          const h = hanging[0];
          const saved = h.square === bm.from || !hangingPieces(after.fen(), me, 2).some((x) => x.square === h.square);
          if (saved) set('save-piece', t2('save.advice', { piece: h.type, sq: h.square, a: h.attackers, d: h.defenders }, lang), 'save.q');
          else set('calculate', t2('counter.advice', { piece: h.type, sq: h.square }, lang), 'counter.q');
        } else if (threat.gain >= 2) {
          set('defend', t2('threat.advice', { gain: threat.gain }, lang), 'threat.q');
        } else {
          const castle = bm.flags.includes('k') || bm.flags.includes('q');
          const und = phase === 'opening' ? undevelopedList(c, me) : [];
          const diff = matDiff(c, me);
          const nearKing = enemyK && phase !== 'endgame' && (bm.san.includes('+') || dist(bm.to, enemyK) <= 2) && w0 >= 55;
          if (castle) {
            const open = ['d', 'e'].some((f) => !hasPawnOnFile(c, f));
            set('king-safety', t2('castle.advice', { king: myK, open }, lang), 'castle.q');
          } else if (phase === 'opening' && (bm.piece === 'n' || bm.piece === 'b') && bm.from[1] === (me === 'w' ? '1' : '8')) {
            set('development', t2('dev.advice', { pieces: und }, lang), 'dev.q');
          } else if (phase === 'opening' && bm.piece === 'p' && 'cde'.includes(bm.from[0])) {
            set('center', t2('center.advice', {}, lang), 'center.q');
          } else if (phase === 'endgame') {
            const mine = I.passedPawns(c, me).sort((a, b) => b.rank - a.rank);
            const theirs = I.passedPawns(c, them).filter((p) => p.rank >= 5).sort((a, b) => b.rank - a.rank);
            if (theirs.length) set('endgame', t2('end.block.advice', { sq: theirs[0].square }, lang), 'end.q');
            else if (mine.length && bm.piece === 'p') set('endgame', t2('end.passer.advice', { sq: mine[0].square }, lang), 'end.q');
            else if (bm.piece === 'k') set('endgame', t2('end.king.advice', { king: myK }, lang), 'end.q');
            else set('endgame', t2('end.generic.advice', {}, lang), 'end.q');
          } else if (diff >= 3 && bm.captured && Math.abs(direct) < 2) {
            set('trade', t2('trade.advice', { diff }, lang), 'trade.q');
          } else if (nearKing) {
            const attackers = I.allPieces(c, me).filter((p) => p.type !== 'k' && p.type !== 'p' && dist(p.square, enemyK) <= 3).length;
            set('attack', t2('attack.advice', { king: enemyK, attackers }, lang), 'attack.q');
          } else if (phase === 'opening' && und.length >= 2) {
            set('development', t2('dev.advice', { pieces: und }, lang), 'dev.q');
          } else if (bm.piece === 'p') {
            if ('de'.includes(bm.from[0]) && ply <= 30) set('center', t2('center.advice', {}, lang), 'center.q');
            else set('pawns', t2('pawns.advice', {}, lang), 'pawns.q');
          } else {
            const pieces = I.allPieces(c, me).filter((p) => p.type !== 'k' && p.type !== 'p')
              .map((p) => ({ ...p, mob: safeMobility(fen, p.square) })).sort((a, b) => a.mob - b.mob);
            const mover = pieces.find((p) => p.square === bm.from);
            const pick = mover && pieces.indexOf(mover) <= 1 ? mover : pieces[0];
            if (pick && pick.mob <= 3) set('improve-piece', t2('improve.advice', { piece: pick.type, sq: pick.square, mob: pick.mob }, lang), 'improve.q');
            else set('improve-piece', t2('improve.generic', {}, lang), 'improve.q');
          }
        }
      }
      let text = dropLeaks(advice, bm);
      if (!text) text = t2('generic.advice', {}, lang);
      let questions = t2list(qKey, lang).filter((q) => !leaksMove(q, bm));
      if (onlyMove && focus !== 'mate') questions = [...questions.slice(0, 3), t2('only.q', {}, lang)];
      return { focus, title: focusTitle(focus, lang), advice: text, questions };
    },

    /** Judge any move in a position (puzzle wrong moves, "what if I play ...?"). Stateless. */
    async evaluateMove(fen, move) {
      const lang = this.lang;
      const m = parseMove(fen, move, lang);
      if (!m) {
        return { legal: false, uci: null, san: null, verdict: null, evalWhite: null, bestSan: null, replySan: null,
          line: [], reply: null, text: t2('eval.illegal', { move: String(move ?? '') }, lang) };
      }
      const uci = m.from + m.to + (m.promotion || '');
      const { review, detail } = await this._assess({ fenBefore: fen, uci, historyUci: [] });
      return {
        legal: true, uci, san: m.san, verdict: review.classification, evalWhite: review.evalWhite,
        bestSan: review.best ? review.best.san : null, replySan: review.reply ? review.reply.san : null,
        line: detail.afterSans.slice(), reply: review.reply, text: render(detail.commentAtoms, this.lang),
      };
    },

    /** Plain JSON facts about a position, for the chat. */
    async positionFacts(fen) {
      const c = I.loadChess(fen);
      const me = c.turn();
      const legal = c.moves().length;
      const An = legal ? await this._analyse(fen, 2) : null;
      const sign = me === 'w' ? 1 : -1;
      const toWhite = (s) => (s.mate != null ? { cp: null, mate: s.mate * sign } : { cp: Math.round(s.cp * sign), mate: null });
      const lines = ((An && An.lines) || []).map((l) => {
        const s = I.lineScore(l);
        return { san: pvToSan(fen, l.pv && l.pv.length ? l.pv : [l.move], 1).sans[0] || null,
          line: pvToSan(fen, l.pv && l.pv.length ? l.pv : [l.move], 8).sans, evalWhite: toWhite(s) };
      });
      const hang = (color) => hangingPieces(fen, color, 1).map((h) => ({ square: h.square, piece: h.type, gain: h.gain, attackers: h.attackers, defenders: h.defenders }));
      const mw = I.material(c, 'w'), mb = I.material(c, 'b');
      const ply = plyOf(fen, me);
      return {
        fen, sideToMove: me, moveNumber: Number(String(fen).split(' ')[5]) || 1, phase: phaseOf(c, ply),
        inCheck: c.inCheck(), checkmate: c.isCheckmate(), stalemate: c.isStalemate(), legalMoves: legal,
        material: { white: mw, black: mb, diff: mw - mb },
        threatsAgainstSideToMove: hang(me), loosePiecesOfOpponent: hang(I.opp(me)),
        eval: lines[0] ? lines[0].evalWhite : null,
        winChanceSideToMove: lines[0] ? Math.round(I.scoreWin(I.lineScore((An.lines || [])[0]))) : null,
        topLines: lines,
      };
    },

    /** Standing instructions for an LLM chat about the position. */
    buildChatPrompt({ facts = null, historySan = [], playerColor = 'w', mode = 'game' } = {}) {
      return chatPromptText({ facts, historySan, playerColor, mode, startFen: START_FEN }, this.lang);
    },

    /** Offline answer (no LLM): recognises common questions in English and French. */
    async answerQuestion(question, { fen, historySan = [], playerColor = null, mode = 'game', lastReview = null } = {}) {
      const lang = this.lang;
      const q = String(question || '').toLowerCase().normalize('NFC');
      const c = fen ? I.loadChess(fen) : null;
      const side = playerColor || (c ? c.turn() : 'w');
      const say = (key, p) => ({ text: t2(key, p, lang) });

      // "is Nf3 good?", "what if I play e4", "est-ce que Cf3 est bon", "et si je joue e4"
      const moveTok = String(question || '').match(/\b(O-O(-O)?|0-0(-0)?|[KQRBNDTFC]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBNDTFC])?[+#]?|[a-h][1-8][a-h][1-8][qrbn]?)(?=[\s?!.,;:]|$)/);
      const asksMove = /\b(good|bad|play|playable|what if|how about|is|bon|bien|mauvais|jouer|joue|si je)\b/i.test(q);
      if (c && moveTok && asksMove) {
        const ev = await this.evaluateMove(fen, moveTok[0]);
        if (!ev.legal) return say('ans.eval.illegal', { move: moveTok[0] });
        return say('ans.eval', { san: ev.san, label: classLabel(ev.verdict, lang), text: ev.text });
      }
      if (c && /(best move|which move should|tell me the move|give me the move|meilleur coup|quel coup (dois|faut)|donne(-| )moi le coup|la solution|solution)/i.test(q)) {
        const h = await this.hint(fen);
        return h ? { text: h.text } : say('ans.unknown');
      }
      if (c && /(threat|threaten|what does (he|she|it|the bot|my opponent) want|danger|menace|que veut|qu'est-ce qu'il veut|danger)/i.test(q)) {
        if (c.inCheck()) return say('ans.threat.check');
        const nm = withTurn(fen, I.opp(c.turn()));
        if (nm && nm.moves().length) {
          const T = await this._analyse(nm.fen(), 1);
          const tl = T && T.lines && T.lines[0];
          if (tl) {
            const ts = I.lineScore(tl);
            if (ts.mate != null && ts.mate > 0 && ts.mate <= 5) return say('ans.threat.mate', { n: ts.mate });
          }
        }
        const h = hangingPieces(fen, c.turn(), 1)[0];
        if (h) return say('ans.threat.material', { gain: h.gain, piece: h.type, sq: h.square, a: h.attackers, d: h.defenders });
        return say('ans.threat.none');
      }
      if (/(last move|my move|previous move|why .*(bad|mistake|blunder)|was .* (bad|mistake)|dernier coup|mon coup|pourquoi.*(mauvais|erreur|gaffe))/i.test(q)) {
        // in a puzzle, never fall back to the game's reviews
        const r = lastReview || (mode === 'puzzle' ? null : [...this.reviews.values()].sort((a, b) => b.ply - a.ply)[0]);
        if (!r || !r.san) return say('ans.last.none');
        const d = r.ply != null && !lastReview ? this._details.get(r.ply) : null;
        const comment = d ? render(d.commentAtoms, lang) : (r.comment || '');
        const cls = r.classification || 'mistake';
        const bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(cls);
        return say(bad ? 'ans.last.bad' : 'ans.last.good', { move: { n: r.moveNumber ?? null, c: r.color, san: r.san }, label: classLabel(cls, lang), comment });
      }
      if (c && /(who is winning|who's winning|winning|evaluation|eval|score|ahead|qui gagne|qui est mieux|évaluation|avantage|je gagne)/i.test(q)) {
        const An = await this._analyse(fen, 2);
        const l0 = An && An.lines && An.lines[0];
        if (!l0) return say('ans.unknown');
        const s = I.lineScore(l0);
        const sign = c.turn() === 'w' ? 1 : -1;
        const winTurn = I.scoreWin(s);
        const win = side === c.turn() ? winTurn : 100 - winTurn;
        return say('ans.winning', { mate: s.mate != null ? s.mate * sign : null, cp: s.mate != null ? 0 : s.cp * sign, win,
          you: t2('ans.you', { side }, lang) });
      }
      if (/(opening|ouverture)/i.test(q)) {
        const o = findOpening(historyToUci(historySan), lang);
        return o ? say('ans.opening', { name: o.name, idea: o.idea, gender: o.gender }) : say('ans.opening.none');
      }
      if (/(improve|get better|progress|learn|stronger|progresser|améliorer|m'améliorer|apprendre|devenir meilleur)/i.test(q)) {
        const s = this.summary({ result: null });
        const key = s.weaknessKeys[0];
        const step = key && !key.startsWith('phase') && key !== 'blunders' ? render(A('th', { id: key, f: 'step' }), lang) : '';
        return say('ans.improve', { weak: key ? weaknessLabel(key, lang) : null, step });
      }
      if (c && /(what should i|what do i do|what now|plan|idea|help|hint|advice|strategy|que dois|que faire|quoi faire|quoi jouer|aide|conseil|idée|stratégie|plan)/i.test(q)) {
        const st = await this.strategy(fen);
        return { text: [st.title + '.', st.advice, ...st.questions.slice(0, 2)].join(' ') };
      }
      return say('ans.unknown');
    },
  });
}

function undevelopedList(chess, color) {
  const home = color === 'w' ? { b1: 'n', g1: 'n', c1: 'b', f1: 'b' } : { b8: 'n', g8: 'n', c8: 'b', f8: 'b' };
  return Object.entries(home).filter(([sq, t]) => { const p = chess.get(sq); return p && p.type === t && p.color === color; })
    .map(([sq, t]) => ({ type: t, square: sq }));
}
function hasPawnOnFile(chess, f) {
  return [1, 2, 3, 4, 5, 6, 7, 8].some((r) => { const p = chess.get(f + r); return p && p.type === 'p'; });
}
