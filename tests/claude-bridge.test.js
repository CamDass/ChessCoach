// The local link to Claude: server rules with a fake program, and the page side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { createClaudeBridge, findClaude } from '../claude-bridge.js';
import { createServer } from '../server.js';
import { createClaude } from '../js/claude.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { MAX_CALLS, createMcp, readBoard } from '../mcp-stockfish.js';

function fakeProgram(answer) {
  const runs = [];
  const spawnFn = (program, args, options) => {
    const child = new EventEmitter();
    Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
    const run = { program, args, options, prompt: '' };
    runs.push(run);
    child.stdin.on('data', (d) => { run.prompt += d; });
    child.stdin.on('finish', () => setImmediate(() => {
      for (const line of answer(run)) child.stdout.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`);
      child.stdout.end();
      setImmediate(() => child.emit('close', 0));
    }));
    return child;
  };
  return { runs, spawnFn };
}

const answers = (run) => (run.args[0] === 'auth'
  ? [JSON.stringify({ loggedIn: true, email: 'someone@example.com' })]
  : [{ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Develop ' } } },
    { type: 'result', result: 'Develop your knight.', is_error: false }]);

async function listen(options) {
  const program = fakeProgram(options?.answer ?? answers);
  const claude = createClaudeBridge({ spawnFn: program.spawnFn, locate: options?.locate ?? (() => 'claude'), env: { CLAUDECODE: '1', CLAUDE_CODE_X: '1', HOME: 'h' } });
  const server = createServer({ claude });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${server.address().port}`;
  const call = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const request = http.request(`http://${host}${path}`, { method, headers }, (response) => {
      let text = '';
      response.on('data', (d) => { text += d; });
      response.on('end', () => resolve({ status: response.statusCode, text }));
    });
    request.on('error', reject);
    request.end(body);
  });
  return { server, host, call, runs: program.runs };
}

const post = (app, headers = {}, body = JSON.stringify({ prompt: 'Help' })) => app.call('/api/claude', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://${app.host}`, ...headers }, body,
});

test('status says only whether Claude is signed in', async () => {
  const app = await listen();
  const answer = await app.call('/api/claude/status');
  assert.deepEqual(JSON.parse(answer.text), { proxy: 'chess-coach', state: 'connected' });
  assert.doesNotMatch(answer.text, /example/);
  app.server.close();
  const missing = await listen({ locate: () => null });
  assert.match((await missing.call('/api/claude/status')).text, /not-installed/);
  missing.server.close();
});

test('a question runs Claude without tools or session variables', async () => {
  const app = await listen();
  const answer = await post(app);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.text.trim().split('\n').map((l) => JSON.parse(l)), [{ text: 'Develop ' }, { done: true, text: 'Develop your knight.' }]);
  const [run] = app.runs;
  assert.equal(run.prompt, 'Help');
  assert.equal(run.args[run.args.indexOf('--tools') + 1], '');
  assert.ok(run.args.includes('--strict-mcp-config') && run.args.includes('--disable-slash-commands'));
  assert.equal(run.args[run.args.indexOf('--setting-sources') + 1], '');
  assert.ok(!run.args.includes('--mcp-config'), 'no board, no tools');
  assert.equal(run.options.shell, false);
  assert.deepEqual(Object.keys(run.options.env), ['HOME', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY']);
  app.server.close();
});

test('only the app itself may ask', async () => {
  const app = await listen();
  assert.equal((await post(app, { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await post(app, { Origin: 'http://127.0.0.1:1' })).status, 403);
  assert.equal((await post(app, { 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await post(app, { Host: 'evil.example' })).status, 403);
  assert.equal((await post(app, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.equal((await post(app, {}, '{}')).status, 400);
  assert.equal((await app.call('/api/claude')).status, 405);
  assert.equal(app.runs.length, 0);
  app.server.close();
});

test('the page uses the local Claude, checks named moves, and falls back when signed out', async () => {
  const sent = [];
  let reply = '{"done":true,"text":"Yes."}\n';
  const fetchFn = async (url, init) => (url.endsWith('status')
    ? { ok: true, json: async () => ({ proxy: 'chess-coach', state: 'connected' }) }
    : (sent.push(JSON.parse(init.body).prompt), { ok: true, text: async () => reply }));
  const claude = createClaude({ host: {}, fetchFn });
  await claude.ready;
  assert.deepEqual(claude.status, { source: 'local', state: 'connected' });
  const tools = [{ name: 'evaluate_move', execute: async ({ move }) => ({ move, verdict: 'good' }) }];
  const answer = await claude.chat([{ role: 'user', content: 'RULES' }, { role: 'user', content: 'Et Cf3 ?' }], { tools });
  assert.equal(answer.text, 'Yes.');
  assert.match(sent[0], /RULES[\s\S]*Player's question: Et Cf3 \?[\s\S]*Engine check of "Cf3"/);
  reply = '{"error":"logged-out"}\n';
  await assert.rejects(claude.ask('x'), { hide: true });
  assert.deepEqual([claude.available, claude.status.state], [false, 'logged-out']);
});

test('finds the program behind the npm script on Windows', () => {
  const found = findClaude({ PATH: 'C:\\npm' }, 'win32', (p) => p.includes('claude-code'));
  assert.match(found, /claude-code.*claude\.exe$/);
  assert.equal(findClaude({ PATH: '' }, 'win32', () => false), null);
});

const BOARD = { fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', playerColor: 'w', lang: 'fr', variation: null };

test('a question with a board hands Claude the Stockfish tools only, and reports what it read', async () => {
  const app = await listen({
    answer: () => [
      { type: 'stream_event', event: { type: 'message_start' } },
      { type: 'stream_event', event: { delta: { type: 'text_delta', text: 'I check. ' } } },
      { type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: '["Qh4#"]' }] }] } },
      { type: 'stream_event', event: { type: 'message_start' } },
      { type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Dh4 !' } } },
      { type: 'result', result: 'Dh4 !', is_error: false },
    ],
  });
  const answer = await post(app, {}, JSON.stringify({ prompt: 'Et là ?', board: { ...BOARD, extra: 'dropped' } }));
  assert.deepEqual(answer.text.trim().split('\n').map((l) => JSON.parse(l)),
    [{ text: 'I check. ' }, { seen: '["Qh4#"]' }, { text: 'Dh4 !' }, { done: true, text: 'Dh4 !' }]);
  const [run] = app.runs;
  assert.equal(run.args[run.args.indexOf('--tools') + 1], '');
  const { mcpServers } = JSON.parse(run.args[run.args.indexOf('--mcp-config') + 1]);
  assert.deepEqual(Object.keys(mcpServers), ['stockfish']);
  assert.match(mcpServers.stockfish.args[0], /mcp-stockfish\.js$/);
  assert.deepEqual(JSON.parse(mcpServers.stockfish.env.CHESS_COACH_BOARD), BOARD);
  assert.deepEqual(run.args.slice(run.args.indexOf('--allowedTools') + 1),
    ['analyse_line', 'evaluate_move', 'best_moves', 'compare_moves', 'threats'].map((n) => `mcp__stockfish__${n}`));
  await post(app, {}, JSON.stringify({ prompt: 'x', board: { fen: 'not a position' } }));
  assert.ok(!app.runs[1].args.includes('--mcp-config'));
  app.server.close();
});

test('the tool server lists the engine tools, runs them and limits the calls', async () => {
  const asked = [];
  const analyse = async (fen) => {
    asked.push(fen);
    return { fen, depth: 12, bestMove: 'd8h4', lines: [{ multipv: 1, move: 'd8h4', pv: ['d8h4'], cp: null, mate: 1, depth: 12 }] };
  };
  assert.equal(readBoard('{'), null);
  const handle = createMcp({ board: readBoard(BOARD), analyse });
  assert.equal(await handle({ method: 'notifications/initialized' }), null);
  const list = await handle({ id: 1, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map((t) => t.name), ['analyse_line', 'evaluate_move', 'best_moves', 'compare_moves', 'threats']);
  const call = (name, args) => handle({ id: 2, method: 'tools/call', params: { name, arguments: args } });
  const best = await call('best_moves', { count: 1 });
  assert.match(best.result.content[0].text, /Qh4#/);
  assert.deepEqual(asked, [BOARD.fen]);
  assert.equal((await call('run_command', {})).result.isError, true);
  for (let i = 1; i < MAX_CALLS; i++) await call('best_moves', { count: 1 });
  assert.match((await call('best_moves', { count: 1 })).result.content[0].text, /No more engine calls/);
  assert.equal((await handle({ id: 3, method: 'resources/list' })).error.code, -32601);
});

test('the real tool server answers with Stockfish', { timeout: 60_000 }, async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../mcp-stockfish.js', import.meta.url))],
    { env: { ...process.env, CHESS_COACH_BOARD: JSON.stringify(BOARD) }, stdio: ['pipe', 'pipe', 'ignore'] });
  const answers = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'best_moves', arguments: { count: 1 } } })}\n`);
  const { value } = await answers.next();
  assert.match(JSON.parse(value).result.content[0].text, /Qh4#/);
  child.stdin.end();
  await new Promise((resolve) => child.on('exit', resolve));
});
