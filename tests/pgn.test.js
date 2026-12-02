// All games and names here are invented.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { LIMITS, makeGame, parseGames, toPgn } from '../js/pgn.js';

const only = (text) => {
  const result = parseGames(text);
  assert.deepEqual(result.errors, [], JSON.stringify(result.errors));
  assert.equal(result.games.length, 1);
  return result.games[0];
};
const sanOf = (text) => only(text).san.join(' ');
const errorOf = (text) => {
  const result = parseGames(text);
  assert.equal(result.games.length, 0);
  assert.equal(result.errors.length, 1);
  return result.errors[0];
};

const FULL = `[Event "Casual evening"]
[Site "Chess.com"]
[Date "2026.03.07"]
[Round "-"]
[White "Alpha_Tester"]
[Black "beta-tester"]
[Result "1-0"]
[WhiteElo "1234"]
[BlackElo "?"]
[TimeControl "180+2"]
[Termination "Alpha_Tester won by resignation"]
[ECO "B01"]
[Link "https://www.chess.com/game/live/424242"]

1. e4 {[%clk 0:03:00]} d5 {[%clk 0:02:59.4] a comment (with brackets) 1-0} 2. exd5! $1 c6?? {[%clk 0:02:50]}
(2... Qxd5 3. Nc3 (3. d4 {nested [%clk 0:00:01]}) Qa5) 3. dxc6 {[%clk 0:02:55]} ; rest of line comment 0-1
% an escape line
3... Nf6 {[%clk 0:02:48]} 4. cxb7 e6 5. bxa8=Q Bd6 6. Nf3 O-O 7. Be2 e5 8. 0-0 e4 {last} 1-0
`;

describe('parseGames', () => {
  test('full PGN: headers, clocks, comments, variations and NAGs', () => {
    const game = only(FULL);
    assert.equal(game.san.join(' '), 'e4 d5 exd5 c6 dxc6 Nf6 cxb7 e6 bxa8=Q Bd6 Nf3 O-O Be2 e5 O-O e4');
    assert.equal(game.moves[8], 'b7a8q');
    assert.equal(game.moves[11], 'e8g8');
    assert.deepEqual(game.headers, {
      white: 'Alpha_Tester', black: 'beta-tester', whiteElo: 1234, blackElo: null, result: '1-0', date: '2026-03-07',
      event: 'Casual evening', site: 'Chess.com', link: 'https://www.chess.com/game/live/424242', timeControl: '180+2',
      termination: 'Alpha_Tester won by resignation', eco: 'B01',
    });
    assert.deepEqual(game.clocks.slice(0, 7), [180, 179.4, null, 170, 175, 168, null]);
    assert.equal(game.clocks.length, game.moves.length);
    assert.match(game.id, /^g[0-9a-f]{16}$/);
  });

  test('several games per file; one bad game does not spoil the others', () => {
    const bad = '[Event "x"]\n[White "c"]\n\n1. e4 e5 2. Ke3 *';
    const result = parseGames(`${FULL}\n${bad}\n\n[Event "y"]\n\n1. d4 d5 1/2-1/2\n[Event "z"]\n\n*\n`);
    assert.deepEqual(result.games.map((g) => g.moves.length), [16, 2]);
    assert.equal(result.games[1].headers.result, '1/2-1/2');
    assert.deepEqual(result.errors, [
      { index: 1, code: 'illegal-move', detail: { moveNumber: 2, color: 'w', text: 'Ke3' } },
      { index: 3, code: 'no-moves', detail: null },
    ]);
    assert.deepEqual(parseGames('1. e4 e5 1-0 1. d4 d5 0-1').games.map((g) => g.headers.result), ['1-0', '0-1']);
    assert.equal(parseGames('[White "a"]\n1. e4\n[White "b"]\n1. d4').games.length, 2);
  });

  test('bare move text, with or without numbers, inside shared prose', () => {
    const expected = 'e4 e5 Nf3 Nc6 Bb5';
    for (const text of [
      '1. e4 e5 2. Nf3 Nc6 3. Bb5',
      'e4 e5 Nf3 Nc6 Bb5',
      '1.e4 e5 2.Nf3 Nc6 3.Bb5',
      '1 . e4 e5\r\n2 . Nf3 2... Nc6 3… Bb5',
      '1.\ne4\n0.1s\ne5\n0:02:59\n2.\nNf3\nNc6\n3.\nBb5',
      'Here is my game: 1. e4! e5?! 2. Nf3+ Nc6 3. Bb5 *\n\nSent from my iPhone',
      '1. e4 e5 2. ♘f3 ♞c6 3. ♗b5',
      'https://www.chess.com/game/live/1\n1. e4 e5 2. Nf3 Nc6 3. Bb5',
      '﻿1. e4 e5 (1... c5) 2. Nf3 Nc6 3. Bb5 $14 +=',
    ]) assert.equal(sanOf(text), expected, text);
    assert.equal(only('1. e4 e5 0–1').headers.result, '0-1');
    assert.equal(only('1. e4 e5 ½-½').headers.result, '1/2-1/2');
    assert.equal(only('1. e4 e5').headers.result, '*');
  });

  test('French piece letters, including the king and promotions', () => {
    assert.equal(sanOf('1. e4 e5 2. Cf3 Cc6 3. Fb5 a6 4. Fa4 Cf6 5. O-O Fe7 6. Te1 b5 7. Fb3 d6 8. c3 0-0'),
      'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O');
    assert.equal(sanOf('1. e4 e5 2. Re2 Re7 3. Cf3 Rf6'), 'e4 e5 Ke2 Ke7 Nf3 Kf6');
    assert.equal(sanOf('1. e4 e5 2. Re2 Re7'), 'e4 e5 Ke2 Ke7', 'only R letters: French when English cannot be');
    assert.equal(sanOf('1. e4 d5 2. exd5 Dxd5 3. Cc3 Da5'), 'e4 d5 exd5 Qxd5 Nc3 Qa5');
    assert.equal(sanOf('1. e4 d5 2. exd5 c6 3. dxc6 Cf6 4. cxb7 e6 5. bxa8=D'),
      'e4 d5 exd5 c6 dxc6 Nf6 cxb7 e6 bxa8=Q');
    assert.equal(errorOf('1. e4 e5 2. Cf3 Nc6').detail.text, 'Nc6', 'no mixing of notations');
  });

  test('UCI lists, long algebraic and loose but unambiguous notation', () => {
    assert.equal(sanOf('e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1'), 'e4 e5 Nf3 Nc6 Bc4 Nf6 O-O');
    assert.equal(sanOf('e2e4 d7d5 e4d5 c7c6 d5c6 g8f6 c6b7 e7e6 b7a8n'), 'e4 d5 exd5 c6 dxc6 Nf6 cxb7 e6 bxa8=N');
    assert.equal(sanOf('1. e2-e4 e7-e5 2. Ng1-f3 Nb8xc6'.replace('xc6', '-c6')), 'e4 e5 Nf3 Nc6');
    assert.equal(sanOf('1. e4 d5 2. ed5 Ngf6'), 'e4 d5 exd5 Nf6', 'missing x, needless disambiguation');
    assert.equal(sanOf('1. e4 d5 2. exd5 c6 3. dxc6 Nf6 4. cxb7 e6 5. bxa8(R)'),
      'e4 d5 exd5 c6 dxc6 Nf6 cxb7 e6 bxa8=R');
    assert.equal(sanOf('1. e4 a6 2. e5 d5 3. exd6e.p.'), 'e4 a6 e5 d5 exd6');
  });

  test('illegal, ambiguous and null moves are refused, never guessed', () => {
    assert.deepEqual(errorOf('1. e4 e5 2. Nf33'), { index: 0, code: 'illegal-move', detail: { moveNumber: 2, color: 'w', text: 'Nf33' } });
    assert.equal(errorOf('1. d4 d5 2. Nf3 Nf6 3. Nd2').detail.text, 'Nd2'); // two knights can go there
    assert.equal(errorOf('1. e4 -- 2. d4').detail.color, 'b');
    assert.equal(errorOf('1. e4 d5 2. d5').code, 'illegal-move'); // not the capture exd5
    assert.equal(errorOf('1. e4 e5 2. Nxf3').code, 'illegal-move'); // nothing to capture
    assert.equal(errorOf('1. e4 e5 bananas 2. Nf3').detail.text, 'bananas');
    assert.equal(errorOf('e2e4q e7e5').code, 'illegal-move');
  });

  test('empty, no moves, variants and custom starts', () => {
    for (const text of ['', '   \n', undefined, null, 42]) assert.equal(errorOf(text).code, 'empty');
    for (const text of ['hello world', 'https://www.chess.com/game/live/123456', '[Event "x"]\n\n1-0', '1-0']) {
      assert.equal(errorOf(text).code, 'no-moves', text);
    }
    assert.deepEqual(errorOf('[Variant "Chess960"]\n\n1. e4 *'), { index: 0, code: 'variant', detail: { variant: 'Chess960' } });
    assert.equal(only('[Variant "Standard"]\n\n1. e4 *').moves.length, 1);
    const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    assert.equal(errorOf(`[SetUp "1"]\n[FEN "${fen}"]\n\n1. e4 *`).code, 'custom-start');
    assert.equal(errorOf(`[FEN "${fen}"]\n\n1. e4 *`).code, 'custom-start');
    assert.equal(errorOf('[SetUp "1"]\n\n1. e4 *').code, 'custom-start');
    assert.equal(only(`[SetUp "1"]\n[FEN "${new Chess().fen()}"]\n\n1. e4 *`).moves[0], 'e2e4');
  });

  test('limits', () => {
    assert.equal(errorOf('e4 '.repeat(LIMITS.chars)).code, 'too-large');
    const many = parseGames('1. e4 *\n'.repeat(LIMITS.games + 5));
    assert.equal(many.games.length, LIMITS.games);
    assert.deepEqual(many.errors, [{ index: LIMITS.games, code: 'too-large', detail: { limit: LIMITS.games } }]);
    assert.equal(errorOf(`1. ${'Nf3 Nf6 Ng1 Ng8 '.repeat(400)}`).code, 'too-large');
    const started = Date.now();
    parseGames('{'.repeat(200_000));
    parseGames('[a "'.repeat(50_000));
    parseGames('('.repeat(200_000));
    parseGames('['.repeat(400_000));
    parseGames('[a "b"'.repeat(30_000));
    assert.ok(Date.now() - started < 5000, 'hostile input stays fast');
    assert.equal(errorOf('1. e4 { never closed 2. Nf9 e5').code, 'illegal-move', 'moves after an open brace are not dropped');
  });

  test('messy input: unescaped quotes, smart quotes, truncated comment, hostile values', () => {
    const game = only('[White "Jo "The Rook" Doe"]\n[Black “Smart Quotes”]\n[Link "javascript:alert(1)"]\n[Date "2026.??.??"]\n\n1. e4 e5 {[%clk 0:0');
    assert.equal(game.headers.white, 'Jo "The Rook" Doe');
    assert.equal(game.headers.black, 'Smart Quotes');
    assert.equal(game.headers.link, null);
    assert.equal(game.headers.date, null);
    assert.equal(only(`[White "${'x'.repeat(5000)}"]\n\n1. e4`).headers.white.length, LIMITS.header);
    assert.equal(only('[Date "2026.02.30"]\n[UTCDate "2026.02.27"]\n1. e4').headers.date, '2026-02-27');
    assert.equal(only('[Site "https://lichess.org/abcd1234"]\n1. e4').headers.link, 'https://lichess.org/abcd1234');
    assert.equal(only('[Event "x"] [White "y"] 1. e4 {[%clk 1:02:03]} e5 [%clk 0:01:00] 2. d4').clocks[0], 3723);
  });

  test('never throws', () => {
    const alphabet = ['[', ']', '{', '}', '(', ')', '"', '\\', ';', '%', '$', '.', ' ', '\n', 'e4', 'Nf3', 'O-O', '1-0', '*', '1.', 'x', '=', 'D', '-', '?'];
    let state = 5;
    for (let run = 0; run < 400; run += 1) {
      let text = '';
      for (let i = 0; i < 80; i += 1) {
        state = (state * 48271) % 2147483647;
        text += alphabet[state % alphabet.length];
      }
      const result = parseGames(text);
      assert.ok(result.games.length + result.errors.length > 0, JSON.stringify(text));
    }
  });
});

describe('identity and export', () => {
  test('the id depends on moves, players, date and link only', () => {
    const base = only(FULL);
    assert.equal(only(FULL.replace('Casual evening', 'Other').replace('[ECO "B01"]\n', '')).id, base.id);
    assert.equal(only(FULL.replace('https://www.chess.com/game/live/424242', 'https://chess.com/analysis/game/live/424242?tab=review')).id, base.id);
    assert.equal(only(FULL.replace('Alpha_Tester"]', 'alpha_tester"]')).id, base.id);
    for (const change of [['8. 0-0 e4', '8. 0-0'], ['beta-tester', 'gamma'], ['2026.03.07', '2026.03.08'], ['424242', '424243']]) {
      assert.notEqual(only(FULL.replace(change[0], change[1])).id, base.id, change[0]);
    }
  });

  test('toPgn round-trips moves, headers, clocks and id', () => {
    const game = only(FULL);
    const text = toPgn(game);
    assert.deepEqual(only(text), game);
    assert.ok(text.split('\n').every((line) => line.length <= 80), text);
    assert.match(text, /^\[Event "Casual evening"\]\n\[Site "Chess.com"\]\n\[Date "2026.03.07"\]\n\[Round "\?"\]\n\[White /);
    assert.match(text, /1\. e4 \{\[%clk 0:03:00\]\} 1\.\.\. d5 \{\[%clk 0:02:59\.4\]\}/);
    assert.ok(text.endsWith('1-0\n'));
    assert.equal(new Chess().loadPgn(text), undefined, 'chess.js reads it too');
  });

  test('toPgn accepts partial games and escapes values', () => {
    const text = toPgn({ headers: { white: 'A "quoted" \\ name\n[Result "0-1"]', result: 'nonsense' }, moves: ['e2e4', 'e7e5', 'g1f3'] });
    assert.match(text, /\[Date "\?\?\?\?\.\?\?\.\?\?"\]/);
    assert.match(text, /\[Black "\?"\]/);
    assert.ok(text.endsWith('\n\n1. e4 e5 2. Nf3 *\n'));
    const back = only(text);
    assert.equal(back.headers.white, 'A "quoted" \\ name [Result "0-1"]');
    assert.equal(back.headers.result, '*');
    assert.equal(back.headers.black, null);
    assert.ok(toPgn({ san: ['d4', 'd5'] }).endsWith('1. d4 d5 *\n'));
    assert.ok(toPgn({ moves: [] }).endsWith('\n\n*\n'));
    assert.throws(() => toPgn({ moves: ['e2e5'] }), { code: 'illegal-move' });
  });

  test('makeGame validates structured moves', () => {
    const game = makeGame({ headers: { white: 'w' }, moves: ['e2e4', 'e7e5'], clocks: [10, -1] });
    assert.deepEqual([game.san, game.clocks, game.headers.black, game.headers.result], [['e4', 'e5'], [10, null], null, '*']);
    for (const moves of [['e2e5'], ['e2e4q'], ['zz'], [null]]) assert.throws(() => makeGame({ moves }), { code: 'illegal-move' });
  });
});
