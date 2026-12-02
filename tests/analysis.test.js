// Analysis controller and its storage, with a fake coach, engine and importer that follow SPEC.md,
// plus one run with the real import modules and coach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { Chess } from '../vendor/chess.js';
import { createAnalysis } from '../js/analysis.js';
import { createGame } from '../js/game.js';
import { createClaude } from '../js/claude.js';
import {
  HISTORY_LIMIT, LIBRARY_LIMIT, STORAGE_PREFIX, addImportedGame, createStorage, emptyProfile,
  removeImportedGame,
} from '../js/storage.js';
import {
  FakeCoach, FakeEngine, abortError, errorText, fakeHost, fakeImporter, flush, gameText, memory, parse,
  tick, toUci,
} from './game-fakes.js';

const START = new Chess().fen();
const NOW = Date.UTC(2026, 10, 30, 12);

const movesOf = (sans) => {
  const chess = new Chess();
  return sans.split(/\s+/).map((san) => toUci(chess.move(san)));
};
const FOOLS = movesOf('f3 e5 g4 Qh4#');
const OPENING = movesOf('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5');

function imported(id, { moves = OPENING, white = 'Alice', black = 'Bob', result = '1-0', date = '2026-11-20', site = 'Chess.com', clocks } = {}) {
  return {
    id,
    headers: { white, black, whiteElo: 1100, blackElo: null, result, date, event: 'Live', site, link: null, timeControl: '600', termination: null, eco: null },
    moves,
    clocks: clocks ?? moves.map((_, i) => 600 - i),
  };
}

const apps = [];

function setup({
  backend = memory(), manual, lang = 'en', engine, claude, storage, coach, importer = fakeImporter(), now = () => NOW,
} = {}) {
  engine ??= new FakeEngine({ manual });
  coach ??= new FakeCoach(engine, { lang });
  storage ??= createStorage({ backend, nav: { language: 'en' } });
  const notified = { mistakes: 0, profile: 0 };
  const analysis = createAnalysis({
    coach,
    storage,
    claude: claude ?? { available: false },
    lang,
    importer,
    now,
    retryDelay: 1,
    onMistake: () => notified.mistakes++,
    onProfile: () => notified.profile++,
  });
  apps.push(analysis);
  return { analysis, coach, engine, storage, backend, importer, notified, state: () => analysis.getState() };
}

/** Waits until the analysis is no longer working. */
async function settle(app) {
  let quiet = 0;
  for (let i = 0; i < 1500 && quiet < 4; i++) {
    await tick();
    const automatic = app.engine.pending.some((p) => !app.engine.manual.has(p.kind));
    quiet = app.state().status !== 'analyzing' && !automatic ? quiet + 1 : 0;
  }
  assert.ok(quiet >= 4, `the analysis did not settle (${app.state().status})`);
}

async function ready(app, game = imported('g1')) {
  await app.analysis.importText(gameText(game));
  assert.equal(app.state().status, 'ready', app.state().error?.message);
}

async function analysed(app, game = imported('g1'), color = 'w') {
  await ready(app, game);
  assert.equal(await app.analysis.analyze({ playerColor: color }), true);
}

async function drain(app) {
  await flush();
  while (app.engine.count('analyse')) await app.engine.step('analyse');
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------
test('starts idle with a complete state', () => {
  const { analysis, state } = setup();
  const s = state();
  assert.deepEqual(
    { ...s, chat: undefined },
    {
      status: 'idle', error: null, candidates: [], game: null, playerColor: null, guessedColor: null,
      progress: { done: 0, total: 0 }, moves: [], report: null, viewPly: null, fen: START, lastMove: null,
      checkSquare: null, orientation: 'w', evaluation: null, chat: undefined, library: [], username: '',
      favorite: { name: '', status: 'idle', error: null }, recent: { status: 'idle', hasMore: false, error: null, games: [] },
    },
  );
  assert.deepEqual(s.chat, { messages: [], busy: false, claude: false });
  analysis.goTo(3);
  analysis.cancel();
  assert.equal(analysis.exportPgn(), '');
  assert.equal(analysis.exportPgn('nothing'), '');
});

test('one game: ready to pick a side, guessed from the saved username', async () => {
  const app = setup();
  app.analysis.setUsername('  bOb ');
  await ready(app);
  const s = app.state();
  assert.equal(s.username, 'bOb');
  assert.equal(s.guessedColor, 'b');
  assert.equal(s.orientation, 'b');
  assert.equal(s.playerColor, null);
  assert.deepEqual(s.candidates, []);
  assert.equal(s.game.id, 'g1');
  assert.equal(s.moves.length, 12);
  assert.deepEqual(
    [s.moves[0].ply, s.moves[0].san, s.moves[0].uci, s.moves[0].color, s.moves[0].clock, s.moves[0].review],
    [1, 'e4', 'e2e4', 'w', 600, null],
  );
  assert.equal(s.fen, s.moves.at(-1).fenAfter);
  assert.equal(app.storage.loadUsername(), 'bOb');
  app.analysis.setUsername('Alice');
  assert.equal(app.state().guessedColor, 'w');
  assert.equal(setup({ backend: app.backend }).state().username, 'Alice');
});

test('several games: choose one, and change the choice', async () => {
  const app = setup();
  await app.analysis.importFile(gameText(imported('a'), imported('b', { moves: FOOLS, result: '0-1' })), 'games.pgn');
  let s = app.state();
  assert.equal(s.status, 'choose');
  assert.equal(s.game, null);
  assert.deepEqual(s.candidates.map((c) => [c.index, c.plies, c.headers.result]), [[0, 12, '1-0'], [1, 4, '0-1']]);
  assert.equal(await app.analysis.analyze({ playerColor: 'w' }), false);
  assert.equal(app.analysis.chooseGame(7), false);
  assert.equal(app.analysis.chooseGame(1), true);
  s = app.state();
  assert.equal(s.status, 'ready');
  assert.equal(s.game.id, 'b');
  assert.equal(s.candidates.length, 2);
  assert.equal(s.checkSquare, 'e1');
  assert.deepEqual(s.evaluation, { cp: null, mate: 0 });
  app.analysis.chooseGame(0);
  assert.equal(app.state().game.id, 'a');
});

test('import errors are localized, with the offending move when known', async () => {
  const app = setup();
  assert.equal(await app.analysis.importText('   '), false);
  assert.deepEqual(app.state().error, { code: 'empty', message: 'Paste a chess.com link or the text of a game first.' });
  assert.equal(app.state().status, 'error');
  await app.analysis.importText(errorText('illegal-move', { moveNumber: 12, color: 'b', text: 'Qz9' }));
  assert.equal(app.state().error.message, 'Move 12... “Qz9” is not a legal move.');
  app.analysis.setLanguage('fr');
  await flush();
  assert.equal(app.state().error.message, 'Le coup 12... « Qz9 » n’est pas un coup légal.');
  for (const code of ['no-moves', 'variant', 'custom-start', 'too-large']) {
    await app.analysis.importText(errorText(code));
    assert.equal(app.state().error.code, code);
    assert.ok(app.state().error.message.length > 10, code);
  }
  await app.analysis.importText(errorText('mystery'));
  assert.equal(app.state().error.code, 'failed');
  await app.analysis.importText(gameText(imported('bad', { moves: ['e2e4', 'e2e4'] })));
  assert.equal(app.state().error.code, 'illegal-move');
  assert.equal(app.state().game, null);
  // A new import clears the error.
  await ready(app);
  assert.equal(app.state().error, null);
});

test('a chess.com link is fetched with the username; a game that carries a link is read', async () => {
  const app = setup();
  app.analysis.setUsername('alice');
  const request = app.analysis.importText('Look at this https://www.chess.com/game/live/12345');
  assert.equal(app.state().status, 'importing');
  assert.equal(app.importer.requests.length, 1);
  const [call] = app.importer.requests;
  assert.deepEqual([call.link.kind, call.link.id, call.options.username], ['live', '12345', 'alice']);
  assert.ok(call.options.signal instanceof AbortSignal);
  call.resolve(imported('linked'));
  assert.equal(await request, true);
  assert.equal(app.state().game.id, 'linked');
  assert.equal(app.state().guessedColor, 'w');

  await app.analysis.importText(gameText({ ...imported('text'), link: 'https://www.chess.com/game/live/9' }));
  assert.equal(app.importer.requests.length, 1, 'a game text is not fetched');
  assert.equal(app.state().game.id, 'text');
  // Prose that mentions a level is not a game.
  app.analysis.importText('Level 1. a great game https://www.chess.com/game/live/7');
  assert.equal(app.importer.requests.at(-1).link.id, '7');
  // Moves the parser cannot read, around a link and without PGN tags: the link is tried.
  app.analysis.importText('1. e4 zz https://www.chess.com/game/live/9');
  assert.equal(app.importer.requests.at(-1).link.id, '9');
  assert.equal(app.importer.requests.length, 3);
});

test('chess.com failures keep their code', async () => {
  const app = setup();
  for (const code of ['need-username', 'blocked', 'not-found', 'in-progress', 'unsupported-link', 'variant', 'failed', undefined]) {
    const request = app.analysis.importText('https://www.chess.com/game/daily/5');
    const error = Object.assign(new Error('x'), code ? { code } : {});
    app.importer.requests.at(-1).reject(error);
    assert.equal(await request, false);
    assert.equal(app.state().status, 'error');
    assert.equal(app.state().error.code, code ?? 'failed');
  }
  assert.equal(app.importer.requests.at(-1).options.username, undefined);
});

test('cancel, reset and a new import abort the chess.com request and ignore its answer', async () => {
  for (const leave of ['cancel', 'reset', 'import']) {
    const app = setup();
    const request = app.analysis.importText('https://www.chess.com/game/live/1');
    const [call] = app.importer.requests;
    if (leave === 'import') app.analysis.importText(gameText(imported('other')));
    else app.analysis[leave]();
    assert.equal(call.options.signal.aborted, true, leave);
    call.resolve(imported('late'));
    assert.equal(await request, false);
    assert.equal(app.state().game?.id ?? null, leave === 'import' ? 'other' : null);
    assert.equal(app.state().status, leave === 'import' ? 'ready' : 'idle');
    assert.equal(app.state().error, null);
  }
  // An abort error from our own cancel is silent, also when it comes back as a rejection.
  const app = setup();
  const request = app.analysis.importText('https://www.chess.com/game/live/2');
  app.analysis.cancel();
  app.importer.requests[0].reject(abortError());
  await request;
  assert.equal(app.state().error, null);
});

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------
test('analysis reviews the chosen side as it goes, then reports, saves and counts the game', async () => {
  const app = setup({ manual: ['analyse'] });
  app.coach.classifications = { 3: 'blunder', 5: 'inaccuracy', 7: 'mistake' };
  await ready(app);
  assert.equal(await app.analysis.analyze(), false, 'no side chosen and nothing to guess');
  const request = app.analysis.analyze({ playerColor: 'w' });
  assert.equal(await app.analysis.analyze({ playerColor: 'w' }), false, 'already running');
  assert.equal(app.state().status, 'analyzing');
  assert.deepEqual(app.state().progress, { done: 0, total: 6 });
  assert.deepEqual(app.coach.resets.at(-1), { playerColor: 'w', botId: null });
  await app.engine.step('analyse'); // review of ply 1
  assert.equal(app.state().moves[0].review.ply, 1);
  assert.deepEqual(app.state().progress, { done: 1, total: 6 });
  assert.equal(app.state().report, null);
  assert.equal(app.storage.loadLibrary().length, 0);
  await drain(app);
  assert.equal(await request, true);

  const s = app.state();
  assert.equal(s.status, 'done');
  assert.deepEqual(s.progress, { done: 6, total: 6 });
  assert.deepEqual(app.coach.started, [1, 3, 5, 7, 9, 11]);
  assert.equal(app.coach.adviceCalls, 6);
  assert.ok(s.moves.every((m) => (m.color === 'w' ? m.review : m.review === null)));
  const [args] = app.coach.reportCalls;
  assert.deepEqual(args.moves, OPENING);
  assert.equal(args.playerColor, 'w');
  assert.equal(args.source, 'import');
  assert.equal(args.headers.black, 'Bob');
  assert.equal(args.clocks.length, 12);
  assert.deepEqual(args.past, []);
  assert.equal(s.report.headline, 'en: headline');
  assert.deepEqual(
    [s.report.record.id, s.report.record.source, s.report.record.result, s.report.record.opponent, s.report.record.date],
    ['g1', 'import', 'win', 'Bob', '2026-11-20T12:00:00.000Z'],
  );

  // Opponent positions get their evaluation from the position facts.
  app.analysis.goTo(2);
  assert.deepEqual(app.state().evaluation, { cp: 25, mate: null });
  app.analysis.goTo(3);
  assert.deepEqual(app.state().evaluation, { cp: 30, mate: null });
  app.analysis.goTo(0);
  assert.equal(app.state().evaluation, null);
  assert.equal(app.state().fen, START);

  assert.deepEqual(s.library, [{
    id: 'g1', headers: s.game.headers, playerColor: 'w', accuracy: 90, result: 'win',
    analyzedAt: new Date(NOW).toISOString(),
  }]);
  const profile = app.storage.loadProfile();
  assert.deepEqual([profile.games, profile.wins, profile.losses], [1, 1, 0]);
  assert.deepEqual(profile.imported, { g1: 'win' });
  const [entry] = profile.history;
  assert.deepEqual(
    [entry.source, entry.id, entry.botId, entry.opponent, entry.result, entry.accuracy, entry.weaknesses, entry.date],
    ['import', 'g1', null, 'Bob', 'win', 90, ['loose-pieces'], '2026-11-20T12:00:00.000Z'],
  );
  assert.deepEqual(entry.record.mistakes.map((m) => m.classification), ['blunder', 'inaccuracy', 'mistake']);
  const mistakes = app.storage.loadMistakes();
  assert.deepEqual(mistakes.map((m) => [m.classification, m.played.uci, m.gameId, m.botId]), [
    ['blunder', OPENING[2], 'g1', null], ['mistake', OPENING[6], 'g1', null],
  ]);
  assert.equal(mistakes[0].fen, s.moves[1].fenAfter);
  assert.deepEqual(app.notified, { mistakes: 1, profile: 1 });
});

test('the same game counts once: analysing it again replaces what was saved', async () => {
  const app = setup();
  app.coach.classifications = { 3: 'blunder', 4: 'mistake' };
  await analysed(app);
  await app.analysis.analyze({ playerColor: 'w' });
  let profile = app.storage.loadProfile();
  assert.deepEqual([profile.games, profile.wins, profile.history.length], [1, 1, 1]);
  // The other side: the result and the training positions follow.
  await app.analysis.analyze({ playerColor: 'b' });
  profile = app.storage.loadProfile();
  assert.deepEqual([profile.games, profile.wins, profile.losses, profile.history.length], [1, 0, 1, 1]);
  assert.equal(profile.history[0].opponent, 'Alice');
  assert.deepEqual(app.storage.loadMistakes().map((m) => m.played.uci), [OPENING[3]]);
  assert.equal(app.state().library.length, 1);
  assert.equal(app.state().library[0].playerColor, 'b');
  // Imported again later, with a later clock: still once, at the same place.
  const again = setup({ backend: app.backend, now: () => NOW + 86_400_000 });
  await analysed(again, imported('g1'), 'b');
  assert.equal(again.storage.loadProfile().games, 1);
  assert.equal(again.storage.loadMistakes().length, 0);
});

test('a solved training position keeps its date when the game is analysed again', async () => {
  let time = NOW;
  const app = setup({ now: () => time });
  app.coach.classifications = { 3: 'blunder' };
  await analysed(app, imported('g1', { date: null }));
  const [first] = app.storage.loadMistakes();
  time += 86_400_000;
  await app.analysis.analyze({ playerColor: 'w' });
  assert.equal(app.storage.loadMistakes()[0].date, first.date);
  assert.equal(app.storage.loadProfile().history[0].date, first.date);
});

test('unfinished games are listed but not counted in the totals; future dates are clamped', async () => {
  const app = setup();
  await analysed(app, imported('open', { result: '*', date: '2031-01-01' }));
  const profile = app.storage.loadProfile();
  assert.deepEqual([profile.games, profile.wins, profile.losses, profile.draws], [0, 0, 0, 0]);
  assert.equal(profile.history.length, 1);
  assert.equal(profile.history[0].result, null);
  assert.equal(profile.history[0].date, new Date(NOW).toISOString());
  assert.equal(app.state().library[0].result, null);
});

test('without a written result, a mate on the board settles it', async () => {
  const app = setup();
  await analysed(app, imported('mate', { moves: FOOLS, result: '*' }), 'b');
  assert.equal(app.state().library[0].result, 'win');
  assert.equal(app.state().report.record.result, 'win');
  assert.equal(app.storage.loadProfile().wins, 1);
});

test('earlier games only are given as the past, never the game itself', async () => {
  const app = setup();
  await analysed(app, imported('old', { date: '2026-11-01' }));
  await analysed(app, imported('new', { date: '2026-11-25' }));
  assert.deepEqual(app.coach.reportCalls.at(-1).past.map((r) => r.id), ['old']);
  await analysed(app, imported('middle', { date: '2026-11-10' }));
  assert.deepEqual(app.coach.reportCalls.at(-1).past.map((r) => r.id), ['old']);
  assert.deepEqual(app.storage.loadProfile().history.map((e) => e.id), ['old', 'middle', 'new']);
  await app.analysis.openSaved('new');
  assert.deepEqual(app.coach.reportCalls.at(-1).past.map((r) => r.id), ['old', 'middle']);
});

test('cancel during an analysis saves nothing and ignores the late reviews', async () => {
  const app = setup({ manual: ['analyse'] });
  await ready(app);
  const request = app.analysis.analyze({ playerColor: 'w' });
  await app.engine.step('analyse');
  app.analysis.cancel();
  let s = app.state();
  assert.equal(s.status, 'ready');
  assert.deepEqual(s.progress, { done: 0, total: 0 });
  assert.ok(s.moves.every((m) => m.review === null));
  await drain(app);
  assert.equal(await request, false);
  assert.ok(app.state().moves.every((m) => m.review === null));
  assert.equal(app.state().library.length, 0);
  assert.equal(app.storage.loadProfile().games, 0);
  const again = app.analysis.analyze({ playerColor: 'w' });
  await drain(app);
  assert.equal(await again, true);
  assert.equal(app.storage.loadProfile().games, 1);
});

test('reset, a new import, another side or a saved game during an analysis', async () => {
  for (const change of ['reset', 'import', 'side', 'saved']) {
    const app = setup({ manual: ['analyse'] });
    const saved = app.analysis.importText(gameText(imported('saved', { moves: FOOLS, result: '0-1' })));
    await saved;
    const first = app.analysis.analyze({ playerColor: 'b' });
    await drain(app);
    await first;
    await ready(app, imported('g2'));
    const running = app.analysis.analyze({ playerColor: 'w' });
    await app.engine.step('analyse');
    let next = null;
    if (change === 'reset') app.analysis.reset();
    if (change === 'import') await ready(app, imported('g3'));
    if (change === 'side') next = app.analysis.analyze({ playerColor: 'b' });
    if (change === 'saved') next = app.analysis.openSaved('saved');
    await drain(app);
    assert.equal(await running, false, change);
    if (next) assert.equal(await next, true, change);
    const s = app.state();
    const library = s.library.map((e) => e.id);
    if (change === 'reset') assert.deepEqual([s.status, s.game, library], ['idle', null, ['saved']]);
    if (change === 'import') assert.deepEqual([s.status, s.game.id, library], ['ready', 'g3', ['saved']]);
    if (change === 'side') {
      assert.deepEqual([s.status, s.playerColor, library], ['done', 'b', ['g2', 'saved']]);
      assert.deepEqual([...app.coach.reviews.keys()], [2, 4, 6, 8, 10, 12], 'nothing from the first run');
    }
    if (change === 'saved') {
      assert.deepEqual([s.status, s.game.id, library], ['done', 'saved', ['saved']]);
      assert.deepEqual(s.moves.filter((m) => m.review).map((m) => m.ply), [2, 4]);
    }
    assert.equal(app.storage.loadProfile().games, change === 'side' ? 2 : 1, change);
  }
});

test('a language switch during the analysis ends with everything in the new language', async () => {
  const app = setup({ manual: ['analyse'] });
  await ready(app);
  const request = app.analysis.analyze({ playerColor: 'w' });
  await app.engine.step('analyse');
  const asked = app.analysis.askCoach('What now?');
  app.analysis.setLanguage('fr');
  assert.equal(app.state().chat.busy, false);
  assert.equal(app.state().chat.messages.at(-1).text, 'Interrompu.');
  await drain(app);
  await Promise.all([request, asked]);
  const s = app.state();
  assert.equal(s.status, 'done');
  assert.deepEqual([...new Set(s.moves.filter((m) => m.review).map((m) => m.review.comment))], ['Bien joué.']);
  assert.equal(s.report.lang, 'fr');
  assert.deepEqual([...new Set(s.report.comments)], ['Bien joué.']);
});

test('a switch after the analysis re-renders it without counting it again; double switches', async () => {
  const app = setup();
  await analysed(app);
  const profile = app.storage.loadProfile();
  app.analysis.setLanguage('fr');
  await flush();
  assert.equal(app.state().report.lang, 'fr');
  assert.equal(app.state().moves[0].review.comment, 'Bien joué.');
  app.analysis.setLanguage('en');
  app.analysis.setLanguage('fr');
  app.analysis.setLanguage('en');
  app.analysis.setLanguage('en');
  await flush();
  assert.equal(app.state().report.lang, 'en');
  assert.equal(app.state().moves[0].review.comment, 'Well played.');
  assert.deepEqual(app.storage.loadProfile(), profile);
  assert.equal(app.state().report.record.id, 'g1');
});

test('only the latest language answer is applied', async () => {
  const app = setup();
  await analysed(app);
  app.coach.holdLanguage = true;
  app.analysis.setLanguage('fr');
  app.analysis.setLanguage('en');
  app.coach.pendingLanguage[1].resolve();
  await flush();
  app.coach.pendingLanguage[0].resolve();
  await flush();
  assert.equal(app.state().moves[0].review.comment, 'Well played.');
  assert.equal(app.state().report.lang, 'en');
  // A reset while a switch is pending.
  app.analysis.setLanguage('fr');
  app.analysis.reset();
  app.coach.pendingLanguage[2].resolve();
  await flush();
  assert.deepEqual([app.state().status, app.state().report], ['idle', null]);
});

test('take-backs and retries elsewhere abort the reviews: they are run again', async () => {
  const app = setup({ manual: ['analyse'] });
  await ready(app);
  const request = app.analysis.analyze({ playerColor: 'w' });
  for (let i = 0; i < 6; i++) {
    await flush(3);
    app.engine.cancel();
  }
  await drain(app);
  assert.equal(await request, true);
  assert.equal(app.state().error, null);
  assert.equal(app.state().moves.filter((m) => m.review).length, 6);
});

test('a game and an analysis sharing the engine do not disturb each other', async () => {
  const engine = new FakeEngine({ manual: ['analyse'] });
  const backend = memory();
  const storage = createStorage({ backend, nav: { language: 'en' } });
  const gameCoach = new FakeCoach(engine);
  let game = null;
  const app = setup({ engine, storage, backend });
  game = createGame({ engine, coach: gameCoach, storage, claude: { available: false }, minBotDelay: 0 });
  apps.push(game);
  game.newGame({ botId: 'pip' });
  game.move(parse('d2d4'));
  await tick(10);
  await ready(app);
  const request = app.analysis.analyze({ playerColor: 'w' });
  await flush(3);
  game.undo(); // engine.cancel() aborts the analysis too
  await drain(app);
  assert.equal(await request, true);
  assert.equal(app.state().status, 'done');
  assert.equal(app.state().moves.filter((m) => m.review).length, 6);
  assert.deepEqual([...gameCoach.reviews.keys()], [], 'the game coach saw nothing of it');
});

test('an engine failure goes back to the side choice and can be retried', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = setup();
  await ready(app);
  app.engine.failAnalyse = new Error('dead');
  assert.equal(await app.analysis.analyze({ playerColor: 'w' }), false);
  const s = app.state();
  assert.equal(s.status, 'ready');
  assert.deepEqual(s.error, { code: 'engine', message: 'The analysis could not be finished. Start it again.' });
  assert.deepEqual(app.coach.started, [1, 1], 'tried twice');
  assert.equal(s.library.length, 0);
  app.engine.failAnalyse = null;
  assert.equal(await app.analysis.analyze({ playerColor: 'w' }), true);
  assert.equal(app.state().error, null);
});

test('one failed review is retried; a failing report ends the analysis', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = setup({ manual: ['analyse'] });
  await ready(app);
  const request = app.analysis.analyze({ playerColor: 'w' });
  app.engine.pending[0].reject(new Error('hiccup'));
  await tick(20);
  await drain(app);
  assert.equal(await request, true);
  app.coach.failReport = true;
  const again = app.analysis.analyze({ playerColor: 'w' });
  await drain(app);
  assert.equal(await again, false);
  assert.equal(app.state().error.code, 'engine');
  assert.equal(app.state().status, 'ready');
});

test('a game of one move for the other side still finishes', async () => {
  const app = setup();
  await analysed(app, imported('short', { moves: ['e2e4'] }), 'b');
  assert.equal(app.state().status, 'done');
  assert.deepEqual(app.state().progress, { done: 0, total: 0 });
});

test('a game played here and imported back is not counted twice', async () => {
  const engine = new FakeEngine({ replies: OPENING.filter((_, i) => i % 2 === 1) });
  const backend = memory();
  const storage = createStorage({ backend, nav: { language: 'en' } });
  const game = createGame({ engine, coach: new FakeCoach(engine), storage, claude: { available: false }, minBotDelay: 0 });
  apps.push(game);
  game.newGame({ botId: 'pip' });
  for (let i = 0; i < OPENING.length; i += 2) {
    assert.equal(game.move(parse(OPENING[i])), true);
    await tick(15);
  }
  game.resign();
  await tick(30);
  assert.equal(storage.loadProfile().games, 1);
  const app = setup({ backend, storage });
  await analysed(app, imported('own', { site: 'Chess Coach', result: '0-1' }));
  assert.equal(app.storage.loadProfile().games, 1);
  assert.equal(app.state().library.length, 1);
  assert.deepEqual(app.coach.reportCalls[0].past, [], 'it is not its own past');
});

// ---------------------------------------------------------------------------
// Saved analyses
// ---------------------------------------------------------------------------
test('a saved analysis reopens without any new review, in the current language', async () => {
  const app = setup();
  app.coach.classifications = { 3: 'blunder' };
  await analysed(app);
  const profile = app.storage.loadProfile();

  const engine = new FakeEngine();
  const coach = new FakeCoach(engine, { lang: 'fr' });
  const again = setup({ backend: app.backend, engine, coach, lang: 'fr' });
  assert.equal(await again.analysis.openSaved('unknown'), false);
  assert.equal(await again.analysis.openSaved('g1'), true);
  const s = again.state();
  assert.equal(s.status, 'done');
  assert.equal(s.playerColor, 'w');
  assert.deepEqual(s.progress, { done: 6, total: 6 });
  assert.equal(coach.started.length, 0);
  assert.equal(engine.log.length, 0, 'no engine work at all');
  assert.equal(s.moves[2].review.classification, 'blunder');
  assert.equal(s.moves[2].review.comment, 'Bien joué.');
  assert.equal(s.report.lang, 'fr');
  again.analysis.goTo(2);
  assert.deepEqual(again.state().evaluation, { cp: 25, mate: null });
  assert.deepEqual(again.storage.loadProfile(), profile);
  assert.equal(again.notified.profile, 0);
});

test('opening a saved game during a language switch, or leaving it while it loads', async () => {
  const app = setup();
  await analysed(app);
  app.coach.holdImport = [];
  let opening = app.analysis.openSaved('g1');
  assert.equal(app.state().status, 'importing');
  assert.equal(await app.analysis.analyze({ playerColor: 'w' }), false);
  app.analysis.setLanguage('fr');
  app.coach.holdImport.shift()();
  assert.equal(await opening, true);
  assert.equal(app.state().report.lang, 'fr');
  assert.equal(app.state().moves[0].review.comment, 'Bien joué.');

  opening = app.analysis.openSaved('g1');
  app.analysis.cancel();
  app.coach.holdImport.shift()();
  assert.equal(await opening, false);
  assert.deepEqual([app.state().status, app.state().game], ['idle', null]);
});

test('an unusable saved analysis can be run again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = setup();
  await analysed(app);
  const raw = JSON.parse(app.backend.map.get(`${STORAGE_PREFIX}library`));
  raw.data[0].coachState = { garbage: true };
  app.backend.map.set(`${STORAGE_PREFIX}library`, JSON.stringify(raw));
  const again = setup({ backend: app.backend });
  assert.equal(await again.analysis.openSaved('g1'), false);
  assert.equal(again.state().status, 'ready');
  assert.equal(again.state().playerColor, 'w');
  assert.equal(await again.analysis.analyze(), true, 'the saved side is kept');

  raw.data[0].game.moves = ['e2e4', 'e2e4'];
  app.backend.map.set(`${STORAGE_PREFIX}library`, JSON.stringify(raw));
  const broken = setup({ backend: app.backend });
  assert.equal(await broken.analysis.openSaved('g1'), false);
  assert.equal(broken.state().error.code, 'illegal-move');
  assert.deepEqual(broken.state().library, []);
});

test('deleting a saved game forgets its place in the history and its training positions', async () => {
  const app = setup();
  app.coach.classifications = { 3: 'blunder' };
  await analysed(app, imported('a'));
  await analysed(app, imported('b', { moves: movesOf('d4 d5 c4 e6'), result: '0-1' }));
  assert.equal(app.storage.loadProfile().games, 2);
  assert.equal(app.analysis.deleteSaved('zzz'), false);
  assert.equal(app.analysis.deleteSaved('a'), true);
  assert.equal(app.state().status, 'done', 'the game on screen stays');
  let profile = app.storage.loadProfile();
  assert.deepEqual([profile.games, profile.wins, profile.losses, profile.history.map((e) => e.id)], [1, 0, 1, ['b']]);
  assert.deepEqual(app.storage.loadMistakes().map((m) => m.gameId), ['b']);
  assert.equal(app.analysis.deleteSaved('b'), true);
  assert.equal(app.state().status, 'idle');
  profile = app.storage.loadProfile();
  assert.deepEqual([profile.games, profile.history.length, profile.imported], [0, 0, undefined]);
  assert.deepEqual(app.state().library, []);
  assert.deepEqual(setup({ backend: app.backend }).state().library, []);
});

test('the library is capped, newest first', async () => {
  const app = setup();
  for (let i = 0; i < LIBRARY_LIMIT + 3; i++) await analysed(app, imported(`n${i}`, { moves: FOOLS }));
  const ids = app.state().library.map((e) => e.id);
  assert.equal(ids.length, LIBRARY_LIMIT);
  assert.equal(ids[0], `n${LIBRARY_LIMIT + 2}`);
  assert.equal(app.storage.loadProfile().games, LIBRARY_LIMIT + 3, 'the history counts them all');
});

test('a full storage drops the oldest analyses and keeps the history', async () => {
  const backend = memory();
  const quota = 14_000;
  const size = () => [...backend.map.values()].reduce((sum, v) => sum + v.length, 0);
  const limited = {
    ...backend,
    setItem(key, value) {
      const next = size() - (backend.map.get(key)?.length ?? 0) + value.length;
      if (next > quota) throw new Error('QuotaExceededError');
      backend.setItem(key, value);
    },
  };
  const app = setup({ backend: limited });
  for (let i = 0; i < 12; i++) await analysed(app, imported(`q${i}`, { moves: FOOLS }));
  const kept = app.state().library.map((e) => e.id);
  assert.ok(kept.length >= 1 && kept.length < 12, `kept ${kept.length}`);
  assert.equal(kept[0], 'q11');
  assert.ok(size() <= quota);
  assert.deepEqual(app.storage.loadLibrary().map((e) => e.id), kept, 'state and storage agree');
  assert.equal(app.storage.loadProfile().games, 12);
  assert.equal(await app.analysis.openSaved('q11'), true);
});

test('blocked storage: everything works for the visit', async () => {
  const fail = () => {
    throw new Error('blocked');
  };
  const app = setup({ backend: { getItem: fail, setItem: fail, removeItem: fail } });
  app.analysis.setUsername('alice');
  await analysed(app);
  await app.analysis.analyze({ playerColor: 'w' });
  assert.equal(app.state().library.length, 1);
  assert.equal(app.storage.loadProfile().games, 1);
  assert.equal(app.state().username, 'alice');
  assert.equal(await app.analysis.openSaved('g1'), true);
});

test('corrupt saved data is ignored', () => {
  const backend = memory();
  const put = (name, data) => backend.map.set(`${STORAGE_PREFIX}${name}`, JSON.stringify({ v: 1, data }));
  put('username', { not: 'a name' });
  put('library', [
    null, 5, { id: 'x' }, { id: 'y', playerColor: 'w', analyzedAt: 'z', game: { moves: ['zz'] } },
    { id: 'ok', playerColor: 'b', analyzedAt: '2026-01-01', game: { moves: ['e2e4'], headers: { white: 5, black: {} } }, evals: 'no', coachState: 'no' },
  ]);
  put('profile', {
    games: 3,
    imported: { a: 'win', b: 'nonsense', c: null },
    history: [
      { source: 'import', date: '2026-01-01' },
      { source: 'import', id: 'k', date: '2026-01-01', record: { id: 1 } },
      { date: '2026-01-02', botId: 'pip', result: 'win', record: { id: 'r', date: 'd', mistakes: [null, { ply: 'x' }, { ply: 2, classification: 'blunder', themes: 5 }], phases: 3 } },
    ],
  });
  const app = setup({ backend });
  assert.equal(app.state().username, '');
  assert.deepEqual(app.state().library.map((e) => [e.id, e.headers.white, e.headers.black, e.accuracy]), [['ok', 5, null, null]]);
  const profile = app.storage.loadProfile();
  assert.deepEqual(profile.imported, { a: 'win', c: null });
  assert.deepEqual(profile.history.map((e) => e.id), ['k', null]);
  assert.equal(profile.history[0].record, null);
  assert.deepEqual(profile.history[1].record.mistakes, [
    { ply: 2, phase: null, classification: 'blunder', themes: [], cpLoss: null, clock: null },
  ]);
  backend.map.set(`${STORAGE_PREFIX}library`, '[{');
  assert.deepEqual(setup({ backend }).state().library, []);
});

test('old history entries are kept as bot games without a record', () => {
  const backend = memory();
  const old = { date: '2026-01-01T00:00:00.000Z', botId: 'mia', result: 'win', accuracy: 70, counts: { good: 2 }, weaknesses: ['Old sentence.'] };
  backend.map.set(`${STORAGE_PREFIX}profile`, JSON.stringify({ v: 1, data: { games: 1, wins: 1, losses: 0, draws: 0, history: [old] } }));
  const [entry] = createStorage({ backend }).loadProfile().history;
  assert.deepEqual(entry, { ...old, source: 'bot', id: null, opponent: null, record: null, fingerprint: null });
});

test('imports are placed by date; the cap drops the oldest but never the new one', () => {
  const entry = (id, date, result = 'draw') => ({ source: 'import', id, date, result });
  let profile = emptyProfile();
  for (let i = 0; i < HISTORY_LIMIT; i++) {
    profile = addImportedGame(profile, entry(`i${i}`, `2026-05-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`));
  }
  profile = addImportedGame(profile, entry('ancient', '2001-01-01T00:00:00.000Z', 'win'));
  assert.equal(profile.history.length, HISTORY_LIMIT);
  assert.equal(profile.history[0].id, 'ancient');
  const dates = profile.history.map((e) => e.date);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(profile.games, HISTORY_LIMIT + 1);
  // A game that left the history is still counted only once.
  profile = addImportedGame(profile, entry('i0', '2026-05-01T00:00:00.000Z', 'loss'));
  assert.deepEqual([profile.games, profile.wins, profile.losses, profile.draws], [HISTORY_LIMIT + 1, 1, 1, HISTORY_LIMIT - 1]);
  profile = removeImportedGame(profile, 'i0');
  assert.equal(profile.games, HISTORY_LIMIT);
  assert.equal(removeImportedGame(profile, 'nothing').games, HISTORY_LIMIT);
});

// ---------------------------------------------------------------------------
// Export and chat
// ---------------------------------------------------------------------------
test('export gives the text of the current or of a saved game', async () => {
  const app = setup();
  await analysed(app, imported('a', { moves: FOOLS }));
  await ready(app, imported('b'));
  assert.equal(app.analysis.exportPgn(), `PGN b ${OPENING.join(' ')}`);
  assert.equal(app.analysis.exportPgn('a'), `PGN a ${FOOLS.join(' ')}`);
  assert.equal(app.analysis.exportPgn('zz'), '');
  app.analysis.reset();
  assert.equal(app.analysis.exportPgn(), '');
});

test('the chat is about the displayed position, and starts fresh with another game', async () => {
  const { calls, host } = fakeHost();
  const claude = createClaude({ host });
  await claude.ready;
  const app = setup();
  await app.analysis.askCoach('nothing to talk about');
  assert.deepEqual(app.state().chat.messages, []);
  await analysed(app);
  app.analysis.goTo(5);
  await app.analysis.askCoach('Why?');
  const { context } = app.coach.questions.at(-1);
  assert.equal(context.fen, app.state().fen);
  assert.equal(context.mode, 'game');
  assert.equal(context.playerColor, 'w');
  assert.equal(context.historySan.length, 5);
  assert.equal(context.lastReview.ply, 5);
  await app.analysis.analyze({ playerColor: 'w' });
  assert.equal(app.state().chat.messages.length, 2, 'analysing again keeps the conversation');
  await ready(app, imported('other'));
  assert.deepEqual(app.state().chat.messages, []);
  assert.equal(app.coach.reviews.size, 0, 'the coach forgot the previous game');

  const online = setup({ claude });
  await ready(online);
  const asked = online.analysis.askCoach('Hello');
  await flush();
  online.analysis.reset();
  assert.equal(calls[0].options.signal.aborted, true);
  calls[0].resolve({ text: 'late' });
  await asked;
  assert.deepEqual(online.state().chat.messages, []);
  online.analysis.stopCoach();
  online.analysis.clearChat();
});

// ---------------------------------------------------------------------------
// With the real import modules and coach
// ---------------------------------------------------------------------------
const real = ['../js/pgn.js', '../js/chesscom.js'].every((p) => existsSync(new URL(p, import.meta.url)));

test('real PGN import, coach report, reopening and export', { skip: !real }, async () => {
  const [pgn, chesscom, { Coach }] = await Promise.all([
    import('../js/pgn.js'), import('../js/chesscom.js'), import('../js/coach.js'),
  ]);
  const analyse = async (fen, { multipv = 1 } = {}) => {
    const legal = new Chess(fen).moves({ verbose: true });
    legal.sort((a, b) => (b.captured ? 1 : 0) - (a.captured ? 1 : 0));
    const lines = legal.slice(0, multipv).map((m, i) => ({
      multipv: i + 1, move: toUci(m), pv: [toUci(m)], cp: 80 - i * 250, mate: null, depth: 8,
    }));
    return { fen, depth: 8, bestMove: lines[0]?.move ?? null, lines };
  };
  const importer = {
    parseGames: pgn.parseGames, toPgn: pgn.toPgn,
    parseChessComLink: chesscom.parseChessComLink, fetchChessComGame: chesscom.fetchChessComGame,
  };
  const backend = memory();
  const build = (lang) => setup({ backend, importer, coach: new Coach({ analyse, lang }), lang });
  const app = build('en');
  app.analysis.setUsername('hero');
  const text = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.11.28"]
[White "Hero"]
[Black "Villain"]
[Result "0-1"]
[TimeControl "180"]

1. f3 {[%clk 0:02:58]} e5 {[%clk 0:02:59]} 2. g4 {[%clk 0:02:50]} Qh4# {[%clk 0:02:55]} 0-1`;
  await app.analysis.importText(text);
  assert.equal(app.state().guessedColor, 'w');
  assert.equal(await app.analysis.analyze(), true);
  let s = app.state();
  assert.equal(s.status, 'done');
  assert.ok(s.report.headline);
  assert.equal(s.report.record.result, 'loss');
  assert.equal(s.report.record.id, s.game.id);
  assert.ok(s.report.record.mistakes.length >= 1);
  assert.equal(app.storage.loadProfile().losses, 1);
  assert.deepEqual(app.storage.loadProfile().history[0].record, s.report.record);

  const french = build('fr');
  assert.equal(await french.analysis.openSaved(s.game.id), true);
  const t = french.state();
  assert.notEqual(t.report.headline, s.report.headline);
  assert.deepEqual(t.moves.map((m) => m.review?.classification), s.moves.map((m) => m.review?.classification));
  const exported = french.analysis.exportPgn();
  assert.match(exported, /\[White "Hero"\]/);
  assert.deepEqual(pgn.parseGames(exported).games[0].moves, FOOLS);

  // A link that cannot be reached ends with a localized error, quickly.
  const offline = build('fr');
  const original = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new TypeError('blocked'));
  try {
    await offline.analysis.importText('https://www.chess.com/game/live/123456789012');
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(offline.state().error.code, 'blocked');
});

test.after(() => {
  for (const app of apps) app.destroy();
});

test('favorite account and latest games: listed page by page, analysed in one tap', async () => {
  const importer = fakeImporter();
  const line = (n, color) => ({
    url: `https://www.chess.com/game/live/${n}`, color, outcome: 'win', white: 'Alice', black: 'Bob',
    entry: imported('r' + n),
  });
  const asked = [];
  importer.listRecentGames = async (name, options) => {
    asked.push([name, options.count, options.cursor]);
    if (name === 'ghost') throw Object.assign(new Error('x'), { code: 'no-player' });
    if (options.count === 1) return { games: [line(1, 'b')], cursor: {} };
    return options.cursor ? { games: [line(4, 'w')], cursor: null } : { games: [line(1, 'b'), line(2, 'w'), line(3, 'w')], cursor: { page: 2 } };
  };
  importer.gameFromEntry = (entry) => entry;
  const backend = memory();
  const app = setup({ importer, backend });

  app.analysis.setFavorite(' @Alice ');
  assert.equal(app.state().favorite.name, 'Alice');
  assert.equal(app.state().username, 'Alice');
  assert.equal(createStorage({ backend }).loadFavorite(), 'Alice');

  await app.analysis.loadRecent();
  assert.deepEqual([app.state().recent.games.length, app.state().recent.hasMore], [3, true]);
  await app.analysis.loadMoreRecent();
  assert.deepEqual([app.state().recent.games.length, app.state().recent.hasMore], [4, false]);
  assert.deepEqual(asked.map((a) => a[1]), [3, 5]);

  assert.equal(await app.analysis.analyzeFavorite(), true);
  assert.deepEqual([app.state().status, app.state().playerColor], ['done', 'b']);
  assert.equal(app.state().library.length, 1);

  app.analysis.setFavorite('ghost');
  assert.equal(await app.analysis.analyzeFavorite(), false);
  assert.equal(app.state().favorite.error.code, 'no-player');
  assert.equal(app.state().username, 'Alice');
});

test('both sides are reviewed, each by its own coach, and the opponent gets a summary', async () => {
  const engine = new FakeEngine();
  const own = new FakeCoach(engine);
  const theirs = new FakeCoach(engine);
  const storage = createStorage({ backend: memory(), nav: { language: 'en' } });
  const analysis = createAnalysis({
    coach: own, opponentCoach: theirs, storage, claude: { available: false }, lang: 'en', importer: fakeImporter(), now: () => NOW, retryDelay: 1,
  });
  apps.push(analysis);
  const state = () => analysis.getState();
  await analysis.importText(gameText(imported('g-both')));
  await analysis.analyze({ playerColor: 'w' });
  for (let i = 0; i < 400 && state().status === 'analyzing'; i++) await tick();
  const s = state();
  assert.equal(s.status, 'done');
  assert.deepEqual(s.progress, { done: 12, total: 12 });
  assert.ok(s.moves.every((m) => m.review), 'every move is reviewed');
  assert.deepEqual(own.started.filter((p) => p % 2 === 0), [], 'the player\'s coach saw only White');
  assert.deepEqual(theirs.started.filter((p) => p % 2 === 1), [], 'the opponent\'s coach saw only Black');
  assert.equal(s.report.opponent.color, 'b');
  assert.equal(s.report.opponent.name, 'Bob');
  assert.equal(s.report.opponent.accuracy, 90);
  // Only the player's errors become training positions and a weak point.
  assert.ok(storage.loadMistakes().every((m) => m.gameId === 'g-both'));

  // Reopened from the library, with both analyses, and language changes reach both coaches.
  analysis.reset();
  await analysis.openSaved('g-both');
  assert.equal(state().status, 'done');
  assert.ok(state().moves.every((m) => m.review));
  assert.equal(state().report.opponent.color, 'b');
  analysis.setLanguage('fr');
  await tick(10);
  assert.deepEqual([own.languageCalls.at(-1), theirs.languageCalls.at(-1)], ['fr', 'fr']);
});
