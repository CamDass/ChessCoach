// Lets the local app ask Claude through the Claude Code program installed on this computer
// (and therefore with the account signed in there). Never served to the browser.
//
// Safety: Claude runs with none of its built-in tools and none of the user's customisations, in an empty
// folder. Its only tools are the app's own Stockfish ones (mcp-stockfish.js), which can do nothing but
// analyse chess positions. No shell is involved: the question goes through standard input. Only the
// local page may ask.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBoard } from './mcp-stockfish.js';

export const CLAUDE_PATH = '/api/claude';
export const STATUS_PATH = '/api/claude/status';

const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const MAX_BODY = 120_000; // bytes
const MAX_ANSWER = 40_000; // characters
const ANSWER_TIMEOUT = 180_000; // several engine calls may be part of one answer
const STATUS_TIMEOUT = 15_000;
const MAX_RUNNING = 2;
const SYSTEM = 'You are the chess coach inside a chess training app. Follow the instructions at the start of the '
  + 'message. Reply with your final answer only, without announcing what you are going to check.';
// No user settings (so no hooks or plugins of theirs), no skills, no instruction files and no memory.
// `--safe-mode` would do most of this, but it also switches off the Stockfish tools.
const ISOLATION = ['--setting-sources', '', '--disable-slash-commands'];
const ISOLATION_ENV = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
const MCP_SERVER = fileURLToPath(new URL('./mcp-stockfish.js', import.meta.url));
const STOCKFISH_TOOLS = ['analyse_line', 'evaluate_move', 'best_moves', 'compare_moves', 'threats']
  .map((name) => `mcp__stockfish__${name}`);

/** The Claude Code executable: CLAUDE_PATH, the usual install places, then whatever PATH offers. */
export function findClaude(env = process.env, platform = process.platform, exists = existsSync) {
  if (env.CHESS_COACH_CLAUDE) return env.CHESS_COACH_CLAUDE;
  if (platform !== 'win32') return 'claude';
  const folders = String(env.Path ?? env.PATH ?? '').split(';').filter(Boolean);
  if (env.APPDATA) folders.push(path.join(env.APPDATA, 'npm'));
  if (env.USERPROFILE) folders.push(path.join(env.USERPROFILE, '.local', 'bin'));
  for (const folder of folders) {
    // The npm installation only puts a .cmd script on PATH; the program sits next to it.
    for (const candidate of [
      path.join(folder, 'claude.exe'),
      path.join(folder, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    ]) {
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

/** The environment without the variables of a Claude session that may have started this server. */
function cleanEnv(env) {
  return Object.fromEntries(Object.entries(env)
    .filter(([name]) => name !== 'CLAUDECODE' && (!name.startsWith('CLAUDE_') || name === 'CLAUDE_CONFIG_DIR')));
}

const errorCode = (message) => {
  if (/rate.?limit|usage limit|overloaded|429/i.test(message)) return 'rate_limited';
  if (/log ?in|logged out|authenticat|unauthori|api key|401|403/i.test(message)) return 'logged-out';
  return 'failed';
};

export function createClaudeBridge({
  spawnFn = spawn, locate = () => findClaude(), env = process.env, model = process.env.CHESS_COACH_MODEL || 'sonnet',
  answerTimeout = ANSWER_TIMEOUT,
} = {}) {
  let folder = null;
  let running = 0;
  let checking = null;

  const workFolder = () => (folder ??= mkdtemp(path.join(os.tmpdir(), 'chess-coach-claude-')));

  async function start(args) {
    const program = locate();
    if (!program) throw Object.assign(new Error('Claude Code was not found'), { code: 'ENOENT' });
    return spawnFn(program, args, {
      cwd: await workFolder(), env: { ...cleanEnv(env), ...ISOLATION_ENV }, shell: false, windowsHide: true,
    });
  }

  /** 'connected' | 'logged-out' | 'not-installed' | 'error' */
  function status() {
    checking ??= (async () => {
      let child;
      try {
        child = await start(['auth', 'status', '--json']);
      } catch (error) {
        return error?.code === 'ENOENT' ? 'not-installed' : 'error';
      }
      return new Promise((resolve) => {
        let output = '';
        const timer = setTimeout(() => {
          child.kill();
          resolve('error');
        }, STATUS_TIMEOUT);
        const done = (value) => {
          clearTimeout(timer);
          resolve(value);
        };
        child.stdout.on('data', (chunk) => { output = (output + chunk).slice(0, 20_000); });
        child.stderr.resume();
        child.stdin.end();
        child.on('error', (error) => done(error.code === 'ENOENT' ? 'not-installed' : 'error'));
        child.on('close', () => {
          // Only this one fact leaves the server: the answer also holds the account's details.
          try {
            done(JSON.parse(output).loggedIn === true ? 'connected' : 'logged-out');
          } catch {
            done('error');
          }
        });
      });
    })().finally(() => { checking = null; });
    return checking;
  }

  /** The options that give Claude the Stockfish tools for this board. */
  function engineTools(board) {
    if (!board) return [];
    const config = {
      mcpServers: {
        stockfish: { command: process.execPath, args: [MCP_SERVER], env: { CHESS_COACH_BOARD: JSON.stringify(board) } },
      },
    };
    return ['--mcp-config', JSON.stringify(config), '--allowedTools', ...STOCKFISH_TOOLS];
  }

  /**
   * Runs one question; `send` receives {text} while it is written, {seen} for each engine result Claude
   * read, then {done, text} or {error}.
   */
  async function ask(prompt, send, signal, board = null) {
    let child;
    try {
      child = await start(['-p', ...ISOLATION, '--tools', '', '--strict-mcp-config', '--no-session-persistence',
        '--model', model, '--system-prompt', SYSTEM,
        '--output-format', 'stream-json', '--verbose', '--include-partial-messages', ...engineTools(board)]);
    } catch (error) {
      send({ error: error?.code === 'ENOENT' ? 'not-installed' : 'failed' });
      return;
    }
    await new Promise((resolve) => {
      let buffer = '';
      let text = '';
      let errors = '';
      let finished = false;
      const finish = (message) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        child.kill();
        if (message) send(message);
        resolve();
      };
      const stop = () => finish(null);
      const timer = setTimeout(() => finish({ error: 'failed' }), answerTimeout);
      signal?.addEventListener('abort', stop);
      const read = (line) => {
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          return;
        }
        const delta = event.type === 'stream_event' ? event.event?.delta : null;
        // A new message after an engine call: what was written before it was only a step.
        if (event.type === 'stream_event' && event.event?.type === 'message_start') text = '';
        if (event.type === 'user' && Array.isArray(event.message?.content)) {
          for (const part of event.message.content) {
            if (part?.type !== 'tool_result') continue;
            const seen = typeof part.content === 'string' ? part.content
              : (part.content ?? []).map((c) => c?.text ?? '').join(' ');
            send({ seen: seen.slice(0, MAX_ANSWER) });
          }
        }
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          text = (text + delta.text).slice(0, MAX_ANSWER);
          send({ text });
        } else if (event.type === 'result') {
          const answer = typeof event.result === 'string' ? event.result.slice(0, MAX_ANSWER) : text;
          if (event.is_error || !answer) finish({ error: errorCode(String(event.result ?? errors)) });
          else finish({ done: true, text: answer });
        }
      };
      child.stdout.setEncoding?.('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.forEach(read);
      });
      child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-4000); });
      child.on('error', (error) => finish({ error: error.code === 'ENOENT' ? 'not-installed' : 'failed' }));
      child.on('close', () => {
        if (buffer) read(buffer);
        finish({ error: errorCode(errors) });
      });
      child.stdin.on('error', () => {});
      child.stdin.end(prompt, 'utf8');
    });
  }

  function json(response, code, body) {
    response.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify({ proxy: 'chess-coach', ...body }));
  }

  /** Only the app's own page: no other site, no other local port, no DNS name pointing here. */
  function fromThisApp(request, posting) {
    const { host = '', origin } = request.headers;
    const site = request.headers['sec-fetch-site'];
    if (!LOCAL_HOST.test(host)) return false;
    if (site && site !== 'same-origin' && site !== 'none') return false;
    if (origin && origin !== `http://${host}`) return false;
    return !posting || (Boolean(origin) && /^application\/json\b/i.test(request.headers['content-type'] ?? ''));
  }

  async function readPrompt(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY) return null;
      chunks.push(chunk);
    }
    try {
      const { prompt, board } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return typeof prompt === 'string' && prompt.trim() ? { prompt, board: readBoard(board) } : null;
    } catch {
      return null;
    }
  }

  async function handle(request, response, pathname) {
    const posting = pathname === CLAUDE_PATH;
    if (request.method !== (posting ? 'POST' : 'GET')) {
      response.setHeader('Allow', posting ? 'POST' : 'GET');
      json(response, 405, { error: 'method' });
      return;
    }
    if (!fromThisApp(request, posting)) {
      json(response, 403, { error: 'forbidden' });
      return;
    }
    if (!posting) {
      json(response, 200, { state: await status() });
      return;
    }
    const question = await readPrompt(request);
    if (!question) {
      json(response, 400, { error: 'bad-request' });
      return;
    }
    if (running >= MAX_RUNNING) {
      json(response, 429, { error: 'rate_limited' });
      return;
    }
    running++;
    const gone = new AbortController();
    response.on('close', () => gone.abort());
    response.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
    try {
      await ask(question.prompt, (message) => {
        if (!response.destroyed) response.write(`${JSON.stringify(message)}\n`);
      }, gone.signal, question.board);
    } finally {
      running--;
      response.end();
    }
  }

  return { handle, status, ask };
}
