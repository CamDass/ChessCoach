// French coaching: every visible sentence in French, real French grammar, and setLanguage().
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { Coach, CLASSIFICATIONS, weaknessLabel, classLabel } from '../js/coach.js';
import { A, render, dictionaryKeys, themeKeys, THEME_IDS } from '../js/coach-text.js';
import { OPENINGS, findOpening } from '../js/openings.js';
import {
  fakeEngine, deferredEngine, reviewHistory, play, key, fenAfterHistory, frenchProblems,
} from './coach-helpers.js';

const NB = ' ';
function assertFrench(text, where = '') {
  const probs = frenchProblems(text);
  assert.deepEqual(probs, [], `${where}: ${probs.join('; ')}\n  in: ${text}`);
}
function assertAdviceFrench(a) {
  for (const s of [a.title, a.summary, a.drill, ...a.points]) if (s) assertFrench(s, `advice ${a.kind}`);
}

/* ------------------------------------------------------------ the checker itself */

describe('French checker', () => {
  test('catches English, English piece letters, broken elisions and spacing', () => {
    assert.ok(frenchProblems('Your knight is hanging').length);
    assert.ok(frenchProblems('Tu pouvais jouer 12.Nf3.').length);
    assert.ok(frenchProblems('le pion de e5 tombe').length);
    assert.ok(frenchProblems('le attaque arrive').length);
    assert.ok(frenchProblems('il revient à le centre').length);
    assert.ok(frenchProblems('Attention: une fourchette').length);
    assert.deepEqual(frenchProblems(`Attention${NB}: ton cavalier en e5 et l'attaque de 12.Cf3 sur la case e5${NB}!`), []);
  });
});

/* ------------------------------------------------------------ dictionaries */

describe('French dictionaries', () => {
  test('every English template and theme field exists in French', () => {
    const fr = new Set(dictionaryKeys('fr'));
    for (const k of dictionaryKeys('en')) assert.ok(fr.has(k), `missing French template ${k}`);
    const en = themeKeys('en');
    const frT = themeKeys('fr');
    for (const id of THEME_IDS) assert.deepEqual(frT[id], en[id], `theme ${id}`);
  });

  test('labels and weakness labels', () => {
    for (const c of CLASSIFICATIONS) assertFrench(classLabel(c, 'fr'), c);
    assert.equal(classLabel('blunder', 'fr'), 'Gaffe');
    assert.equal(classLabel('inaccuracy', 'fr'), 'Imprécision');
    assert.equal(classLabel('book', 'fr'), 'Coup théorique');
    for (const id of THEME_IDS) assertFrench(weaknessLabel(id, 'fr'), id);
    assert.equal(weaknessLabel('fork', 'fr'), 'Tomber dans des fourchettes');
    assert.equal(weaknessLabel('fork', 'en'), 'Walking into forks');
    assert.equal(weaknessLabel('phase-endgame', 'fr'), 'La finale');
    assert.equal(weaknessLabel('Some old English sentence', 'fr'), 'Some old English sentence');
  });

  test('every template renders proper French for every piece type', () => {
    const types = ['p', 'n', 'b', 'r', 'q', 'k'];
    const fen = fenAfterHistory(['e2e4', 'e7e5']);
    for (const t of types) {
      const u = types[(types.indexOf(t) + 2) % types.length];
      const p = {
        piece: t, mover: u, forker: t, sq: 'e5', a: 2, d: 1, n: 2, m: 5, gain: 2, net: 2, file: 'g', files: ['c', 'e'],
        reply: { n: 12, c: 'b', san: 'Nxe5' }, move: { n: 3, c: 'w', san: 'Bxf7+' }, best: 'Qxf7#', san: 'O-O',
        line: { fen, sans: ['Nf3', 'Nc6', 'Bb5'] }, front: { type: t, square: 'e4' }, back: { type: u, square: 'e8' },
        slider: { type: 'b', square: 'b2' }, target: { type: t, square: 'g7' }, absolute: true, full: t !== 'p',
        targets: [{ type: 'k', square: 'e8' }, { type: u === 'k' ? 'q' : u, square: 'a8' }],
        pieces: [{ type: 'n', square: 'b1' }, { type: 'b', square: 'c1' }],
        o: { hist: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'] }, acc: 72.4, from: 61, to: 23, cls: 'mistake', good: false,
        phase: 'middlegame', wins: A('winsIt', { piece: t }), idea: A('hintCheck'), title: A('defTitle', { cls: 'blunder' }),
        label: A('th', { id: 'fork', f: 'label' }), lesson: A('th', { id: 'fork', f: 'lesson' }), text: A('hungFree', { piece: t, sq: 'e5', reply: { n: 12, c: 'b', san: 'Nxe5' }, wins: 'le gagne' }),
        comment: 'Un commentaire.', a: A('checkmate'),
      };
      for (const k of dictionaryKeys('fr')) {
        if (k === 'defTitle') continue;
        for (let v = 0; v < 3; v++) assertFrench(render(A(k, p, v), 'fr'), `${k} (${t})`);
      }
    }
    for (const id of THEME_IDS) {
      for (const f of ['label', 'lesson', 'step']) assertFrench(render(A('th', { id, f }), 'fr'), `${id}.${f}`);
      for (let v = 0; v < 3; v++) for (const f of ['titles', 'drills']) assertFrench(render(A('th', { id, f }, v), 'fr'), `${id}.${f}`);
    }
    for (const cls of ['blunder', 'mistake', 'miss', 'inaccuracy']) for (let v = 0; v < 3; v++) assertFrench(render(A('defTitle', { cls }, v), 'fr'), cls);
  });

  test('agreement: la tour, la dame, le fou', () => {
    const reply = { n: 5, c: 'b', san: 'Bxd4' };
    assert.equal(render(A('ignoredThreat', { piece: 'q', sq: 'd4', reply, wins: A('winsIt', { piece: 'q' }) }), 'fr'),
      `Ta dame en d4 était déjà attaquée, et ce coup ne l'a pas sauvée${NB}: 5...Fxd4 la gagne.`);
    assert.equal(render(A('ignoredThreat', { piece: 'n', sq: 'd4', reply, wins: A('winsIt', { piece: 'n' }) }), 'fr'),
      `Ton cavalier en d4 était déjà attaqué, et ce coup ne l'a pas sauvé${NB}: 5...Fxd4 le gagne.`);
    assert.equal(render(A('removedDefender', { mover: 'q', piece: 'r', sq: 'd4', reply, wins: A('winsIt', { piece: 'r' }) }), 'fr'),
      `Ta dame protégeait ta tour en d4. Comme elle est partie, 5...Fxd4 la gagne.`);
    assert.equal(render(A('samePiece', { piece: 'b' }), 'fr'),
      `Ce fou a déjà joué. Dans l'ouverture, fais plutôt entrer une nouvelle pièce en jeu.`);
  });
});

/* ------------------------------------------------------------ openings */

describe('French opening names', () => {
  test('every opening has a French name and idea', () => {
    for (const o of OPENINGS) {
      assert.ok(o.fr && o.fr.name && o.fr.idea && ['m', 'f'].includes(o.fr.gender), o.name);
      assertFrench(o.fr.name, o.name);
      assertFrench(o.fr.idea, o.name);
    }
    assert.equal(findOpening(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'], 'fr').name, 'Partie espagnole');
    assert.equal(findOpening(['e2e4', 'c7c5'], 'fr').name, 'Défense sicilienne');
    assert.equal(findOpening(['d2d4', 'd7d5', 'c2c4'], 'fr').gender, 'm');
    assert.equal(findOpening(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']).name, 'Ruy Lopez');
  });

  test('book comments use the French name with the right article', async () => {
    const analyse = async (fen) => {
      const m = new Chess(fen).moves({ verbose: true })[0];
      const u = m.from + m.to;
      return { fen, depth: 10, bestMove: u, lines: [{ multipv: 1, depth: 10, move: u, pv: [u], cp: 0, mate: null }] };
    };
    const coach = new Coach({ analyse, lang: 'fr' });
    const line = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4'];
    const r5 = await reviewHistory(coach, line.slice(0, 5));
    assert.equal(r5.comment, `Coup théorique${NB}: Partie espagnole. Le fou met la pression sur le cavalier qui défend e5.`);
    assert.equal(r5.label, 'Coup théorique');
    const r7 = await reviewHistory(coach, line);
    assert.equal(r7.comment, `Coup théorique${NB}: on est toujours dans la partie espagnole.`);
    // masculine and elided names
    const c2 = new Coach({ analyse, lang: 'fr' });
    await reviewHistory(c2, ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3']);
    const g = await reviewHistory(c2, ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3', 'g8f6', 'c1g5']);
    assert.equal(g.comment, `Coup théorique${NB}: on est toujours dans le gambit dame refusé.`);
    const c3 = new Coach({ analyse, lang: 'fr' });
    await reviewHistory(c3, ['c2c4']);
    const e = await reviewHistory(c3, ['c2c4', 'e7e5', 'b1c3']);
    assert.equal(e.comment, `Coup théorique${NB}: on est toujours dans l'ouverture anglaise.`);
  });
});

/* ------------------------------------------------------------ every motif in French */

async function frReview(overrides, args) {
  const { analyse } = fakeEngine(overrides);
  const coach = new Coach({ analyse, lang: 'fr' });
  coach.reset({ playerColor: args.playerColor || 'w', botId: 'leo' });
  const r = args.hist ? await reviewHistory(coach, args.hist) : await coach.reviewMove(args);
  assertFrench(r.comment, `comment ${r.classification}`);
  assertFrench(r.label, 'label');
  const adv = coach.nextAdvice();
  if (adv) assertAdviceFrench(adv);
  return { r, adv, coach };
}

describe('every motif, in French', () => {
  test('hung piece (3.Fa6)', async () => {
    const { r, adv, coach } = await frReview({}, { hist: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6'] });
    assert.equal(r.comment.split('. ')[0], `Ton fou en a6 n'est pas protégé, donc 3...bxa6 le gagne`);
    assert.equal(r.san, 'Ba6'); // data stays canonical
    assert.equal(r.reply.san, 'bxa6');
    assert.ok(adv && adv.title.includes('(3.Fa6)'), adv && adv.title);
    assert.ok(adv.points.some((p) => p.startsWith('Tes chances de gain sont passées de')));
    assertFrench(coach.buildPrompt(adv).split('\n').filter((l) => !l.includes('FEN')).join('\n'), 'prompt');
  });

  test('removed defender', async () => {
    const { r } = await frReview({}, { fenBefore: '4k3/8/8/2b5/3N4/8/8/3QK3 w - - 0 1', uci: 'd1b1' });
    assert.match(r.comment, /^Ta dame protégeait ton cavalier en d4\. Comme elle est partie, 1\.\.\.Fxd4 le gagne\./);
  });

  test('ignored threat on the queen (feminine agreement)', async () => {
    const { r } = await frReview({}, { fenBefore: '4k3/8/8/2b5/3Q4/8/8/4K3 w - - 0 1', uci: 'e1e2' });
    assert.ok(r.themes.includes('ignored-threat'));
    assert.match(r.comment, /^Ta dame en d4 était déjà attaquée, et ce coup ne l'a pas sauvée : 1\.\.\.Fxd4 la gagne\./);
  });

  test('losing capture', async () => {
    const { r } = await frReview({}, { hist: ['e2e4', 'e7e5', 'f1c4', 'g8f6', 'c4f7'] });
    assert.ok(r.themes.includes('bad-trade'));
    assert.match(r.comment, /^Cette prise perd du matériel : après 3\.\.\.Rxf7, /);
    assert.match(r.comment, /Ton fou en f7 est attaqué une fois et n'est pas défendu\./);
  });

  test('fork', async () => {
    const fenBefore = '4k3/8/8/8/3n4/8/8/1R2K3 w - - 0 1';
    const { r } = await frReview({
      [key(fenBefore)]: { lines: [{ move: 'e1d2', pv: ['e1d2'], cp: 0 }, { move: 'e1f2', cp: 0 }] },
      [key(play(fenBefore, 'b1a1'))]: { lines: [{ move: 'd4c2', pv: ['d4c2', 'e1d2', 'c2a1'], cp: 500 }] },
    }, { fenBefore, uci: 'b1a1' });
    assert.match(r.comment, /^Ensuite, 1\.\.\.Cc2\+ est une fourchette : le cavalier attaque en même temps ton roi et ta tour en a1\./);
  });

  test('pin', async () => {
    const fenBefore = '4k3/8/8/2b5/8/2N5/8/5K2 w - - 0 1';
    const { r } = await frReview({
      [key(fenBefore)]: { lines: [{ move: 'f1g2', pv: ['f1g2'], cp: 20 }, { move: 'f1f2', cp: 15 }] },
      [key(play(fenBefore, 'f1e1'))]: { lines: [{ move: 'c5b4', pv: ['c5b4', 'e1d2'], cp: 150 }] },
    }, { fenBefore, uci: 'f1e1' });
    assert.match(r.comment, /1\.\.\.Fb4 cloue ton cavalier en c3 sur ton roi : il ne peut plus bouger du tout\./);
  });

  test('skewer and discovered attack templates', () => {
    const reply = { n: 30, c: 'w', san: 'Ra1+' };
    assert.equal(render(A('allowedSkewer', { reply, front: { type: 'k', square: 'a5' }, back: { type: 'q', square: 'a8' } }), 'fr'),
      `Ensuite, 30.Ta1+ est une enfilade${NB}: ton roi est attaqué, et dès qu'il bouge, ta dame en a8, placée derrière, tombe.`);
    assert.equal(render(A('allowedDiscovery', { reply: { n: 20, c: 'w', san: 'Nc5+' }, slider: { type: 'r', square: 'e1' }, target: { type: 'k', square: 'e8' } }), 'fr'),
      `Ensuite, 20.Cc5+ crée une attaque à la découverte${NB}: la tour en e1 attaque maintenant ton roi.`);
  });

  test('back-rank mate', async () => {
    const fenBefore = 'r5k1/5ppp/8/8/8/B7/5PPP/6K1 w - - 0 1';
    const { r, adv } = await frReview({
      [key(fenBefore)]: { lines: [{ move: 'h2h3', pv: ['h2h3', 'a8a2'], cp: 0 }, { move: 'g2g3', cp: -10 }] },
      [key(play(fenBefore, 'a3c5'))]: { lines: [{ move: 'a8a1', pv: ['a8a1'], mate: 1 }] },
    }, { fenBefore, uci: 'a3c5' });
    assert.equal(r.comment, `Ce coup permet 1...Ta1#, et c'est échec et mat. Ton roi est coincé sur sa dernière rangée, sans case de fuite. Il valait mieux jouer h3.`);
    assert.equal(r.label, 'Gaffe');
    assert.equal(adv.severity, 'critical');
  });

  test('missed mate, mate delivered, missed material, won material, missed fork', async () => {
    const mateFen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const m1 = await frReview({ [key(mateFen)]: { lines: [{ move: 'a1a8', pv: ['a1a8'], mate: 1 }, { move: 'h2h3', pv: ['h2h3'], cp: 450 }] } },
      { fenBefore: mateFen, uci: 'h2h3' });
    assert.ok(m1.r.comment.startsWith('Tu avais un mat en un coup avec Ta8#.'), m1.r.comment);
    assert.equal(m1.r.label, 'Occasion manquée');
    const m2 = await frReview({}, { fenBefore: mateFen, uci: 'a1a8' });
    assert.equal(m2.r.comment, `Échec et mat${NB}!`);
    const free = '4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1';
    const m3 = await frReview({}, { fenBefore: free, uci: 'e1e2' });
    assert.match(m3.r.comment, /^Tu pouvais gagner le cavalier en c5 avec Txc5 : il n'était pas assez défendu\./);
    const m4 = await frReview({}, { fenBefore: free, uci: 'c1c5' });
    assert.equal(m4.r.comment, `Tu as gagné du matériel${NB}: le cavalier en c5 n'était pas assez défendu.`);
    const forkFen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const m5 = await frReview({ [key(forkFen)]: { lines: [{ move: 'b5c7', pv: ['b5c7', 'e8d7', 'c7a8'], cp: 500 }, { move: 'e1d2', cp: 0 }] } },
      { fenBefore: forkFen, uci: 'e1d2' });
    assert.match(m5.r.comment, /Cc7\+ faisait une fourchette sur le roi et la tour en a8\./);
  });

  test('brilliant, great, forced, opening principles, pawn shield, endgame', async () => {
    const greek = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
    const b = await frReview({ [key(greek)]: { lines: [{ move: 'd3h7', pv: ['d3h7', 'g8h7', 'f3g5'], cp: 250 }, { move: 'e1g1', pv: ['e1g1'], cp: 30 }] } },
      { fenBefore: greek, uci: 'd3h7' });
    assert.equal(b.r.classification, 'brilliant');
    assert.equal(b.r.comment, `Brillant${NB}! Tu offres ton fou en h7, et le moteur confirme que le sacrifice fonctionne.`);
    assert.equal(b.adv.kind, 'praise');

    const kp = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const g = await frReview({ [key(kp)]: { lines: [{ move: 'e1d2', pv: ['e1d2', 'e8d7'], cp: 200 }, { move: 'e1f1', pv: ['e1f1'], cp: -300 }] } },
      { fenBefore: kp, uci: 'e1d2' });
    assert.equal(g.r.comment, `Très bien vu${NB}: c'est le seul coup qui garde ton avantage.`);

    const f = await frReview({}, { fenBefore: 'k7/8/8/8/8/8/1q6/K7 w - - 0 1', uci: 'a1b2' });
    assert.equal(f.r.comment, 'Le seul coup légal.');

    const histQ = ['e2e4', 'e7e5', 'd1h5'];
    const fbQ = fenAfterHistory(histQ.slice(0, -1));
    const q = await frReview({
      [key(fbQ)]: { lines: [{ move: 'g1f3', pv: ['g1f3', 'b8c6'], cp: 30 }, { move: 'b1c3', cp: 25 }] },
      [key(play(fbQ, 'd1h5'))]: { lines: [{ move: 'b8c6', pv: ['b8c6'], cp: 60 }] },
    }, { hist: histQ });
    assert.ok(q.r.themes.includes('early-queen'));
    assert.match(q.r.comment, /Sortir la dame si tôt/);
    assert.match(q.r.comment, /Développer avec Cf3 était meilleur/);

    const shield = 'r4rk1/ppp2ppp/8/8/8/8/PPP2PPP/R4RK1 w - - 0 15';
    const s = await frReview({
      [key(shield)]: { lines: [{ move: 'f1e1', pv: ['f1e1'], cp: 20 }, { move: 'a1e1', cp: 15 }] },
      [key(play(shield, 'g2g4'))]: { lines: [{ move: 'f8e8', pv: ['f8e8'], cp: 40 }] },
    }, { fenBefore: shield, uci: 'g2g4' });
    assert.equal(s.r.comment, 'Avancer le pion g affaiblit le bouclier de pions devant ton roi roqué. Il valait mieux jouer Tfe1.');

    const eg = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const e = await frReview({
      [key(eg)]: { lines: [{ move: 'e1d2', pv: ['e1d2', 'e8d7'], cp: 300 }, { move: 'e1f2', cp: 290 }] },
      [key(play(eg, 'e2e3'))]: { lines: [{ move: 'e8e7', pv: ['e8e7', 'e1d2'], cp: 0 }] },
    }, { fenBefore: eg, uci: 'e2e3' });
    assert.equal(e.r.comment, `En finale, le roi est une pièce de combat${NB}: Rd2 le rapproche de l'action.`);
  });

  test('a whole game of advice in French (frequency 3)', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, frequency: 3, lang: 'fr' });
    coach.reset({ playerColor: 'w', botId: 'nora' });
    const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
    const hist = [];
    const kinds = new Set();
    for (let i = 0; i < 40; i++) {
      hist.push(cycle[i % 4]);
      if (i % 2 === 0) {
        const r = await reviewHistory(coach, hist.slice());
        assertFrench(r.comment, 'shuffle comment');
        const a = coach.nextAdvice();
        if (a) { assertAdviceFrench(a); kinds.add(a.kind); }
      }
    }
    assert.ok(kinds.has('opening') && kinds.has('position'), [...kinds].join());
    const s = coach.summary({ result: { winner: 'w', reason: 'checkmate', text: '' } });
    for (const x of [...s.strengths, ...s.weaknesses, ...s.nextSteps, s.eloNote]) if (x) assertFrench(x, 'summary');
  });

  test('recurring pattern advice in French', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, lang: 'fr' });
    for (const n of [1, 3, 5]) {
      await coach.reviewMove({ fenBefore: `4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 ${n}`, uci: 'e1e2' });
      const a = coach.nextAdvice();
      assertAdviceFrench(a);
    }
    let pattern = null;
    for (let i = 0; i < 6 && !pattern; i++) {
      await coach.reviewMove({ fenBefore: `4k3/8/8/8/8/8/4P3/4K3 w - - 0 ${10 + i}`, uci: 'e1d1' });
      const a = coach.nextAdvice();
      if (a) assertAdviceFrench(a);
      if (a && a.kind === 'pattern') pattern = a;
    }
    assert.ok(pattern);
    assert.match(pattern.title, /ne pas voir les menaces adverses/);
    assert.match(pattern.summary, /^3 de tes \d+ derniers coups avaient le même problème\./);
  });
});

/* ------------------------------------------------------------ hint, summary, prompt */

describe('hint, summary and prompt in French', () => {
  test('hints', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, lang: 'fr' });
    const h1 = await coach.hint('4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1');
    assert.equal(h1.text, 'Le cavalier adverse en c5 n\'est pas assez défendu. Tu peux gagner du matériel. Le moteur propose Txc5.');
    assert.equal(h1.san, 'Rxc5');
    const h2 = await coach.hint('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
    assertFrench(h2.text, 'hint mate');
    assert.match(h2.text, /Ta8#\.$/);
    const h3 = await coach.hint('4k3/8/8/2b5/3Q4/8/8/4K3 w - - 0 1');
    assertFrench(h3.text, 'hint danger');
    const h4 = await coach.hint('4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1');
    assert.match(h4.text, /^Ton cavalier en d4 est en danger : il est attaqué une fois et n'est pas défendu\. Sauve-le d'abord\./);
  });

  test('summary in French with weaknessKeys', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, lang: 'fr' });
    coach.reset({ playerColor: 'w', botId: 'nora' });
    for (let i = 0; i < 6; i++) await coach.reviewMove({ fenBefore: `4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 ${i + 1}`, uci: 'e1e2' });
    const s = coach.summary({ result: { winner: 'b', reason: 'checkmate', text: '' } });
    assert.equal(s.weaknessKeys[0], 'ignored-threat');
    assert.equal(s.weaknesses[0], 'Ne pas voir les menaces adverses');
    assert.equal(s.weaknesses.length, s.weaknessKeys.length);
    for (const w of s.weaknesses) assertFrench(w, 'weakness');
    assert.equal(s.weaknesses[0], weaknessLabel(s.weaknessKeys[0], 'fr'));
    for (const x of [...s.strengths, ...s.nextSteps, s.keyMoment.text]) assertFrench(x, 'summary');
    assert.match(s.keyMoment.text, /^1\.Re2 \(Gaffe\) : /);
    assert.equal(s.eloNote, `Estimation grossière à partir d'une seule partie${NB}: elle peut se tromper de plusieurs centaines de points.`);
    const en = new Coach({ analyse });
    await en.reviewMove({ fenBefore: '4k3/8/8/2b5/3N4/8/8/4K3 w - - 0 1', uci: 'e1e2' });
    assert.equal(en.summary({ result: null }).weaknessKeys[0], 'ignored-threat');
  });

  test('prompt asks for a French answer, with French move letters', async () => {
    const { analyse } = fakeEngine();
    const coach = new Coach({ analyse, lang: 'fr' });
    await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    const adv = coach.nextAdvice();
    const prompt = coach.buildPrompt(adv);
    assert.match(prompt, /1\.e4 e5 2\.Cf3 Cc6 3\.Fa6/);
    assert.match(prompt, /Réponds en français/);
    assert.match(prompt, /N'invente pas d'autres variantes/);
    assert.match(prompt, /FEN/);
    assertFrench(prompt.split('\n').filter((l) => !l.includes('FEN')).join('\n'), 'prompt');
    await coach.setLanguage('en');
    assert.match(coach.buildPrompt(adv), /Do not invent/);
    assert.match(coach.buildPrompt(adv), /3\.Ba6/);
  });
});

/* ------------------------------------------------------------ setLanguage */

describe('setLanguage', () => {
  test('re-renders reviews and advice without any engine search', async () => {
    const eng = fakeEngine();
    const coach = new Coach({ analyse: eng.analyse });
    await reviewHistory(coach, ['e2e4']);
    const r = await reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    const adv = coach.nextAdvice();
    const enComment = r.comment;
    const enTitle = adv.title;
    const calls = eng.calls.length;
    const fr = await coach.setLanguage('fr');
    assert.equal(eng.calls.length, calls);
    assert.deepEqual(fr.reviews.map((x) => x.ply), [1, 5]);
    const r5 = fr.reviews[1];
    assert.equal(r5.classification, r.classification);
    assert.equal(r5.winAfter, r.winAfter);
    assert.equal(r5.accuracy, r.accuracy);
    assert.equal(r5.san, 'Ba6');
    assert.equal(r5.label, classLabel(r.classification, 'fr'));
    assertFrench(r5.comment, 'switched comment');
    assert.equal(fr.advice.length, 1);
    assert.equal(fr.advice[0].id, adv.id);
    assert.equal(fr.advice[0].severity, adv.severity);
    assertAdviceFrench(fr.advice[0]);
    assert.equal(coach.reviews.get(5).comment, r5.comment);
    // and back: identical English text
    const en = await coach.setLanguage('en');
    assert.equal(en.reviews[1].comment, enComment);
    assert.equal(en.advice[0].title, enTitle);
    // unknown language keeps the current one
    await coach.setLanguage('de');
    assert.equal(coach.lang, 'en');
  });

  test('safe with reviews in flight, quick switches, undo and reset', async () => {
    const eng = deferredEngine();
    const coach = new Coach({ analyse: eng.analyse });
    const p = reviewHistory(coach, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1a6']);
    const s1 = coach.setLanguage('fr');
    const s2 = coach.setLanguage('en');
    const s3 = coach.setLanguage('fr');
    await Promise.all([s1, s2, s3]);
    await eng.flush();
    const r = await p;
    assertFrench(r.comment, 'in-flight review');
    assert.equal(coach.reviews.get(5).comment, r.comment);
    const a = coach.nextAdvice();
    assertAdviceFrench(a);
    // undo then switch: removed advice does not come back
    coach.removeFromPly(5);
    const snap = await coach.setLanguage('en');
    assert.deepEqual(snap.reviews, []);
    assert.deepEqual(snap.advice, []);
    // reset during a switch
    const q = reviewHistory(coach, ['e2e4']);
    coach.reset({ playerColor: 'w' });
    const snap2 = await coach.setLanguage('fr');
    await eng.flush();
    await q;
    assert.deepEqual(snap2.reviews, []);
    assert.equal(coach.reviews.size, 0);
  });
});
