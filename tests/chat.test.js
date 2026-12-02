// The chat and the two-step advice (js/chat.js) with a fake coach, engine and `sample` capability.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChat, retryAborted, MAX_QUESTION } from '../js/chat.js';
import { createClaude, claudeMessage } from '../js/claude.js';
import { Chess } from '../vendor/chess.js';
import { FakeCoach, FakeEngine, abortError, fakeHost, flush } from './game-fakes.js';

const START = new Chess().fen();
const AFTER = (() => {
  const chess = new Chess();
  chess.move('e4');
  return chess.fen();
})();

async function setup({ claude = false, tools = 8, manual = [], lang = 'en', host } = {}) {
  const engine = new FakeEngine({ manual });
  const coach = new FakeCoach(engine, { lang });
  const sampling = host ?? fakeHost({ tools });
  const wrapper = claude ? createClaude({ host: sampling.host }) : { available: false };
  await wrapper.ready;
  const state = { lang, context: { fen: START, historySan: [], playerColor: 'w', mode: 'game', lastReview: null } };
  let changes = 0;
  const chat = createChat({
    coach,
    claude: wrapper,
    getLang: () => state.lang,
    getContext: () => state.context,
    onChange: () => changes++,
  });
  const last = () => chat.getState().messages.at(-1);
  return { engine, coach, chat, calls: sampling.calls, claude: wrapper, state, last, changes: () => changes };
}

async function drain(app) {
  await flush();
  while (app.engine.count('analyse')) await app.engine.step('analyse');
}

test('without Claude the engine answers', async () => {
  const app = await setup({ manual: ['analyse'] });
  const request = app.chat.ask('  What should I do?  ');
  const pending = app.chat.getState();
  assert.equal(pending.busy, true);
  assert.equal(pending.claude, false);
  assert.deepEqual(pending.messages, [
    { id: 'q1', role: 'user', text: 'What should I do?', source: 'engine', pending: false, error: null },
    { id: 'r1', role: 'coach', text: '', source: 'engine', pending: true, error: null },
  ]);
  assert.equal(await app.chat.ask('second'), false, 'one question at a time');
  app.state.context = { ...app.state.context, fen: AFTER };
  await app.engine.step('analyse');
  assert.equal(await request, true);
  assert.equal(app.last().text, 'engine(en): What should I do?');
  assert.equal(app.last().pending, false);
  assert.equal(app.chat.getState().busy, false);
  assert.equal(app.coach.questions[0].context.fen, START, 'the position at send time');
  assert.ok(app.changes() >= 2);
});

test('empty questions and missing positions are refused; long questions are cut', async () => {
  const app = await setup();
  assert.equal(await app.chat.ask('   '), false);
  assert.equal(await app.chat.ask(undefined), false);
  app.state.context = null;
  assert.equal(await app.chat.ask('hello'), false);
  assert.deepEqual(app.chat.getState().messages, []);
  app.state.context = { fen: START, historySan: [], playerColor: 'w', mode: 'game', lastReview: null };
  await app.chat.ask('x'.repeat(5000));
  assert.equal(app.chat.getState().messages[0].text.length, MAX_QUESTION);
});

test('the engine answer survives aborts and reports real failures', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = await setup({ manual: ['analyse'], lang: 'fr' });
  let request = app.chat.ask('Qui gagne ?');
  await flush();
  app.engine.cancel();
  await flush();
  await app.engine.step('analyse');
  await request;
  assert.equal(app.last().error, null);

  app.engine.failAnalyse = new Error('dead');
  request = app.chat.ask('Encore ?');
  await drain(app);
  await request;
  assert.match(app.last().error, /Repose ta question/);
  assert.equal(app.last().pending, false);
  assert.equal(app.chat.getState().busy, false);
});

test('retryAborted gives up when nobody wants the answer, or after a few attempts', async () => {
  let calls = 0;
  const aborting = async () => {
    calls++;
    throw abortError();
  };
  await assert.rejects(retryAborted(aborting, () => true, 3), { name: 'AbortError' });
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(retryAborted(aborting, () => false), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('Claude: turns, options and tools follow the sample contract', async () => {
  const app = await setup({ claude: true });
  const request = app.chat.ask('Is Nf3 good?');
  assert.equal(app.chat.getState().claude, true);
  assert.equal(app.last().source, 'claude');
  await flush();
  assert.equal(app.calls.length, 1);
  const { turns, options } = app.calls[0];
  assert.equal(turns.length, 2);
  assert.match(turns[0].content, /Stockfish/);
  assert.ok(turns[0].content.includes(START));
  assert.deepEqual(turns[1], { role: 'user', content: 'Is Nf3 good?' });
  assert.equal(options.cache, false);
  assert.deepEqual([options.model, options.effort, options.modelTier], ['claude-opus-5-5', 'medium', 'complex']);
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.tools.map((tool) => tool.name),
    ['analyse_line', 'evaluate_move', 'best_moves', 'compare_moves', 'threats']);
  for (const tool of options.tools) {
    assert.match(tool.name, /^[A-Za-z0-9_-]{1,128}$/);
    assert.ok(Buffer.byteLength(tool.description) <= 1024);
    if (tool.inputSchema) assert.equal(tool.inputSchema.type, 'object');
  }

  // Tools work on the position of the question, even after the board moved on.
  app.state.context = { ...app.state.context, fen: AFTER };
  const context = { signal: new AbortController().signal };
  const evaluate = options.tools[1];
  const result = await evaluate.execute({ move: 'g1f3' }, context);
  assert.equal(result.legal, true);
  assert.equal(result.san, 'Nf3');
  assert.deepEqual(app.coach.evaluations.at(-1), { fen: START, move: 'g1f3' });
  assert.ok(JSON.stringify(result).length < 32 * 1024);

  options.onText({ text: 'Yes', delta: 'Yes' });
  assert.equal(app.last().text, 'Yes');
  assert.equal(app.last().pending, true);
  app.calls[0].resolve({ text: 'Yes, it develops a knight.', truncated: false });
  await request;
  assert.deepEqual(
    [app.last().text, app.last().source, app.last().pending, app.last().error],
    ['Yes, it develops a knight.', 'claude', false, null],
  );

  // The next question carries the conversation and the new position.
  app.chat.ask('Why?');
  await drain(app);
  await flush();
  assert.ok(app.calls[1].turns[0].content.includes(AFTER));
  assert.deepEqual(app.calls[1].turns.slice(1).map((turn) => [turn.role, turn.content]), [
    ['user', 'Is Nf3 good?'],
    ['assistant', 'Yes, it develops a knight.'],
    ['user', 'Why?'],
  ]);
});

test('moves already played, or playable by either side, need no correction; invented ones do', async () => {
  const app = await setup({ claude: true });
  const chess = new Chess();
  const historySan = ['e4', 'e5', 'Bc4', 'Nc6'].map((san) => chess.move(san).san);
  app.state.context = { fen: chess.fen(), historySan, playerColor: 'w', mode: 'game', lastReview: null };
  const request = app.chat.ask('And now?');
  await drain(app);
  await flush();
  // Bc4 was played; Nf6 is a move Black could make; Cf6 is the same in French.
  app.calls[0].resolve({ text: 'Your Bc4 was good. If Black plays Nf6 (Cf6), answer calmly with Nc3.' });
  await request;
  assert.equal(app.calls.length, 1);

  const again = app.chat.ask('Sure?');
  await drain(app);
  await flush();
  app.calls[1].resolve({ text: 'Play Qxa8 at once.' });
  await flush();
  assert.equal(app.calls.length, 3, 'one correction round');
  assert.match(app.calls[2].turns.at(-1).content, /Qxa8/);
  app.calls[2].resolve({ text: 'Develop with Nf3.' });
  await again;
  assert.equal(app.last().text, 'Develop with Nf3.');
});

test('a tool analysis aborted by the game is run again; a stopped one is not', async () => {
  const app = await setup({ claude: true, manual: ['analyse'] });
  app.chat.ask('Check e4');
  await flush();
  app.engine.cancel(); // while the context may be computing
  await drain(app);
  await flush();
  const evaluate = app.calls[0].options.tools[1];
  const context = { signal: new AbortController().signal };
  const run = evaluate.execute({ move: 'e2e4' }, context);
  await flush();
  app.engine.cancel();
  await flush();
  await app.engine.step('analyse');
  assert.equal((await run).san, 'e4');

  const late = evaluate.execute({ move: 'e2e4' }, context);
  app.chat.stop();
  app.engine.cancel();
  await assert.rejects(late);
  await assert.rejects(evaluate.execute({ move: 'e2e4' }, context), /Stopped/);
  assert.equal(app.engine.count('analyse'), 0);
});

test('Claude without tool support still gets the question', async () => {
  for (const tools of [0, null]) {
    const app = await setup({ claude: true, tools });
    app.chat.ask('Hi');
    await flush();
    assert.equal('tools' in app.calls[0].options, false);
    assert.equal(app.calls[0].options.cache, false);
  }
  const one = await setup({ claude: true, tools: 1 });
  one.chat.ask('Hi');
  await flush();
  assert.equal(one.calls[0].options.tools.length, 1);
});

test('tools_unavailable falls back to a plain call, once', async () => {
  const app = await setup({ claude: true });
  const request = app.chat.ask('Hi');
  await flush();
  app.calls[0].reject({ code: 'tools_unavailable' });
  await flush();
  assert.equal(app.calls.length, 2);
  assert.equal('tools' in app.calls[1].options, false);
  app.calls[1].resolve({ text: 'Hello' });
  await request;
  assert.equal(app.last().text, 'Hello');
  app.chat.ask('Again');
  await flush();
  assert.equal('tools' in app.calls[2].options, false);
});

test('Claude declined for good: the engine answers, and from then on', async () => {
  for (const code of ['not_granted', 'sampling_disabled', 'capability_disabled']) {
    const app = await setup({ claude: true });
    const request = app.chat.ask('Help');
    await flush();
    app.calls[0].reject({ code });
    await request;
    assert.equal(app.last().text, 'engine(en): Help');
    assert.equal(app.last().source, 'engine');
    assert.equal(app.last().error, null);
    assert.equal(app.chat.getState().claude, false);
    await app.chat.ask('More');
    assert.equal(app.calls.length, 1);
  }
});

test('transient Claude errors are shown with the part that may be kept, and never retried', async () => {
  const app = await setup({ claude: true, lang: 'fr' });
  let request = app.chat.ask('Salut');
  await flush();
  app.calls[0].options.onText({ text: 'Début' });
  app.calls[0].reject({ code: 'rate_limited', text: 'Début' });
  await request;
  assert.deepEqual([app.last().text, app.last().error], ['Début', claudeMessage('rate_limited', 'fr')]);
  assert.equal(app.calls.length, 1);

  request = app.chat.ask('Encore');
  await flush();
  app.calls[1].options.onText({ text: 'Secret' });
  app.calls[1].reject({ code: 'refused' });
  await request;
  assert.deepEqual([app.last().text, app.last().error], ['', claudeMessage('refused', 'fr')]);
  app.chat.ask('Puis');
  await flush();
  assert.deepEqual(app.calls[2].turns.slice(1).map((turn) => turn.content), ['Salut', 'Encore', 'Puis']);
});

test('stop cancels the call and ignores whatever arrives later', async () => {
  const app = await setup({ claude: true });
  let request = app.chat.ask('Long one');
  await flush();
  app.calls[0].options.onText({ text: 'Part' });
  app.chat.stop();
  assert.equal(app.calls[0].options.signal.aborted, true);
  assert.deepEqual([app.last().text, app.last().pending, app.chat.getState().busy], ['Part', false, false]);
  app.calls[0].options.onText({ text: 'late' });
  app.calls[0].reject({ code: 'cancelled', text: 'Part' });
  await request;
  assert.deepEqual([app.last().text, app.last().error], ['Part', null]);

  // Stopped before the request left: nothing is sent.
  request = app.chat.ask('Quick');
  app.chat.stop();
  await request;
  await flush();
  assert.equal(app.calls.length, 1);
  assert.equal(app.last().text, 'Stopped.');
  app.chat.stop();
});

test('clearing during an answer starts a fresh conversation', async () => {
  const app = await setup({ claude: true });
  const first = app.chat.ask('One');
  await flush();
  app.chat.clear();
  assert.deepEqual(app.chat.getState().messages, []);
  const second = app.chat.ask('Two');
  await flush();
  app.calls[0].resolve({ text: 'old answer' });
  await first;
  assert.equal(app.last().text, '');
  assert.equal(app.calls[1].turns.length, 2, 'nothing from the cleared conversation');
  app.calls[1].resolve({ text: 'new answer' });
  await second;
  assert.deepEqual(app.chat.getState().messages.map((m) => m.text), ['Two', 'new answer']);
  app.chat.destroy();
  assert.equal(await app.chat.ask('Three'), false);
});

test('a question during a variation is about the board on screen', async () => {
  const app = await setup({ claude: true });
  const chess = new Chess();
  chess.move('e4');
  chess.move('c5');
  const board = { fen: chess.fen(), startFen: START, moves: ['e4', 'c5'], verdicts: ['best', null], tree: '1. e4 c5' };
  app.chat.ask('And after this?', board);
  await drain(app);
  await flush();
  const [{ turns, options }] = app.calls;
  assert.ok(turns[0].content.includes(chess.fen()));
  assert.match(turns[0].content, /exploredVariation/);
  assert.match(turns[0].content, /e4 \(best\)/);
  // The line tool can restart from an earlier point of the variation.
  const line = options.tools.find((tool) => tool.name === 'analyse_line');
  assert.ok(line.inputSchema.properties.after);
  const result = await line.execute({ moves: ['e5'], after: 1 }, { signal: new AbortController().signal });
  assert.deepEqual(result.played.map((m) => m.san), ['e5']);

  // Without Claude the engine answers about that position too.
  const local = await setup();
  await local.chat.ask('What now?', board);
  assert.equal(local.coach.questions[0].context.fen, chess.fen());
});
