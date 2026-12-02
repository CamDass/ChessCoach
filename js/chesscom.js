// Bring a game in from chess.com. Everything received is untrusted data.
//
// 1) the local server's proxy (server.js), which reads the unofficial
//    https://www.chess.com/callback/<kind>/game/<id> address: only the link is needed;
// 2) the official public API (CORS allowed), which needs one of the two players' usernames.
// Inside the claude.ai artifact neither can be reached: that ends quickly with code 'blocked'.
import { headersFromTags, isStandardStart, makeGame, parseGames } from './pgn.js';

const API = 'https://api.chess.com/pub';
// A small public document without personal data, used to tell "unreachable" from "needs a username".
const PROBE = `${API}/country/FR`;
const TIMEOUT = { proxy: 15_000, first: 8_000, month: 20_000, total: 60_000 };
const MAX_MONTHS = 12;
const MAX_MOVE_LIST = 2400; // two characters per ply

// chess.com's move alphabet: a square is its index (a1 = 0, b1 = 1 ... h8 = 63).
// Indices above 63 in the second position encode a promotion. The '+' appears twice in the original.
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
const PROMOTIONS = 'qnrb'; // three indices each, from 64: capture to the left, straight, capture to the right
const DROPS_FROM = 76; // pieces dropped from the hand (Crazyhouse, Bughouse)

const LINK = /(?<![A-Za-z0-9.@/_-])(?:https?:\/\/)?(?:www\.)?chess\.com\/(?:[a-z]{2}(?:[-_][A-Za-z]{2})?\/)?(?:analysis\/)?(?:game\/(?:(live|daily)\/)?|(live|daily)\/game\/|(live)[#?]g=)(\d{1,20})(?![A-Za-z0-9_-])/i;

function fail(code, message = code) {
  return Object.assign(new Error(message), { code });
}

function aborted() {
  const error = new Error('Import cancelled');
  error.name = 'AbortError';
  return error;
}

const canonical = (kind, id) => `https://www.chess.com/game/${kind ? `${kind}/` : ''}${id}`;

/** Find a game address inside any shared text. */
export function parseChessComLink(text) {
  if (typeof text !== 'string') return null;
  const match = LINK.exec(text.slice(0, 10_000));
  if (!match) return null;
  const kind = (match[1] ?? match[2] ?? match[3])?.toLowerCase() ?? null;
  const id = match[4];
  return { kind, id, url: canonical(kind, id) };
}

/** chess.com's compact move list ("mC0K...") to UCI moves. */
export function decodeMoveList(tcn) {
  if (typeof tcn !== 'string' || tcn.length % 2 !== 0 || tcn.length > MAX_MOVE_LIST) {
    throw fail('failed', 'Unreadable move list');
  }
  const square = (index) => `${'abcdefgh'[index % 8]}${Math.floor(index / 8) + 1}`;
  const moves = [];
  const kings = ['e1', 'e8']; // where each king is, by ply parity
  for (let i = 0; i < tcn.length; i += 2) {
    const from = ALPHABET.indexOf(tcn[i]);
    let to = ALPHABET.indexOf(tcn[i + 1]);
    if (from >= DROPS_FROM) throw fail('variant', 'This game uses piece drops');
    if (from < 0 || from > 63 || to < 0) throw fail('failed', 'Unreadable move list');
    let promotion = '';
    if (to > 63) {
      const code = to - 64;
      const rank = Math.floor(from / 8);
      const file = (from % 8) + (code % 3) - 1;
      if (code >= PROMOTIONS.length * 3 || (rank !== 1 && rank !== 6) || file < 0 || file > 7) {
        throw fail('failed', 'Unreadable move list');
      }
      promotion = PROMOTIONS[Math.floor(code / 3)];
      to = (rank === 6 ? 7 : 0) * 8 + file; // White promotes from the 7th rank, Black from the 2nd
    }
    const start = square(from);
    let end = square(to);
    const side = (i / 2) % 2;
    if (start === kings[side]) {
      // Castling is written either as the king's two-square step or as "king takes own rook" (e1h1).
      if (start === ['e1', 'e8'][side] && (end[0] === 'a' || end[0] === 'h') && end[1] === start[1]) {
        end = (end[0] === 'h' ? 'g' : 'c') + end[1];
      }
      kings[side] = end;
    }
    moves.push(start + end + promotion);
  }
  return moves;
}

/**
 * One GET with a deadline. Resolves to { status, ok, data } (data: parsed JSON, or undefined) or,
 * when the address could not be reached in time, { unreachable: true }. Rejects only on abort.
 * It settles even if fetchFn ignores the abort signal.
 */
async function get(context, url, timeout) {
  const { fetchFn, signal, deadline } = context;
  if (signal?.aborted) throw aborted();
  const left = Math.min(timeout, deadline - Date.now());
  if (left <= 0) return { unreachable: true };
  const controller = new AbortController();
  let finish;
  const stopped = new Promise((resolve) => { finish = resolve; });
  const stop = () => {
    controller.abort();
    finish({ unreachable: true });
  };
  const timer = setTimeout(stop, left);
  signal?.addEventListener('abort', stop);
  const request = (async () => {
    const response = await fetchFn(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      credentials: url.startsWith('https:') ? 'omit' : 'same-origin',
    });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    return { status: response.status, ok: response.ok, data };
  })().catch(() => ({ unreachable: true }));
  try {
    const result = await Promise.race([request, stopped]);
    if (signal?.aborted) throw aborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

const isStandardSetup = (fen) => !fen || isStandardStart(fen);

/** The answer of /callback/<kind>/game/<id> to an ImportedGame. */
function fromCallback(data, kind, id) {
  const game = data?.game;
  if (!game || typeof game.moveList !== 'string') throw fail('failed', 'Unexpected answer from chess.com');
  const pgn = game.pgnHeaders && typeof game.pgnHeaders === 'object' ? game.pgnHeaders : {};
  const tags = new Map(Object.entries(pgn).map(([name, value]) => [name.toLowerCase(), value]));
  const variant = String(tags.get('variant') ?? '');
  const type = `${game.type ?? ''} ${game.typeName ?? ''}`;
  if ((variant && !/^(?:standard|chess)$/i.test(variant))
    || /960|crazy ?house|bug ?house|three.?check|3.?check|king.?of|atomic|horde|anti|give.?away|odds/i.test(type)
    || !isStandardSetup(tags.get('fen')) || !isStandardSetup(game.initialSetup)) {
    throw fail('variant', 'Only standard chess from the normal start position is supported');
  }
  if (game.isFinished === false) throw fail('in-progress', 'This game is not finished yet');
  const moves = decodeMoveList(game.moveList);
  if (moves.length === 0) throw fail('failed', 'This game has no moves');

  // Names and ratings also come with the players, by colour.
  for (const player of [data.players?.top, data.players?.bottom]) {
    const colour = String(player?.color ?? '').toLowerCase();
    if (colour !== 'white' && colour !== 'black') continue;
    if (!tags.get(colour)) tags.set(colour, player.username);
    if (!tags.get(`${colour}elo`)) tags.set(`${colour}elo`, player.rating);
  }
  const headers = headersFromTags((name) => tags.get(name) ?? null);
  headers.link = canonical(kind, id);

  // Remaining time after each ply, in tenths of a second (a final extra value may follow).
  const stamps = typeof game.moveTimestamps === 'string' && game.moveTimestamps
    ? game.moveTimestamps.split(',') : [];
  const extra = stamps.length - moves.length;
  const clocks = kind === 'live' && (extra === 0 || extra === 1)
    ? stamps.slice(0, moves.length).map((stamp) => (/^\d+$/.test(stamp.trim()) ? Number(stamp) / 10 : null))
    : [];
  try {
    return makeGame({ headers, moves, clocks });
  } catch {
    throw fail('failed', 'The moves of this game could not be replayed');
  }
}

const matches = (game, link) => {
  const found = parseChessComLink(game?.url);
  return found?.id === link.id && (!link.kind || !found.kind || found.kind === link.kind);
};

/** One entry of a monthly archive of the official API to an ImportedGame. */
function fromArchive(entry, link) {
  if ((entry.rules && entry.rules !== 'chess') || !isStandardSetup(entry.initial_setup)) {
    throw fail('variant', 'Only standard chess from the normal start position is supported');
  }
  const found = parseChessComLink(entry.url);
  const url = canonical(found?.kind ?? link.kind, link.id);
  const { games, errors } = parseGames(typeof entry.pgn === 'string' ? entry.pgn : '');
  try {
    if (games[0]) {
      const { headers, moves, clocks } = games[0];
      return makeGame({ headers: { ...headers, link: url }, moves, clocks });
    }
    if (errors[0]?.code === 'variant' || errors[0]?.code === 'custom-start') {
      throw fail('variant', 'Only standard chess from the normal start position is supported');
    }
    const moves = decodeMoveList(entry.tcn);
    if (moves.length === 0) throw fail('failed', 'This game has no moves');
    const tags = new Map([
      ['white', entry.white?.username], ['black', entry.black?.username],
      ['whiteelo', entry.white?.rating], ['blackelo', entry.black?.rating],
      ['timecontrol', entry.time_control],
    ]);
    return makeGame({ headers: { ...headersFromTags((name) => tags.get(name) ?? null), link: url }, moves });
  } catch (error) {
    if (error.code === 'variant') throw error;
    throw fail('failed', 'This game could not be read');
  }
}

/** Throw the error that matches an unusable answer of the official API. */
function refuse(answer) {
  if (answer.unreachable || answer.status === 403) throw fail('blocked', 'chess.com cannot be reached from here');
  if (answer.status === 404) throw fail('not-found', 'chess.com does not know this player');
  throw fail('failed', `chess.com answered with HTTP ${answer.status}`);
}

/** The last two months before `now`, for when the list of archives is unavailable. */
function recentMonths(now) {
  const date = new Date(typeof now === 'function' ? now() : now);
  return [0, 1].map((back) => {
    const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1));
    return `${month.getUTCFullYear()}/${String(month.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

async function fromApi(context, link, username, now) {
  const player = `${API}/player/${username}`;
  const list = await get(context, `${player}/games/archives`, TIMEOUT.first);
  let months;
  if (list.ok && Array.isArray(list.data?.archives)) {
    // Only the year and month are taken from the answer; addresses are rebuilt here.
    const found = list.data.archives
      .map((address) => /\/games\/(\d{4}\/(?:0[1-9]|1[0-2]))$/.exec(String(address))?.[1])
      .filter(Boolean);
    months = [...new Set(found)].sort().reverse().slice(0, MAX_MONTHS);
  } else if (list.status >= 500 || list.status === 429) {
    months = recentMonths(now);
  } else if (list.ok) {
    throw fail('failed', 'Unexpected answer from chess.com');
  } else {
    refuse(list);
  }

  for (const month of months) {
    const answer = await get(context, `${player}/games/${month}`, TIMEOUT.month);
    if (answer.status === 404) continue;
    if (!answer.ok || !Array.isArray(answer.data?.games)) {
      throw fail('failed', 'The list of games could not be downloaded');
    }
    const entry = answer.data.games.findLast((game) => matches(game, link));
    if (entry) return fromArchive(entry, link);
  }

  // Archives only hold finished games; daily games still being played are listed separately.
  if (link.kind !== 'live') {
    const current = await get(context, `${player}/games`, TIMEOUT.first);
    if (current.data?.games?.some?.((game) => matches(game, link))) {
      throw fail('in-progress', 'This game is not finished yet');
    }
  }
  throw fail('not-found', 'This game is not among the recent games of this player');
}

/**
 * @param {{ kind: 'live'|'daily'|null, id: string }} link  from parseChessComLink
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchFn]
 * @param {string} [options.username]   one of the two players, for the official API
 * @param {string|null} [options.proxyBase]  prefix of 'api/chesscom' ('' = next to the page, null = no proxy)
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.now]        current time in ms
 * @returns {Promise<object>} ImportedGame
 */
export async function fetchChessComGame(link, {
  fetchFn = (url, init) => globalThis.fetch(url, init), username, proxyBase = '', signal, now = Date.now(),
} = {}) {
  if (!link || !/^\d{1,20}$/.test(link.id) || ![null, undefined, 'live', 'daily'].includes(link.kind)) {
    throw fail('unsupported-link', 'This is not a link to a chess.com game');
  }
  const context = { fetchFn, signal, deadline: Date.now() + TIMEOUT.total };
  if (signal?.aborted) throw aborted();

  let proxyError = null;
  if (typeof proxyBase === 'string') {
    // Links without a kind: today's live ids have 10 digits or more, daily ids are shorter.
    const kinds = link.kind ? [link.kind] : (link.id.length >= 10 ? ['live', 'daily'] : ['daily', 'live']);
    for (const kind of kinds) {
      const answer = await get(context, `${proxyBase}api/chesscom?kind=${kind}&id=${link.id}`, TIMEOUT.proxy);
      if (answer.ok && answer.data?.game) {
        try {
          return fromCallback(answer.data, kind, link.id);
        } catch (error) {
          if (error.code !== 'failed') throw error;
          proxyError = 'failed'; // the unofficial format may have changed: try the official API
          break;
        }
      }
      if (answer.data?.proxy !== 'chess-coach') break; // there is no proxy here
      proxyError = ['not-found', 'blocked'].includes(answer.data.error) ? answer.data.error : 'failed';
      if (proxyError !== 'not-found') break;
    }
  }

  const user = typeof username === 'string' ? username.trim().replace(/^@/, '').toLowerCase() : '';
  if (/^[a-z0-9_-]{1,50}$/.test(user)) return fromApi(context, link, user, now);

  if (proxyError === 'not-found') throw fail('not-found', 'chess.com has no game at this address');
  const probe = await get(context, PROBE, TIMEOUT.first);
  if (probe.unreachable || probe.status === 403) {
    throw fail(proxyError ?? 'blocked', 'chess.com cannot be reached from here');
  }
  throw fail('need-username', 'Enter the username of one of the players');
}

const DRAWN = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

/** One archive entry as a line of the "my games" list. */
function summary(entry, user) {
  const white = String(entry.white?.username ?? '');
  const black = String(entry.black?.username ?? '');
  const color = black.toLowerCase() === user ? 'b' : 'w';
  const mine = String((color === 'w' ? entry.white : entry.black)?.result ?? '');
  const rating = (side) => (Number.isFinite(side?.rating) ? side.rating : null);
  return {
    url: String(entry.url),
    white,
    black,
    whiteElo: rating(entry.white),
    blackElo: rating(entry.black),
    endTime: Number.isFinite(entry.end_time) ? entry.end_time * 1000 : null,
    timeClass: ['bullet', 'blitz', 'rapid', 'daily'].includes(entry.time_class) ? entry.time_class : null,
    color,
    outcome: mine === 'win' ? 'win' : DRAWN.has(mine) ? 'draw' : 'loss',
    entry,
  };
}

/**
 * A player's latest standard games, newest first, from the official API.
 * @param {string} username
 * @param {object} [options]
 * @param {number} [options.count]
 * @param {object} [options.cursor]  `cursor` of the previous answer, to get the following games
 * @returns {Promise<{ games: object[], cursor: object|null }>}  cursor null: there are no more
 * Rejects with code 'no-player' | 'blocked' | 'failed', or AbortError.
 */
export async function listRecentGames(username, {
  count = 3, cursor = null, fetchFn = (url, init) => globalThis.fetch(url, init), signal,
} = {}) {
  const user = typeof username === 'string' ? username.trim().replace(/^@/, '').toLowerCase() : '';
  if (!/^[a-z0-9_-]{1,50}$/.test(user)) throw fail('no-player', 'This is not a chess.com username');
  const context = { fetchFn, signal, deadline: Date.now() + TIMEOUT.total };
  if (signal?.aborted) throw aborted();
  const player = `${API}/player/${user}`;
  const unusable = (answer) => {
    if (answer.status === 404) throw fail('no-player', 'chess.com does not know this player');
    if (answer.unreachable || answer.status === 403) throw fail('blocked', 'chess.com cannot be reached from here');
    throw fail('failed', 'The list of games could not be downloaded');
  };

  let months = cursor ? [...cursor.months] : null;
  const waiting = cursor ? [...cursor.waiting] : [];
  if (!months) {
    const list = await get(context, `${player}/games/archives`, TIMEOUT.first);
    if (!list.ok || !Array.isArray(list.data?.archives)) unusable(list);
    const found = list.data.archives
      .map((address) => /\/games\/(\d{4}\/(?:0[1-9]|1[0-2]))$/.exec(String(address))?.[1])
      .filter(Boolean);
    months = [...new Set(found)].sort().reverse(); // newest first
  }

  while (waiting.length < count && months.length) {
    const answer = await get(context, `${player}/games/${months[0]}`, TIMEOUT.month);
    if (answer.status !== 404) {
      if (!answer.ok || !Array.isArray(answer.data?.games)) unusable(answer);
      const games = answer.data.games
        .filter((g) => g && (!g.rules || g.rules === 'chess') && isStandardSetup(g.initial_setup) && parseChessComLink(g.url))
        .map((g) => summary(g, user))
        .sort((a, b) => (b.endTime ?? 0) - (a.endTime ?? 0));
      waiting.push(...games);
    }
    months.shift();
  }

  const games = waiting.splice(0, count);
  return { games, cursor: waiting.length || months.length ? { months, waiting } : null };
}

/** The full game behind a line of listRecentGames(). */
export function gameFromEntry(entry) {
  const link = parseChessComLink(entry?.url);
  if (!link) throw fail('failed', 'This game could not be read');
  return fromArchive(entry, link);
}
