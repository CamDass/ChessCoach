// The variation tree behind free exploration on a board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import { createTree, legalOf } from '../js/ui/explore.js';

const START = new Chess().fen();

test('moves build branches; replaying a move reopens it; a branch can be removed', () => {
  const tree = createTree(START);
  assert.equal(tree.play({ from: 'e2', to: 'e5' }), false);
  assert.ok(tree.play({ from: 'e2', to: 'e4' }));
  assert.ok(tree.play({ from: 'e7', to: 'e5' }));
  tree.back();
  assert.ok(tree.play({ from: 'c7', to: 'c5' })); // a second branch
  tree.back();
  assert.deepEqual(tree.current.children.map((c) => c.move.san), ['e5', 'c5']);
  tree.play({ from: 'e7', to: 'e5' });
  assert.equal(tree.current.parent.children.length, 2);
  tree.toStart();
  tree.toEnd();
  assert.equal(tree.current.move.san, 'e5');
  tree.remove();
  assert.deepEqual(tree.current.children.map((c) => c.move.san), ['c5']);
  tree.toStart();
  assert.equal(tree.remove(), false);
  assert.equal(tree.back(), false);
});

test('only the side to move may move; promotions are offered once', () => {
  assert.deepEqual(Object.keys(legalOf(START)).sort(), ['a2', 'b1', 'b2', 'c2', 'd2', 'e2', 'f2', 'g1', 'g2', 'h2']);
  assert.deepEqual(legalOf('8/P6k/8/8/8/8/8/K7 w - - 0 1').a7, [{ to: 'a8', promotion: true }]);
  assert.deepEqual(legalOf('nonsense'), {});
});

test('the variations are written as text, branches between brackets', async () => {
  const { treeText } = await import('../js/ui/explore.js');
  const tree = createTree(START);
  tree.play({ from: 'e2', to: 'e4' });
  tree.play({ from: 'e7', to: 'e5' });
  tree.back();
  tree.play({ from: 'c7', to: 'c5' });
  tree.play({ from: 'g1', to: 'f3' });
  assert.equal(treeText(tree.root), '1. e4 e5 (1... c5 2. Nf3)');
});
