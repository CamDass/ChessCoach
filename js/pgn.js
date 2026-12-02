// Game import and export: forgiving about layout, strict about moves.
// Everything given to parseGames is untrusted text: it is only tokenised and replayed on a board.
import { Chess } from '../vendor/chess.js';

export const LIMITS = Object.freeze({
  chars: 4_000_000, // whole input
  games: 200, // games per input
  plies: 1200, // plies per game
  totalPlies: 40_000, // plies per input (replaying costs about 0.2 ms each)
  header: 300, // characters per header value
});

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq';
const RESULTS = new Map([
  ['1-0', '1-0'], ['0-1', '0-1'], ['1/2-1/2', '1/2-1/2'], ['1/2', '1/2-1/2'], ['½-½', '1/2-1/2'],
  ['0.5-0.5', '1/2-1/2'], ['*', '*'],
]);
const FIGURINES = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♙': '', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N', '♟': '' };
// French letters: Roi, Dame, Tour, Fou, Cavalier.
const FROM_FRENCH = { R: 'K', D: 'Q', T: 'R', F: 'B', C: 'N' };

const MOVE_LIKE = /^(?:[KQRBNDTFCP]?[a-h]?[1-8]?[x:-]?[a-h][1-8](?:[=/]?\(?[QRBNDTFCqrbn]\)?)?|[0Oo]-[0Oo](?:-[0Oo])?)$/;
const SAN = /^([KQRBNP])?([a-h])?([1-8])?([x:-])?([a-h][1-8])(?:[=/]?\(?([QRBNqrbn])\)?)?$/;
// The bounded repetitions keep hostile input (thousands of unfinished tags) fast.
const TAG = /\[[ \t]*([A-Za-z0-9_]{1,40})[ \t]+"((?:\\.|[^"\\\n]){0,8000})"[ \t]*\]/y;
// Same, for values with quotes that were not escaped.
const LOOSE_TAG = /\[[ \t]*([A-Za-z0-9_]{1,40})[ \t]+"([^\n]{0,400}?)"[ \t]*\](?=[ \t]{0,20}(?:\n|\[|$))/y;
const STRAY_ANNOTATION = /\[%[^\]\n]{0,100}\]/y;
const WORD = /[^\s{}();[\]<>]+/y;
const MOVE_AHEAD = /(?<![^\s.])(?:[KQRBNDTFC]?[a-h]?x?[a-h][1-8]|O-O)/;

const clean = (word) => word
  .replace(/^\.+/, '')
  .replace(/\(?e\.p\.\)?/i, '')
  .replace(/[!?+#†‡=∓±⩲⩱∞□]+$/, '');

function normalise(text) {
  return text
    .replace(/[\uFEFF\u200B-\u200D\u2060]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[“”„]/g, '"')
    .replace(/…/g, '...')
    .replace(/[♔-♟]/g, (piece) => FIGURINES[piece]);
}

function clockSeconds(comment) {
  const match = /\[%clk\s+(?:(\d{1,4}):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)\s*\]/.exec(comment);
  if (!match) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

const emptyGame = () => ({ tags: new Map(), tokens: [], result: null, hasMoves: false });

/** Cut the text into games: tags, main-line words (with their clock) and result. */
function tokenize(text) {
  const games = [];
  let game = emptyGame();
  let depth = 0; // inside a variation
  let truncated = false;
  const lastBrace = text.lastIndexOf('}');
  let openComment = false; // a "{" that is never closed has been met

  const close = () => {
    // Words without tags and without anything resembling a move are surrounding prose.
    if (game.tags.size > 0 || game.hasMoves) {
      if (games.length < LIMITS.games) games.push(game);
      else truncated = true;
    }
    game = emptyGame();
    depth = 0;
  };

  let i = 0;
  while (i < text.length && !truncated) {
    const char = text[i];
    if (/\s/.test(char) || char === ']' || char === '<' || char === '>') {
      i += 1;
    } else if (char === '{') {
      if (i >= lastBrace) {
        // Never closed. A text cut off inside its last comment loses nothing; if moves follow,
        // the words are read so that nothing disappears silently.
        const cutOff = !openComment && !MOVE_AHEAD.test(text.slice(i + 1));
        openComment = true;
        i = cutOff ? text.length : i + 1;
        continue;
      }
      const end = text.indexOf('}', i + 1);
      const last = game.tokens.at(-1);
      if (depth === 0 && last) {
        const clock = clockSeconds(text.slice(i + 1, end));
        if (clock !== null) last.clock = clock;
      }
      i = end + 1;
    } else if (char === ';' || (char === '%' && (i === 0 || text[i - 1] === '\n'))) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end + 1;
    } else if (char === '(') {
      depth += 1;
      i += 1;
    } else if (char === ')') {
      depth = Math.max(0, depth - 1);
      i += 1;
    } else if (char === '[') {
      let match = null;
      for (const pattern of [TAG, LOOSE_TAG]) {
        pattern.lastIndex = i;
        match = pattern.exec(text);
        if (match) break;
      }
      if (!match) {
        // A stray annotation such as [%clk 0:01:00] outside a comment.
        STRAY_ANNOTATION.lastIndex = i;
        i += STRAY_ANNOTATION.exec(text)?.[0].length ?? 1;
        continue;
      }
      const name = match[1].toLowerCase();
      if (game.hasMoves || game.result !== null || game.tags.has(name)) close();
      else if (game.tags.size === 0) game.tokens = []; // prose before the first tag
      game.tags.set(name, match[2].replace(/\\(["\\])/g, '$1'));
      depth = 0;
      i += match[0].length;
    } else {
      WORD.lastIndex = i;
      let word = WORD.exec(text)?.[0] ?? char;
      i += word.length;
      // "e8(Q)" is a promotion, not a variation.
      const promotion = /^\(([QRBNDTFC])\)/.exec(text.slice(i, i + 3));
      if (promotion && /[a-h][18]$/.test(word)) {
        word += `=${promotion[1]}`;
        i += 3;
      }
      if (depth > 0) continue;
      if (word.includes('://') || word.startsWith('www.')) continue; // links
      if (/^\d+(?:\.\d+)?s$/.test(word) || /^\d{1,3}(?::\d{2}){1,2}(?:\.\d+)?$/.test(word)) continue; // times
      if (RESULTS.has(word)) {
        game.result = RESULTS.get(word);
        close();
        continue;
      }
      word = word.replace(/^\d+\.+/, ''); // move number glued to the move
      if (/^[\d.]*$/.test(word) || /^\$\d+$/.test(word) || word === 'e.p.') continue;
      if (word !== '--' && /^[!?=+\-#~∓±⩲⩱∞□⊕↑→⇆/]+$/.test(word)) continue; // lone annotations
      const move = MOVE_LIKE.test(clean(word));
      game.hasMoves ||= move;
      if (game.tokens.length <= LIMITS.plies + 100) game.tokens.push({ text: word, move, clock: null });
    }
  }
  if (!truncated) close();
  return { games, truncated };
}

const attempt = (chess, move, options) => {
  try {
    return chess.move(move, options);
  } catch {
    return null;
  }
};

/** Play one written move (SAN, long algebraic or UCI) if it names exactly one legal move. */
function playWord(chess, word, french) {
  let text = clean(word);
  const castle = /^[0Oo]-[0Oo](-[0Oo])?$/.exec(text);
  if (castle) return attempt(chess, castle[1] ? 'O-O-O' : 'O-O', { strict: true });

  if (french) {
    if (/^[KQBN]/.test(text) || /[1-8][=/]?\(?[KQRBNqrbn]\)?$/.test(text) && !/^[a-h][1-8][a-h][1-8][qrbn]$/.test(text)) {
      return null;
    }
    text = text
      .replace(/^[RDTFC]/, (piece) => FROM_FRENCH[piece])
      .replace(/([1-8][=/]?\(?)([DTFC])(\)?)$/, (_, head, piece, tail) => head + FROM_FRENCH[piece] + tail);
  }

  const parts = SAN.exec(text);
  if (!parts) return null;
  const [, letter, file = '', rank = '', mark = '', to, promoted] = parts;
  const promotion = promoted?.toLowerCase() ?? '';
  const from = file && rank ? file + rank : null;
  const capture = mark === 'x' || mark === ':';
  const piece = letter ? letter.toLowerCase() : null;

  if (!from) {
    const san = `${piece && piece !== 'p' ? letter : ''}${file}${rank}${capture ? 'x' : ''}${to}${promotion ? `=${promotion.toUpperCase()}` : ''}`;
    const played = attempt(chess, san, { strict: true });
    if (played) return played;
  }
  // Flexible notations: UCI, long algebraic, missing "x", unnecessary disambiguation.
  const wanted = piece ?? (from ? null : 'p');
  const candidates = chess.moves({ verbose: true, ...(from ? { square: from } : { piece: wanted }) })
    .filter((m) => m.to === to
      && (!wanted || m.piece === wanted)
      && (!file || m.from[0] === file)
      && (!rank || m.from[1] === rank)
      && (m.promotion ?? '') === promotion
      && (!capture || Boolean(m.captured))
      // "d5" must never mean a pawn capture arriving on d5.
      && !(wanted === 'p' && !file && m.captured));
  if (candidates.length !== 1) return null;
  const [only] = candidates;
  return attempt(chess, { from: only.from, to: only.to, promotion: only.promotion });
}

function replayTokens(tokens, french) {
  const chess = new Chess();
  const played = [];
  for (const token of tokens) {
    const move = playWord(chess, token.text, french);
    if (!move) return { played, failed: token };
    played.push({ uci: move.from + move.to + (move.promotion ?? ''), san: move.san, clock: token.clock });
  }
  return { played, failed: null };
}

/** Read the moves in English notation, or in French if that is what they are. */
function readMoves(tokens) {
  const looksFrench = tokens.some((t) => /^[DTFC][a-h1-8x]|[1-8]=?[DTFC]\b/.test(t.text));
  const order = looksFrench ? [true, false] : [false, true];
  const first = replayTokens(tokens, order[0]);
  if (!first.failed) return first;
  const second = replayTokens(tokens, order[1]);
  return !second.failed || second.played.length > first.played.length ? second : first;
}

// ---- headers ---------------------------------------------------------------

function headerValue(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, LIMITS.header);
  return text && !/^[?.\-*\s]+$/.test(text) ? text : null;
}

function rating(value) {
  const number = Number(headerValue(value));
  return Number.isInteger(number) && number > 0 && number <= 4000 ? number : null;
}

function isoDate(value) {
  const match = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(headerValue(value) ?? '');
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

const webLink = (value) => (/^https?:\/\/[^\s"'<>]+$/i.test(value ?? '') ? value : null);

/**
 * PGN tags to ImportedGame headers.
 * @param {(name: string) => any} tag  value of a tag, looked up by its lower-case name
 * @param {string|null} [moveResult]   result written after the moves
 */
export function headersFromTags(tag, moveResult = null) {
  const written = RESULTS.get(String(tag('result') ?? '').trim());
  const site = headerValue(tag('site'));
  return {
    white: headerValue(tag('white')),
    black: headerValue(tag('black')),
    whiteElo: rating(tag('whiteelo')),
    blackElo: rating(tag('blackelo')),
    result: (written && written !== '*' ? written : moveResult) ?? '*',
    date: isoDate(tag('date')) ?? isoDate(tag('utcdate')),
    event: headerValue(tag('event')),
    site,
    link: webLink(headerValue(tag('link'))) ?? webLink(site),
    timeControl: headerValue(tag('timecontrol')),
    termination: headerValue(tag('termination')),
    eco: headerValue(tag('eco')),
  };
}

/** True when a FEN describes the normal starting position (move counters are ignored). */
export function isStandardStart(fen) {
  const [placement, turn, castling = ''] = String(fen).trim().split(/\s+/);
  return `${placement} ${turn} ${[...castling].sort().join('')}` === `${START.slice(0, -5)} ${[...'KQkq'].sort().join('')}`;
}

// ---- games -----------------------------------------------------------------

function hash(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [b, a].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

/** The same chess.com game has several spellings of its address. */
function linkKey(link) {
  const match = /^https?:\/\/(?:www\.)?chess\.com\/(?:[^?#]*?\/)?(live|daily)\/(?:game\/)?(\d+)/i.exec(link ?? '');
  return match ? `chess.com/${match[1].toLowerCase()}/${match[2]}` : link ?? '';
}

function gameId(headers, moves) {
  return `g${hash(JSON.stringify([
    moves.join(' '), headers.white?.toLowerCase() ?? '', headers.black?.toLowerCase() ?? '',
    headers.date ?? '', linkKey(headers.link),
  ]))}`;
}

const assemble = (headers, played) => ({
  id: gameId(headers, played.map((p) => p.uci)),
  headers,
  moves: played.map((p) => p.uci),
  san: played.map((p) => p.san),
  clocks: played.map((p) => p.clock),
});

const importError = (code, message) => Object.assign(new Error(message), { code });

/**
 * An ImportedGame from data that is already structured (UCI moves from the normal start position).
 * Throws an error with code 'illegal-move' or 'too-large'.
 */
export function makeGame({ headers = {}, moves = [], clocks = [] }) {
  if (moves.length > LIMITS.plies) throw importError('too-large', 'Too many moves');
  const chess = new Chess();
  const played = moves.map((uci, ply) => {
    const move = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)
      && attempt(chess, { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (!move || (move.promotion ?? '') !== (uci[4] ?? '')) {
      throw importError('illegal-move', `Illegal move ${String(uci).slice(0, 10)} at ply ${ply + 1}`);
    }
    return { uci, san: move.san, clock: Number.isFinite(clocks?.[ply]) && clocks[ply] >= 0 ? clocks[ply] : null };
  });
  const filled = {
    white: null, black: null, whiteElo: null, blackElo: null, result: '*', date: null,
    event: null, site: null, link: null, timeControl: null, termination: null, eco: null,
    ...headers,
  };
  return assemble(filled, played);
}

/** @returns {{ games: object[], errors: { index: number, code: string, detail: any }[] }} never throws */
export function parseGames(text) {
  const games = [];
  const errors = [];
  const fail = (index, code, detail = null) => errors.push({ index, code, detail });
  try {
    if (typeof text !== 'string' || !text.trim()) {
      fail(0, 'empty');
      return { games, errors };
    }
    if (text.length > LIMITS.chars) {
      fail(0, 'too-large', { limit: LIMITS.chars });
      return { games, errors };
    }
    const raw = tokenize(normalise(text));
    let budget = LIMITS.totalPlies;
    raw.games.forEach((game, index) => {
      const tag = (name) => game.tags.get(name) ?? null;
      const variant = headerValue(tag('variant'));
      if (variant && !/^(?:standard|chess|normal|from position)$/i.test(variant)) {
        fail(index, 'variant', { variant });
        return;
      }
      const fen = headerValue(tag('fen'));
      if (fen ? !isStandardStart(fen) : tag('setup') === '1') {
        fail(index, 'custom-start');
        return;
      }
      let { tokens } = game;
      if (game.tags.size === 0) {
        // Skip the sentence people paste along with the moves ("Here is my game: 1. e4").
        const start = tokens.findIndex((t) => t.move || /\d/.test(t.text));
        tokens = start < 0 ? [] : tokens.slice(start);
      }
      if (tokens.length === 0) {
        fail(index, 'no-moves');
        return;
      }
      if (tokens.length > LIMITS.plies || tokens.length > budget) {
        fail(index, 'too-large', { limit: tokens.length > LIMITS.plies ? LIMITS.plies : LIMITS.totalPlies });
        return;
      }
      budget -= tokens.length;
      const { played, failed } = readMoves(tokens);
      if (failed) {
        fail(index, 'illegal-move', {
          moveNumber: Math.floor(played.length / 2) + 1,
          color: played.length % 2 === 0 ? 'w' : 'b',
          text: failed.text.slice(0, 20),
        });
        return;
      }
      games.push(assemble(headersFromTags(tag, game.result), played));
    });
    if (raw.truncated) fail(LIMITS.games, 'too-large', { limit: LIMITS.games });
    if (games.length === 0 && errors.length === 0) fail(0, 'no-moves');
  } catch {
    // Unreachable as far as we know; the contract is that import never throws.
    fail(games.length, 'no-moves');
  }
  return { games, errors };
}

// ---- export ----------------------------------------------------------------

function clockText(seconds) {
  const tenths = Math.round(seconds * 10);
  const whole = Math.floor(tenths / 10);
  const pad = (n) => String(n).padStart(2, '0');
  const text = `${Math.floor(whole / 3600)}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}`;
  return tenths % 10 ? `${text}.${tenths % 10}` : text;
}

function wrap(tokens, width = 80) {
  const lines = [''];
  for (const token of tokens) {
    const line = lines[lines.length - 1];
    if (!line) lines[lines.length - 1] = token;
    else if (line.length + 1 + token.length < width) lines[lines.length - 1] = `${line} ${token}`;
    else lines.push(token);
  }
  return lines.join('\n');
}

/** PGN text for a game. Headers may be partial; moves are UCI (or SAN in `san` when `moves` is absent). */
export function toPgn(game) {
  const headers = game?.headers ?? {};
  const chess = new Chess();
  const source = game?.moves ?? game?.san ?? [];
  const sans = source.map((written, ply) => {
    const move = game.moves
      ? attempt(chess, { from: written.slice(0, 2), to: written.slice(2, 4), promotion: written[4] })
      : attempt(chess, written);
    if (!move) throw importError('illegal-move', `Illegal move ${written} at ply ${ply + 1}`);
    return move.san;
  });

  const result = RESULTS.get(headers.result) ?? '*';
  const tags = [
    ['Event', headers.event ?? '?'],
    ['Site', headers.site ?? '?'],
    ['Date', isoDate(headers.date)?.replaceAll('-', '.') ?? '????.??.??'],
    ['Round', '?'],
    ['White', headers.white ?? '?'],
    ['Black', headers.black ?? '?'],
    ['Result', result],
    ['WhiteElo', headers.whiteElo],
    ['BlackElo', headers.blackElo],
    ['ECO', headers.eco],
    ['TimeControl', headers.timeControl],
    ['Termination', headers.termination],
    ['Link', headers.link],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([name, value]) => {
      const escaped = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[\\"]/g, '\\$&');
      return `[${name} "${escaped}"]`;
    });

  const tokens = [];
  let interrupted = false; // a comment forces Black's move number to be repeated
  sans.forEach((san, ply) => {
    const number = Math.floor(ply / 2) + 1;
    if (ply % 2 === 0) tokens.push(`${number}. ${san}`);
    else tokens.push(interrupted ? `${number}... ${san}` : san);
    const clock = game.clocks?.[ply];
    interrupted = Number.isFinite(clock);
    if (interrupted) tokens.push(`{[%clk ${clockText(clock)}]}`);
  });
  tokens.push(result);
  return `${tags.join('\n')}\n\n${wrap(tokens)}\n`;
}
