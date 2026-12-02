// The coach's Stockfish tools for the local Claude, as a tiny MCP server (JSON-RPC over stdio).
// claude-bridge.js hands it to Claude Code for one question, with the board in CHESS_COACH_BOARD.
// It can only analyse chess positions: no files, no network, no commands. Never served.
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Chess } from './vendor/chess.js';
import { chatTools } from './js/coach-chat.js';
import { Coach } from './js/coach.js';
import { createNodeEngine } from './stockfish-node.js';

export const MAX_CALLS = 10; // per question: enough to check ideas, bounded in time and usage
const MAX_RESULT = 12_000; // characters

const validFen = (fen) => {
  try {
    return typeof fen === 'string' && fen.length < 120 && Boolean(new Chess(fen));
  } catch {
    return false;
  }
};

/** The board of the question, or null when the data is unusable. */
export function readBoard(input) {
  let board = input;
  try {
    if (typeof input === 'string') board = JSON.parse(input);
  } catch {
    return null;
  }
  if (!validFen(board?.fen)) return null;
  const v = board.variation;
  return {
    fen: board.fen,
    playerColor: board.playerColor === 'b' ? 'b' : 'w',
    lang: board.lang === 'fr' ? 'fr' : 'en',
    variation: v && validFen(v.startFen) && Array.isArray(v.moves)
      ? { startFen: v.startFen, moves: v.moves.filter((m) => typeof m === 'string' && m.length < 12).slice(0, 80) }
      : null,
  };
}

/** Answers MCP messages for one board. `analyse(fen, options)` is the engine. */
export function createMcp({ board, analyse }) {
  const coach = new Coach({ analyse, lang: board.lang });
  const tools = chatTools(coach, board.fen, board.playerColor, (context, task) => task(), board.variation);
  let calls = 0;
  let queue = Promise.resolve();

  async function call({ name, arguments: input } = {}) {
    const text = (value, isError = false) => ({ content: [{ type: 'text', text: value.slice(0, MAX_RESULT) }], isError });
    const tool = tools.find((t) => t.name === name);
    if (!tool) return text(`Unknown tool: ${name}`, true);
    if (++calls > MAX_CALLS) return text('No more engine calls for this question: answer with what you know.', true);
    try {
      return text(JSON.stringify(await tool.execute(input ?? {}, {})));
    } catch (error) {
      return text(`Error: ${error.message}`, true);
    }
  }

  /** The reply to one message, or null for notifications. */
  return async function handle(message) {
    const { id, method, params } = message ?? {};
    if (id === undefined || id === null) return null;
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') {
      return reply({
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'chess-coach-stockfish', version: '1.0.0' },
      });
    }
    if (method === 'ping') return reply({});
    if (method === 'tools/list') {
      return reply({
        tools: tools.map((t) => ({
          name: t.name, description: t.description, inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
        })),
      });
    }
    if (method === 'tools/call') {
      const run = queue.then(() => call(params));
      queue = run.catch(() => {});
      return reply(await run);
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  };
}

function main() {
  console.log = console.error; // standard output carries the protocol only
  const board = readBoard(process.env.CHESS_COACH_BOARD);
  if (!board) {
    console.error('CHESS_COACH_BOARD is missing or invalid');
    process.exit(1);
  }
  const engine = createNodeEngine();
  const handle = createMcp({ board, analyse: engine.analyse });
  const lines = createInterface({ input: process.stdin });
  lines.on('line', async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const answer = await handle(message);
    if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
  });
  lines.on('close', () => {
    engine.close();
    process.exit(0);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  main();
}
