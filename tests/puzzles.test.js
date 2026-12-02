// Puzzle controller tests with fake data, coach and engine that follow SPEC.md,
// plus a run against the real puzzle set when it is present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Chess } from '../vendor/chess.js';
import { createPuzzles, ratingDelta } from '../js/puzzles.js';
import { createGame } from '../js/game.js';
import { createClaude } from '../js/claude.js';
import { createStorage, STORAGE_PREFIX } from '../js/storage.js';
import { FakeCoach, FakeEngine, fakeHost, flush, memory, parse, tick, toUci } from './game-fakes.js';

const DAY = 24 * 60 * 60 * 1000;
const THEMES = ['fork', 'pin', 'mate'];
// The opponent plays e4, the player (black) answers e5, Nc6 and a6.
const LINE = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6'];
const opening = (id, rating, themes = ['fork']) => ({ id, fen: new Chess().fen(), moves: [...LINE], rating, themes });
// Two rooks: both Rd8 and Re8 are mate.
const MATE = { id: 'mate', fen: '6k1/p4ppp/8/8/8/8/8/3RR1K1 b - - 0 1', moves: ['a7a6', 'd1d8'], rating: 1210, themes: ['mate'] };

class FakeData {
  constructor(puzzles) {
    this.puzzles = puzzles;
    this.picks = [];
    this.held = [];
    this.hold = false;
    this.fail = false;
  }

  gate(value) {
    if (this.fail) return Promise.reject(new Error('offline'));
    if (!this.hold) return Promise.resolve(value());
    return new Promise((resolve) => this.held.push(() => resolve(value())));
  }

  themes() {
    return Promise.resolve([...THEMES]);
  }

  pick({ rating, theme, exclude }) {
    this.picks.push({ rating, theme, exclude: new Set(exclude) });
    return this.gate(() => this.puzzles
      .filter((p) => !exclude.has(p.id) && (!theme || p.themes.includes(theme)))
      .sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating))[0] ?? null);
  }

  byId(id) {
    return this.gate(() => this.puzzles.find((p) => p.id === id) ?? null);
  }
}

const apps = [];

function setup({
  puzzles = [opening('a', 1200), opening('b', 1250, ['pin']), opening('c', 1400)],
  backend = memory(), manual, claude, lang = 'en', engine, coach, data, clock = { time: 1_000_000 },
  opponentDelay = 0, wrongDelay = 15,
} = {}) {
  engine ??= new FakeEngine({ manual });
  coach ??= new FakeCoach(engine, { lang });
  data ??= new FakeData(puzzles);
  const storage = createStorage({ backend, nav: { language: 'en' } });
  const controller = createPuzzles({
    data, coach, engine, storage, claude: claude ?? { available: false }, lang,
    now: () => clock.time, random: () => 0, opponentDelay, wrongDelay,
  });
  apps.push(controller);
  const app = { controller, engine, coach, data, storage, backend, clock, state: () => controller.getState() };
  return app;
}

/** Waits until no timer, load or automatic analysis is pending. */
async function settle(app) {
  let quiet = 0;
  for (let i = 0; i < 1000 && quiet < 4; i++) {
    await tick(2);
    const { status } = app.state();
    const automatic = app.engine.pending.some((p) => !app.engine.manual.has(p.kind));
    const manualCheck = status === 'checking' && app.engine.manual.has('analyse');
    quiet = (!['loading', 'opponent', 'checking'].includes(status) || manualCheck) && !automatic ? quiet + 1 : 0;
  }
  assert.ok(quiet >= 4, `the puzzle did not settle (${app.state().status})`);
}

async function opened(options) {
  const app = setup(options);
  app.controller.open();
  await settle(app);
  return app;
}

const play = async (app, uci) => {
  assert.equal(app.controller.move(parse(uci)), true, `move ${uci} in ${app.state().status}`);
  await settle(app);
};

async function solve(app) {
  for (const uci of [LINE[1], LINE[3], LINE[5]]) await play(app, uci);
  assert.equal(app.state().status, 'solved');
}

// ---------------------------------------------------------------------------
test('starts idle with a complete state', () => {
  const app = setup();
  const s = app.state();
  assert.equal(s.status, 'idle');
  assert.equal(s.mode, 'rated');
  assert.equal(s.puzzle, null);
  assert.deepEqual(s.legal, {});
  assert.deepEqual(s.progress, { done: 0, total: 0 });
  assert.deepEqual(s.rating, { user: 1200, target: 1200, auto: true, delta: null });
  assert.deepEqual(s.stats, { attempted: 0, solved: 0, streak: 0, bestStreak: 0, byTheme: [], history: [] });
  assert.deepEqual(s.review, { due: 0, total: 0 });
  assert.deepEqual(s.mistakes, { count: 0 });
  assert.deepEqual(s.assist, { stage: 0, strategy: null, hint: null, loading: false });
  assert.deepEqual(s.chat, { messages: [], busy: false, claude: false });
  assert.equal(app.controller.move({ from: 'e2', to: 'e4' }), false);
  assert.equal(app.data.picks.length, 0);
});

test('a clean solve: opponent moves, progress, rating, themes revealed afterwards', async () => {
  const app = setup({ opponentDelay: 20 });
  const seen = [];
  app.controller.subscribe((s) => seen.push(s.status));
  const loading = app.controller.open();
  assert.equal(app.state().status, 'loading');
  await loading;
  let s = app.state();
  assert.equal(s.status, 'opponent');
  assert.equal(s.fen, new Chess().fen());
  assert.deepEqual(s.legal, {});
  assert.deepEqual(s.puzzle, { key: 'l:a', source: 'lichess', rating: 1200, themes: [], playerColor: 'b', info: null });
  assert.deepEqual(s.themes, THEMES);
  await settle(app);
  s = app.state();
  assert.equal(s.status, 'solving');
  assert.equal(s.orientation, 'b');
  assert.deepEqual(s.lastMove, { from: 'e2', to: 'e4' });
  assert.ok(s.legal.e7);
  assert.deepEqual(s.progress, { done: 0, total: 3 });
  assert.equal(app.controller.move({ from: 'e7', to: 'e2' }), false);

  assert.equal(app.controller.move(parse('e7e5')), true);
  assert.equal(app.state().status, 'opponent');
  assert.equal(app.state().feedback.kind, 'good');
  assert.deepEqual(app.state().progress, { done: 1, total: 3 });
  assert.equal(app.controller.move(parse('b8c6')), false, 'not while the opponent moves');
  await settle(app);
  await play(app, 'b8c6');
  await play(app, 'a7a6');
  s = app.state();
  assert.equal(s.status, 'solved');
  assert.equal(s.missed, false);
  assert.equal(s.feedback.text, 'Solved!');
  assert.deepEqual(s.progress, { done: 3, total: 3 });
  assert.deepEqual(s.puzzle.themes, ['fork']);
  assert.equal(s.rating.delta, 32);
  assert.equal(s.rating.user, 1232);
  assert.equal(s.rating.target, 1250);
  assert.equal(s.stats.attempted, 1);
  assert.equal(s.stats.solved, 1);
  assert.equal(s.stats.streak, 1);
  assert.deepEqual(s.stats.byTheme, [{ theme: 'fork', attempted: 1, solved: 1 }]);
  assert.deepEqual(s.stats.history.map((h) => [h.key, h.result, h.delta]), [['l:a', 'solved', 32]]);
  assert.ok(seen.includes('opponent'));

  // Solved puzzles are never offered again; with none left the state says so.
  app.controller.next();
  await settle(app);
  assert.equal(app.state().puzzle.key, 'l:b');
  assert.ok(app.data.picks.at(-1).exclude.has('a'));
  assert.equal(app.state().rating.delta, null);
  await solve(app);
  app.controller.next();
  await settle(app);
  await solve(app);
  app.controller.next();
  await settle(app);
  assert.equal(app.state().status, 'empty');
  assert.equal(app.state().puzzle, null);
});

test('a wrong move counts once, shows the refutation, is taken back and can be retried', async () => {
  const app = await opened({ wrongDelay: 60 });
  app.coach.bestSan = 'Nf6';
  app.coach.evaluationText = 'Nf6 was much better.'; // would give a move away
  const before = app.state().fen;
  assert.equal(app.controller.move(parse('h7h6')), true);
  let s = app.state();
  assert.equal(s.status, 'checking');
  assert.equal(s.missed, true);
  assert.equal(s.rating.delta, -32, 'counted at once');
  assert.deepEqual(s.legal, {});
  assert.deepEqual(s.lastMove, { from: 'h7', to: 'h6' });
  await flush(4);
  s = app.state();
  assert.equal(s.feedback.kind, 'wrong');
  assert.ok(s.feedback.refutation.from);
  assert.ok(!s.feedback.text.includes('much better'), s.feedback.text);
  assert.match(s.feedback.text, /reply is/);
  await tick(90);
  s = app.state();
  assert.equal(s.status, 'solving');
  assert.equal(s.fen, before);
  assert.equal(s.feedback.refutation, null);
  assert.deepEqual(s.themes, THEMES);
  assert.deepEqual(s.puzzle.themes, []);

  // A harmless explanation is shown as the coach wrote it; retry takes the move back at once.
  app.coach.evaluationText = 'That loses time.';
  app.controller.move(parse('a7a5'));
  await flush(4);
  assert.equal(app.state().feedback.text, 'That loses time.');
  app.controller.retry();
  assert.equal(app.state().status, 'solving');
  await solve(app);
  s = app.state();
  assert.equal(s.stats.attempted, 1, 'scored once');
  assert.equal(s.stats.solved, 0);
  assert.equal(s.rating.user, 1168);
  assert.match(s.feedback.text, /review/);
  assert.deepEqual(app.storage.loadPuzzles().queue.map((e) => [e.key, e.step, e.due]), [['l:a', 0, app.clock.time + DAY]]);
  assert.deepEqual(app.storage.loadPuzzles().solved, []);
});

test('any checkmate solves the puzzle', async () => {
  for (const uci of ['e1e8', 'd1d8']) {
    const app = await opened({ puzzles: [MATE] });
    await play(app, uci);
    const s = app.state();
    assert.equal(s.status, 'solved');
    assert.equal(s.missed, false);
    assert.equal(s.checkSquare, 'g8');
    assert.deepEqual(s.progress, { done: 1, total: 1 });
    assert.equal(app.coach.evaluations.length, 0);
  }
});

test('the strategy is free; showing the move counts as failed and points at the puzzle move', async () => {
  const app = await opened();
  await app.controller.requestAdvice();
  assert.equal(app.state().assist.stage, 1);
  assert.equal(app.state().missed, false);
  assert.equal(app.state().stats.attempted, 0);
  await app.controller.requestAdvice(); // the fake engine suggests e2e4, not the puzzle move
  const s = app.state();
  assert.equal(s.assist.stage, 2);
  assert.deepEqual([s.assist.hint.uci, s.assist.hint.from, s.assist.hint.san], ['e7e5', 'e7', 'e5']);
  assert.equal(s.assist.hint.text, 'The move is e5.');
  assert.equal(s.missed, true);
  assert.equal(s.stats.attempted, 1);
  assert.ok(s.rating.delta < 0);
  await play(app, 'e7e5');
  assert.equal(app.state().assist.stage, 0, 'a new position');
  await play(app, 'b8c6');
  await play(app, 'a7a6');
  assert.equal(app.state().stats.solved, 0);
});

test('advice still points at the move when the coach cannot give a hint', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = await opened();
  await app.controller.requestAdvice();
  app.coach.hint = () => Promise.reject(new Error('dead'));
  await app.controller.requestAdvice();
  assert.equal(app.state().assist.hint.uci, 'e7e5');

  const failing = await opened();
  failing.engine.failAnalyse = new Error('dead');
  await failing.controller.requestAdvice();
  assert.equal(failing.state().assist.stage, 0);
  assert.equal(failing.state().feedback.text, 'No advice is available right now.');
  assert.equal(failing.state().missed, false);
});

test('showing the solution fails the puzzle; playback and practice retry do not score again', async () => {
  const app = await opened();
  await play(app, 'e7e5');
  app.controller.showSolution();
  let s = app.state();
  assert.equal(s.status, 'failed');
  assert.equal(s.missed, true);
  assert.deepEqual(s.puzzle.themes, ['fork']);
  assert.deepEqual(s.solution.line.map((m) => m.uci), LINE.slice(1));
  assert.deepEqual(s.solution.line[0], { uci: 'e7e5', san: 'e5' });
  assert.equal(s.solution.index, 2, 'where the player was');
  assert.deepEqual(s.legal, {});
  assert.equal(s.stats.attempted, 1);
  const here = s.fen;
  app.controller.solutionStep(1);
  assert.equal(app.state().solution.index, 3);
  assert.deepEqual(app.state().lastMove, { from: 'b8', to: 'c6' });
  app.controller.solutionStep(-50);
  assert.equal(app.state().solution.index, 0);
  assert.deepEqual(app.state().lastMove, { from: 'e2', to: 'e4' });
  app.controller.solutionStep(2);
  assert.equal(app.state().fen, here);
  app.controller.solutionStep(50);
  assert.equal(app.state().solution.index, 5);
  app.controller.showSolution();
  assert.equal(app.state().stats.attempted, 1);

  app.controller.retry();
  assert.equal(app.state().solution, null);
  await settle(app);
  assert.equal(app.state().status, 'solving');
  assert.deepEqual(app.state().puzzle.themes, []);
  await solve(app);
  assert.equal(app.state().stats.attempted, 1);
  assert.equal(app.state().stats.solved, 0);
  assert.equal(app.state().rating.user, 1168);
});

test('solutionStep does nothing before the puzzle is over', async () => {
  const app = await opened();
  app.controller.solutionStep(1);
  assert.equal(app.state().solution, null);
  assert.equal(app.state().status, 'solving');
});

test('failed puzzles come back after 1, 3, 7 and 21 days, then leave the queue', async () => {
  const app = await opened({ puzzles: [opening('a', 1200)] });
  await play(app, 'h7h6');
  assert.equal(app.state().review.total, 1);
  assert.equal(app.state().review.due, 0);
  app.controller.setMode('review');
  await settle(app);
  assert.equal(app.state().status, 'empty');
  const rating = app.state().rating.user;

  const queue = () => app.storage.loadPuzzles().queue[0];
  for (const [step, days] of [[0, 1], [1, 3], [2, 7]]) {
    assert.equal(queue().step, step);
    assert.equal(queue().due, app.clock.time + days * DAY);
    app.clock.time += days * DAY;
    app.controller.next();
    await settle(app);
    assert.equal(app.state().puzzle.key, 'l:a');
    await solve(app);
    assert.equal(app.state().rating.delta, null, 'reviews are not rated');
  }
  // A miss starts over.
  app.clock.time += 21 * DAY;
  app.controller.next();
  await settle(app);
  await play(app, 'h7h6');
  assert.deepEqual([queue().step, queue().due], [0, app.clock.time + DAY]);
  for (const days of [1, 3, 7, 21]) {
    app.clock.time += days * DAY;
    app.controller.next();
    await settle(app);
    await solve(app);
  }
  assert.equal(app.state().review.total, 0);
  assert.deepEqual(app.storage.loadPuzzles().solved, ['a']);
  assert.equal(app.state().rating.user, rating);
  app.controller.setMode('rated');
  await settle(app);
  assert.equal(app.state().status, 'empty');
});

test('a review whose puzzle no longer exists is dropped', async () => {
  const app = await opened();
  await play(app, 'h7h6');
  app.clock.time += 2 * DAY;
  app.data.puzzles = [];
  app.controller.setMode('review');
  await settle(app);
  assert.equal(app.state().status, 'empty');
  assert.equal(app.state().review.total, 0);
});

// ---------------------------------------------------------------------------
// Personal mistakes
// ---------------------------------------------------------------------------
const mistake = (date = new Date(500_000).toISOString()) => ({
  key: 'start',
  fen: new Chess().fen(),
  played: { uci: 'g1h3', san: 'Nh3' },
  best: { uci: 'e2e4', san: 'e4' },
  line: ['e4', 'e5', 'Nf3'],
  classification: 'blunder',
  themes: ['hung-piece'],
  date,
});

test('my mistakes: the engine decides what is good enough', async () => {
  const app = setup({ lang: 'fr' });
  app.controller.setMode('mistakes');
  assert.equal(app.state().status, 'idle');
  app.controller.open();
  await settle(app);
  assert.equal(app.state().status, 'empty');
  app.storage.saveMistakes([mistake()]);
  app.controller.refresh();
  assert.equal(app.state().mistakes.count, 1);
  app.controller.open();
  await settle(app);
  let s = app.state();
  assert.equal(s.status, 'solving');
  assert.deepEqual(s.puzzle, {
    key: 'm:start', source: 'mistake', rating: null, themes: [], playerColor: 'w',
    info: 'Dans ta partie, tu avais joué Ch3 ici (une gaffe).',
  });
  assert.deepEqual(s.progress, { done: 0, total: 1 });

  // The engine cannot check: nothing is counted.
  app.coach.failEvaluation = true;
  app.engine.failAnalyse = new Error('dead');
  await play(app, 'd2d4');
  assert.equal(app.state().status, 'solving');
  assert.equal(app.state().missed, false);
  assert.match(app.state().feedback.text, /n’a pas pu vérifier/);
  app.coach.failEvaluation = false;
  app.engine.failAnalyse = null;

  // A bad move is a failure.
  await play(app, 'a2a3');
  await tick(40);
  s = app.state();
  assert.equal(s.status, 'solving');
  assert.equal(s.missed, true);
  assert.equal(s.rating.delta, null);
  assert.equal(s.review.total, 1);

  // Another move the engine likes as much is accepted.
  app.coach.verdicts.d2d4 = 'excellent';
  await play(app, 'd2d4');
  s = app.state();
  assert.equal(s.status, 'solved');
  assert.deepEqual(s.puzzle.themes, ['hung-piece']);
  assert.deepEqual(s.lastMove, { from: 'd2', to: 'd4' });
  app.controller.showSolution();
  assert.deepEqual(app.state().solution.line.map((m) => m.san), ['e4', 'e5', 'Nf3']);
  assert.equal(app.state().rating.user, 1200);
});

test('a solved mistake does not come back until it happens again', async () => {
  const app = setup();
  app.storage.saveMistakes([mistake()]);
  app.controller.setMode('mistakes');
  app.controller.open();
  await settle(app);
  await play(app, 'e2e4'); // the best move needs no engine
  assert.equal(app.state().status, 'solved');
  assert.equal(app.coach.evaluations.length, 0);
  assert.equal(app.state().stats.solved, 1);
  app.controller.next();
  await settle(app);
  assert.equal(app.state().status, 'empty');
  app.storage.saveMistakes([mistake(new Date(app.clock.time + 5000).toISOString())]);
  app.controller.next();
  await settle(app);
  assert.equal(app.state().status, 'solving');

  // A failed one returns through the reviews.
  app.controller.showSolution();
  app.clock.time += 2 * DAY;
  app.controller.setMode('review');
  await settle(app);
  assert.equal(app.state().puzzle.source, 'mistake');
});

// ---------------------------------------------------------------------------
// Races
// ---------------------------------------------------------------------------
test('next puzzle while a move is being checked: the late answer is ignored', async () => {
  const app = await opened({ manual: ['analyse'] });
  app.controller.move(parse('h7h6'));
  assert.equal(app.state().status, 'checking');
  await flush(3);
  app.controller.next();
  await settle(app);
  assert.equal(app.state().puzzle.key, 'l:b');
  await app.engine.step('analyse');
  await tick(40);
  const s = app.state();
  assert.equal(s.status, 'solving');
  assert.equal(s.feedback, null);
  assert.equal(s.missed, false);
  assert.equal(s.stats.attempted, 1);
});

test('retry during the check cancels the judgement', async () => {
  const app = setup({ manual: ['analyse'] });
  app.storage.saveMistakes([mistake()]);
  app.controller.setMode('mistakes');
  app.controller.open();
  await settle(app);
  app.controller.move(parse('a2a3'));
  await flush(3);
  app.controller.retry();
  assert.equal(app.state().status, 'solving');
  await app.engine.step('analyse');
  assert.equal(app.state().feedback, null);
  assert.equal(app.state().stats.attempted, 0);
});

test('switching mode or theme during a load keeps only the latest', async () => {
  const app = setup();
  app.data.hold = true;
  app.controller.open();
  await flush(3);
  app.controller.setMode('mistakes');
  await settle(app);
  assert.equal(app.state().status, 'empty');
  app.data.held.splice(0).forEach((release) => release());
  await settle(app);
  assert.equal(app.state().status, 'empty');
  assert.equal(app.state().mode, 'mistakes');

  app.controller.setMode('rated');
  app.controller.setTheme('pin');
  await flush(3);
  assert.equal(app.data.held.length, 2);
  app.data.held.pop()(); // the latest answers first
  app.data.held.pop()();
  await settle(app);
  assert.equal(app.state().themeFilter, 'pin');
  assert.equal(app.state().puzzle.key, 'l:b');

  app.controller.setMode('nonsense');
  assert.equal(app.state().mode, 'rated');
});

test('next, the solution and destroy cancel the pending opponent move', async () => {
  const app = setup({ opponentDelay: 25 });
  await app.controller.open();
  app.controller.next();
  await settle(app);
  assert.equal(app.state().fen.split(' ')[1], 'b');
  assert.equal(app.state().puzzle.key, 'l:b');
  app.controller.move(parse('e7e5'));
  app.controller.showSolution();
  await tick(50);
  assert.equal(app.state().status, 'failed');
  app.controller.next();
  await tick(5);
  app.controller.destroy();
  const frozen = app.state().status;
  await tick(50);
  assert.equal(app.state().status, frozen);
});

test('an analysis aborted by the game is run again', async () => {
  const app = await opened({ manual: ['analyse'] });
  const advice = app.controller.requestAdvice();
  app.engine.cancel();
  await flush();
  await app.engine.step('analyse');
  await advice;
  assert.equal(app.state().assist.stage, 1);

  app.controller.move(parse('h7h6'));
  await flush(3);
  app.engine.cancel();
  await flush();
  assert.equal(app.state().status, 'checking');
  await app.engine.step('analyse');
  assert.equal(app.state().feedback.kind, 'wrong');
});

test('a take-back in the game while a puzzle move is checked', async () => {
  const engine = new FakeEngine({ manual: ['analyse'] });
  const coach = new FakeCoach(engine);
  const backend = memory();
  const storage = createStorage({ backend, nav: { language: 'en' } });
  const game = createGame({ engine, coach, storage, claude: { available: false }, minBotDelay: 0 });
  apps.push(game);
  const app = setup({ engine, coach, backend });
  await app.controller.open();
  await settle(app);
  game.newGame({ botId: 'pip' });
  game.move(parse('e2e4'));
  await tick(10);
  app.controller.move(parse('h7h6'));
  await flush(3);
  game.undo();
  await flush();
  while (engine.count('analyse')) await engine.step('analyse');
  assert.equal(app.state().feedback.kind, 'wrong');
  assert.ok(app.state().feedback.text);
});

test('mistakes made in a game appear in the puzzles', async () => {
  const engine = new FakeEngine();
  const coach = new FakeCoach(engine);
  coach.classifications = { 1: 'blunder' };
  const backend = memory();
  const storage = createStorage({ backend, nav: { language: 'en' } });
  const app = setup({ engine, coach, backend });
  const game = createGame({
    engine, coach, storage, claude: { available: false }, minBotDelay: 0, onMistake: () => app.controller.refresh(),
  });
  apps.push(game);
  let count = 0;
  app.controller.subscribe((s) => (count = s.mistakes.count));
  game.newGame({ botId: 'pip' });
  game.move(parse('e2e4'));
  await tick(40);
  assert.equal(count, 1);
  app.controller.setMode('mistakes');
  app.controller.open();
  await settle(app);
  assert.match(app.state().puzzle.info, /you played e4 here \(a blunder\)/);
});

test('language switch: texts follow, advice resets, a pending answer is stopped', async () => {
  const app = await opened({ manual: ['analyse'] });
  const first = app.controller.requestAdvice();
  await app.engine.step('analyse');
  await first;
  app.coach.evaluationText = 'That loses time.';
  app.controller.move(parse('h7h6'));
  await flush(3);
  await app.engine.step('analyse');
  const asked = app.controller.askCoach('Why?');
  const pending = app.controller.requestAdvice(); // refused: checking or just taken back
  app.controller.setLanguage('fr');
  let s = app.state();
  assert.equal(s.assist.stage, 0);
  assert.equal(s.chat.busy, false);
  assert.equal(s.chat.messages.at(-1).text, 'Interrompu.');
  assert.match(s.feedback.text, /la réponse est/);
  app.controller.setLanguage('de');
  assert.match(app.state().feedback.text, /la réponse est/);
  await tick(40);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await Promise.all([asked, pending]);

  const late = app.controller.requestAdvice();
  app.controller.setLanguage('en');
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await late;
  s = app.state();
  assert.equal(s.assist.stage, 0);
  assert.equal(s.assist.loading, false);
});

test('chat in a puzzle: bound to the position, hides the solution, cleared with the next one', async () => {
  const { calls, host } = fakeHost();
  const claude = createClaude({ host });
  await claude.ready;
  const app = await opened({ claude });
  app.coach.bestSan = 'e5';
  app.controller.move(parse('h7h6'));
  await settle(app);
  const asked = app.controller.askCoach('Why was that bad?');
  await settle(app);
  assert.equal(app.state().chat.claude, true);
  assert.match(calls[0].turns[0].content, /training puzzle/);
  const evaluate = calls[0].options.tools.find((tool) => tool.name === 'evaluate_move');
  await evaluate.execute({ move: 'a7a6' }, {});
  assert.equal(app.coach.evaluations.at(-1).fen, app.state().fen);

  app.controller.next();
  assert.equal(calls[0].options.signal.aborted, true);
  assert.deepEqual(app.state().chat.messages, []);
  calls[0].resolve({ text: 'late' });
  await asked;
  await settle(app);
  assert.deepEqual(app.state().chat.messages, []);

  // Local fallback receives the wrong move, without the best one.
  calls.length = 0;
  const local = await opened();
  local.coach.bestSan = 'e5';
  local.controller.move(parse('h7h6'));
  await settle(local);
  await tick(40);
  await local.controller.askCoach('Why?');
  const { context } = local.coach.questions.at(-1);
  assert.equal(context.mode, 'puzzle');
  assert.equal(context.lastReview.uci, 'h7h6');
  assert.equal(context.lastReview.best, null);
  assert.equal(context.lastReview.color, 'b');
  assert.ok(context.lastReview.moveNumber >= 1);
  local.controller.clearChat();
  assert.deepEqual(local.state().chat.messages, []);
  local.controller.stopCoach();
});

test('a language switch during the check does not show a text in the old language', async () => {
  const app = await opened({ manual: ['analyse'] });
  app.coach.evaluationText = 'That loses time.';
  app.controller.move(parse('h7h6'));
  await flush(3);
  app.controller.setLanguage('fr');
  await app.engine.step('analyse');
  assert.match(app.state().feedback.text, /la réponse est/);
});

test('retry before opening resumes the saved puzzle', async () => {
  const app = await opened();
  await play(app, 'e7e5');
  const reloaded = setup({ backend: app.backend });
  reloaded.controller.retry();
  await settle(reloaded);
  assert.deepEqual(reloaded.state().progress, { done: 1, total: 3 });
});

// ---------------------------------------------------------------------------
// Settings, persistence, errors
// ---------------------------------------------------------------------------
test('target rating: snapped, manual or automatic, applied to the next puzzle', async () => {
  const app = await opened();
  app.controller.setTargetRating(1437);
  assert.deepEqual(app.state().rating, { user: 1200, target: 1450, auto: false, delta: null });
  assert.equal(app.state().puzzle.key, 'l:a', 'the puzzle on the board stays');
  app.controller.setTargetRating(NaN);
  app.controller.next();
  await settle(app);
  assert.equal(app.state().puzzle.key, 'l:c');
  assert.equal(app.data.picks.at(-1).rating, 1450);
  await solve(app);
  assert.equal(app.state().rating.target, 1450, 'a manual target does not move');
  app.controller.setAutoRating(true);
  assert.equal(app.state().rating.target, Math.round(app.state().rating.user / 50) * 50);
  app.controller.setTargetRating(99999);
  assert.equal(app.state().rating.target, 2800);
  app.controller.setTargetRating(-5);
  assert.equal(app.state().rating.target, 800);

  app.controller.resetStats();
  assert.equal(app.state().rating.user, 1200);
  assert.equal(app.state().rating.target, 800);
  assert.equal(app.state().stats.attempted, 0);
  assert.deepEqual(app.storage.loadPuzzles().solved, ['c'], 'solved puzzles stay solved');
});

test('rating changes are larger at first and always move the right way', () => {
  assert.equal(ratingDelta(1200, 1200, true, 0), 32);
  assert.equal(ratingDelta(1200, 1200, false, 0), -32);
  assert.equal(ratingDelta(1200, 1200, true, 15), 20);
  assert.equal(ratingDelta(1200, 1200, true, 100), 12);
  assert.equal(ratingDelta(2800, 800, true, 100), 1);
  assert.equal(ratingDelta(800, 2800, false, 100), -1);
});

test('a reload resumes the same puzzle with what was already counted', async () => {
  const app = await opened();
  await play(app, 'e7e5');
  app.controller.move(parse('h7h6'));
  const reloaded = setup({ backend: app.backend });
  reloaded.controller.setTargetRating(1500); // before opening: must not drop the puzzle
  reloaded.controller.open();
  await settle(reloaded);
  let s = reloaded.state();
  assert.equal(s.status, 'solving');
  assert.equal(s.puzzle.key, 'l:a');
  assert.equal(s.missed, true);
  assert.deepEqual(s.progress, { done: 1, total: 3 });
  assert.equal(s.rating.delta, -32);
  assert.equal(reloaded.data.picks.length, 0);
  await play(reloaded, 'b8c6');
  await play(reloaded, 'a7a6');
  assert.equal(reloaded.state().stats.attempted, 1);

  const again = setup({ backend: app.backend });
  again.controller.open();
  await settle(again);
  s = again.state();
  assert.equal(s.status, 'solved');
  assert.deepEqual(s.puzzle.themes, ['fork']);
  assert.equal(s.stats.attempted, 1);
  again.controller.solutionStep(-1);
  assert.equal(again.state().solution.index, 4);
});

test('a reload before the opponent move, or in another mode', async () => {
  const app = setup({ opponentDelay: 50 });
  await app.controller.open();
  app.controller.destroy(); // the page is closed before the opponent moved
  const reloaded = await opened({ backend: app.backend });
  assert.equal(reloaded.state().status, 'solving');
  assert.equal(reloaded.state().puzzle.key, 'l:a');
  reloaded.controller.setMode('mistakes');
  await settle(reloaded);
  const other = await opened({ backend: app.backend });
  assert.equal(other.state().mode, 'mistakes');
  assert.equal(other.state().status, 'empty');
});

test('a skipped puzzle is not offered again at once, but returns when nothing else is left', async () => {
  const app = await opened({ puzzles: [opening('a', 1200), opening('b', 1250)] });
  app.controller.next();
  await settle(app);
  assert.equal(app.state().puzzle.key, 'l:b');
  app.controller.next();
  await settle(app);
  assert.equal(app.state().puzzle.key, 'l:a');
  assert.equal(app.state().stats.attempted, 0);
});

test('broken data is skipped, load failures can be retried', async (t) => {
  t.mock.method(console, 'error', () => {});
  const broken = { id: 'broken', fen: new Chess().fen(), moves: ['e2e4', 'e2e4'], rating: 1200, themes: [] };
  const nonsense = { id: 'nonsense', fen: 'x', moves: ['e2e4', 'e7e5'], rating: 1200, themes: [] };
  const app = await opened({ puzzles: [broken, nonsense, opening('a', 1300)] });
  assert.equal(app.state().puzzle.key, 'l:a');

  const failing = setup();
  failing.data.fail = true;
  failing.controller.open();
  await settle(failing);
  assert.equal(failing.state().status, 'error');
  assert.equal(failing.state().error, 'The puzzles could not be loaded.');
  failing.controller.setLanguage('fr');
  assert.equal(failing.state().error, 'Impossible de charger les problèmes.');
  failing.data.fail = false;
  failing.controller.retry();
  await settle(failing);
  assert.equal(failing.state().status, 'solving');
  assert.equal(failing.state().error, null);
});

test('corrupt or blocked storage never breaks the puzzles', async () => {
  const backend = memory();
  backend.map.set(`${STORAGE_PREFIX}puzzles`, JSON.stringify({
    v: 1,
    data: {
      user: 'x', target: 12, mode: 'boom', solved: [1, 'a'], queue: [null, { key: 'q' }],
      stats: { attempted: -1, history: [{}] }, active: { mode: 'rated', raw: { source: 'lichess', key: 'k', fen: 'bad', moves: ['e2e4', 'e7e5'] } },
    },
  }));
  const app = await opened({ backend });
  assert.equal(app.state().puzzle.key, 'l:b');
  assert.deepEqual(app.state().rating, { user: 1200, target: 800, auto: true, delta: null });
  const fail = () => {
    throw new Error('blocked');
  };
  const blocked = await opened({ backend: { getItem: fail, setItem: fail, removeItem: fail } });
  await solve(blocked);
  assert.equal(blocked.state().stats.solved, 1);
});

// ---------------------------------------------------------------------------
// The real puzzle set
// ---------------------------------------------------------------------------
const index = new URL('../puzzles/index.json', import.meta.url);

test('real puzzles can be played through at several levels', { skip: !existsSync(index) }, async () => {
  const { createPuzzleData } = await import('../js/puzzle-data.js');
  const data = createPuzzleData({
    fetchJson: async (path) => JSON.parse(await readFile(new URL(path, index), 'utf8')),
  });
  const app = setup({ data });
  for (const rating of [800, 1200, 1750, 2300, 2800]) {
    app.controller.setTargetRating(rating);
    if (app.state().status === 'idle') app.controller.open();
    else app.controller.next();
    await settle(app);
    let s = app.state();
    assert.equal(s.status, 'solving');
    assert.ok(Math.abs(s.puzzle.rating - rating) <= 100, `${s.puzzle.rating} near ${rating}`);
    assert.ok(s.progress.total >= 3);
    const puzzle = await data.byId(s.puzzle.key.slice(2), s.puzzle.rating);
    for (let i = 1; i < puzzle.moves.length && app.state().status === 'solving'; i += 2) {
      await play(app, puzzle.moves[i]);
    }
    s = app.state();
    assert.equal(s.status, 'solved');
    assert.equal(s.missed, false);
    assert.ok(s.themes.length > 0);
  }
  assert.equal(app.state().stats.solved, 5);
  // And one of each trainable theme loads.
  app.controller.setTargetRating(1500);
  for (const theme of app.state().themes.slice(0, 8)) {
    app.controller.setTheme(theme);
    await settle(app);
    assert.equal(app.state().status, 'solving', theme);
  }
});

test.after(() => {
  for (const app of apps) app.destroy();
});

test('older moves can be browsed without changing the puzzle', async () => {
  const app = await opened();
  app.controller.move(parse('e7e5'));
  await settle(app);
  const live = app.state();
  assert.deepEqual(live.history, { index: 3, max: 3 });

  app.controller.step(-1);
  assert.deepEqual(app.state().history, { index: 2, max: 3 });
  assert.deepEqual(app.state().legal, {});
  assert.equal(app.controller.move(parse('b8c6')), false);
  app.controller.goTo(0); // before the opponent's first move
  assert.equal(app.state().fen, new Chess().fen());
  assert.equal(app.state().lastMove, null);
  app.controller.step(-5);
  assert.equal(app.state().history.index, 0);

  app.controller.goTo(null);
  assert.equal(app.state().fen, live.fen);
  assert.equal(app.state().rating.user, live.rating.user);
  assert.equal(app.controller.move(parse('b8c6')), true);
});

test('stepping back from a wrong move returns to the position; the next puzzle starts live', async () => {
  const app = await opened({ wrongDelay: 10_000 });
  app.controller.move(parse('a7a5'));
  app.controller.step(-1);
  assert.equal(app.state().status, 'solving');
  assert.deepEqual(app.state().history, { index: 1, max: 1 });
  app.controller.step(-1);
  assert.equal(app.state().history.index, 0);
  app.controller.next();
  await settle(app);
  assert.deepEqual(app.state().history, { index: 1, max: 1 });
});

test('after solving, play can go on against the engine without counting', async () => {
  const app = await opened();
  assert.equal(app.state().canPlayOn, false);
  for (const uci of ['e7e5', 'b8c6', 'a7a6']) {
    app.controller.move(parse(uci));
    await settle(app);
  }
  const solved = app.state();
  assert.equal(solved.status, 'solved');
  assert.equal(solved.canPlayOn, true);
  app.engine.analyse = async (fen) => {
    const m = new Chess(fen).moves({ verbose: true })[0];
    return { fen, depth: 1, bestMove: m.from + m.to, lines: [] };
  };

  app.controller.playOn(); // White (the engine) to move first
  await tick(20);
  assert.equal(app.state().status, 'sim');
  assert.deepEqual(app.state().history, { index: 1, max: 1 });
  const [from] = Object.keys(app.state().legal);
  assert.equal(app.controller.move({ from, to: app.state().legal[from][0].to }), true);
  await tick(20);
  assert.equal(app.state().history.max, 3);
  assert.equal(app.state().rating.user, solved.rating.user);
  assert.equal(app.state().stats.attempted, solved.stats.attempted);

  app.controller.stopPlayOn();
  assert.equal(app.state().status, 'solved');
  assert.equal(app.state().fen, solved.fen);
  app.controller.playOn();
  app.controller.next(); // the late reply is dropped
  await settle(app);
  assert.equal(app.state().sim, null);
});
