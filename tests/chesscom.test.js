// No network: every answer is faked. Games, names and ids are invented.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { decodeMoveList, fetchChessComGame, parseChessComLink } from '../js/chesscom.js';
import { parseGames, toPgn } from '../js/pgn.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
const index = (square) => 'abcdefgh'.indexOf(square[0]) + (Number(square[1]) - 1) * 8;

/** The inverse of the decoder, for quiet UCI lists. */
function encode(moves) {
  return moves.map((move) => {
    const from = index(move);
    let to = index(move.slice(2));
    if (move[4]) to = 64 + 'qnrb'.indexOf(move[4]) * 3 + ((to % 8) - (from % 8) + 1);
    return ALPHABET[from] + ALPHABET[to];
  }).join('');
}

const MOVES = ['e2e4', 'd7d5', 'e4d5', 'c7c6', 'd5c6', 'g8f6', 'c6b7', 'e7e6', 'b7a8q', 'f8d6', 'g1f3', 'e8g8'];
const ID = '123456789012';
const URL_OF = `https://www.chess.com/game/live/${ID}`;
const LINK = parseChessComLink(URL_OF);

const callback = (changes = {}, headers = {}) => ({
  game: {
    moveList: encode(MOVES), isFinished: true, type: 'chess', typeName: 'Standard Chess', initialSetup: '',
    moveTimestamps: [...MOVES.map((_, i) => 1800 - i * 10), 0].join(','), plyCount: MOVES.length,
    pgnHeaders: {
      Event: 'Live Chess', Site: 'Chess.com', Date: '2026.02.01', White: 'invented_white', Black: 'invented_black',
      Result: '1-0', ECO: 'B01', WhiteElo: 1500, BlackElo: 1480, TimeControl: '180', Termination: 'invented_white won on time',
      SetUp: '1', FEN: new Chess().fen(), ...headers,
    },
    ...changes,
  },
  players: { top: { username: 'invented_black', color: 'black', rating: 1480 }, bottom: { username: 'invented_white', color: 'white', rating: 1500 } },
});

const official = () => {
  const chess = new Chess();
  for (const m of MOVES) chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  const clocks = MOVES.map((_, i) => 180 - i);
  return toPgn({
    headers: { event: 'Live Chess', site: 'Chess.com', date: '2026-02-01', white: 'invented_white', black: 'invented_black', result: '1-0', link: URL_OF },
    moves: MOVES,
    clocks,
  });
};
const entry = (changes = {}) => ({ url: URL_OF, rules: 'chess', pgn: official(), tcn: encode(MOVES), initial_setup: new Chess().fen(), ...changes });

/** A fake fetch driven by [substring, answer] routes; unmatched addresses are a static 404 page. */
function fake(routes) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push(url);
    const route = routes.find(([part]) => url.includes(part));
    if (!route) return new Response('Not found', { status: 404 });
    const answer = typeof route[1] === 'function' ? route[1](url, init) : route[1];
    if (answer instanceof Error) throw answer;
    const [status, body] = Array.isArray(answer) ? answer : [200, answer];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { fetchFn, calls };
}
const offline = new TypeError('Failed to fetch');
const proxyError = (status, error) => [status, { proxy: 'chess-coach', error }];
const PROBE = ['/country/FR', { code: 'FR' }];
const ARCHIVES = ['/games/archives', {
  archives: ['2025/01', '2026/02', '2026/01', '2026/02'].map((m) => `https://evil.example/pub/player/x/games/${m}`),
}];
const rejects = (promise, code) => assert.rejects(promise, (error) => error.code === code || assert.fail(`${error.code}: ${error.message}`));

describe('parseChessComLink', () => {
  test('finds game links inside shared text', () => {
    const cases = {
      'https://www.chess.com/game/live/123': 'live',
      'Check out this #chess game: x vs y - https://www.chess.com/game/live/123?ref=share': 'live',
      'http://chess.com/game/daily/123': 'daily',
      'www.chess.com/live/game/123': 'live',
      '(chess.com/daily/game/123)': 'daily',
      'https://www.chess.com/analysis/game/live/123/analysis?tab=review': 'live',
      'https://www.chess.com/fr/game/daily/123.': 'daily',
      'https://www.chess.com/live#g=123': 'live',
      'https://WWW.Chess.com/game/123': null,
      'https://www.chess.com/analysis/game/123': null,
    };
    for (const [text, kind] of Object.entries(cases)) {
      const link = parseChessComLink(text);
      assert.deepEqual(link, { kind, id: '123', url: `https://www.chess.com/game/${kind ? `${kind}/` : ''}123` }, text);
    }
  });

  test('ignores everything else', () => {
    for (const text of [
      '', null, 42, '1. e4 e5', 'https://notchess.com/game/live/1', 'https://chess.com.evil.example/game/live/1',
      'https://evil.example/chess.com/game/live/1', 'https://evil.example@chess.com/game/live/1', 'https://www.chess.com/game/computer/1',
      'https://www.chess.com/games/view/1', 'https://www.chess.com/game/live/abc', 'https://www.chess.com/game/live/12ab',
      'https://www.chess.com/member/someone', `https://www.chess.com/game/live/${'9'.repeat(30)}`, 'https://lichess.org/abcdefgh',
    ]) assert.equal(parseChessComLink(text), null, String(text));
  });
});

describe('decodeMoveList', () => {
  test('squares, castling and promotions', () => {
    assert.deepEqual(decodeMoveList('mC0K'), ['e2e4', 'e7e5']);
    assert.deepEqual(decodeMoveList(''), []);
    // White from a7 (W) and h7 (3); black from b2 (j) and g2 (o).
    assert.deepEqual(decodeMoveList('W~'), ['a7a8q']);
    assert.deepEqual(decodeMoveList('3('), ['h7g8n']);
    assert.deepEqual(decodeMoveList('W_'), ['a7a8r']);
    assert.deepEqual(decodeMoveList('3@'), ['h7g8b']);
    assert.deepEqual(decodeMoveList('j{'), ['b2a1q']);
    assert.deepEqual(decodeMoveList('o)'), ['g2h1n']);
    assert.deepEqual(decodeMoveList('j['), ['b2a1r']);
    assert.deepEqual(decodeMoveList('o$'), ['g2h1b']);
    assert.deepEqual(decodeMoveList(encode(MOVES)), MOVES);
  });

  test('"king takes rook" castling becomes the usual two-square step', () => {
    // e1h1 / e8a8 after the kings stayed home, as seen in chess.com daily games.
    assert.deepEqual(decodeMoveList(encode(['e1h1', 'e8a8'])), ['e1g1', 'e8c8']);
    assert.deepEqual(decodeMoveList(encode(['e1a1', 'e8h8'])), ['e1c1', 'e8g8']);
    // A rook or queen that leaves e1 for h1 after the king has left is not castling.
    assert.deepEqual(decodeMoveList(encode(['e1g1', 'a7a6', 'f1e1', 'a6a5', 'e1h1'])).at(-1), 'e1h1');
    assert.deepEqual(decodeMoveList(encode(['a2a3', 'e8e7', 'a3a4', 'a8e8', 'a4a5', 'e8h8'])).at(-1), 'e8h8');
  });

  test('refuses malformed lists and drops', () => {
    for (const bad of ['m', 'm ', 'é1', '{a', 'a{', 'mC'.repeat(2000), 7, null, 'W+', 'a,']) {
      assert.throws(() => decodeMoveList(bad), { code: 'failed' }, String(bad).slice(0, 10));
    }
    assert.throws(() => decodeMoveList('-C'), { code: 'variant' });
    assert.throws(() => decodeMoveList('=C'), { code: 'variant' });
  });
});

describe('through the proxy', () => {
  test('returns the same game as the official PGN would', async () => {
    const { fetchFn, calls } = fake([['api/chesscom', callback()]]);
    const game = await fetchChessComGame(LINK, { fetchFn });
    assert.deepEqual(calls, [`api/chesscom?kind=live&id=${ID}`]);
    assert.deepEqual(game.moves, MOVES);
    assert.equal(game.san[8], 'bxa8=Q');
    assert.deepEqual(game.clocks.slice(0, 3), [180, 179, 178]);
    assert.equal(game.clocks.length, MOVES.length);
    assert.equal(game.headers.link, URL_OF);
    assert.deepEqual([game.headers.white, game.headers.whiteElo, game.headers.result, game.headers.date],
      ['invented_white', 1500, '1-0', '2026-02-01']);
    assert.equal(game.id, parseGames(official()).games[0].id, 'importing the PGN gives the same id');
  });

  test('fills names from the players, tolerates missing clocks, honours proxyBase', async () => {
    const data = callback({ moveTimestamps: '1,2' }, { White: '', WhiteElo: undefined });
    const { fetchFn, calls } = fake([['api/chesscom', data]]);
    const game = await fetchChessComGame(LINK, { fetchFn, proxyBase: 'http://127.0.0.1:1/' });
    assert.equal(game.headers.white, 'invented_white');
    assert.equal(game.headers.whiteElo, 1500);
    assert.ok(game.clocks.every((c) => c === null));
    assert.ok(calls[0].startsWith('http://127.0.0.1:1/api/chesscom?'));
  });

  test('a link without a kind tries the likely one first, then the other', async () => {
    for (const [id, first, second] of [[ID, 'live', 'daily'], ['5555', 'daily', 'live']]) {
      const { fetchFn, calls } = fake([[`kind=${first}`, proxyError(404, 'not-found')], [`kind=${second}`, callback()]]);
      const game = await fetchChessComGame(parseChessComLink(`chess.com/game/${id}`), { fetchFn });
      assert.equal(game.headers.link, `https://www.chess.com/game/${second}/${id}`);
      assert.equal(calls.length, 2);
    }
  });

  test('unsupported or unfinished games are reported as such', async () => {
    const run = (data) => fetchChessComGame(LINK, { fetchFn: fake([['api/chesscom', data]]).fetchFn });
    await rejects(run(callback({ isFinished: false })), 'in-progress');
    await rejects(run(callback({ typeName: 'Chess960' })), 'variant');
    await rejects(run(callback({}, { Variant: 'Crazyhouse' })), 'variant');
    await rejects(run(callback({}, { FEN: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' })), 'variant');
    await rejects(run(callback({ initialSetup: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' })), 'variant');
  });

  test('proxy errors', async () => {
    const run = (routes) => fetchChessComGame(LINK, { fetchFn: fake(routes).fetchFn });
    await rejects(run([['api/chesscom', proxyError(404, 'not-found')]]), 'not-found');
    await rejects(run([['api/chesscom', proxyError(502, 'blocked')], ['api.chess.com', offline]]), 'blocked');
    await rejects(run([['api/chesscom', proxyError(502, 'failed')], ['api.chess.com', offline]]), 'failed');
    // The official API is reachable: a username would solve it.
    await rejects(run([['api/chesscom', proxyError(502, 'blocked')], PROBE]), 'need-username');
    await rejects(run([['api/chesscom', callback({ moveList: '!!!' })], PROBE]), 'need-username');
  });

  test('an unusable proxy answer falls back to the official API', async () => {
    const month = ['/games/2026/02', { games: [entry()] }];
    for (const answer of [proxyError(404, 'not-found'), proxyError(502, 'failed'), callback({ moveList: 'a' }), [200, '<html>'], offline]) {
      const { fetchFn } = fake([['api/chesscom', answer], ARCHIVES, month]);
      assert.deepEqual((await fetchChessComGame(LINK, { fetchFn, username: 'invented_white' })).moves, MOVES);
    }
  });
});

describe('through the official API', () => {
  const options = (fetchFn, more = {}) => ({ fetchFn, proxyBase: null, username: ' Invented_White ', ...more });

  test('searches the newest months first and rebuilds every address', async () => {
    const other = entry({ url: 'https://www.chess.com/game/live/1' });
    const { fetchFn, calls } = fake([ARCHIVES, ['/games/2026/02', { games: [other] }], ['/games/2026/01', { games: [other, entry()] }]]);
    const game = await fetchChessComGame(LINK, options(fetchFn));
    assert.deepEqual(game.moves, MOVES);
    assert.equal(game.clocks[0], 180);
    assert.equal(game.id, parseGames(official()).games[0].id);
    assert.deepEqual(calls, ['archives', '2026/02', '2026/01']
      .map((tail) => `https://api.chess.com/pub/player/invented_white/games/${tail}`));
  });

  test('falls back to the compact move list when the PGN is missing', async () => {
    const { fetchFn } = fake([ARCHIVES, ['/games/2026/02', { games: [entry({ pgn: undefined, white: { username: 'w', rating: 900 } })] }]]);
    const game = await fetchChessComGame(LINK, options(fetchFn));
    assert.deepEqual([game.moves, game.headers.white, game.headers.link], [MOVES, 'w', URL_OF]);
  });

  test('variants are refused', async () => {
    for (const changes of [{ rules: 'chess960' }, { initial_setup: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' }]) {
      const { fetchFn } = fake([ARCHIVES, ['/games/2026/02', { games: [entry(changes)] }]]);
      await rejects(fetchChessComGame(LINK, options(fetchFn)), 'variant');
    }
  });

  test('looks at no more than 12 months', async () => {
    const archives = Array.from({ length: 30 }, (_, i) => `x/games/${2000 + i}/01`);
    const { fetchFn, calls } = fake([['/games/archives', { archives }], ['/games/20', { games: [] }]]);
    await rejects(fetchChessComGame(LINK, options(fetchFn)), 'not-found');
    assert.equal(calls.length, 13);
    assert.ok(calls[1].endsWith('/2029/01'));
  });

  test('a daily game still being played is in progress', async () => {
    const link = parseChessComLink('chess.com/game/daily/777');
    const { fetchFn } = fake([ARCHIVES, ['/games/2026/', { games: [] }], ['/games/2025/', { games: [] }],
      ['invented_white/games', { games: [{ url: 'https://www.chess.com/game/daily/777' }] }]]);
    await rejects(fetchChessComGame(link, options(fetchFn)), 'in-progress');
  });

  test('uses the current months when the list of archives is unavailable', async () => {
    const { fetchFn, calls } = fake([['/games/archives', [503, {}]], ['/games/2025/12', { games: [entry()] }], ['/games/2026/01', [404, {}]]]);
    await fetchChessComGame(LINK, options(fetchFn, { now: Date.UTC(2026, 0, 15) }));
    assert.deepEqual(calls.slice(1).map((url) => url.slice(-7)), ['2026/01', '2025/12']);
  });

  test('errors', async () => {
    const run = (routes, more) => fetchChessComGame(LINK, options(fake(routes).fetchFn, more));
    await rejects(run([]), 'not-found'); // unknown player
    await rejects(run([['api.chess.com', offline]]), 'blocked');
    await rejects(run([['api.chess.com', [403, 'denied']]]), 'blocked');
    await rejects(run([['/games/archives', { nope: 1 }]]), 'failed');
    await rejects(run([ARCHIVES, ['/games/2026/02', offline]]), 'failed');
    await rejects(run([ARCHIVES, ['/games/20', { games: [] }]]), 'not-found');
    await rejects(run([PROBE], { username: '../../etc' }), 'need-username');
  });

  test('without proxy or username: need-username, or blocked inside the artifact', async () => {
    await rejects(fetchChessComGame(LINK, { fetchFn: fake([PROBE]).fetchFn }), 'need-username');
    await rejects(fetchChessComGame(LINK, { fetchFn: fake([['', offline]]).fetchFn }), 'blocked');
    await rejects(fetchChessComGame(LINK, { fetchFn: fake([['', offline]]).fetchFn, username: 'someone' }), 'blocked');
    // The browser throws on a relative address in some sandboxes: still a clean answer.
    await rejects(fetchChessComGame(LINK, { fetchFn: () => { throw new TypeError('bad url'); } }), 'blocked');
  });

  test('bad links', async () => {
    for (const link of [null, undefined, {}, { id: '1/../2', kind: 'live' }, { id: '5', kind: 'computer' }]) {
      await rejects(fetchChessComGame(link, { fetchFn: () => assert.fail('no request') }), 'unsupported-link');
    }
  });
});

describe('abort and timeouts', () => {
  const hang = () => new Promise(() => {}); // ignores the abort signal altogether

  test('abort rejects at once with AbortError', async () => {
    const controller = new AbortController();
    const pending = fetchChessComGame(LINK, { fetchFn: hang, signal: controller.signal, username: 'x' });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(fetchChessComGame(LINK, { fetchFn: () => assert.fail('no request'), signal: controller.signal }), { name: 'AbortError' });
  });

  test('a request that never answers ends as blocked', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    for (const more of [{}, { username: 'someone' }, { proxyBase: null }]) {
      let outcome = null;
      fetchChessComGame(LINK, { fetchFn: hang, ...more }).catch((error) => { outcome = error.code; });
      let elapsed = 0;
      while (outcome === null && elapsed < 120_000) {
        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.tick(1000);
        elapsed += 1000;
      }
      assert.equal(outcome, 'blocked', JSON.stringify(more));
      assert.ok(elapsed <= 30_000, `${elapsed} ms`);
    }
  });
});

test('lists a player\'s latest standard games, newest first, page by page', async () => {
  const { listRecentGames, gameFromEntry } = await import('../js/chesscom.js');
  const entry = (n, extra = {}) => ({
    url: `https://www.chess.com/game/live/${n}`, end_time: n, rules: 'chess', time_class: 'blitz',
    pgn: '[White "Tester"]\n[Black "Other"]\n\n1. e4 e5 1-0', white: { username: 'Tester', rating: 900, result: 'win' },
    black: { username: 'Other', rating: 950, result: 'resigned' }, ...extra,
  });
  const months = {
    '2026/10': [entry(1), entry(2)],
    '2026/11': [entry(3), entry(4, { rules: 'chess960' }), entry(5, {
      white: { username: 'Other', result: 'agreed' }, black: { username: 'Tester', result: 'agreed' },
    }), entry(6)],
  };
  const asked = [];
  const fetchFn = async (url) => {
    asked.push(url);
    const month = /games\/(\d{4}\/\d\d)$/.exec(url)?.[1];
    const body = month ? { games: months[month] } : {
      archives: Object.keys(months).map((m) => `https://api.chess.com/pub/player/tester/games/${m}`),
    };
    return { status: 200, ok: true, text: async () => JSON.stringify(body) };
  };
  const first = await listRecentGames('@Tester', { count: 3, fetchFn });
  assert.deepEqual(first.games.map((g) => g.endTime), [6000, 5000, 3000]);
  assert.deepEqual([first.games[1].color, first.games[1].outcome], ['b', 'draw']);
  assert.equal(asked.length, 2); // the older month is not needed yet
  const rest = await listRecentGames('tester', { count: 5, cursor: first.cursor, fetchFn });
  assert.deepEqual(rest.games.map((g) => g.endTime), [2000, 1000]);
  assert.equal(rest.cursor, null);
  assert.deepEqual(gameFromEntry(first.games[0].entry).moves, ['e2e4', 'e7e5']);

  const answer = (status) => async () => ({ status, ok: false, text: async () => '{}' });
  await assert.rejects(listRecentGames('nobody', { fetchFn: answer(404) }), { code: 'no-player' });
  await assert.rejects(listRecentGames('tester', { fetchFn: async () => { throw new Error('csp'); } }), { code: 'blocked' });
});
