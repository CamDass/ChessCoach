// Integration tests of the coach against the real (lite, single-threaded) Stockfish engine,
// run through a tiny node adapter. The engine files are copied to the OS temp dir as .cjs so
// that the root package.json ("type": "module") does not get in the way. Skipped if unavailable.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { NodeEngine, engineAvailable } from './coach-engine-node.js';
import { Chess } from '../vendor/chess.js';
import { Coach } from '../js/coach.js';


const available = engineAvailable;
let engine = null;

function fenAfter(hist) {
  const c = new Chess();
  for (const u of hist) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  return c.fen();
}
async function review(coach, hist) {
  return coach.reviewMove({ fenBefore: fenAfter(hist.slice(0, -1)), uci: hist[hist.length - 1], historyUci: hist });
}

describe('coach with the real lite engine', { skip: !available && 'engine files missing', timeout: 240000 }, () => {
  before(async () => {
    engine = new NodeEngine();
    await engine.init();
  });
  after(async () => { if (engine) await engine.destroy(); });

  test('book moves, then a hung bishop', async () => {
    const coach = new Coach({ analyse: (f, o) => engine.analyse(f, o) });
    coach.reset({ playerColor: 'w', botId: 'leo' });
    const r1 = await review(coach, ['e2e4']);
    assert.equal(r1.classification, 'book');
    const r = await review(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    assert.ok(['mistake', 'blunder'].includes(r.classification), r.classification);
    assert.ok(r.themes.includes('hung-piece'), r.themes.join());
    assert.equal(r.reply.san, 'bxa6');
    const adv = coach.nextAdvice();
    assert.ok(adv && ['critical', 'warning'].includes(adv.severity));
  });

  test('allowing Scholar\'s mate (player is Black)', async () => {
    const coach = new Coach({ analyse: (f, o) => engine.analyse(f, o) });
    coach.reset({ playerColor: 'b', botId: 'pip' });
    const r = await review(coach, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6']);
    assert.equal(r.classification, 'blunder');
    assert.ok(r.themes.includes('allowed-mate'), r.themes.join());
    assert.match(r.comment, /Qxf7#/);
    assert.deepEqual(r.evalWhite, { cp: null, mate: 1 });
  });

  test('missed mate in one, then found', async () => {
    const coach = new Coach({ analyse: (f, o) => engine.analyse(f, o) });
    const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const miss = await coach.reviewMove({ fenBefore: fen, uci: 'h2h3' });
    assert.ok(miss.themes.includes('missed-mate'));
    assert.equal(miss.classification, 'miss');
    const hit = await coach.reviewMove({ fenBefore: fen, uci: 'a1a8' });
    assert.equal(hit.classification, 'best');
    assert.deepEqual(hit.evalWhite, { cp: null, mate: 0 });
    const h = await coach.hint(fen);
    assert.equal(h.san, 'Ra8#');
  });

  test('a short engine-vs-engine game gives sane reviews, advice and summary', async () => {
    const coach = new Coach({ analyse: (f, o) => engine.analyse(f, o), frequency: 3 });
    coach.reset({ playerColor: 'w', botId: 'nora' });
    const game = new Chess();
    const hist = [];
    const out = [];
    for (let i = 0; i < 24 && !game.isGameOver(); i++) {
      const fen = game.fen();
      const a = await engine.analyse(fen, { multipv: 2, movetime: 150 });
      // the "player" (White) takes the engine's 2nd choice every third move
      const pick = game.turn() === 'w' && i % 6 === 4 && a.lines[1] ? a.lines[1].move : a.bestMove;
      const m = game.move({ from: pick.slice(0, 2), to: pick.slice(2, 4), promotion: pick[4] });
      hist.push(pick);
      if (m.color === 'w') {
        const r = await coach.reviewMove({ fenBefore: fen, uci: pick, historyUci: hist.slice() });
        assert.ok(r.accuracy >= 0 && r.accuracy <= 100);
        assert.ok(typeof r.comment === 'string' && r.comment.length > 0);
        const adv = coach.nextAdvice();
        out.push(`${r.moveNumber}. ${r.san} [${r.classification}] ${r.comment}`);
        if (adv) out.push(`   >> ${adv.kind}/${adv.severity}: ${adv.title} | ${adv.summary} | ${adv.points.join(' / ')} | drill: ${adv.drill}`);
      }
    }
    const s = coach.summary({ result: { winner: null, reason: 'adjourned', text: '' } });
    assert.ok(s.accuracy > 50, String(s.accuracy));
    assert.equal(s.nextSteps.length, 3);
    if (process.env.COACH_VERBOSE) console.log(out.join('\n'), '\n', JSON.stringify(s, null, 1));
  });

  test('strategy never reveals the engine move; hint, evaluateMove and answers in both languages', async () => {
    const coach = new Coach({ analyse: (f, o) => engine.analyse(f, o) });
    const positions = [
      fenAfter(['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5']),                          // mate threat on f7
      '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',                                       // mate in one
      '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1',                                          // own knight attacked
      '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1',                                          // free knight
      'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1',                                           // fork available
      fenAfter(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5']),                   // castle / develop
      new Chess().fen(),
      '8/8/8/8/3k4/3p4/8/4K3 w - - 0 50',                                           // stop the passed pawn
      'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1',         // Greek gift
    ];
    const out = [];
    for (const fen of positions) {
      const a = await engine.analyse(fen, { multipv: 2 });
      const c = new Chess(fen);
      const m = c.move({ from: a.bestMove.slice(0, 2), to: a.bestMove.slice(2, 4), promotion: a.bestMove[4] });
      const core = m.san.replace(/[+#]/g, '');
      for (const lang of ['en', 'fr']) {
        await coach.setLanguage(lang);
        const s = await coach.strategy(fen);
        for (const t of [s.title, s.advice, ...s.questions]) {
          assert.ok(!t.includes(core) && !t.includes(core.replace(/[KQRBN]/g, (x) => ({ K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' })[x])), `${t} / ${m.san}`);
          assert.ok(!new RegExp(`(^|[^a-z0-9])${m.to}(?![0-9])`).test(t), `${t} / ${m.to}`);
        }
        out.push(`[${lang}] ${s.focus}: ${s.advice} | ${s.questions.join(' | ')}`);
      }
    }
    await coach.setLanguage('en');
    assert.equal((await coach.strategy(positions[1])).focus, 'mate');
    assert.equal((await coach.strategy(positions[0])).focus, 'defend');
    assert.equal((await coach.strategy(positions[2])).focus, 'save-piece');
    const ev = await coach.evaluateMove(positions[0], 'Nf6');
    assert.equal(ev.verdict, 'blunder');
    assert.equal(ev.replySan, 'Qxf7#');
    const h = await coach.hint(positions[3]);
    assert.match(h.text, /Rxc5/);
    await coach.setLanguage('fr');
    const ans = await coach.answerQuestion('Quelle est la menace ?', { fen: positions[0] });
    assert.match(ans.text, /menace de faire mat/);
    if (process.env.COACH_VERBOSE) console.log(out.join('\n'));
  });

  test('full game reports on realistic games (either color, short games, clocks)', async () => {
    const games = [
      { san: 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#', color: 'w', headers: { result: '0-1', timeControl: '300', white: 'me', black: 'Bob' }, clocks: true },
      { san: 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#', color: 'b', headers: { result: '1-0', white: 'Morphy', black: 'Duke' } },
      { san: 'f3 e5 g4 Qh4#', color: 'w', headers: { result: '0-1' } },
      { san: 'f3 e5 g4 Qh4#', color: 'b', headers: { result: '0-1' } },
    ];
    for (const g of games) {
      for (const lang of ['en', 'fr']) {
        const coach = new Coach({ analyse: (f, o) => engine.analyse(f, o), lang });
        coach.reset({ playerColor: g.color });
        const c = new Chess();
        const uci = [], clocks = [];
        const left = { w: 300, b: 300 };
        for (const s of g.san.split(' ')) {
          const fen = c.fen();
          const m = c.move(s);
          uci.push(m.from + m.to + (m.promotion || ''));
          left[m.color] -= 9;
          clocks.push(left[m.color]);
          if (m.color === g.color) await coach.reviewMove({ fenBefore: fen, uci: uci[uci.length - 1], historyUci: uci.slice() });
        }
        const rep = coach.gameReport({ moves: uci, playerColor: g.color, headers: g.headers, clocks: g.clocks ? clocks : [], past: [] });
        const strings = [rep.headline, ...rep.story, ...rep.timeNotes, ...rep.keyMoments.flatMap((k) => [k.title, k.text, k.why]),
          ...rep.lessons.flatMap((l) => [l.title, l.text, l.drill]), ...rep.patterns.flatMap((p) => [p.title, p.text])];
        for (const s of strings) assert.ok(typeof s === 'string' && !/undefined|NaN|\bnull\b/.test(s), s);
        assert.ok(rep.evals.length >= 2);
        assert.equal(rep.record.playerColor, g.color);
        const expected = g.headers.result === '1-0' ? (g.color === 'w' ? 'win' : 'loss') : (g.color === 'b' ? 'win' : 'loss');
        assert.equal(rep.record.result, expected);
        if (g.color === 'w' && g.san.startsWith('f3')) assert.ok(rep.keyMoments.some((k) => k.kind === 'blunder' && k.ply === 3));
        if (g.clocks) assert.ok(rep.timeNotes.length >= 1);
        if (process.env.COACH_VERBOSE) console.log(`\n[${lang}] ${rep.headline}\n${rep.story.join('\n')}\n${rep.keyMoments.map((k) => `* ${k.title}: ${k.text} WHY ${k.why}`).join('\n')}\n${rep.timeNotes.join('\n')}\n${rep.lessons.map((l) => `- ${l.title}: ${l.text}`).join('\n')}`);
      }
    }
  });
});
