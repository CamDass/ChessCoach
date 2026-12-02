// Version 3: exportState/importState, gameReport and gamePatterns (EN and FR).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { Coach, gamePatterns } from '../js/coach.js';
import { v3Keys, whyKeys } from '../js/coach-v3-text.js';
import { THEME_IDS } from '../js/coach-text.js';
import { fakeEngine, frenchProblems } from './coach-helpers.js';

/** Play a SAN game, reviewing the moves of `color`; returns { coach, uci }. */
async function playGame(sanText, color, { lang = 'en', overrides = {} } = {}) {
  const { analyse } = fakeEngine(overrides);
  const coach = new Coach({ analyse, lang });
  coach.reset({ playerColor: color });
  const c = new Chess();
  const uci = [];
  for (const s of sanText.split(/\s+/).filter(Boolean)) {
    const fen = c.fen();
    const m = c.move(s);
    const u = m.from + m.to + (m.promotion || '');
    uci.push(u);
    if (m.color === color) await coach.reviewMove({ fenBefore: fen, uci: u, historyUci: uci.slice() });
  }
  return { coach, uci };
}
function allStrings(rep) {
  const out = [rep.headline, ...rep.story, ...rep.timeNotes];
  if (rep.opening) out.push(rep.opening.name, rep.opening.text);
  for (const k of rep.keyMoments) out.push(k.title, k.text, k.why);
  for (const p of rep.patterns) out.push(p.title, p.text);
  for (const l of rep.lessons) out.push(l.title, l.text, l.drill);
  out.push(...rep.summary.strengths, ...rep.summary.weaknesses, ...rep.summary.nextSteps);
  return out.filter((s) => s != null);
}
function checkReport(rep, lang) {
  for (const s of allStrings(rep)) {
    assert.equal(typeof s, 'string');
    assert.ok(!/undefined|NaN|\bnull\b|\[object/.test(s), s);
    if (lang === 'fr') assert.deepEqual(frenchProblems(s), [], s);
  }
  assert.ok(rep.lessons.length <= 3);
  for (let i = 1; i < rep.keyMoments.length; i++) assert.ok(rep.keyMoments[i].ply >= rep.keyMoments[i - 1].ply);
  for (const e of rep.evals) assert.ok(e.win >= 0 && e.win <= 100 && Number.isInteger(e.ply));
  assert.deepEqual(JSON.parse(JSON.stringify(rep.record)), rep.record);
}

const SHILLING = 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#';
const FOOL = 'f3 e5 g4 Qh4#';

/** Engine lines for the Shilling trap so that 13.Be2? is seen as allowing 13...Nf3#. */
function shillingOverrides() {
  const c = new Chess();
  const sans = SHILLING.split(' ');
  for (const s of sans.slice(0, 12)) c.move(s);
  const before = c.fen();
  c.move('Be2');
  const after = c.fen();
  const k = (f) => f.split(' ').slice(0, 4).join(' ');
  return {
    [k(before)]: { lines: [{ move: 'd1e2', pv: ['d1e2', 'e4e2'], cp: -300 }, { move: 'f1e2', cp: -900 }] },
    [k(after)]: { lines: [{ move: 'd4f3', pv: ['d4f3'], mate: 1 }] },
  };
}

describe('gameReport', () => {
  test('a lost game for White, both languages', async () => {
    for (const lang of ['en', 'fr']) {
      const { coach, uci } = await playGame(SHILLING, 'w', { lang, overrides: shillingOverrides() });
      const before = JSON.stringify(coach.exportState());
      const rep = coach.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1', white: 'me', black: 'Bob', date: '2026-11-20' }, clocks: [], past: [] });
      assert.equal(JSON.stringify(coach.exportState()), before, 'gameReport must not change coach state');
      checkReport(rep, lang);
      assert.match(rep.headline, lang === 'fr' ? /^Une défaite/ : /^A loss/);
      assert.ok(rep.keyMoments.some((k) => k.kind === 'blunder' || k.kind === 'mistake'));
      const km = rep.keyMoments.find((k) => k.kind !== 'opportunity');
      assert.ok(km.fenBefore && km.why.length > 20);
      assert.equal(rep.opening.name, lang === 'fr' ? 'Partie italienne' : 'Italian Game');
      assert.equal(rep.opening.leftBookPly, 6);
      assert.match(rep.story[rep.story.length - 1], lang === 'fr' ? /mat de ton roi/ : /king checkmated/);
      assert.deepEqual(rep.timeNotes, []);
      assert.equal(rep.record.result, 'loss');
      assert.equal(rep.record.opponent, 'Bob');
      assert.equal(rep.record.source, 'import');
      assert.equal(rep.record.opening, 'Italian Game');
      assert.ok(rep.record.mistakes.length >= 1);
      assert.equal(rep.patterns[0].key, 'need-more-games');
    }
  });

  test('player with Black, opponent moves first; very short games', async () => {
    const { coach, uci } = await playGame(FOOL, 'b');
    const rep = coach.gameReport({ moves: uci, playerColor: 'b', headers: { result: '0-1' }, clocks: [] });
    checkReport(rep, 'en');
    assert.match(rep.headline, /^A win/);
    assert.match(rep.story.join(' '), /very short game/);
    assert.match(rep.story[rep.story.length - 1], /you delivered it/);
    assert.equal(rep.record.playerColor, 'b');
    assert.equal(rep.record.result, 'win');
    const w = await playGame(FOOL, 'w', { lang: 'fr' });
    const rw = w.coach.gameReport({ moves: w.uci, playerColor: 'w', headers: null, clocks: [] });
    checkReport(rw, 'fr');
    assert.ok(rw.keyMoments.some((k) => k.kind === 'blunder' && k.ply === 3));
    assert.equal(rw.record.result, 'loss'); // found from the final checkmate, no headers
    assert.equal(rw.record.source, 'bot');
    // one move only, and no reviews at all
    const one = await playGame('e4', 'w');
    checkReport(one.coach.gameReport({ moves: one.uci, playerColor: 'w' }), 'en');
    const none = new Coach({ analyse: fakeEngine().analyse });
    const r0 = none.gameReport({ moves: [], playerColor: 'b' });
    checkReport(r0, 'en');
    assert.equal(r0.keyMoments.length, 0);
    assert.equal(r0.summary.accuracy, null);
  });

  test('clock notes separate time trouble from plenty of time', async () => {
    const { coach, uci } = await playGame(SHILLING, 'w', { overrides: shillingOverrides() });
    const n = uci.length;
    const plenty = uci.map((_, i) => 280 - i * 5);
    const rp = coach.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1', timeControl: '300' }, clocks: plenty });
    checkReport(rp, 'en');
    assert.ok(rp.timeNotes.some((t) => /plenty of time/.test(t)), rp.timeNotes.join(' | '));
    assert.ok(rp.keyMoments.some((k) => /not about speed/.test(k.why)));
    const low = uci.map((_, i) => (i < 4 ? 200 - i * 40 : 25 - i));
    const rl = coach.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1', timeControl: '300' }, clocks: low });
    assert.ok(rl.timeNotes.some((t) => /less than 0:30/.test(t)), rl.timeNotes.join(' | '));
    assert.ok(rl.keyMoments.some((k) => /time-trouble decision/.test(k.why)));
    assert.ok(rl.record.mistakes.some((m) => typeof m.clock === 'number' && m.clock < 30));
    await coach.setLanguage('fr');
    const rf = coach.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1', timeControl: '300' }, clocks: low });
    checkReport(rf, 'fr');
    assert.ok(rf.timeNotes.some((t) => /moins de 30 s/.test(t)), rf.timeNotes.join(' | '));
    assert.equal(n, uci.length);
  });

  test('missed opponent mistakes and taken chances', async () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxd4?? no: here Black (the player) answers a White blunder.
    // White hangs the queen with 3.Qh5?? ... we use an engine override to make the gift explicit.
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse });
    coach.reset({ playerColor: 'b' });
    const c = new Chess();
    const san = ['e4', 'e5', 'Qg4', 'd5', 'Qxg7', 'Bxg7'];
    const uci = [];
    for (const s of san) {
      const fen = c.fen();
      const m = c.move(s);
      uci.push(m.from + m.to);
      if (m.color === 'b') await coach.reviewMove({ fenBefore: fen, uci: uci[uci.length - 1], historyUci: uci.slice() });
    }
    const rep = coach.gameReport({ moves: uci, playerColor: 'b', headers: { result: '0-1' } });
    checkReport(rep, 'en');
    assert.ok(rep.keyMoments.some((k) => k.kind === 'opportunity' && k.ply === 5), JSON.stringify(rep.keyMoments.map((k) => [k.kind, k.ply])));
  });

  test('evals cover both colors in White\'s view', async () => {
    const { coach, uci } = await playGame(SHILLING, 'w', { overrides: shillingOverrides() });
    const rep = coach.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1' } });
    const plies = rep.evals.map((e) => e.ply);
    assert.ok(plies.includes(1) && plies.includes(2) && plies.includes(uci.length));
    assert.equal(rep.evals[rep.evals.length - 1].win, 0); // White is mated
  });
});

describe('exportState / importState', () => {
  test('round trip, re-rendered in the current language, without engine calls', async () => {
    const { coach, uci } = await playGame('e4 e5 Nf3 Nc6 Ba6', 'w');
    coach.nextAdvice();
    const snap = coach.exportState();
    assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
    const calls = [];
    const fresh = new Coach({ analyse: async (...a) => { calls.push(a); throw new Error('no engine'); }, lang: 'fr' });
    const out = fresh.importState(snap);
    assert.equal(calls.length, 0);
    assert.deepEqual(out.reviews.map((r) => r.ply), [...coach.reviews.keys()].sort((a, b) => a - b));
    assert.equal(out.advice.length, coach.advice.length);
    assert.equal(out.advice[0].id, coach.advice[0].id);
    for (const r of out.reviews) assert.deepEqual(frenchProblems(r.comment), [], r.comment);
    for (const a of out.advice) for (const s of [a.title, a.summary, a.drill, ...a.points]) assert.deepEqual(frenchProblems(s), [], s);
    const back = await fresh.setLanguage('en');
    const orig = [...coach.reviews.values()].sort((a, b) => a.ply - b.ply);
    assert.deepEqual(back.reviews.map((r) => r.comment), orig.map((r) => r.comment));
    assert.equal(back.advice[0].title, coach.advice[0].title);
    // the restored coach can produce the same report
    const rep = fresh.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1' } });
    assert.ok(rep.keyMoments.length >= 1);
  });

  test('tolerates bad data', () => {
    const c = new Coach({ analyse: fakeEngine().analyse });
    for (const bad of [null, 42, 'x', {}, { reviews: 'no' }, { reviews: [null, { review: { ply: 'a' } }, { review: { ply: 1, uci: 'e2e4', san: 'e4', classification: 'best' } }], advice: [null, { id: 3 }] }]) {
      const out = c.importState(bad);
      assert.deepEqual(out.reviews, []);
      assert.ok(Array.isArray(out.advice));
    }
  });
});

describe('gamePatterns', () => {
  const rec = (i, themes, extra = {}) => ({
    id: 'g' + i, date: `2026-11-${String(i + 1).padStart(2, '0')}`, source: 'import', result: 'loss', playerColor: 'w', opponent: 'x',
    accuracy: 60 + i * 3, acpl: 50, counts: { blunder: themes.length ? 1 : 0 }, weaknesses: themes, phases: {}, opening: null,
    mistakes: themes.map((t) => ({ ply: 10, phase: 'middlegame', classification: 'blunder', themes: [t], cpLoss: 300, clock: extra.clock ?? null })),
  });
  test('needs at least 3 games, never claims more than the data says', () => {
    for (const lang of ['en', 'fr']) {
      const p = gamePatterns([rec(0, ['hung-piece']), rec(1, ['hung-piece'])], lang);
      assert.equal(p.length, 1);
      assert.equal(p[0].key, 'need-more-games');
      assert.match(p[0].text, lang === 'fr' ? /2 parties analysées, il en faut au moins 3/ : /2 reviewed games, at least 3 needed/);
    }
    assert.equal(gamePatterns(null, 'en')[0].key, 'need-more-games');
    const one = gamePatterns([rec(0, ['fork']), rec(1, []), rec(2, [])], 'en');
    assert.ok(!one.some((p) => p.key === 'fork')); // a single occurrence is not a pattern
  });
  test('recurring mistakes, trends and progress', () => {
    const recs = [rec(0, ['hung-piece']), rec(1, ['hung-piece']), rec(2, ['hung-piece', 'fork']), rec(3, []), rec(4, []), rec(5, ['fork'], { clock: 12 }), rec(6, [], {})];
    recs[6].mistakes = [{ ply: 30, phase: 'endgame', classification: 'mistake', themes: [], cpLoss: 200, clock: 8 }];
    const p = gamePatterns(recs, 'en');
    const hung = p.find((x) => x.key === 'hung-piece');
    assert.equal(hung.games, 3);
    assert.equal(hung.of, 7);
    assert.equal(hung.trend, 'better');
    assert.match(hung.text, /In 3 of your last 7 games\. It happens less often than before\./);
    assert.ok(p.find((x) => x.key === 'time-trouble'));
    const acc = p.find((x) => x.key === 'accuracy');
    assert.equal(acc.trend, 'better');
    const fr = gamePatterns(recs, 'fr');
    for (const x of fr) for (const s of [x.title, x.text]) assert.deepEqual(frenchProblems(s), [], s);
    assert.equal(fr.find((x) => x.key === 'hung-piece').title, 'Laisser des pièces sans protection');
  });
  test('the report says whether a pattern happened again in this game', async () => {
    const { coach, uci } = await playGame('e4 e5 Nf3 Nc6 Ba6', 'w');
    const past = [rec(0, ['hung-piece']), rec(1, ['hung-piece']), rec(2, [])];
    const rep = coach.gameReport({ moves: uci, playerColor: 'w', headers: { result: '0-1' }, past });
    const hung = rep.patterns.find((x) => x.key === 'hung-piece');
    assert.ok(hung, JSON.stringify(rep.patterns));
    assert.match(hung.text, /happened again in this game \(move 3\)/);
    assert.equal(hung.games, 3);
  });
});

describe('V3 dictionaries', () => {
  test('French has every key', () => {
    const fr = new Set(v3Keys('fr'));
    for (const k of v3Keys('en')) assert.ok(fr.has(k), k);
    assert.deepEqual(whyKeys('fr').sort(), whyKeys('en').sort());
    for (const t of THEME_IDS) assert.ok(whyKeys('en').includes(t) || t === 'missed-chance', t);
  });
});
