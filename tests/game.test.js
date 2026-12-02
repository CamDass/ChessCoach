// Controller, storage and Claude wrapper tests, with fake engine and coach that follow SPEC.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { createGame } from '../js/game.js';
import {
  createStorage, STORAGE_PREFIX, DEFAULT_SETTINGS, addImportedGame, removeImportedGame,
} from '../js/storage.js';
import { createClaude, claudeMessage } from '../js/claude.js';
import { FakeCoach, FakeEngine, abortError, fakeHost, flush, memory, parse, tick, toUci } from './game-fakes.js';

const BOTS = [{ id: 'pip', name: 'Pip' }, { id: 'mia', name: 'Mia' }, { id: 'max', name: 'Max' }];
const START = new Chess().fen();
const EN = { language: 'en-US' };
const FR = { language: 'fr-FR' };
const DEFAULTS_EN = { ...DEFAULT_SETTINGS, lang: 'en' };

const apps = [];

function setup({ replies, manual, backend = memory(), claude, minBotDelay = 0, engine, random, failLoad, nav = EN, idPrefix, onMistake, toPgn } = {}) {
  engine ??= new FakeEngine({ replies, manual });
  if (failLoad) engine.failLoad = failLoad;
  const storage = createStorage({ backend, nav });
  // As main.js does: the coach starts in the saved language.
  const coach = new FakeCoach(engine, { lang: storage.loadSettings().lang, idPrefix });
  const game = createGame({
    engine,
    coach,
    storage,
    claude: claude ?? { available: false },
    bots: BOTS,
    minBotDelay,
    random,
    onMistake,
    toPgn,
  });
  apps.push(game);
  return { engine, coach, storage, game, backend, state: () => game.getState() };
}

/** Waits until an automatic engine has nothing left to do. */
async function settle(app) {
  let quiet = 0;
  for (let i = 0; i < 2000 && quiet < 4; i++) {
    await tick();
    const s = app.state();
    const busy = s.botThinking || s.reviewing || app.engine.pending.some((p) => !app.engine.manual.has(p.kind));
    quiet = busy ? 0 : quiet + 1;
  }
  assert.ok(quiet >= 4, 'the game did not settle');
}

/** Plays a whole game given as alternating UCI moves, the player having `color`. */
async function playScript(app, ucis, color = 'w') {
  app.engine.replies = ucis.filter((_, i) => (i % 2 === 0) !== (color === 'w'));
  app.game.newGame({ botId: 'mia', color });
  await settle(app);
  for (let i = color === 'w' ? 0 : 1; i < ucis.length; i += 2) {
    assert.equal(app.game.move(parse(ucis[i])), true, `move ${ucis[i]} at ply ${i + 1}`);
    await settle(app);
  }
}

const sanToUci = (sans) => {
  const chess = new Chess();
  return sans.split(/\s+/).map((san) => toUci(chess.move(san)));
};

const FOOLS_MATE = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------
test('starts in setup with a complete state', async () => {
  const app = setup();
  await flush();
  const s = app.state();
  assert.equal(s.status, 'setup');
  assert.equal(s.fen, START);
  assert.deepEqual(s.moves, []);
  assert.deepEqual(s.legal, {});
  assert.deepEqual(s.settings, DEFAULTS_EN);
  assert.deepEqual(s.profile, { games: 0, wins: 0, losses: 0, draws: 0, history: [] });
  assert.equal(s.engine.status, 'ready');
  assert.equal(s.claude.available, false);
  assert.equal(app.engine.loads, 1);
  assert.equal(app.game.move({ from: 'e2', to: 'e4' }), false);
  assert.equal(app.game.undo(), false);
  assert.equal(app.backend.map.has(`${STORAGE_PREFIX}game`), false);
});

test('player move, bot reply, review, advice and evaluation', async () => {
  const app = setup({ replies: ['e7e5'] });
  const seen = [];
  const unsubscribe = app.game.subscribe((s) => seen.push(s));
  app.game.newGame({ botId: 'mia', color: 'w' });
  assert.deepEqual(app.state().legal.e2, [{ to: 'e3', promotion: false }, { to: 'e4', promotion: false }]);
  assert.equal(app.game.move({ from: 'e2', to: 'e5' }), false);
  assert.equal(app.game.move({ from: 'e7', to: 'e5' }), false);
  assert.equal(app.game.move({ from: 'e2', to: 'e4' }), true);
  assert.equal(app.state().botThinking, true);
  assert.equal(app.state().reviewing, true);
  assert.deepEqual(app.state().legal, {});
  assert.equal(app.game.move({ from: 'd2', to: 'd4' }), false);
  // The bot request is queued ahead of the review.
  assert.deepEqual(app.engine.log.map((l) => l.kind).slice(0, 2), ['bot', 'analyse']);
  await settle(app);
  const s = app.state();
  assert.deepEqual(s.moves.map((m) => m.san), ['e4', 'e5']);
  assert.equal(s.moves[0].review.ply, 1);
  assert.equal(s.moves[1].review, null);
  assert.deepEqual(s.advice.map((a) => a.id), ['a1']);
  assert.deepEqual(s.lastMove, { from: 'e7', to: 'e5' });
  assert.deepEqual(s.evaluation, { cp: 30, mate: null }); // bot position, analysed separately
  assert.equal(s.turn, 'w');
  assert.equal(app.coach.adviceCalls, 1);
  assert.notEqual(seen[0], s);
  unsubscribe();
  const length = seen.length;
  app.game.flip();
  assert.equal(seen.length, length);
  assert.equal(app.state().orientation, 'b');
});

test('the bot opens when the player is black; random colour', async () => {
  const app = setup({ replies: ['d2d4'], random: () => 0.9 });
  app.game.newGame({ botId: 'pip', color: 'random' });
  assert.equal(app.state().playerColor, 'b');
  assert.equal(app.state().orientation, 'b');
  assert.equal(app.state().botThinking, true);
  assert.deepEqual(app.state().legal, {});
  await settle(app);
  assert.deepEqual(app.state().moves.map((m) => m.uci), ['d2d4']);
  assert.equal(app.game.undo(), false, 'nothing of the player to take back');
  assert.equal(app.game.move({ from: 'd7', to: 'd5' }), true);
  await settle(app);
  assert.equal(app.state().moves[1].review.color, 'b');
  assert.deepEqual(app.coach.started, [2]);
});

test('an unknown bot id keeps the current one; the bot waits at least the natural delay', async () => {
  const app = setup({ minBotDelay: 80 });
  app.game.newGame({ botId: 'nobody', color: 'w' });
  assert.equal(app.state().botId, 'pip');
  app.game.move({ from: 'e2', to: 'e4' });
  await tick(30);
  assert.equal(app.state().botThinking, true);
  assert.equal(app.state().moves.length, 1);
  await tick(120);
  assert.equal(app.state().botThinking, false);
  assert.equal(app.state().moves.length, 2);
});

test('promotion, including under-promotion, and captured pieces / material', async () => {
  const app = setup();
  const line = ['h2h4', 'g7g5', 'h4g5', 'h7h6', 'g5h6', 'g8f6', 'h6h7', 'f6g8'];
  await playScript(app, line);
  assert.deepEqual(app.state().legal.h7, [{ to: 'g8', promotion: true }]);
  assert.equal(app.game.move({ from: 'h7', to: 'g8' }), false);
  assert.equal(app.game.move({ from: 'h7', to: 'g8', promotion: 'k' }), false);
  assert.equal(app.game.move({ from: 'h7', to: 'g8', promotion: 'N' }), true);
  const s = app.state();
  assert.equal(s.moves.at(-1).uci, 'h7g8n');
  assert.deepEqual(s.captured, { w: [], b: ['p', 'p', 'n'] });
  // 15+8 pieces: black lost two pawns and a knight, white's pawn became a knight.
  assert.equal(s.material, 7);
  await settle(app);

  app.game.goTo(3);
  assert.equal(app.state().viewPly, 3);
  assert.equal(app.state().displayFen, app.state().moves[2].fenAfter);
  assert.deepEqual(app.state().captured, { w: [], b: ['p'] });
  assert.equal(app.state().material, 1);
  assert.deepEqual(app.state().lastMove, { from: 'h4', to: 'g5' });
  assert.deepEqual(app.state().evaluation, { cp: 30, mate: null });
  assert.deepEqual(app.state().legal, {});
  assert.equal(app.game.move({ from: 'a2', to: 'a3' }), false);
  app.game.goTo(0);
  assert.equal(app.state().displayFen, START);
  assert.equal(app.state().lastMove, null);
  assert.equal(app.state().evaluation, null);
  app.game.goTo(999);
  assert.equal(app.state().viewPly, null);
  app.game.goTo(-4);
  assert.equal(app.state().viewPly, 0);
  app.game.goTo(null);
  assert.equal(app.state().viewPly, null);
});

test('checkmate: result, check square, summary, profile counted once', async () => {
  const app = setup();
  await playScript(app, FOOLS_MATE);
  const s = app.state();
  assert.equal(s.status, 'over');
  assert.deepEqual(s.result, { winner: 'b', reason: 'checkmate', text: 'Checkmate. Mia wins.' });
  assert.equal(s.checkSquare, 'e1');
  assert.deepEqual(s.evaluation, { cp: null, mate: 0 });
  assert.deepEqual(s.summary.reviewedPlies, [1, 3]);
  assert.equal(s.botThinking, false);
  assert.equal(s.reviewing, false);
  assert.deepEqual(s.legal, {});
  assert.equal(s.profile.games, 1);
  assert.equal(s.profile.losses, 1);
  assert.equal(s.profile.history.length, 1);
  assert.equal(s.profile.history[0].botId, 'mia');
  assert.equal(s.profile.history[0].accuracy, 90);
  assert.deepEqual(s.profile.history[0].weaknesses, ['loose-pieces']);
  assert.equal(app.coach.summaryCalls, 1);
  assert.deepEqual(app.storage.loadProfile(), s.profile);
});

test('the player delivering mate gets the summary only after the last review', async () => {
  const app = setup({ manual: ['analyse'], replies: ['f2f3', 'g2g4'] });
  app.game.newGame({ botId: 'mia', color: 'b' });
  await tick(10);
  app.game.move(parse('e7e5'));
  await tick(10);
  app.game.move(parse('d8h4'));
  assert.equal(app.state().status, 'over');
  assert.equal(app.state().result.text, 'Checkmate. You win.');
  assert.equal(app.state().summary, null);
  assert.equal(app.state().reviewing, true);
  assert.equal(app.state().profile.games, 0);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.deepEqual(app.state().summary.reviewedPlies, [2, 4]);
  assert.equal(app.state().profile.wins, 1);
  assert.equal(app.state().reviewing, false);
});

test('stalemate', async () => {
  const app = setup();
  await playScript(app, sanToUci('e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6 Qe6'));
  assert.equal(app.state().result.reason, 'stalemate');
  assert.equal(app.state().result.winner, null);
  assert.equal(app.state().profile.draws, 1);
  assert.deepEqual(app.state().evaluation, { cp: 0, mate: null });
});

test('threefold repetition, also counted correctly after take-backs and a reload', async () => {
  const app = setup();
  const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  await playScript(app, [...shuffle, ...shuffle.slice(0, 2)]);
  app.game.undo();
  await settle(app);
  const reloaded = setup({ backend: app.backend });
  await settle(reloaded);
  assert.equal(reloaded.state().moves.length, 4);
  reloaded.engine.replies = ['g8f6', 'f6g8'];
  reloaded.game.move(parse('g1f3'));
  await settle(reloaded);
  assert.equal(reloaded.state().status, 'playing');
  reloaded.game.move(parse('f3g1'));
  await settle(reloaded);
  assert.equal(reloaded.state().result.reason, 'threefold');
  assert.equal(reloaded.state().profile.draws, 1);
});

function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawReason(chess) {
  if (chess.isCheckmate()) return 'checkmate';
  if (chess.isStalemate()) return 'stalemate';
  if (chess.isInsufficientMaterial()) return 'insufficient-material';
  if (chess.isThreefoldRepetition()) return 'threefold';
  if (chess.isDrawByFiftyMoves()) return 'fifty-move';
  return null;
}

/** A legal game in which captures are preferred, ending with bare material. */
function insufficientMaterialGame() {
  for (let seed = 1; seed < 5000; seed++) {
    const random = seeded(seed);
    const chess = new Chess();
    const ucis = [];
    let reason = null;
    while (!reason && ucis.length < 400) {
      const all = chess.moves();
      const captures = all.filter((m) => m.includes('x'));
      const pool = captures.length ? captures : all;
      ucis.push(toUci(chess.move(pool[Math.floor(random() * pool.length)])));
      reason = drawReason(chess);
    }
    if (reason === 'insufficient-material') return ucis;
  }
  throw new Error('no game found');
}

/** Opens the position with pawn moves, then 100 quiet piece moves without repetition. */
function fiftyMoveGame() {
  for (let seed = 1; seed < 200; seed++) {
    const random = seeded(seed);
    const chess = new Chess();
    const ucis = 'e4 e5 d4 d6'.split(' ').map((san) => toUci(chess.move(san)));
    const seen = new Set();
    let reason = null;
    while (!reason) {
      const quiet = chess.moves().filter((m) => !m.includes('x') && !/^[a-h]/.test(m) && !/[+#]/.test(m));
      let chosen = null;
      while (quiet.length && !chosen) {
        const [san] = quiet.splice(Math.floor(random() * quiet.length), 1);
        const played = chess.move(san);
        const key = chess.fen().split(' ').slice(0, 4).join(' ');
        if (seen.has(key)) chess.undo();
        else {
          seen.add(key);
          chosen = played;
        }
      }
      if (!chosen) break;
      ucis.push(toUci(chosen));
      reason = drawReason(chess);
    }
    if (reason === 'fifty-move') return ucis;
  }
  throw new Error('no game found');
}

test('insufficient material', async () => {
  const app = setup();
  const line = insufficientMaterialGame();
  // The player takes whichever side makes the last move.
  await playScript(app, line, line.length % 2 ? 'w' : 'b');
  assert.equal(app.state().result.reason, 'insufficient-material');
  assert.equal(app.state().profile.draws, 1);
});

test('fifty-move rule', async () => {
  const app = setup();
  const line = fiftyMoveGame();
  await playScript(app, line, 'w');
  assert.equal(app.state().result.reason, 'fifty-move');
  assert.equal(app.state().profile.draws, 1);
});

test('resignation while the bot is thinking: late reply ignored, reviews finish, no take-back', async () => {
  const app = setup({ manual: ['bot'] });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  assert.equal(app.state().botThinking, true);
  app.game.resign();
  assert.equal(app.state().status, 'over');
  assert.deepEqual(app.state().result, { winner: 'b', reason: 'resignation', text: 'You resigned. Mia wins.' });
  await settle(app);
  assert.equal(app.state().moves.length, 1);
  assert.ok(app.state().moves[0].review, 'the aborted review was run again');
  assert.ok(app.state().summary);
  assert.equal(app.state().profile.games, 1);
  assert.equal(app.game.undo(), false);
  assert.match(app.state().notice, /resigned/);
  app.game.resign();
  assert.equal(app.state().profile.games, 1);
});

// ---------------------------------------------------------------------------
// Concurrency
// ---------------------------------------------------------------------------
test('reviews run one at a time, in order, with one nextAdvice each; the bot does not wait', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  for (const uci of ['a2a3', 'b2b3', 'c2c3']) {
    assert.equal(app.game.move(parse(uci)), true);
    await tick(10);
  }
  assert.equal(app.state().moves.length, 6, 'the bot replied although no review finished');
  assert.deepEqual(app.coach.started, [1]);
  assert.equal(app.coach.adviceCalls, 0);
  assert.equal(app.state().reviewing, true);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.deepEqual(app.coach.resolved, [1, 3, 5]);
  assert.equal(app.coach.maxActive, 1);
  assert.equal(app.coach.adviceCalls, 3);
  assert.deepEqual(app.state().advice.map((a) => a.ply), [1, 3, 5]);
  assert.equal(app.state().reviewing, false);
});

test('undo while the bot is thinking ignores its late reply and the stale review', async () => {
  const app = setup({ manual: ['bot', 'analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.engine.ignoreCancel = true; // results that arrive anyway must be dropped
  app.game.move(parse('e2e4'));
  assert.equal(app.game.undo(), true);
  assert.equal(app.state().botThinking, false);
  assert.equal(app.state().moves.length, 0);
  assert.equal(app.state().fen, START);
  assert.ok(app.state().legal.e2);
  assert.ok(app.coach.removed.includes(1));

  await app.engine.step('bot');
  await tick(10);
  assert.equal(app.state().moves.length, 0);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.equal(app.coach.reviews.size, 0, 'the coach was told to forget the stale review');
  assert.equal(app.coach.adviceCalls, 0);
  assert.deepEqual(app.state().advice, []);

  app.engine.replies = ['c7c5'];
  app.game.move(parse('d2d4'));
  await app.engine.step('bot');
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.equal(app.state().moves[0].review.uci, 'd2d4');
  assert.equal(app.state().moves.length, 2);
});

test('undo re-runs earlier reviews that its cancel aborted, and removes later advice', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('a2a3'));
  await tick(10);
  app.game.move(parse('b2b3'));
  await tick(10);
  assert.equal(app.game.undo(), true);
  assert.equal(app.state().moves.length, 2);
  await flush();
  assert.deepEqual(app.coach.started, [1, 1]);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.deepEqual(app.coach.resolved, [1]);
  assert.equal(app.state().moves[0].review.ply, 1);
  assert.deepEqual(app.state().advice.map((a) => a.ply), [1]);
  assert.equal(app.state().engine.status, 'ready', 'aborts are silent');

  app.game.move(parse('c2c3'));
  await tick(10);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.deepEqual(app.state().advice.map((a) => a.ply), [1, 3]);
  app.game.undo();
  assert.deepEqual(app.state().advice.map((a) => a.ply), [1]);
  assert.deepEqual([...app.coach.reviews.keys()], [1]);
});

test('a new game drops everything pending from the previous one', async () => {
  const app = setup({ manual: ['bot', 'analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.engine.ignoreCancel = true;
  app.game.move(parse('e2e4'));
  app.game.newGame({ botId: 'pip', color: 'b' });
  await app.engine.step('bot'); // old game
  await tick(10);
  assert.equal(app.state().moves.length, 0);
  assert.equal(app.state().botThinking, true);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.equal(app.coach.reviews.size, 0);
  assert.deepEqual(app.state().advice, []);
  assert.deepEqual(app.coach.resets.at(-1), { playerColor: 'b', botId: 'pip' });
  await app.engine.step('bot');
  await tick(10);
  assert.equal(app.state().moves.length, 1);
  assert.equal(app.state().profile.games, 0, 'an abandoned game is not counted');
});

test('take-back after the end does not count the game twice', async () => {
  const app = setup();
  await playScript(app, FOOLS_MATE);
  assert.equal(app.game.undo(), true);
  assert.equal(app.state().status, 'playing');
  assert.equal(app.state().result, null);
  assert.equal(app.state().summary, null);
  assert.equal(app.state().moves.length, 2);
  assert.match(app.state().notice, /already counted/);

  // The flag survives a reload.
  await settle(app);
  const again = setup({ backend: app.backend });
  await settle(again);
  again.engine.replies = ['d8h4'];
  again.game.move(parse('g2g4'));
  await settle(again);
  assert.equal(again.state().status, 'over');
  assert.ok(again.state().summary);
  assert.deepEqual(again.coach.summary({ result: again.state().result }).reviewedPlies, [1, 3]);
  assert.equal(again.state().profile.games, 1);
  assert.equal(again.storage.loadProfile().games, 1);
});

test('leaving a finished game before its reviews end still counts it exactly once', async () => {
  for (const leave of ['newGame', 'openSetup', 'undo']) {
    const app = setup({ manual: ['analyse'] });
    app.game.newGame({ botId: 'mia' });
    app.game.move(parse('e2e4'));
    await tick(10);
    app.game.resign();
    assert.equal(app.state().profile.games, 0);
    if (leave === 'undo') {
      // Resignations cannot be taken back: use a mate instead.
      app.engine.replies = ['e7e5', 'd8h4'];
      app.game.newGame({ botId: 'mia' });
      app.game.move(parse('f2f3'));
      await tick(10);
      app.game.move(parse('g2g4'));
      await tick(10);
      assert.equal(app.state().status, 'over');
      assert.equal(app.state().profile.games, 1);
      app.game.undo();
      assert.equal(app.state().profile.games, 2);
    } else {
      app.game[leave]({ botId: 'pip' });
      assert.equal(app.state().profile.games, 1);
    }
    const expected = app.state().profile.games;
    await flush();
    while (app.engine.count('analyse')) await app.engine.step('analyse');
    app.game.newGame();
    await flush();
    assert.equal(app.state().profile.games, expected);
  }
});

test('openSetup cancels the bot and pauses the reviews; a reload resumes the game', async () => {
  const app = setup({ manual: ['bot'] });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  app.game.openSetup();
  await flush(20);
  assert.equal(app.state().status, 'setup');
  assert.equal(app.state().botThinking, false);
  assert.equal(app.state().reviewing, false);
  assert.equal(app.engine.pending.length, 0);
  const reloaded = setup({ backend: app.backend });
  await settle(reloaded);
  assert.equal(reloaded.state().status, 'playing');
  assert.equal(reloaded.state().moves.length, 2);
  assert.ok(reloaded.state().moves[0].review);
});

// ---------------------------------------------------------------------------
// Two-step advice
// ---------------------------------------------------------------------------
const NO_ASSIST = { stage: 0, strategy: null, hint: null, loading: false };

test('advice: first the strategy, then the move', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  assert.deepEqual(app.state().assist, NO_ASSIST);
  let request = app.game.requestAdvice();
  assert.equal(app.state().assist.loading, true);
  app.game.requestAdvice(); // ignored while loading
  assert.equal(app.coach.strategyCalls.length, 1);
  await app.engine.step('analyse');
  await request;
  assert.equal(app.state().assist.stage, 1);
  assert.equal(app.state().assist.strategy.title, 'The centre');
  assert.equal(app.state().hint, null, 'the strategy does not show the move');

  request = app.game.requestHint(); // alias: second step
  assert.equal(app.state().hintLoading, true);
  await app.engine.step('analyse');
  await request;
  assert.equal(app.state().assist.stage, 2);
  assert.equal(app.state().assist.hint.uci, 'e2e4');
  assert.equal(app.state().hint.uci, 'e2e4');
  assert.equal(app.state().assist.strategy.title, 'The centre');
  await app.game.requestAdvice();
  assert.equal(app.engine.count('analyse'), 0);

  app.game.goTo(0);
  app.game.flip();
  assert.equal(app.state().assist.stage, 2, 'looking around does not reset the advice');
});

test('advice resets with the position and the language, and stale answers are dropped', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  const advise = async () => {
    const request = app.game.requestAdvice();
    while (app.engine.count('analyse')) await app.engine.step('analyse');
    await request;
    assert.equal(app.state().assist.stage, 1);
  };
  await advise();
  app.game.move(parse('e2e4'));
  assert.deepEqual(app.state().assist, NO_ASSIST);
  await tick(10);
  while (app.engine.count('analyse')) await app.engine.step('analyse');

  for (const change of [
    () => app.game.setSettings({ lang: 'fr' }),
    () => app.game.undo(),
    () => app.game.newGame({ botId: 'pip' }),
    () => app.game.openSetup(),
  ]) {
    await advise();
    change();
    assert.deepEqual(app.state().assist, NO_ASSIST);
    await flush();
    while (app.engine.count('analyse')) await app.engine.step('analyse');
    if (app.state().status === 'setup') app.game.newGame();
  }

  // Pending requests: the position changes before the answer.
  app.engine.ignoreCancel = true;
  const request = app.game.requestAdvice();
  app.game.move(parse('d2d4'));
  await tick(10);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await request;
  assert.deepEqual(app.state().assist, NO_ASSIST);
});

test('advice: an abort by someone else is retried, a failure is announced', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  const request = app.game.requestAdvice();
  app.engine.cancel(); // not asked for by the game controller
  await flush();
  assert.equal(app.engine.count('analyse'), 1);
  await app.engine.step('analyse');
  await request;
  assert.equal(app.state().assist.stage, 1);

  app.engine.failAnalyse = new Error('boom');
  const failing = app.game.requestAdvice();
  await app.engine.step('analyse');
  await failing;
  assert.deepEqual([app.state().assist.stage, app.state().assist.loading], [1, false]);
  assert.match(app.state().notice, /No advice/);
});

test('asking for advice while looking back returns to the live position', async () => {
  const app = setup();
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await settle(app);
  app.game.goTo(0);
  await app.game.requestAdvice();
  assert.equal(app.state().viewPly, null);
  assert.equal(app.state().assist.stage, 1);
});

// ---------------------------------------------------------------------------
// Chat from the game
// ---------------------------------------------------------------------------
test('a chat question is bound to the position displayed when it is sent', async () => {
  const app = setup();
  app.game.askCoach('too early');
  assert.deepEqual(app.state().chat, { messages: [], busy: false, claude: false });
  app.game.newGame({ botId: 'mia' });
  for (const uci of ['e2e4', 'd2d4']) {
    app.game.move(parse(uci));
    await settle(app);
  }
  await app.game.askCoach('What now?');
  let asked = app.coach.questions.at(-1).context;
  assert.equal(asked.fen, app.state().fen);
  assert.equal(asked.mode, 'game');
  assert.equal(asked.playerColor, 'w');
  assert.equal(asked.historySan.length, 4);
  assert.equal(asked.lastReview.ply, 3);
  assert.deepEqual(app.state().chat.messages.map((m) => [m.role, m.source, m.pending]), [
    ['user', 'engine', false], ['coach', 'engine', false],
  ]);
  app.game.goTo(2);
  await app.game.askCoach('And here?');
  asked = app.coach.questions.at(-1).context;
  assert.equal(asked.fen, app.state().displayFen);
  assert.equal(asked.historySan.length, 2);
  assert.equal(asked.lastReview.ply, 1);
  app.game.clearChat();
  assert.deepEqual(app.state().chat.messages, []);
});

test('send, then new game: the old question leaves no trace', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.engine.ignoreCancel = true;
  const asked = app.game.askCoach('Who is winning?');
  assert.equal(app.state().chat.busy, true);
  app.game.newGame({ botId: 'pip' });
  assert.deepEqual(app.state().chat, { messages: [], busy: false, claude: false });
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await asked;
  assert.deepEqual(app.state().chat.messages, []);
});

test('a take-back does not kill a pending chat answer; setup and a language switch stop it', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await tick(10);
  let asked = app.game.askCoach('What is the threat?');
  app.game.undo(); // engine.cancel() aborts the chat analysis too
  await flush();
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await asked;
  assert.equal(app.state().chat.messages.at(-1).text, 'engine(en): What is the threat?');
  assert.equal(app.state().chat.messages.at(-1).error, null);

  asked = app.game.askCoach('Again?');
  app.game.setSettings({ lang: 'fr' });
  assert.equal(app.state().chat.busy, false);
  assert.equal(app.state().chat.messages.at(-1).text, 'Interrompu.');

  const second = app.game.askCoach('Encore ?');
  app.game.openSetup();
  assert.equal(app.state().chat.busy, false);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await Promise.all([asked, second]);
  assert.equal(app.state().chat.messages.at(-1).text, 'Interrompu.');
});

// ---------------------------------------------------------------------------
// Personal mistakes
// ---------------------------------------------------------------------------
test('mistakes, blunders and misses of the player become training positions', async () => {
  let notified = 0;
  const app = setup({ onMistake: () => notified++, replies: ['e7e5', 'b8c6', 'g8f6', 'f8c5'] });
  app.coach.classifications = { 1: 'blunder', 3: 'inaccuracy', 5: 'miss', 7: 'mistake' };
  app.game.newGame({ botId: 'mia' });
  const positions = [];
  for (const uci of ['e2e4', 'g1f3', 'f1c4', 'd2d3']) {
    positions.push(app.state().fen);
    app.game.move(parse(uci));
    await settle(app);
  }
  const saved = app.storage.loadMistakes();
  assert.equal(notified, 3);
  assert.deepEqual(saved.map((m) => [m.classification, m.played.uci]), [
    ['blunder', 'e2e4'], ['miss', 'f1c4'], ['mistake', 'd2d3'],
  ]);
  assert.equal(saved[0].fen, positions[0]);
  assert.equal(saved[0].key, positions[0].split(' ').slice(0, 4).join(' '));
  assert.equal(saved[2].fen, positions[3]);
  assert.notEqual(saved[0].best.uci, saved[0].played.uci);
  assert.deepEqual(saved[0].line, [saved[0].best.san]);
  assert.equal(saved[0].botId, 'mia');
  assert.ok(Date.parse(saved[0].date));

  // The same position again replaces the entry; replaying after a reload adds nothing.
  const reloaded = setup({ backend: app.backend });
  reloaded.coach.classifications = app.coach.classifications;
  await settle(reloaded);
  assert.deepEqual(reloaded.storage.loadMistakes(), saved);
  reloaded.game.newGame({ botId: 'pip' });
  reloaded.game.move(parse('d2d4'));
  await settle(reloaded);
  const after = reloaded.storage.loadMistakes();
  assert.equal(after.length, 3);
  assert.equal(after.at(-1).played.uci, 'd2d4');
  assert.equal(after.at(-1).botId, 'pip');
});

test('saved mistakes are validated and capped', () => {
  const backend = memory();
  const storage = createStorage({ backend, nav: EN });
  const entry = (n) => ({
    key: `k${n}`,
    fen: START,
    played: { uci: 'a2a3', san: 'a3' },
    best: { uci: 'e2e4', san: 'e4' },
    line: ['e4'],
    classification: 'blunder',
    themes: [],
    date: '2026-01-01T00:00:00.000Z',
  });
  storage.saveMistakes([
    null, { key: 'x' }, { ...entry(0), classification: 'good' }, ...Array.from({ length: 120 }, (_, i) => entry(i)), entry(50),
  ]);
  const list = storage.loadMistakes();
  assert.equal(list.length, 100);
  assert.equal(list.at(-1).key, 'k50');
  assert.equal(list.filter((m) => m.key === 'k50').length, 1);
  backend.map.set(`${STORAGE_PREFIX}mistakes`, '[');
  assert.deepEqual(storage.loadMistakes(), []);
});

// ---------------------------------------------------------------------------
// Export and the record of a finished game
// ---------------------------------------------------------------------------
test('the current game is exported as PGN, also once it is over', async () => {
  const app = setup();
  assert.equal(app.game.exportPgn(), '');
  app.game.newGame({ botId: 'mia' });
  assert.equal(app.game.exportPgn(), '', 'no move yet');
  await playScript(app, FOOLS_MATE);
  app.storage.saveUsername('Hero');
  const text = app.game.exportPgn();
  assert.match(text, /\[White "Hero"\]/);
  assert.match(text, /\[Black "Mia"\]/);
  assert.match(text, /\[Result "0-1"\]/);
  assert.match(text, /\[Site "Chess Coach"\]/);
  assert.match(text, /\[Date "\d{4}\.\d{2}\.\d{2}"\]/);
  assert.match(text, /1\. f3 e5 2\. g4 Qh4# 0-1/);
  const parsed = new Chess();
  parsed.loadPgn(text);
  assert.deepEqual(parsed.history(), ['f3', 'e5', 'g4', 'Qh4#']);
  app.game.openSetup();
  assert.equal(app.game.exportPgn(), text);
});

test('export uses the injected writer, keeps the date across a reload, and survives a broken writer', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = setup({ replies: ['d2d4'], nav: FR });
  app.game.newGame({ botId: 'mia', color: 'b' });
  await settle(app);
  const written = [];
  const writer = (game) => {
    written.push(game);
    return 'TEXT';
  };
  const again = setup({ backend: app.backend, toPgn: writer, nav: FR });
  assert.equal(again.game.exportPgn(), 'TEXT');
  const [game] = written;
  assert.deepEqual(game.moves, ['d2d4']);
  assert.deepEqual(game.san, ['d4']);
  assert.deepEqual(game.clocks, [null]);
  assert.deepEqual(
    [game.headers.white, game.headers.black, game.headers.result, game.headers.site],
    ['Mia', 'Joueur', '*', 'Chess Coach'],
  );
  assert.match(game.headers.date, /^\d{4}-\d{2}-\d{2}$/);
  const { startedAt } = JSON.parse(app.backend.map.get(`${STORAGE_PREFIX}game`)).data;
  assert.equal(game.id, `bot:${startedAt}`, 'the same game after a reload');
  const broken = setup({ backend: app.backend, toPgn: () => { throw new Error('x'); }, nav: FR });
  assert.match(broken.game.exportPgn(), /1\. d4 \*/);
});

test('a finished bot game is recorded with its mistakes, compared with earlier records only', async () => {
  const app = setup();
  app.coach.classifications = { 1: 'blunder' };
  await playScript(app, FOOLS_MATE);
  const [first] = app.state().profile.history;
  assert.deepEqual([first.source, first.opponent, first.botId], ['bot', 'Mia', 'mia']);
  assert.match(first.id, /^bot:\d+$/);
  assert.deepEqual(
    [first.record.id, first.record.source, first.record.result, first.record.opponent, first.record.playerColor],
    [first.id, 'bot', 'loss', 'Mia', 'w'],
  );
  assert.equal(first.record.date, first.date);
  assert.deepEqual(first.record.mistakes.map((m) => m.ply), [1]);
  assert.equal(app.coach.reportCalls[0].source, 'bot');
  assert.deepEqual(app.coach.reportCalls[0].moves, FOOLS_MATE);
  assert.equal(app.coach.reportCalls[0].headers.result, '0-1');
  assert.equal(app.storage.loadMistakes()[0].gameId, first.id);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await playScript(app, FOOLS_MATE);
  assert.deepEqual(app.coach.reportCalls[1].past.map((r) => r.id), [first.id]);
});

test('no record when the coach did not see every move, or cannot report', async (t) => {
  t.mock.method(console, 'error', () => {});
  const partial = setup({ manual: ['analyse'] });
  partial.game.newGame({ botId: 'mia' });
  partial.game.move(parse('e2e4'));
  await tick(10);
  partial.game.resign();
  partial.game.newGame(); // counted before its review ended
  assert.equal(partial.state().profile.history[0].record, null);
  assert.equal(partial.coach.reportCalls.length, 0);

  const failing = setup();
  failing.coach.failReport = true;
  await playScript(failing, FOOLS_MATE);
  assert.equal(failing.state().profile.games, 1);
  assert.equal(failing.state().profile.history[0].record, null);

  const older = setup();
  older.coach.gameReport = undefined;
  await playScript(older, FOOLS_MATE);
  assert.equal(older.state().profile.history[0].record, null);
});

test('an analysed game added meanwhile is kept, and refreshProfile shows it', async () => {
  const app = setup();
  const imported = { source: 'import', id: 'x', date: '2020-01-01T00:00:00.000Z', result: 'win' };
  app.storage.saveProfile(addImportedGame(app.storage.loadProfile(), imported));
  assert.equal(app.state().profile.games, 0);
  app.game.refreshProfile();
  assert.equal(app.state().profile.games, 1);
  await playScript(app, FOOLS_MATE);
  assert.deepEqual(app.state().profile.history.map((e) => e.source), ['import', 'bot']);
  assert.equal(app.state().profile.games, 2);
  // Removed meanwhile: the next game does not bring it back.
  app.storage.saveProfile(removeImportedGame(app.storage.loadProfile(), 'x'));
  await playScript(app, FOOLS_MATE);
  assert.deepEqual(app.state().profile.history.map((e) => e.source), ['bot', 'bot']);
  assert.equal(app.state().profile.games, 2);
  const again = setup({ backend: app.backend });
  assert.equal(again.state().botId, 'mia');
});

// ---------------------------------------------------------------------------
// Engine failures
// ---------------------------------------------------------------------------
test('bot failure sets the engine error; retryEngine resumes', async () => {
  const app = setup();
  app.engine.failBot = new Error('worker crashed');
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await settle(app);
  assert.equal(app.state().engine.status, 'error');
  assert.equal(app.state().engine.message, 'worker crashed');
  assert.equal(app.state().botThinking, false);
  assert.equal(app.state().moves.length, 1);
  app.engine.failBot = null;
  await app.game.retryEngine();
  await settle(app);
  assert.equal(app.state().engine.status, 'ready');
  assert.equal(app.state().moves.length, 2);
  assert.ok(app.state().moves[0].review);
});

test('a dead engine: load and review failures are recovered by retryEngine', async () => {
  const dead = new Error('no wasm');
  const app = setup({ failLoad: dead });
  await flush();
  assert.equal(app.state().engine.status, 'error');
  app.engine.failBot = dead;
  app.engine.failAnalyse = dead;
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await settle(app);
  await app.game.retryEngine(); // still dead
  await settle(app);
  assert.equal(app.state().engine.status, 'error');
  assert.equal(app.state().moves.length, 1);
  app.engine.failLoad = app.engine.failBot = app.engine.failAnalyse = null;
  await app.game.retryEngine();
  await settle(app);
  assert.equal(app.state().engine.status, 'ready');
  assert.equal(app.state().moves.length, 2);
  assert.ok(app.state().moves[0].review);
  assert.equal(app.state().advice.length, 1);
});

test('a review that keeps failing is skipped and does not block the summary', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = setup({ manual: ['bot'] });
  app.coach.failPly = 1;
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await flush();
  assert.equal(app.state().engine.status, 'error');
  app.game.resign();
  await settle(app);
  assert.equal(app.state().summary, null, 'the review can still be retried');
  assert.equal(app.state().reviewing, false);
  await app.game.retryEngine();
  await settle(app);
  assert.ok(app.state().summary);
  assert.equal(app.state().moves[0].review, null);
  assert.equal(app.state().profile.games, 1);
});

test('an abort the controller did not ask for is retried silently', async () => {
  const app = setup({ manual: ['bot', 'analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  app.engine.pending.find((p) => p.kind === 'bot').reject(abortError());
  app.engine.pending.find((p) => p.kind === 'analyse').reject(abortError());
  await flush();
  assert.equal(app.engine.count('bot'), 1);
  assert.equal(app.engine.count('analyse'), 1);
  assert.notEqual(app.state().engine.status, 'error');
});

test('engine status is mirrored and a fallback is announced', async () => {
  const app = setup();
  await flush();
  const status = { variant: 'full', status: 'loading', progress: 0.4, message: 'Downloading' };
  app.game.onEngineStatus(status);
  assert.deepEqual(app.state().engine, status);
  app.game.onEngineStatus({ ...status, status: 'error' });
  app.engine.botMove = () => Promise.resolve({ move: 'e2e4', variant: 'lite', fallback: true });
  app.game.newGame({ botId: 'max', color: 'b' });
  await settle(app);
  assert.equal(app.state().engine.status, 'ready');
  assert.equal(app.state().engine.variant, 'lite');
  assert.match(app.state().notice, /full-strength/);
});

test('an illegal engine move becomes an engine error', async () => {
  const app = setup({ replies: ['a1a8'] });
  app.game.newGame({ botId: 'mia', color: 'b' });
  await settle(app);
  assert.equal(app.state().engine.status, 'error');
  await app.game.retryEngine();
  await settle(app);
  assert.equal(app.state().moves.length, 1);
});

// ---------------------------------------------------------------------------
// Settings, advice, profile, persistence
// ---------------------------------------------------------------------------
test('settings are validated, forwarded to the coach and saved', () => {
  const app = setup();
  app.game.setSettings({ frequency: '5', evalBar: false, theme: 'neon', boardTheme: 'wood', extra: 1 });
  assert.deepEqual(app.state().settings, {
    ...DEFAULTS_EN, frequency: 5, evalBar: false, boardTheme: 'wood',
  });
  assert.equal(app.coach.frequency, 5);
  app.game.setSettings({ theme: 'dark' });
  assert.equal(app.state().settings.frequency, 5);
  const again = setup({ backend: app.backend });
  assert.equal(again.state().settings.theme, 'dark');
  assert.equal(again.coach.frequency, 5);
});

test('reload restores moves, reviews and advice and rebuilds the coach', async () => {
  const app = setup();
  app.game.newGame({ botId: 'mia' });
  for (const uci of ['a2a3', 'b2b3']) {
    app.game.move(parse(uci));
    await settle(app);
  }
  app.game.dismissAdvice('a1');
  app.game.flip();
  const before = app.state();

  const again = setup({ backend: app.backend });
  const restored = again.state();
  assert.equal(restored.status, 'playing');
  assert.equal(restored.botId, 'mia');
  assert.equal(restored.orientation, 'b');
  assert.deepEqual(restored.moves, before.moves);
  assert.deepEqual(restored.advice, before.advice);
  assert.equal(restored.reviewing, false);
  await settle(again);
  assert.deepEqual(again.coach.resolved, [1, 3], 'the coach saw the saved moves again');
  assert.equal(again.coach.adviceCalls, 2);
  assert.deepEqual(again.state().advice.map((a) => a.id), ['a3'], 'dismissed advice stays dismissed');
});

test('reload during a review and during the bot turn resumes both', async () => {
  const app = setup({ manual: ['bot', 'analyse'] });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  const again = setup({ backend: app.backend });
  await settle(again);
  assert.equal(again.state().moves.length, 2);
  assert.ok(again.state().moves[0].review);
  assert.equal(again.state().advice.length, 1);
});

test('reload of a finished game never counts it twice', async () => {
  const app = setup();
  await playScript(app, FOOLS_MATE);
  const again = setup({ backend: app.backend });
  await settle(again);
  assert.equal(again.state().status, 'over');
  assert.deepEqual(again.state().summary, app.state().summary);
  assert.equal(again.state().profile.games, 1);
  assert.equal(again.coach.started.length, 0, 'nothing to analyse');

  // Reload before the reviews of a finished game were done.
  const pending = setup({ manual: ['analyse'] });
  pending.game.newGame({ botId: 'mia' });
  pending.game.move(parse('e2e4'));
  pending.game.resign();
  const resumed = setup({ backend: pending.backend });
  assert.equal(resumed.state().result.reason, 'resignation');
  await settle(resumed);
  assert.ok(resumed.state().summary);
  assert.equal(resumed.state().profile.games, 1);
  const third = setup({ backend: pending.backend });
  await settle(third);
  assert.equal(third.state().profile.games, 1);
});

test('profile history is capped at 50 and can be reset', async () => {
  const backend = memory();
  const entry = { date: '2026-01-01T00:00:00.000Z', botId: 'pip', result: 'win', accuracy: 50, counts: {}, weaknesses: [] };
  createStorage({ backend }).saveProfile({ games: 50, wins: 50, losses: 0, draws: 0, history: Array(50).fill(entry) });
  const app = setup({ backend });
  app.game.newGame({ botId: 'mia' });
  app.game.resign();
  assert.equal(app.state().profile.games, 51);
  assert.equal(app.state().profile.history.length, 50);
  assert.equal(app.state().profile.history.at(-1).result, 'loss');
  app.game.resetProfile();
  assert.deepEqual(app.state().profile, { games: 0, wins: 0, losses: 0, draws: 0, history: [] });
  assert.equal(app.storage.loadProfile().games, 0);
});

test('storage survives garbage, wrong versions and illegal saved games', async () => {
  const backend = memory();
  const put = (name, value) => backend.map.set(STORAGE_PREFIX + name, value);
  put('settings', '{not json');
  put('profile', JSON.stringify({ v: 99, data: { games: 9 } }));
  put('game', JSON.stringify({ v: 1, data: { botId: 'mia', playerColor: 'w', status: 'playing', moves: [{ uci: 'e2e5' }] } }));
  const storage = createStorage({ backend, nav: EN });
  assert.deepEqual(storage.loadSettings(), DEFAULTS_EN);
  assert.equal(storage.loadProfile().games, 0);
  const app = setup({ backend });
  assert.equal(app.state().status, 'setup');
  assert.deepEqual(app.state().moves, []);

  put('profile', JSON.stringify({ v: 1, data: { games: -3, wins: 'x', history: [null, { date: 1 }] } }));
  assert.deepEqual(storage.loadProfile(), { games: 0, wins: 0, losses: 0, draws: 0, history: [] });
  for (const data of [null, 5, { moves: 'x' }, { botId: 'mia', playerColor: 'w', status: 'playing', moves: [null] }]) {
    put('game', JSON.stringify({ v: 1, data }));
    assert.equal(storage.loadGame(), null);
  }
  // A malformed review or advice is dropped, the game is kept.
  put('game', JSON.stringify({
    v: 1,
    data: {
      botId: 'mia', playerColor: 'w', status: 'playing',
      moves: [{ uci: 'e2e4', review: { ply: 1 } }, { uci: 'e7e5' }],
      advice: [{ id: 'bad' }],
    },
  }));
  const partial = setup({ backend });
  assert.equal(partial.state().moves.length, 2);
  assert.equal(partial.state().moves[0].review, null);
  assert.deepEqual(partial.state().advice, []);
  await settle(partial);
  assert.ok(partial.state().moves[0].review);
});

test('a throwing localStorage never breaks the game', async () => {
  const fail = () => {
    throw new Error('blocked');
  };
  const app = setup({ backend: { getItem: fail, setItem: fail, removeItem: fail } });
  await playScript(app, FOOLS_MATE);
  assert.equal(app.state().profile.games, 1);
  assert.equal(app.storage.saveGame(null), false);

  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: fail });
  try {
    const storage = createStorage({ nav: EN });
    assert.deepEqual(storage.loadSettings(), DEFAULTS_EN);
    assert.equal(storage.saveSettings(DEFAULTS_EN), false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});

test('a subscriber that throws does not stop the game', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = setup();
  app.game.subscribe(() => {
    throw new Error('render bug');
  });
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await settle(app);
  assert.equal(app.state().moves.length, 2);
});

// ---------------------------------------------------------------------------
// Claude
// ---------------------------------------------------------------------------
test('Claude is unavailable without the capability', async () => {
  for (const host of [undefined, {}, { claude: { use: async () => null } }, { claude: { use: async () => { throw new Error('x'); } } }]) {
    const claude = createClaude({ host });
    assert.equal(await claude.ready, false);
    assert.equal(claude.available, false);
    await assert.rejects(claude.ask('hi'), { code: 'not_granted', hide: true });
  }
});

async function adviceApp() {
  const { calls, host } = fakeHost();
  const claude = createClaude({ host });
  await claude.ready;
  const app = setup({ claude });
  app.game.newGame({ botId: 'mia' });
  for (const uci of ['a2a3', 'b2b3']) {
    app.game.move(parse(uci));
    await settle(app);
  }
  return { app, calls };
}

test('askClaude streams the answer with the quick tier, one request at a time', async () => {
  const { app, calls } = await adviceApp();
  assert.equal(app.state().claude.available, true);
  assert.equal(calls.length, 0, 'nothing is sent without a click');
  const request = app.game.askClaude('a1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].prompt, 'Explain a1');
  assert.equal(calls[0].options.modelTier, 'complex');
  assert.equal(app.state().claude.loadingId, 'a1');
  await app.game.askClaude('a3');
  await app.game.askClaude('unknown');
  assert.equal(calls.length, 1);
  calls[0].options.onText({ text: 'Because', delta: 'Because' });
  assert.equal(app.state().claude.answers.a1, 'Because');
  calls[0].resolve({ text: 'Because of e4.', truncated: false });
  await request;
  assert.deepEqual(app.state().claude, {
    available: true, loadingId: null, answers: { a1: 'Because of e4.' }, error: null,
  });
});

test('askClaude errors: rate limit message, refusal clears, not_granted hides', async () => {
  const { app, calls } = await adviceApp();
  let request = app.game.askClaude('a1');
  calls[0].reject({ code: 'rate_limited', message: 'dev text' });
  await request;
  assert.equal(app.state().claude.available, true);
  assert.match(app.state().claude.error, /try again later/i);

  request = app.game.askClaude('a1');
  assert.equal(app.state().claude.error, null);
  calls[1].options.onText({ text: 'Half' });
  calls[1].reject({ code: 'refused' });
  await request;
  assert.equal(app.state().claude.answers.a1, undefined);

  request = app.game.askClaude('a3');
  calls[2].reject({ code: 'not_granted' });
  await request;
  assert.equal(app.state().claude.available, false);
  assert.equal(app.state().claude.error, null);
  assert.equal(app.state().claude.loadingId, null);
});

test('a Claude answer for advice that is gone is ignored', async () => {
  const { app, calls } = await adviceApp();
  let request = app.game.askClaude('a3');
  app.game.undo();
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(app.state().claude.loadingId, null);
  calls[0].options.onText({ text: 'late' });
  calls[0].resolve({ text: 'late' });
  await request;
  assert.deepEqual(app.state().claude.answers, {});

  request = app.game.askClaude('a1');
  app.game.dismissAdvice('a1');
  calls[1].reject({ code: 'cancelled' });
  await request;
  assert.deepEqual(app.state().claude, { available: true, loadingId: null, answers: {}, error: null });
});

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------
const comments = (app) => app.state().moves.map((m) => m.review?.comment ?? null);
const titles = (app) => app.state().advice.map((a) => a.title);

/** A game with two reviewed player moves (plies 1 and 3). */
async function twoMoves(options) {
  const app = setup(options);
  app.game.newGame({ botId: 'mia' });
  for (const uci of ['a2a3', 'b2b3']) {
    app.game.move(parse(uci));
    await settle(app);
  }
  return app;
}

async function resolveLanguage(app, index = 0) {
  const [pending] = app.coach.pendingLanguage.splice(index, 1);
  assert.ok(pending, 'no pending setLanguage');
  pending.resolve();
  await flush();
}

test('the language defaults to the browser one, also for older saved settings, and is persisted', () => {
  assert.equal(setup({ nav: FR }).state().settings.lang, 'fr');
  assert.equal(setup({ nav: { language: 'de-DE' } }).state().settings.lang, 'en');
  const backend = memory();
  backend.map.set(`${STORAGE_PREFIX}settings`, JSON.stringify({ v: 1, data: { theme: 'dark' } }));
  const app = setup({ backend, nav: FR });
  assert.equal(app.state().settings.lang, 'fr');
  assert.equal(app.state().settings.theme, 'dark');
  assert.equal(app.coach.lang, 'fr');
  app.game.setSettings({ lang: 'de' });
  assert.equal(app.state().settings.lang, 'fr');
  app.game.setSettings({ lang: 'en' });
  assert.equal(setup({ backend, nav: FR }).state().settings.lang, 'en', 'the choice wins over the browser');
});

test('switching mid-game re-renders reviews and advice; dismissed advice stays dismissed', async () => {
  const { calls, host } = fakeHost();
  const claude = createClaude({ host });
  await claude.ready;
  const app = await twoMoves({ claude });
  app.game.dismissAdvice('a1');
  await app.game.requestAdvice();
  await app.game.requestAdvice();
  assert.ok(app.state().hint);
  const asked = app.game.askClaude('a3');
  calls[0].options.onText({ text: 'Because' });

  app.game.setSettings({ lang: 'fr' });
  assert.equal(app.state().hint, null);
  assert.equal(calls[0].options.signal.aborted, true);
  assert.deepEqual(app.state().claude, { available: true, loadingId: null, answers: {}, error: null });
  calls[0].resolve({ text: 'late English answer' });
  await asked;
  await settle(app);
  assert.deepEqual(app.state().claude.answers, {});
  assert.deepEqual(comments(app), ['Bien joué.', null, 'Bien joué.', null]);
  assert.deepEqual(app.state().advice.map((a) => [a.id, a.title]), [['a3', 'Coup 3']]);
  assert.equal(app.coach.languageCalls.at(-1), 'fr');
  assert.deepEqual(app.coach.started, [1, 3], 'no move was analysed again');

  app.game.move(parse('c2c3'));
  await settle(app);
  assert.deepEqual(titles(app), ['Coup 3', 'Coup 5']);
  await app.game.requestAdvice();
  await app.game.requestAdvice();
  assert.equal(app.state().hint.text, 'Prends le centre.');
  const reloaded = setup({ backend: app.backend });
  assert.deepEqual(comments(reloaded).filter(Boolean), Array(3).fill('Bien joué.'));
});

test('a hint requested before the switch is dropped', async () => {
  const app = setup({ manual: ['analyse'] });
  app.game.newGame({ botId: 'mia' });
  const request = app.game.requestAdvice();
  app.game.setSettings({ lang: 'fr' });
  assert.equal(app.state().hintLoading, false);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  await request;
  assert.equal(app.state().hint, null);
});

test('switching during a pending review: it ends up in the new language', async () => {
  for (const hold of [false, true]) {
    const app = setup({ manual: ['analyse'] });
    app.game.newGame({ botId: 'mia' });
    app.game.move(parse('e2e4'));
    await tick(10);
    app.coach.holdLanguage = hold;
    app.game.setSettings({ lang: 'fr' });
    while (app.engine.count('analyse')) await app.engine.step('analyse');
    app.coach.holdLanguage = false;
    while (app.coach.pendingLanguage.length) await resolveLanguage(app);
    await flush();
    assert.deepEqual(comments(app), ['Bien joué.', null], `hold: ${hold}`);
    assert.deepEqual(titles(app), ['Coup 1']);
    assert.equal(app.coach.adviceCalls, 1);
  }
});

test('quick double switch: only the latest answer is applied, whatever the order', async () => {
  for (const order of [[0, 0], [1, 0]]) {
    const app = await twoMoves();
    app.coach.holdLanguage = true;
    app.game.setSettings({ lang: 'fr' });
    app.game.setSettings({ lang: 'en' });
    app.game.setSettings({ lang: 'fr' });
    app.game.setSettings({ lang: 'en' });
    app.coach.pendingLanguage.splice(0, 2); // never answered
    for (const index of order) await resolveLanguage(app, index);
    assert.equal(app.state().settings.lang, 'en');
    assert.deepEqual(comments(app).filter(Boolean), ['Well played.', 'Well played.']);
    assert.deepEqual(titles(app), ['Move 1', 'Move 3']);
  }
  // A stale French answer arriving after the latest one changes nothing.
  const app = await twoMoves();
  app.coach.holdLanguage = true;
  app.game.setSettings({ lang: 'fr' });
  app.game.setSettings({ lang: 'en' });
  await resolveLanguage(app, 1);
  await resolveLanguage(app, 0);
  assert.deepEqual(titles(app), ['Move 1', 'Move 3']);
});

test('undo during setLanguage does not bring anything back', async () => {
  const app = await twoMoves();
  app.coach.holdLanguage = true;
  app.game.setSettings({ lang: 'fr' });
  app.game.undo();
  await resolveLanguage(app);
  assert.deepEqual(comments(app), ['Bien joué.', null]);
  assert.deepEqual(titles(app), ['Coup 1']);

  // The same move played again is reviewed afresh, not filled from the old answer.
  app.coach.holdLanguage = true;
  app.game.setSettings({ lang: 'en' });
  app.game.undo();
  app.engine.manual.add('analyse');
  app.game.move(parse('a2a3'));
  await resolveLanguage(app);
  assert.equal(app.state().moves[0].review, null);
  assert.deepEqual(app.state().advice, []);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  app.coach.holdLanguage = false;
  assert.deepEqual(comments(app), ['Well played.', null]);
  assert.deepEqual(titles(app), ['Move 1']);
});

test('a new game during setLanguage takes nothing from the old one', async () => {
  const app = await twoMoves();
  app.coach.holdLanguage = true;
  app.game.setSettings({ lang: 'fr' });
  app.engine.manual.add('analyse');
  app.game.newGame({ botId: 'pip' });
  app.game.move(parse('a2a3'));
  await resolveLanguage(app);
  app.coach.holdLanguage = false;
  assert.equal(app.state().moves[0].review, null);
  assert.deepEqual(app.state().advice, []);
  while (app.engine.count('analyse')) await app.engine.step('analyse');
  assert.deepEqual(comments(app), ['Bien joué.', null]);
  assert.deepEqual(titles(app), ['Coup 1']);
});

test('switching after the game is over re-renders result and summary without counting again', async () => {
  const app = setup();
  await playScript(app, FOOLS_MATE);
  const english = app.state().summary;
  app.game.setSettings({ lang: 'fr' });
  assert.equal(app.state().result.text, 'Échec et mat. Mia gagne.');
  await settle(app);
  assert.equal(app.state().summary.lang, 'fr');
  assert.deepEqual(app.state().summary.weaknesses, ['Pièces en prise']);
  assert.deepEqual(app.state().summary.reviewedPlies, english.reviewedPlies);
  assert.equal(app.state().profile.games, 1);
  assert.equal(app.state().profile.history.length, 1);
  assert.deepEqual(app.state().profile.history[0].weaknesses, ['loose-pieces']);
  app.game.setSettings({ lang: 'en' });
  await settle(app);
  assert.equal(app.state().result.text, 'Checkmate. Mia wins.');
  assert.deepEqual(app.state().summary, english);
  assert.equal(app.storage.loadProfile().games, 1);
});

test('a game that ends while the switch is pending gets its summary re-rendered', async () => {
  const app = setup();
  app.game.newGame({ botId: 'mia' });
  app.game.move(parse('e2e4'));
  await settle(app);
  app.coach.holdLanguage = true;
  app.game.setSettings({ lang: 'fr' });
  app.coach.lang = 'en'; // a coach that only changes once its promise resolves
  app.game.resign();
  assert.equal(app.state().result.text, 'Tu as abandonné. Mia gagne.');
  assert.equal(app.state().summary.lang, 'en');
  app.coach.lang = 'fr';
  await resolveLanguage(app);
  assert.equal(app.state().summary.lang, 'fr');
  assert.equal(app.state().profile.games, 1);
});

test('every result text exists in French', async () => {
  const app = setup({ nav: FR });
  await playScript(app, sanToUci('e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6 Qe6'));
  assert.equal(app.state().result.text, 'Partie nulle par pat.');
  await playScript(app, FOOLS_MATE);
  assert.equal(app.state().result.text, 'Échec et mat. Mia gagne.');
  const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  await playScript(app, [...shuffle, ...shuffle]);
  assert.equal(app.state().result.text, 'Partie nulle par triple répétition.');
  await playScript(app, insufficientMaterialGame(), insufficientMaterialGame().length % 2 ? 'w' : 'b');
  assert.match(app.state().result.text, /matériel/);
  await playScript(app, fiftyMoveGame());
  assert.match(app.state().result.text, /cinquante coups/);
});

test('notices follow the language', async () => {
  const app = setup();
  await playScript(app, FOOLS_MATE);
  app.game.undo();
  assert.match(app.state().notice, /already counted/);
  app.game.setSettings({ lang: 'fr' });
  assert.match(app.state().notice, /déjà comptée/);
  app.game.resign();
  app.game.undo();
  assert.match(app.state().notice, /abandonné/);
  app.game.setSettings({ lang: 'en' });
  assert.match(app.state().notice, /You resigned/);
});

test('reload in French of a game saved in English translates it; dismissed advice stays dismissed', async () => {
  const app = await twoMoves();
  app.game.dismissAdvice('a1');
  app.coach.holdLanguage = true; // closed before the switch could be applied
  app.game.setSettings({ lang: 'fr' });
  assert.equal(app.state().moves[0].review.comment, 'Well played.');

  const again = setup({ backend: app.backend, idPrefix: 'new-' });
  assert.equal(again.state().settings.lang, 'fr');
  await settle(again);
  assert.deepEqual(comments(again).filter(Boolean), ['Bien joué.', 'Bien joué.']);
  assert.deepEqual(again.state().advice.map((a) => [a.id, a.title]), [['a3', 'Coup 3']]);
  // The restored advice is linked to the coach's new id and follows later switches.
  again.game.setSettings({ lang: 'en' });
  await settle(again);
  assert.deepEqual(again.state().advice.map((a) => [a.id, a.title]), [['a3', 'Move 3']]);
});

test('data saved before French existed is translated on a French reload', async () => {
  const app = setup();
  await playScript(app, FOOLS_MATE);
  const strip = (name, edit) => {
    const entry = JSON.parse(app.backend.map.get(STORAGE_PREFIX + name));
    edit(entry.data);
    app.backend.map.set(STORAGE_PREFIX + name, JSON.stringify(entry));
  };
  strip('game', (data) => {
    delete data.summaryLang;
    for (const m of data.moves) delete m.lang;
    for (const a of data.advice) delete a.lang;
  });
  strip('profile', (data) => {
    data.history[0].weaknesses = ['Old English sentence.'];
  });
  app.backend.map.delete(`${STORAGE_PREFIX}settings`);

  const french = setup({ backend: app.backend, nav: FR });
  assert.equal(french.state().result.text, 'Échec et mat. Mia gagne.');
  await settle(french);
  assert.equal(french.state().summary.lang, 'fr');
  assert.deepEqual(comments(french).filter(Boolean), ['Bien joué.', 'Bien joué.']);
  assert.deepEqual(titles(french), ['Coup 1', 'Coup 3']);
  assert.equal(french.state().profile.games, 1);
  assert.deepEqual(french.state().profile.history[0].weaknesses, ['Old English sentence.']);
});

test('reload of a game saved in French needs no re-analysis; switching later replays it', async () => {
  const app = setup({ nav: FR });
  await playScript(app, FOOLS_MATE);
  const again = setup({ backend: app.backend, nav: FR });
  await settle(again);
  assert.equal(again.coach.started.length, 0);
  assert.deepEqual(again.state().summary, app.state().summary);

  again.engine.manual.add('analyse');
  again.game.setSettings({ lang: 'en' });
  assert.equal(again.state().result.text, 'Checkmate. Mia wins.');
  await flush();
  await again.engine.step('analyse');
  assert.equal(again.state().summary.lang, 'fr', 'not rebuilt from half of the moves');
  assert.equal(again.state().reviewing, false);
  // Reload in the middle of that replay: it starts over and finishes.
  const third = setup({ backend: app.backend });
  await settle(third);
  assert.equal(third.state().summary.lang, 'en');
  assert.deepEqual(third.state().summary.reviewedPlies, [1, 3]);
  while (again.engine.count('analyse')) await again.engine.step('analyse');
  assert.equal(again.state().summary.lang, 'en');
  assert.deepEqual(comments(again).filter(Boolean), ['Well played.', 'Well played.']);
  assert.deepEqual(titles(again), ['Move 1', 'Move 3']);
  assert.equal(again.state().profile.games, 1);
});

test('switching while a reloaded game is being replayed', async () => {
  const app = await twoMoves();
  const again = setup({ backend: app.backend, manual: ['analyse'], idPrefix: 'new-' });
  await flush();
  again.game.setSettings({ lang: 'fr' });
  while (again.engine.count('analyse')) await again.engine.step('analyse');
  assert.deepEqual(comments(again).filter(Boolean), ['Bien joué.', 'Bien joué.']);
  assert.deepEqual(again.state().advice.map((a) => [a.id, a.title]), [['a1', 'Coup 1'], ['a3', 'Coup 3']]);
});

test('a switch made on the setup screen survives a reload', async () => {
  const app = await twoMoves();
  app.game.openSetup();
  app.game.setSettings({ lang: 'fr' });
  await flush();
  assert.equal(app.state().status, 'setup');
  const again = setup({ backend: app.backend });
  await settle(again);
  assert.deepEqual(comments(again).filter(Boolean), ['Bien joué.', 'Bien joué.']);
  assert.deepEqual(titles(again), ['Coup 1', 'Coup 3']);
});

test('a failing setLanguage does not stop the game and is tried again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = await twoMoves();
  app.coach.failLanguage = true;
  app.game.setSettings({ lang: 'fr' });
  await settle(app);
  assert.equal(app.state().settings.lang, 'fr');
  assert.deepEqual(titles(app), ['Move 1', 'Move 3']);
  app.coach.failLanguage = false;
  app.game.move(parse('c2c3'));
  await settle(app);
  assert.deepEqual(titles(app), ['Coup 1', 'Coup 3', 'Coup 5']);
});

test('Claude error messages follow the language and the prompt uses the coach id', async () => {
  const { calls, host } = fakeHost();
  const claude = createClaude({ host });
  await claude.ready;
  const app = await twoMoves({ claude, nav: FR });
  const request = app.game.askClaude('a1');
  calls[0].reject({ code: 'rate_limited' });
  await request;
  assert.equal(app.state().claude.error, claudeMessage('rate_limited', 'fr'));
  assert.match(app.state().claude.error, /Réessaie/);
  app.game.setSettings({ lang: 'en' });
  assert.equal(app.state().claude.error, null);
  assert.match(claudeMessage('anything', 'en'), /could not be reached/);
  assert.match(claudeMessage('toString', 'fr'), /Impossible/);

  const again = setup({ backend: app.backend, claude, idPrefix: 'new-' });
  await settle(again);
  again.game.askClaude('a1');
  assert.equal(calls.at(-1).prompt, 'Explain new-a1');
});

test.after(() => {
  for (const app of apps) app.destroy();
});
