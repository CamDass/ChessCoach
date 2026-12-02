// Unit tests for the DOM-free UI helpers.  node --test tests/ui.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFen, diffPositions, displayPos, squareAt, evalFraction, formatEval, evalLeader,
  pairMoves, sanParts, topWeaknesses, sortCaptured,
} from '../js/ui/util.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('parseFen reads the start position', () => {
  const m = parseFen(START);
  assert.equal(m.size, 32);
  assert.equal(m.get('e1'), 'wk');
  assert.equal(m.get('d8'), 'bq');
  assert.equal(m.get('a2'), 'wp');
  assert.equal(m.get('e4'), undefined);
});

test('displayPos and squareAt are inverse for both orientations', () => {
  for (const o of ['w', 'b']) {
    for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) {
      const sq = f + r;
      const { col, row } = displayPos(sq, o);
      assert.equal(squareAt(col, row, o), sq);
    }
  }
  assert.deepEqual(displayPos('a1', 'w'), { col: 0, row: 7 });
  assert.deepEqual(displayPos('a1', 'b'), { col: 7, row: 0 });
});

test('diffPositions pairs a simple move', () => {
  const a = parseFen(START);
  const b = parseFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  const d = diffPositions(a, b);
  assert.deepEqual(d.moves, [{ from: 'e2', to: 'e4', code: 'wp' }]);
  assert.equal(d.adds.length, 0);
  assert.equal(d.removes.length, 0);
});

test('diffPositions handles castling and captures', () => {
  const before = new Map([['e1', 'wk'], ['h1', 'wr'], ['d5', 'bp'], ['e4', 'wp']]);
  const after = new Map([['g1', 'wk'], ['f1', 'wr'], ['d5', 'wp']]);
  const d = diffPositions(before, after);
  const moves = Object.fromEntries(d.moves.map((m) => [m.from, m.to]));
  assert.deepEqual(moves, { e1: 'g1', h1: 'f1', e4: 'd5' });
  assert.deepEqual(d.removes, [{ sq: 'd5', code: 'bp' }]);
});

test('diffPositions handles promotion', () => {
  const d = diffPositions(new Map([['e7', 'wp']]), new Map([['e8', 'wq']]));
  assert.deepEqual(d.adds, [{ sq: 'e8', code: 'wq' }]);
  assert.deepEqual(d.removes, [{ sq: 'e7', code: 'wp' }]);
});

test('eval helpers', () => {
  assert.equal(evalFraction(null), 0.5);
  assert.equal(evalFraction({ cp: 0, mate: null }), 0.5);
  assert.ok(evalFraction({ cp: 300, mate: null }) > 0.7);
  assert.equal(evalFraction({ cp: null, mate: 3 }), 1);
  assert.equal(evalFraction({ cp: null, mate: -2 }), 0);
  assert.equal(evalFraction({ cp: null, mate: 0 }, 'b'), 1);
  assert.equal(formatEval({ cp: 134, mate: null }), '1.3');
  assert.equal(formatEval({ cp: -50, mate: null }), '0.5');
  assert.equal(formatEval({ cp: null, mate: -4 }), 'M4');
  assert.equal(evalLeader({ cp: -50, mate: null }), 'b');
});

test('pairMoves builds rows, also when Black starts a row', () => {
  const rows = pairMoves([{ ply: 1, color: 'w' }, { ply: 2, color: 'b' }, { ply: 3, color: 'w' }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].b, null);
  const rows2 = pairMoves([{ ply: 2, color: 'b' }]);
  assert.equal(rows2[0].n, 1);
  assert.equal(rows2[0].w, null);
});

test('sanParts, sortCaptured, topWeaknesses', () => {
  assert.deepEqual(sanParts('Nxf3+'), { piece: 'n', rest: 'xf3+' });
  assert.deepEqual(sanParts('exd5'), { piece: null, rest: 'exd5' });
  assert.deepEqual(sanParts('O-O'), { piece: null, rest: 'O-O' });
  assert.deepEqual(sortCaptured(['q', 'p', 'n', 'p']), ['p', 'p', 'n', 'q']);
  const top = topWeaknesses([{ weaknesses: ['a', 'b'] }, { weaknesses: ['a', 'a'] }, { weaknesses: ['c'] }]);
  assert.deepEqual(top[0], { text: 'a', count: 2 });
});
