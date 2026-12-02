// Version 2: strategy step (never leaks the move), evaluateMove, positionFacts, chat prompt, offline answers.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { Coach } from '../js/coach.js';
import { FOCUSES } from '../js/coach-v2.js';
import { v2Keys } from '../js/coach-v2-text.js';
import { OPENINGS } from '../js/openings.js';
import { localizeSan } from '../js/lang.js';
import { fakeEngine, play, key, fenAfterHistory, frenchProblems, START } from './coach-helpers.js';

/* ------------------------------------------------------------ helpers */

/** Cheap deterministic engine: an arbitrary legal "best" move, arbitrary scores, short pv. */
function hashStr(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function chaosEngine() {
  const calls = [];
  const analyse = async (fen, opts = {}) => {
    calls.push(fen);
    const c = new Chess(fen);
    const moves = c.moves({ verbose: true });
    if (!moves.length) return { fen, depth: 0, bestMove: null, lines: [] };
    const h = hashStr(fen);
    const n = Math.min(opts.multipv || 1, moves.length);
    const lines = [];
    for (let i = 0; i < n; i++) {
      const m = moves[(h + i * 7) % moves.length];
      const pv = [m.from + m.to + (m.promotion || '')];
      const d = new Chess(fen);
      d.move(m);
      for (let k = 0; k < 3; k++) {
        const ms = d.moves({ verbose: true });
        if (!ms.length) break;
        const caps = ms.filter((x) => x.captured);
        const x = (caps.length ? caps : ms)[(h >>> (k + 3)) % (caps.length || ms.length)];
        d.move(x);
        pv.push(x.from + x.to + (x.promotion || ''));
      }
      const mate = (h % 17 === 0 && i === 0) ? 2 : null;
      lines.push({ multipv: i + 1, depth: 10, move: pv[0], pv, cp: mate ? null : ((h >>> 4) % 600) - 300 - i * 120, mate });
    }
    return { fen, depth: 10, bestMove: lines[0].move, lines };
  };
  return { analyse, calls };
}

/** Independent leak check: SAN (EN or FR, without +/#) or destination square appears in the text. */
function leak(text, fen, uci) {
  const c = new Chess(fen);
  const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const core = m.san.replace(/[+#]/g, '');
  const sq = new RegExp(`(^|[^a-z0-9])${m.to}(?![0-9])`);
  if (text.includes(core)) return `SAN ${core}`;
  if (text.includes(localizeSan(core, 'fr'))) return `SAN ${localizeSan(core, 'fr')}`;
  if (sq.test(text)) return `square ${m.to}`;
  return null;
}
function checkStrategy(s, fen, bestUci, lang) {
  assert.ok(FOCUSES.includes(s.focus), s.focus);
  assert.ok(s.title && s.advice && Array.isArray(s.questions) && s.questions.length >= 1, JSON.stringify(s));
  for (const t of [s.title, s.advice, ...s.questions]) {
    const l = bestUci ? leak(t, fen, bestUci) : null;
    assert.equal(l, null, `${lang} leak (${l}) in "${t}"\n  fen ${fen} best ${bestUci}`);
    if (lang === 'fr') assert.deepEqual(frenchProblems(t), [], `${t}`);
  }
}

/** Many positions: every prefix of every book line, plus chaos self-play continuations. */
function positions() {
  const set = new Set();
  for (const o of OPENINGS) {
    const c = new Chess();
    for (const u of o.moves) { c.move({ from: u.slice(0, 2), to: u.slice(2, 4) }); set.add(c.fen()); }
  }
  for (let g = 0; g < 12; g++) {
    const c = new Chess();
    for (let i = 0; i < 70 && !c.isGameOver(); i++) {
      const ms = c.moves({ verbose: true });
      const caps = ms.filter((m) => m.captured);
      const pool = i % 3 === 0 && caps.length ? caps : ms;
      c.move(pool[(hashStr(c.fen()) + g) % pool.length]);
      if (i % 3 === 0) set.add(c.fen());
    }
  }
  for (const f of ['6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'k7/8/8/8/8/8/1q6/K7 w - - 0 1', '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1',
    '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1',
    'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1']) set.add(f);
  return [...set];
}

/* ------------------------------------------------------------ strategy */

describe('strategy: never reveals the move', () => {
  test('hundreds of positions, both languages, arbitrary engine choices', async () => {
    const eng = chaosEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const all = positions();
    assert.ok(all.length >= 250, String(all.length));
    const focuses = new Set();
    for (const fen of all) {
      const c = new Chess(fen);
      if (!c.moves().length) continue;
      const best = (await eng.analyse(fen, { multipv: 2 })).bestMove;
      for (const lang of ['en', 'fr']) {
        coach.lang = lang;
        const s = await coach.strategy(fen);
        checkStrategy(s, fen, best, lang);
        focuses.add(s.focus);
      }
    }
    assert.ok(focuses.size >= 8, [...focuses].join());
  });

  async function strat(overrides, fen, lang = 'en') {
    const { analyse } = fakeEngine(overrides);
    const coach = new Coach({ analyse, lang });
    const s = await coach.strategy(fen);
    const best = overrides[key(fen)] ? overrides[key(fen)].lines[0].move : (await analyse(fen, { multipv: 2 })).bestMove;
    checkStrategy(s, fen, best, lang);
    return s;
  }

  test('focus matches the position', async () => {
    const mate = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const s1 = await strat({}, mate);
    assert.equal(s1.focus, 'mate');
    assert.match(s1.advice, /enemy king on g8/);
    assert.equal((await strat({}, 'k7/8/8/8/8/8/1q6/K7 w - - 0 1')).focus, 'defend');
    const save = await strat({}, '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1');
    assert.equal(save.focus, 'save-piece');
    assert.match(save.advice, /knight on d4/);
    assert.equal((await strat({}, '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1')).focus, 'win-material');
    const forkFen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const fork = await strat({ [key(forkFen)]: { lines: [{ move: 'b5c7', pv: ['b5c7', 'e8d7', 'c7a8'], cp: 500 }, { move: 'e1d2', cp: 0 }] } }, forkFen);
    assert.equal(fork.focus, 'tactic');
    assert.match(fork.advice, /double attack/);
    assert.match(fork.advice, /king and rook/);
    // threatened mate (Scholar's mate set-up), Black to move
    const sch = fenAfterHistory(['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5']);
    const nullFen = sch.replace(' b ', ' w ').replace(/ [a-h][36] /, ' - ');
    const threat = await strat({
      [key(sch)]: { lines: [{ move: 'g7g6', pv: ['g7g6', 'h5f3'], cp: 0 }, { move: 'd8e7', cp: -10 }] },
      [key(nullFen)]: { lines: [{ move: 'h5f7', pv: ['h5f7'], mate: 1 }] },
    }, sch);
    assert.equal(threat.focus, 'defend');
    assert.match(threat.advice, /checkmate/);
    // opening development and castling
    const dev = await strat({ [key(START)]: { lines: [{ move: 'g1f3', pv: ['g1f3'], cp: 20 }, { move: 'e2e4', cp: 20 }] } }, START);
    assert.equal(dev.focus, 'development');
    const castleFen = fenAfterHistory(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5']);
    const cs = await strat({ [key(castleFen)]: { lines: [{ move: 'e1g1', pv: ['e1g1'], cp: 30 }, { move: 'c2c3', cp: 25 }] } }, castleFen);
    assert.equal(cs.focus, 'king-safety');
    assert.match(cs.advice, /king is still on e1/);
    // endgame with an enemy passed pawn
    const eg = '8/8/8/8/3k4/3p4/8/4K3 w - - 0 50';
    const e = await strat({ [key(eg)]: { lines: [{ move: 'e1d2', pv: ['e1d2'], cp: 0 }, { move: 'e1f2', cp: -300 }] } }, eg);
    assert.equal(e.focus, 'endgame');
    assert.match(e.advice, /passed pawn on d3/);
    assert.match(e.questions[e.questions.length - 1], /Careful: most moves lose ground/);
    // trade when ahead
    const tr = 'r3k3/8/8/8/8/8/1Q6/R3K3 w - - 0 40';
    const t = await strat({ [key(tr)]: { lines: [{ move: 'a1a8', pv: ['a1a8', 'e8d7'], cp: 900 }, { move: 'b2b7', cp: 850 }] } }, tr);
    assert.ok(['trade', 'win-material'].includes(t.focus), t.focus);
  });

  test('French strategy texts', async () => {
    const s = await strat({}, '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1', 'fr');
    assert.equal(s.title, 'Une de tes pièces est en danger');
    assert.match(s.advice, /^Ton cavalier en d4 est en danger : il est attaqué une fois et n'est pas défendu\. Sauve-le d'abord/);
    const m = await strat({}, '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'fr');
    assert.match(m.advice, /Le roi adverse en g8 n'a que 2 cases libres autour de lui/);
  });

  test('strategy rejects on AbortError', async () => {
    const coach = new Coach({ analyse: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } });
    await assert.rejects(() => coach.strategy(START), { name: 'AbortError' });
    await assert.rejects(() => coach.evaluateMove(START, 'e4'), { name: 'AbortError' });
  });

  test('every V2 template exists in French', () => {
    const fr = new Set(v2Keys('fr'));
    for (const k of v2Keys('en')) assert.ok(fr.has(k), k);
  });
});

/* ------------------------------------------------------------ hint (second step) */

describe('hint names the move and the line', () => {
  test('EN and FR', async () => {
    const fen = '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1';
    const { analyse } = fakeEngine({ [key(fen)]: { lines: [{ move: 'c1c5', pv: ['c1c5', 'e8d7', 'c5c7'], cp: 500 }] } });
    const en = await new Coach({ analyse }).hint(fen);
    assert.match(en.text, /The engine suggests Rxc5\. How it goes on: 1\.Rxc5 Kd7 2\.Rc7\+\.$/);
    const fr = await new Coach({ analyse, lang: 'fr' }).hint(fen);
    assert.match(fr.text, /Le moteur propose Txc5\. La suite : 1\.Txc5 Rd7 2\.Tc7\+\.$/);
    assert.deepEqual(frenchProblems(fr.text), []);
  });
});

/* ------------------------------------------------------------ evaluateMove */

describe('evaluateMove', () => {
  const fen = '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1';
  test('UCI, English SAN, French SAN, castling, illegal', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const a = await coach.evaluateMove(fen, 'c1c5');
    assert.equal(a.legal, true);
    assert.equal(a.san, 'Rxc5');
    assert.equal(a.verdict, 'best');
    const b = await coach.evaluateMove(fen, 'Ke2');
    assert.equal(b.uci, 'e1e2');
    assert.equal(b.verdict, 'miss');
    assert.equal(b.bestSan, 'Rxc5');
    assert.ok(Array.isArray(b.line));
    assert.match(b.text, /won the knight on c5 with Rxc5/);
    const coachFr = new Coach({ analyse, lang: 'fr' });
    const c = await coachFr.evaluateMove(fen, 'Txc5');
    assert.equal(c.uci, 'c1c5');
    assert.deepEqual(frenchProblems(c.text), []);
    const d = await coachFr.evaluateMove(fen, 'Re2'); // French king
    assert.equal(d.uci, 'e1e2');
    const castleFen = fenAfterHistory(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5']);
    assert.equal((await coach.evaluateMove(castleFen, '0-0')).uci, 'e1g1');
    assert.equal((await coach.evaluateMove(castleFen, 'O-O')).san, 'O-O');
    const x = await coach.evaluateMove(fen, 'Qh5');
    assert.equal(x.legal, false);
    assert.match(x.text, /not a legal move/);
    assert.match((await coachFr.evaluateMove(fen, 'Dh5')).text, /n'est pas un coup légal/);
    // stateless: no review stored
    assert.equal(coach.reviews.size, 0);
  });
});

/* ------------------------------------------------------------ positionFacts and chat prompt */

describe('positionFacts and buildChatPrompt', () => {
  test('facts are plain JSON', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const f = await coach.positionFacts('4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1');
    assert.deepEqual(JSON.parse(JSON.stringify(f)), f);
    assert.equal(f.sideToMove, 'w');
    assert.equal(f.material.diff, 0);
    assert.equal(f.threatsAgainstSideToMove[0].square, 'd4');
    assert.ok(f.topLines.length >= 1 && typeof f.topLines[0].san === 'string');
    assert.ok(f.eval && 'cp' in f.eval);
    const mated = await coach.positionFacts('6k1/5ppp/8/8/8/8/5PPP/r5K1 w - - 0 1');
    assert.equal(mated.checkmate, true);
    assert.deepEqual(mated.topLines, []);
  });

  test('prompt in both languages', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    const facts = await coach.positionFacts(START);
    const en = coach.buildChatPrompt({ facts, historySan: ['e4', 'e5', 'Nf3'], playerColor: 'w', mode: 'game' });
    assert.match(en, /chess coach/);
    assert.match(en, /Do not give away the best move unless the player explicitly asks/);
    assert.match(en, /1\.e4 e5 2\.Nf3/);
    assert.match(en, /Answer in English/);
    await coach.setLanguage('fr');
    const fr = coach.buildChatPrompt({ facts, historySan: ['e4', 'e5', 'Nf3'], playerColor: 'b', mode: 'puzzle' });
    assert.match(fr, /Réponds en français/);
    assert.match(fr, /Ne donne pas le meilleur coup/);
    assert.match(fr, /1\.e4 e5 2\.Cf3/);
    assert.match(fr, /problème/);
    for (const line of fr.split('\n').filter((l) => !l.includes('JSON'))) assert.deepEqual(frenchProblems(line), [], line);
  });
});

/* ------------------------------------------------------------ offline answers */

describe('answerQuestion', () => {
  const hangFen = '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1';
  async function ask(lang, q, ctx) {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, lang });
    if (ctx && ctx.review) await coach.reviewMove(ctx.review);
    const a = await coach.answerQuestion(q, ctx || {});
    assert.ok(a && typeof a.text === 'string' && a.text.length > 10, q);
    if (lang === 'fr') assert.deepEqual(frenchProblems(a.text), [], a.text);
    return a.text;
  }
  test('English questions', async () => {
    assert.match(await ask('en', 'What is the threat?', { fen: hangFen }), /knight on d4 is attacked once and not defended at all/);
    assert.match(await ask('en', 'Who is winning?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', playerColor: 'w' }), /White is better/);
    assert.match(await ask('en', 'Which opening is this?', { fen: START, historySan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] }), /Ruy Lopez/);
    assert.match(await ask('en', 'Is Rxc5 good?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' }), /^Rxc5: Best move/);
    assert.match(await ask('en', 'What if I play Ke2?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' }), /^Ke2: Missed chance/);
    assert.match(await ask('en', 'Why was my last move bad?', { fen: hangFen, review: { fenBefore: hangFen, uci: 'e1e2' } }), /judged "Blunder"/);
    assert.match(await ask('en', 'Why was my last move bad?', { fen: hangFen }), /not reviewed any of your moves/);
    assert.match(await ask('en', 'How can I improve?', { fen: hangFen }), /habits/);
    const plan = await ask('en', 'What should I do here?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' });
    assert.equal(leak(plan, '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', 'c1c5'), null);
    assert.match(await ask('en', 'What is the best move?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' }), /Rxc5/);
    assert.match(await ask('en', 'Tell me about Kasparov', { fen: START }), /cannot answer that one/);
  });
  test('puzzle mode never uses game reviews; partial lastReview works', async () => {
    const { analyse } = fakeEngine();
    for (const lang of ['en', 'fr']) {
      const coach = new Coach({ analyse, lang });
      await coach.reviewMove({ fenBefore: hangFen, uci: 'e1e2' }); // a game move
      const q = lang === 'fr' ? 'Pourquoi mon dernier coup était mauvais ?' : 'Why was my last move bad?';
      const none = await coach.answerQuestion(q, { fen: hangFen, mode: 'puzzle', lastReview: null });
      assert.match(none.text, lang === 'fr' ? /Je n'ai encore analysé/ : /not reviewed any of your moves/);
      assert.ok(!/Ke2|Re2/.test(none.text));
      const partial = { san: 'Rxc5', uci: 'c1c5', classification: 'mistake', best: null, comment: 'X.' };
      const a = await coach.answerQuestion(q, { fen: hangFen, mode: 'puzzle', lastReview: partial });
      assert.ok(!/undefined|null/.test(a.text), a.text);
      assert.match(a.text, lang === 'fr' ? /Txc5/ : /Rxc5/);
      if (lang === 'fr') assert.deepEqual(frenchProblems(a.text), []);
    }
  });

  test('forcing-line advice has no "half-moves" jargon and agrees in number', async () => {
    const { t2 } = await import('../js/coach-v2-text.js');
    assert.match(t2('calc.advice', { gain: 3, mine: 1 }, 'en'), /with your very next move/);
    assert.match(t2('calc.advice', { gain: 3, mine: 2 }, 'en'), /within your next 2 moves/);
    assert.match(t2('calc.advice', { gain: 3, mine: 1 }, 'fr'), /dès ton prochain coup/);
    assert.match(t2('calc.advice', { gain: 3, mine: 3 }, 'fr'), /en 3 coups de ta part/);
    for (const l of ['en', 'fr']) for (const n of [1, 2, 3]) assert.ok(!/half|demi/.test(t2('calc.advice', { gain: 2, mine: n }, l)));
  });

  test('French questions', async () => {
    assert.match(await ask('fr', 'Quelle est la menace ?', { fen: hangFen }), /ton cavalier en d4 est attaqué une fois et n'est pas défendu/);
    assert.match(await ask('fr', 'Qui gagne ?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', playerColor: 'w' }), /Les Blancs sont mieux/);
    assert.match(await ask('fr', 'Quelle est cette ouverture ?', { fen: START, historySan: ['e4', 'e5', 'Cf3', 'Cc6', 'Fb5'] }), /^C'est la partie espagnole\./);
    assert.match(await ask('fr', 'Est-ce que Txc5 est bon ?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' }), /^Txc5 : Meilleur coup/);
    assert.match(await ask('fr', 'Pourquoi mon dernier coup était mauvais ?', { fen: hangFen, review: { fenBefore: hangFen, uci: 'e1e2' } }), /jugé « Gaffe »/);
    assert.match(await ask('fr', 'Comment progresser ?', { fen: hangFen }), /habitudes/);
    const plan = await ask('fr', 'Que dois-je faire ?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' });
    assert.equal(leak(plan, '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1', 'c1c5'), null);
    assert.match(await ask('fr', 'Quel est le meilleur coup ?', { fen: '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1' }), /Txc5/);
    assert.match(await ask('fr', 'Parle-moi de Kasparov', { fen: START }), /Je ne peux pas répondre/);
  });
});

void play;
