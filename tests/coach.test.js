import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import {
  Coach, winPercent, moveAccuracy, gameAccuracy, classifyLoss, seeOnSquare, hangingPieces, detectFork,
  detectLineTactic, detectDiscovered, isBackRankMate, pvToSan, formatLine, CLASSIFICATIONS, LABELS, BOT_IDS,
} from '../js/coach.js';
import { OPENINGS, isBookHistory, findOpening } from '../js/openings.js';

/* ------------------------------------------------------------ helpers */

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const START = new Chess().fen();
const key = (fen) => fen.split(' ').slice(0, 4).join(' ');
const uciOf = (m) => m.from + m.to + (m.promotion || '');
function play(fen, uci) {
  const c = new Chess(fen);
  c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return c.fen();
}
function fenAfterHistory(hist) {
  const c = new Chess();
  for (const u of hist) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  return c.fen();
}
function matDiff(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}

/**
 * Deterministic fake engine. Explicit overrides by FEN; otherwise a 2-ply material search:
 * score(move) = material after the move minus the opponent's best static exchange.
 */
function fakeEngine(overrides = {}, { delay = 0 } = {}) {
  const calls = [];
  const analyse = async (fen, opts = {}) => {
    calls.push({ fen, opts });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const o = overrides[key(fen)];
    if (o) {
      if (o.reject) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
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
function bestCaptureUci(chess, sq) {
  const caps = chess.moves({ verbose: true }).filter((m) => m.to === sq).sort((a, b) => VAL[a.piece] - VAL[b.piece]);
  return caps.length ? uciOf(caps[0]) : null;
}

/** Review a move given a history (array of UCI moves from the start). */
async function reviewHistory(coach, hist) {
  const fenBefore = fenAfterHistory(hist.slice(0, -1));
  return coach.reviewMove({ fenBefore, uci: hist[hist.length - 1], historyUci: hist });
}

/* ------------------------------------------------------------ openings */

describe('openings book', () => {
  test('every line is legal from the start position', () => {
    assert.ok(OPENINGS.length >= 40);
    for (const o of OPENINGS) {
      const c = new Chess();
      for (const u of o.moves) {
        assert.doesNotThrow(() => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }), `${o.name}: ${u}`);
      }
      assert.ok(o.name && o.idea && o.idea.length < 140, o.name);
    }
  });
  test('book detection and names', () => {
    assert.equal(isBookHistory(['e2e4', 'e7e5', 'g1f3']), true);
    assert.equal(isBookHistory(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f3g5']), false);
    assert.equal(isBookHistory([]), false);
    assert.equal(findOpening(['e2e4', 'c7c5']).name, 'Sicilian Defense');
    assert.equal(findOpening(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']).name, 'Ruy Lopez');
    assert.equal(findOpening(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'g8f6']).name, 'Ruy Lopez: Berlin Defense');
    assert.equal(findOpening(['d2d4', 'g8f6', 'c2c4', 'e7e6', 'b1c3', 'f8b4']).name, 'Nimzo-Indian Defense');
    assert.equal(findOpening(['h2h4']), null);
  });
});

/* ------------------------------------------------------------ maths */

describe('evaluation maths', () => {
  test('win percent is symmetric and bounded', () => {
    assert.equal(Math.round(winPercent(0)), 50);
    assert.ok(Math.abs(winPercent(300) + winPercent(-300) - 100) < 1e-9);
    assert.ok(winPercent(5000) <= 100 && winPercent(-5000) >= 0);
    assert.ok(winPercent(200) > winPercent(100));
  });
  test('accuracy', () => {
    assert.equal(Math.round(moveAccuracy(50, 50)), 100);
    assert.ok(moveAccuracy(60, 30) < 40);
    assert.ok(moveAccuracy(60, 55) > 75);
    assert.equal(gameAccuracy([]), null);
    assert.ok(gameAccuracy([100, 100, 10]) < (210 / 3)); // harmonic part punishes the blunder
  });
  test('loss thresholds', () => {
    assert.equal(classifyLoss(1), 'excellent');
    assert.equal(classifyLoss(3), 'good');
    assert.equal(classifyLoss(7), 'inaccuracy');
    assert.equal(classifyLoss(15), 'mistake');
    assert.equal(classifyLoss(35), 'blunder');
  });
  test('labels cover every classification', () => {
    for (const c of CLASSIFICATIONS) assert.ok(LABELS[c]);
    assert.deepEqual(BOT_IDS, ['pip', 'mia', 'leo', 'nora', 'viktor', 'sofia', 'max']);
  });
});

/* ------------------------------------------------------------ motif detectors */

describe('motif detectors', () => {
  test('static exchange: defended vs undefended', () => {
    // black to move; e5 pawn attacked by Nf3, undefended
    assert.equal(hangingPieces('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', 'b')[0].square, 'e5');
    // after ...Nc6 it is defended: nothing hangs
    assert.equal(hangingPieces('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'b').length, 0);
    assert.equal(hangingPieces(START, 'w').length, 0);
    // rook attacked by a pawn but defended: still loses the exchange (5 - 1 = 4)
    const c = new Chess('4k3/8/8/3p4/4R2R/8/8/4K3 b - - 0 1');
    assert.equal(seeOnSquare(c, 'e4'), 4);
  });
  test('fork: knight on king and rook', () => {
    const f = detectFork(new Chess('4k3/8/8/8/8/8/2n5/R3K3 w - - 0 1'), 'c2');
    assert.ok(f);
    assert.deepEqual(f.targets.map((t) => t.type).sort(), ['k', 'r']);
  });
  test('fork negative: the forking knight can be taken', () => {
    assert.equal(detectFork(new Chess('4k3/8/8/8/8/8/2n5/R2K4 w - - 0 1'), 'c2'), null);
  });
  test('fork negative: only one target', () => {
    assert.equal(detectFork(new Chess('4k3/8/8/8/8/8/2n5/4K3 w - - 0 1'), 'c2'), null);
  });
  test('pin and skewer', () => {
    const pin = detectLineTactic(new Chess('4k3/8/8/8/1b6/2N5/8/4K3 w - - 0 1'), 'b4');
    assert.equal(pin.type, 'pin');
    assert.equal(pin.absolute, true);
    assert.equal(pin.front.square, 'c3');
    const sk = detectLineTactic(new Chess('q7/8/8/k7/8/8/8/R3K3 b - - 0 1'), 'a1');
    assert.equal(sk.type, 'skewer');
    assert.equal(sk.back.square, 'a8');
  });
  test('pin negative: nothing behind', () => {
    assert.equal(detectLineTactic(new Chess('4k3/8/8/8/1b6/2N5/8/5K2 w - - 0 1'), 'b4'), null);
  });
  test('discovered check', () => {
    const before = new Chess('4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1');
    const after = new Chess(before.fen());
    const mv = after.move({ from: 'e4', to: 'c5' });
    const d = detectDiscovered(before, mv, after);
    assert.ok(d && d.check && d.slider.square === 'e1');
    const after2 = new Chess(before.fen());
    const mv2 = after2.move({ from: 'a1', to: 'b1' });
    assert.equal(detectDiscovered(before, mv2, after2), null);
  });
  test('back-rank mate', () => {
    const c = new Chess('6k1/5ppp/8/8/8/8/5PPP/r5K1 w - - 0 1');
    assert.equal(c.isCheckmate(), true);
    assert.equal(isBackRankMate(c), true);
    assert.equal(isBackRankMate(new Chess(START)), false);
  });
  test('pv to SAN and line formatting', () => {
    const { sans } = pvToSan(START, ['e2e4', 'e7e5', 'g1f3', 'zzzz', 'b8c6']);
    assert.deepEqual(sans, ['e4', 'e5', 'Nf3']);
    assert.equal(formatLine(START, sans), '1.e4 e5 2.Nf3');
    const fen = play(START, 'e2e4');
    assert.equal(formatLine(fen, ['e5', 'Nf3']), '1...e5 2.Nf3');
  });
});

/* ------------------------------------------------------------ move review */

describe('reviewMove: classification and explanations', () => {
  test('hanging the moved piece (bishop to a6)', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    coach.reset({ playerColor: 'w', botId: 'leo' });
    const r = await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    assert.ok(['mistake', 'blunder'].includes(r.classification), r.classification);
    assert.ok(r.themes.includes('hung-piece'));
    assert.match(r.comment, /bishop on a6/);
    assert.match(r.comment, /not protected/);
    assert.equal(r.reply.san, 'bxa6');
    assert.equal(r.ply, 5);
    assert.equal(r.moveNumber, 3);
    assert.equal(r.color, 'w');
    assert.ok(r.winBefore > r.winAfter);
    assert.ok(r.cpLoss > 100);
    assert.ok(r.accuracy < 50);
  });

  test('removing a defender', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore: '4k3/8/8/2b5/3N4/8/8/3QK3 w - - 0 1', uci: 'd1b1' });
    assert.ok(r.themes.includes('hung-piece'), r.themes.join());
    assert.match(r.comment, /queen was protecting the knight on d4/);
  });

  test('ignoring a threat', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore: '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1', uci: 'e1e2' });
    assert.ok(r.themes.includes('ignored-threat'), r.themes.join());
    assert.match(r.comment, /already under attack/);
  });

  test('losing capture (Bxf7+ Kxf7)', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await reviewHistory(coach, ['e2e4', 'e7e5', 'f1c4', 'g8f6', 'c4f7']);
    assert.ok(r.themes.includes('bad-trade'), r.themes.join());
    assert.match(r.comment, /capture loses material/);
    assert.notEqual(r.classification, 'brilliant');
  });

  test('allowing a fork', async () => {
    const fenBefore = '4k3/8/8/8/3n4/8/8/1R2K3 w - - 0 1';
    const fenAfter = play(fenBefore, 'b1a1');
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'e1d2', pv: ['e1d2'], cp: 0 }, { move: 'e1f2', cp: 0 }] },
      [key(fenAfter)]: { lines: [{ move: 'd4c2', pv: ['d4c2', 'e1d2', 'c2a1'], cp: 500 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'b1a1' });
    assert.equal(r.classification, 'blunder');
    assert.ok(r.themes.includes('fork'));
    assert.match(r.comment, /fork/);
    assert.match(r.comment, /king and rook on a1/);
    assert.deepEqual(r.reply, { uci: 'd4c2', san: 'Nc2+' });
    assert.deepEqual(r.evalWhite, { cp: -500, mate: null });
  });

  test('allowing a pin', async () => {
    const fenBefore = '4k3/8/8/2b5/8/2N5/8/5K2 w - - 0 1';
    const fenAfter = play(fenBefore, 'f1e1');
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'f1g2', pv: ['f1g2'], cp: 20 }, { move: 'f1f2', cp: 15 }] },
      [key(fenAfter)]: { lines: [{ move: 'c5b4', pv: ['c5b4', 'e1d2'], cp: 150 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'f1e1' });
    assert.ok(r.themes.includes('pin'), r.themes.join());
    assert.match(r.comment, /pins your knight on c3 to your king/);
  });

  test('allowing a back-rank mate', async () => {
    // the bishop leaves a3, opening the a-file; nothing can block on the first rank afterwards
    const fenBefore = 'r5k1/5ppp/8/8/8/B7/5PPP/6K1 w - - 0 1';
    const fenAfter = play(fenBefore, 'a3c5');
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'h2h3', pv: ['h2h3', 'a8a2'], cp: 0 }, { move: 'g2g3', cp: -10 }] },
      [key(fenAfter)]: { lines: [{ move: 'a8a1', pv: ['a8a1'], mate: 1 }] },
    });
    const coach = new Coach({ analyse });
    coach.reset({ playerColor: 'w' });
    const r = await coach.reviewMove({ fenBefore, uci: 'a3c5' });
    assert.equal(r.classification, 'blunder');
    assert.ok(r.themes.includes('allowed-mate'));
    assert.ok(r.themes.includes('back-rank'));
    assert.match(r.comment, /Ra1#, which is checkmate/);
    assert.deepEqual(r.evalWhite, { cp: null, mate: -1 });
    assert.equal(r.winAfter, 0);
    const adv = coach.nextAdvice();
    assert.ok(adv);
    assert.equal(adv.severity, 'critical');
    assert.equal(adv.fen, fenBefore);
    assert.deepEqual(adv.arrow, { from: 'h2', to: 'h3' });
    assert.ok(adv.drill.length > 10);
  });

  test('missed mate in one becomes a miss with immediate advice', async () => {
    const fenBefore = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'a1a8', pv: ['a1a8'], mate: 1 }, { move: 'h2h3', pv: ['h2h3'], cp: 450 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'h2h3' });
    assert.equal(r.classification, 'miss');
    assert.ok(r.themes.includes('missed-mate'));
    assert.match(r.comment, /checkmate in one with Ra8#/);
    const adv = coach.nextAdvice();
    assert.equal(adv.kind, 'missed-mate');
    assert.deepEqual(adv.arrow, { from: 'a1', to: 'a8' });
  });

  test('delivering checkmate', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', uci: 'a1a8' });
    assert.equal(r.classification, 'best');
    assert.deepEqual(r.evalWhite, { cp: null, mate: 0 });
    assert.equal(r.winAfter, 100);
    assert.equal(r.comment, 'Checkmate!');
    // black delivering mate: same convention
    const r2 = await coach.reviewMove({ fenBefore: 'r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', uci: 'a8a1' });
    assert.deepEqual(r2.evalWhite, { cp: null, mate: 0 });
    assert.equal(r2.winAfter, 100);
  });

  test('missing free material is a miss', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', uci: 'e1e2' });
    assert.equal(r.classification, 'miss');
    assert.ok(r.themes.includes('missed-material'));
    assert.match(r.comment, /won the knight on c5 with Rxc5/);
    assert.equal(r.best.san, 'Rxc5');
  });

  test('winning free material is praised as won material', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', uci: 'c1c5' });
    assert.equal(r.classification, 'best');
    assert.ok(r.themes.includes('won-material'));
    assert.match(r.comment, /won material/);
  });

  test('missing a fork', async () => {
    // Knight e5-d7?? no: white knight on e4 can fork king g5? Use: Nc7+ forks king e8 and rook a8.
    const fenBefore = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'b5c7', pv: ['b5c7', 'e8d7', 'c7a8'], cp: 500 }, { move: 'e1d2', cp: 0 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'e1d2' });
    assert.ok(r.themes.includes('missed-fork'), r.themes.join());
    assert.match(r.comment, /Nc7\+ would have forked the king and rook on a8/);
  });

  test('book move, forced move, cache reuse', async () => {
    const eng = fakeEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const r = await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3']);
    assert.equal(r.classification, 'book');
    assert.match(r.comment, /King's Knight Opening/);
    // forced: only Kxb2 is legal; no engine call on the position before
    const fenBefore = 'k7/8/8/8/8/8/1q6/K7 w - - 0 1';
    const before = eng.calls.length;
    const f = await coach.reviewMove({ fenBefore, uci: 'a1b2' });
    assert.equal(f.classification, 'forced');
    assert.equal(f.accuracy, 100);
    assert.ok(!eng.calls.slice(before).some((c) => key(c.fen) === key(fenBefore)));
  });

  test('brilliant: sound Greek-gift sacrifice', async () => {
    const fenBefore = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'd3h7', pv: ['d3h7', 'g8h7', 'f3g5'], cp: 250 }, { move: 'e1g1', pv: ['e1g1'], cp: 30 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'd3h7' });
    assert.equal(r.classification, 'brilliant');
    assert.match(r.comment, /sacrifice/);
  });

  test('brilliant negative: the same sacrifice when the engine refutes it', async () => {
    const fenBefore = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'e1g1', pv: ['e1g1'], cp: 30 }, { move: 'a2a3', cp: 20 }] },
      [key(play(fenBefore, 'd3h7'))]: { lines: [{ move: 'g8h7', pv: ['g8h7'], cp: 250 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'd3h7' });
    assert.notEqual(r.classification, 'brilliant');
    assert.ok(['mistake', 'blunder'].includes(r.classification));
  });

  test('great: the only good move, but not a simple recapture', async () => {
    const fenBefore = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'e1d2', pv: ['e1d2', 'e8d7'], cp: 200 }, { move: 'e1f1', pv: ['e1f1'], cp: -300 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'e1d2' });
    assert.equal(r.classification, 'great');
    assert.match(r.comment, /only move/);
    // recapture: 1.e4 d5 2.exd5 Qxd5 — Qxd5 is "only move" by numbers but a plain recapture
    const hist = ['e2e4', 'd7d5', 'e4d5', 'd8d5'];
    const fb = fenAfterHistory(hist.slice(0, -1));
    const { analyse: a2 } = fakeEngine({
      [key(fb)]: { lines: [{ move: 'd8d5', pv: ['d8d5', 'b1c3'], cp: 0 }, { move: 'g8f6', pv: ['g8f6'], cp: -100 }] },
    });
    const c2 = new Coach({ analyse: a2 });
    c2.reset({ playerColor: 'b' });
    const r2 = await c2.reviewMove({ fenBefore: fb, uci: 'd8d5', historyUci: hist });
    assert.ok(['best', 'book'].includes(r2.classification), r2.classification);
  });

  test('opening principles: early queen and same piece twice', async () => {
    const histQ = ['e2e4', 'e7e5', 'd1h5'];
    const fbQ = fenAfterHistory(histQ.slice(0, -1));
    const { analyse } = fakeEngine({
      [key(fbQ)]: { lines: [{ move: 'g1f3', pv: ['g1f3', 'b8c6'], cp: 30 }, { move: 'b1c3', cp: 25 }] },
      [key(play(fbQ, 'd1h5'))]: { lines: [{ move: 'b8c6', pv: ['b8c6'], cp: 60 }] },
    });
    const coach = new Coach({ analyse });
    const r = await reviewHistory(coach, histQ);
    assert.equal(r.classification, 'inaccuracy');
    assert.ok(r.themes.includes('early-queen'), r.themes.join());

    const histN = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f3g5'];
    const fbN = fenAfterHistory(histN.slice(0, -1));
    const { analyse: a2 } = fakeEngine({
      [key(fbN)]: { lines: [{ move: 'f1c4', pv: ['f1c4'], cp: 40 }, { move: 'b1c3', cp: 35 }] },
      [key(play(fbN, 'f3g5'))]: { lines: [{ move: 'd8g5', pv: ['d8g5'], cp: 50 }] },
    });
    const c2 = new Coach({ analyse: a2 });
    const r2 = await reviewHistory(c2, histN);
    assert.ok(r2.themes.includes('same-piece-twice') || r2.themes.includes('hung-piece'), r2.themes.join());
  });

  test('pawn shield weakening', async () => {
    const fenBefore = 'r4rk1/ppp2ppp/8/8/8/8/PPP2PPP/R4RK1 w - - 0 15';
    const fenAfter = play(fenBefore, 'g2g4');
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'f1e1', pv: ['f1e1'], cp: 20 }, { move: 'a1e1', cp: 15 }] },
      [key(fenAfter)]: { lines: [{ move: 'f8e8', pv: ['f8e8'], cp: 40 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'g2g4' });
    assert.equal(r.classification, 'inaccuracy');
    assert.ok(r.themes.includes('king-safety'));
    assert.match(r.comment, /pawn shield/);
  });

  test('quiet good move gets no invented motif', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const r = await reviewHistory(coach, ['a2a3']);
    assert.ok(!BADS.has(r.classification));
    assert.deepEqual(r.themes.filter((t) => ['hung-piece', 'fork', 'pin', 'allowed-mate'].includes(t)), []);
  });

  test('no motif detected: honest engine preference with the line', async () => {
    const fenBefore = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const fenAfter = play(fenBefore, 'e2e3');
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'e1d2', pv: ['e1d2', 'e8d7'], cp: 300 }, { move: 'e1f2', cp: 290 }] },
      [key(fenAfter)]: { lines: [{ move: 'e8e7', pv: ['e8e7', 'e1d2'], cp: 0 }] },
    });
    const coach = new Coach({ analyse });
    const r = await coach.reviewMove({ fenBefore, uci: 'e2e3' });
    assert.ok(BADS.has(r.classification));
    assert.match(r.comment, /Kd2|king/);
  });

  test('black mover: evalWhite sign is flipped', async () => {
    const fenBefore = play(START, 'e2e4');
    const fenAfter = play(fenBefore, 'e7e5');
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'c7c5', pv: ['c7c5'], cp: -20 }, { move: 'e7e5', cp: -25 }] },
      [key(fenAfter)]: { lines: [{ move: 'g1f3', pv: ['g1f3'], cp: 40 }] },
    });
    const coach = new Coach({ analyse });
    coach.reset({ playerColor: 'b' });
    const r = await coach.reviewMove({ fenBefore, uci: 'e7e5', historyUci: ['e2e4', 'e7e5'] });
    assert.deepEqual(r.evalWhite, { cp: 40, mate: null });
    assert.equal(r.color, 'b');
    assert.equal(r.ply, 2);
  });

  test('engine abort rejects and is not cached', async () => {
    let fail = true;
    const analyse = async (fen, opts) => {
      if (fail) { fail = false; throw Object.assign(new Error('x'), { name: 'AbortError' }); }
      return fakeEngine().analyse(fen, opts);
    };
    const coach = new Coach({ analyse });
    await assert.rejects(() => reviewHistory(coach, ['e2e4']), { name: 'AbortError' });
    const r = await reviewHistory(coach, ['e2e4']);
    assert.ok(r.classification);
  });

  test('cache: same position is analysed once; hint reuses it', async () => {
    const eng = fakeEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const fen = play(START, 'e2e4');
    await coach.hint(fen);
    await coach.reviewMove({ fenBefore: fen, uci: 'e7e5', historyUci: ['e2e4', 'e7e5'] });
    assert.equal(eng.calls.filter((c) => key(c.fen) === key(fen)).length, 1);
    assert.ok(eng.calls.every((c) => (c.opts.multipv || 1) <= 2));
  });
});

const BADS = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);

/* ------------------------------------------------------------ hint */

describe('hint', () => {
  test('points at free material then names the move', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const h = await coach.hint('4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1');
    assert.equal(h.uci, 'c1c5');
    assert.equal(h.san, 'Rxc5');
    assert.equal(h.from, 'c1');
    assert.equal(h.to, 'c5');
    assert.match(h.text, /not defended enough/);
    assert.ok(h.text.indexOf('Rxc5') > h.text.indexOf('defended'));
  });
  test('mate available', async () => {
    const { analyse } = fakeEngine();
    const h = await new Coach({ analyse }).hint('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
    assert.match(h.text, /checkmate/i);
    assert.equal(h.san, 'Ra8#');
  });
  test('piece in danger', async () => {
    const { analyse } = fakeEngine();
    const h = await new Coach({ analyse }).hint('4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1');
    assert.match(h.text, /knight on d4 is in danger/);
  });
  test('no legal moves', async () => {
    const { analyse } = fakeEngine();
    assert.equal(await new Coach({ analyse }).hint('6k1/5ppp/8/8/8/8/5PPP/r5K1 w - - 0 1'), null);
  });
});

/* ------------------------------------------------------------ advice flow */

/** Plays a knight shuffle (player White): Nf3 Nf6 Ng1 Ng8 ... and returns advices emitted. */
async function shuffleGame(frequency, playerMoves) {
  const { analyse } = fakeEngine();
  const coach = new Coach({ analyse, frequency });
  coach.reset({ playerColor: 'w', botId: 'nora' });
  const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  const hist = [];
  const advices = [];
  for (let i = 0; i < playerMoves * 2; i++) {
    hist.push(cycle[i % 4]);
    if (i % 2 === 0) {
      await reviewHistory(coach, hist.slice());
      const a = coach.nextAdvice();
      if (a) advices.push({ ...a, playerMove: i / 2 + 1 });
    }
  }
  return { coach, advices };
}

describe('nextAdvice', () => {
  test('quiet start: nothing before move 6, opening feedback exactly once', async () => {
    const { advices } = await shuffleGame('auto', 14);
    assert.ok(advices.every((a) => a.playerMove >= 5), JSON.stringify(advices.map((a) => a.playerMove)));
    assert.equal(advices.filter((a) => a.kind === 'opening').length, 1);
    for (let i = 1; i < advices.length; i++) assert.notEqual(advices[i].title, advices[i - 1].title);
    for (const a of advices) {
      assert.ok(['good', 'info', 'warning', 'critical'].includes(a.severity));
      assert.ok(a.id && a.title && a.summary && Array.isArray(a.points));
      assert.ok(a.drill === '' || typeof a.drill === 'string');
    }
  });

  test('frequency: 3 speaks more often than 10', async () => {
    const f3 = await shuffleGame(3, 20);
    const f10 = await shuffleGame(10, 20);
    assert.ok(f3.advices.length > f10.advices.length, `${f3.advices.length} vs ${f10.advices.length}`);
    assert.ok(f3.advices.some((a) => a.kind === 'position' || a.kind === 'checkin' || a.kind === 'praise'));
  });

  test('advice content about development is truthful for the shuffle', async () => {
    const { advices } = await shuffleGame(3, 14);
    const dev = advices.find((a) => a.title === 'Pieces still at home');
    assert.ok(dev);
    assert.match(dev.summary, /bishop on c1/);
  });

  test('two blunders in a row get different wording', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    await coach.reviewMove({ fenBefore: '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1', uci: 'e1e2', historyUci: [] });
    const a1 = coach.nextAdvice();
    await coach.reviewMove({ fenBefore: '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 2', uci: 'e1f1', historyUci: [] });
    const a2 = coach.nextAdvice();
    assert.ok(a1 && a2);
    assert.notEqual(a1.title, a2.title);
    assert.notEqual(a1.id, a2.id);
  });

  test('recurring weakness becomes a pattern advice with a drill', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, frequency: 'auto' });
    coach.reset({ playerColor: 'w' });
    // Three moves that hang a pawn (mistake-level is not reached, but the theme repeats).
    const fens = ['4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1', '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 3', '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 5'];
    const kinds = [];
    for (const fen of fens) {
      await coach.reviewMove({ fenBefore: fen, uci: 'e1e2' });
      const a = coach.nextAdvice();
      kinds.push(a && a.kind);
    }
    // immediate advice each time (blunders), never identical titles back to back
    assert.ok(kinds.every((k) => k === 'blunder'), kinds.join());
    // now quiet good moves until the periodic check-in: the pattern should be named
    let pattern = null;
    for (let i = 0; i < 6 && !pattern; i++) {
      await coach.reviewMove({ fenBefore: `4k3/8/8/8/8/8/4P3/4K3 w - - 0 ${10 + i}`, uci: 'e1d1' });
      const a = coach.nextAdvice();
      if (a && a.kind === 'pattern') pattern = a;
    }
    assert.ok(pattern, 'expected a pattern advice');
    assert.match(pattern.title, /threat/i);
    assert.ok(pattern.drill.length > 20);
    assert.ok(pattern.points.length >= 2);
  });

  test('praise for a great move', async () => {
    const fenBefore = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 30';
    const { analyse } = fakeEngine({
      [key(fenBefore)]: { lines: [{ move: 'e1d2', pv: ['e1d2', 'e8d7'], cp: 200 }, { move: 'e1f1', pv: ['e1f1'], cp: -300 }] },
    });
    const coach = new Coach({ analyse });
    await coach.reviewMove({ fenBefore, uci: 'e1d2' });
    const a = coach.nextAdvice();
    assert.equal(a.kind, 'praise');
    assert.equal(a.severity, 'good');
  });

  test('book moves alone do not earn praise', async () => {
    const analyse = async (fen) => {
      const m = new Chess(fen).moves({ verbose: true })[0];
      return { fen, depth: 10, bestMove: uciOf(m), lines: [{ multipv: 1, depth: 10, move: uciOf(m), pv: [uciOf(m)], cp: 0, mate: null }] };
    };
    const coach = new Coach({ analyse, frequency: 3 });
    const line = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1'];
    const kinds = [];
    for (let i = 0; i < line.length; i += 2) {
      const r = await reviewHistory(coach, line.slice(0, i + 1));
      assert.equal(r.classification, 'book');
      const a = coach.nextAdvice();
      if (a) kinds.push(a.kind);
    }
    assert.ok(!kinds.includes('praise'), kinds.join());
    const last = coach.reviews.get(9);
    assert.equal(last.comment, 'Book move: still the Ruy Lopez.');
  });

  test('stalemate is scored as a draw', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    // White Qc7?? stalemates the black king on a8 (Kb6 covers a7/b7)
    const r = await coach.reviewMove({ fenBefore: 'k7/8/1K6/8/8/8/8/2Q5 w - - 0 1', uci: 'c1c7' });
    assert.deepEqual(r.evalWhite, { cp: 0, mate: null });
    assert.equal(Math.round(r.winAfter), 50);
    assert.ok(BADS.has(r.classification));
  });

  test('nextAdvice without a new review returns null', () => {
    const coach = new Coach({ analyse: fakeEngine().analyse });
    assert.equal(coach.nextAdvice(), null);
  });
});

/* ------------------------------------------------------------ undo / reset / races */

function deferredEngine() {
  const pending = [];
  const analyse = (fen, opts) => new Promise((resolve, reject) => pending.push({ fen, opts, resolve, reject }));
  const flush = async (filter = () => true) => {
    // resolve matching pending analyses with the fake engine, repeatedly (reviews may chain a 2nd call)
    for (let round = 0; round < 6; round++) {
      const batch = pending.filter(filter);
      if (!batch.length) { await new Promise((r) => setTimeout(r, 0)); continue; }
      for (const p of batch) {
        pending.splice(pending.indexOf(p), 1);
        p.resolve(await fakeEngine().analyse(p.fen, p.opts));
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { analyse, pending, flush };
}

describe('undo, reset and out-of-order results', () => {
  test('removeFromPly forgets reviews and advice at and after the ply', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    await coach.reviewMove({ fenBefore: '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1', uci: 'e1e2', historyUci: ['x', 'x', 'x', 'x', 'e1e2'].slice(0, 0) });
    const a = coach.nextAdvice();
    assert.ok(a);
    const ply = a.ply;
    coach.removeFromPly(ply);
    assert.equal(coach.reviews.size, 0);
    assert.equal(coach.advice.length, 0);
    assert.equal(coach.nextAdvice(), null);
    const s = coach.summary({ result: null });
    assert.equal(s.accuracy, null);
  });

  test('a review that resolves after an undo of its ply is discarded', async () => {
    const eng = deferredEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const p = reviewHistory(coach, ['e2e4']);
    coach.removeFromPly(1);
    await eng.flush();
    const r = await p;
    assert.equal(r.ply, 1);
    assert.equal(coach.reviews.size, 0);
    assert.equal(coach.nextAdvice(), null);
  });

  test('a review that resolves after reset() is discarded', async () => {
    const eng = deferredEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const p = reviewHistory(coach, ['e2e4']);
    coach.reset({ playerColor: 'b', botId: 'pip' });
    await eng.flush();
    await p;
    assert.equal(coach.reviews.size, 0);
  });

  test('an undo of a later ply keeps an earlier pending review', async () => {
    const eng = deferredEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const p = reviewHistory(coach, ['e2e4']);
    coach.removeFromPly(3);
    await eng.flush();
    await p;
    assert.equal(coach.reviews.size, 1);
  });

  test('out-of-order resolutions are both stored', async () => {
    const eng = deferredEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const h1 = ['e2e4'];
    const h3 = ['e2e4', 'e7e5', 'g1f3'];
    const p1 = reviewHistory(coach, h1);
    const p3 = reviewHistory(coach, h3);
    const f3 = key(fenAfterHistory(h3.slice(0, -1)));
    await eng.flush((x) => key(x.fen) !== key(START)); // resolve ply 3 first
    await p3;
    coach.nextAdvice();
    await eng.flush();
    await p1;
    coach.nextAdvice();
    assert.deepEqual([...coach.reviews.keys()].sort(), [1, 3]);
    void f3;
  });
});

/* ------------------------------------------------------------ summary and prompt */

describe('summary and buildPrompt', () => {
  test('summary of a short game', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    coach.reset({ playerColor: 'w', botId: 'leo' });
    await reviewHistory(coach, ['e2e4']);
    await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3']);
    await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    const s = coach.summary({ result: { winner: 'b', reason: 'resign', text: 'Black wins' } });
    for (const c of CLASSIFICATIONS) assert.equal(typeof s.counts[c], 'number');
    assert.equal(s.counts.book, 2);
    assert.equal(s.counts.blunder + s.counts.mistake, 1);
    assert.ok(s.accuracy > 0 && s.accuracy < 100);
    assert.equal(s.estimatedElo, null); // too few moves
    assert.equal(s.nextSteps.length, 3);
    assert.ok(s.weaknesses[0].includes('unprotected'));
    assert.equal(s.keyMoment.ply, 5);
    assert.ok(BOT_IDS.includes(s.suggestedBotId));
    assert.ok('opening' in s.phases && 'middlegame' in s.phases && 'endgame' in s.phases);
  });

  test('suggested bot moves up after a clean win and down after a bad loss', async () => {
    const { coach } = await shuffleGame('auto', 8);
    const win = coach.summary({ result: { winner: 'w', reason: 'checkmate', text: '' } });
    assert.equal(win.suggestedBotId, 'viktor');
    assert.equal(typeof win.estimatedElo, 'number');
    const c2 = new Coach({ analyse: fakeEngine().analyse });
    c2.reset({ playerColor: 'w', botId: 'nora' });
    for (let i = 0; i < 6; i++) await c2.reviewMove({ fenBefore: `4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 ${i + 1}`, uci: 'e1e2' });
    const loss = c2.summary({ result: { winner: 'b', reason: 'checkmate', text: '' } });
    assert.equal(loss.suggestedBotId, 'leo');
  });

  test('buildPrompt is self-contained and forbids invented lines', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    coach.reset({ playerColor: 'w', botId: 'leo' });
    await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    const adv = coach.nextAdvice();
    const prompt = coach.buildPrompt(adv);
    assert.match(prompt, /1\.e4 e5 2\.Nf3 Nc6 3\.Ba6/);
    assert.match(prompt, /FEN/);
    assert.match(prompt, /bxa6/);
    assert.match(prompt, /Do not invent/);
    assert.match(prompt, /beginner/);
    assert.equal(coach.buildPrompt(null), '');
  });
});
