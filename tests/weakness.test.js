// The memory of weak points and the puzzles it gives back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '../js/storage.js';
import { THEME_IDS } from '../js/coach-text.js';
import { TRAINABLE_THEMES } from '../js/puzzle-data.js';
import {
  NO_THEME, PUZZLE_THEMES, emptyWeakness, forgetGame, practise, rememberMistakes, themesOf, weakPoints,
} from '../js/weakness.js';
import { createPuzzles } from '../js/puzzles.js';
import { FakeCoach, FakeEngine, memory, tick } from './game-fakes.js';

const mistake = (n, themes, gameId = 'g1', date = '2026-11-30T12:00:00.000Z') => ({
  key: `k${n}`, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  played: { uci: 'a2a3', san: 'a3' }, best: { uci: 'e2e4', san: 'e4' }, line: ['e4'],
  classification: 'blunder', themes, date, botId: null, gameId,
});

test('every coach theme maps to puzzle themes that exist', () => {
  for (const theme of THEME_IDS) assert.ok(PUZZLE_THEMES[theme], theme);
  for (const list of Object.values(PUZZLE_THEMES)) for (const t of list) assert.ok(TRAINABLE_THEMES.includes(t), t);
  assert.deepEqual(themesOf(['castled', 'nonsense']), [NO_THEME]);
});

test('a position counts once, training lowers urgency, a new mistake reopens the point', () => {
  const m = emptyWeakness();
  const now = Date.parse('2026-12-01');
  rememberMistakes(m, [mistake(1, ['fork']), mistake(2, ['fork']), mistake(3, ['pin'], 'g2')]);
  assert.equal(rememberMistakes(m, [mistake(1, ['fork'])]), false);
  let [first] = weakPoints(m, { now, lang: 'fr' });
  assert.deepEqual([first.theme, first.count, first.games, first.level], ['fork', 2, 1, 'work']);
  for (let i = 0; i < 4; i++) practise(m, 'fork', true);
  assert.equal(weakPoints(m, { now })[0].theme, 'pin');
  assert.equal(weakPoints(m, { now }).find((p) => p.theme === 'fork').level, 'mastered');
  rememberMistakes(m, [mistake(4, ['fork'], 'g3')]);
  assert.equal(weakPoints(m, { now }).find((p) => p.theme === 'fork').level, 'work');
  forgetGame(m, 'g2');
  assert.deepEqual(weakPoints(m, { now }).map((p) => p.theme), ['fork']);
});

test('storage remembers saved mistakes even after the list drops them', () => {
  const storage = createStorage({ backend: memory(), nav: { language: 'en' } });
  storage.saveMistakes([mistake(1, ['skewer'])]);
  storage.saveMistakes([]);
  assert.deepEqual(weakPoints(storage.loadWeakness()).map((p) => p.theme), ['skewer']);
});

test('focus mode alternates the own position and similar puzzles, and records the training', async () => {
  const storage = createStorage({ backend: memory(), nav: { language: 'en' } });
  storage.saveMistakes([mistake(1, ['fork'])]);
  const asked = [];
  const data = {
    themes: async () => ['fork'],
    byId: async () => null,
    pick: async ({ theme, exclude }) => {
      asked.push(theme);
      const id = ['s1', 's2'].find((x) => !exclude.has(x));
      return id ? { id, fen: mistake(1, []).fen, moves: ['e2e4', 'e7e5'], rating: 1200, themes: [theme] } : null;
    },
  };
  const engine = new FakeEngine();
  const puzzles = createPuzzles({
    data, engine, coach: new FakeCoach(engine), storage, claude: { available: false }, random: () => 0, opponentDelay: 0, wrongDelay: 5,
  });
  const settle = async () => { for (let i = 0; i < 20; i++) await tick(2); };

  puzzles.trainWeak();
  await settle();
  let s = puzzles.getState();
  assert.deepEqual([s.mode, s.puzzle.source, s.weak.current], ['weak', 'mistake', null]);
  puzzles.move({ from: 'e2', to: 'e4' });
  await settle();
  s = puzzles.getState();
  assert.equal(s.status, 'solved');
  assert.equal(s.weak.current.theme, 'fork');
  assert.equal(s.weak.points[0].solved, 1);
  assert.equal(s.rating.delta, null);

  puzzles.next();
  await settle();
  s = puzzles.getState();
  assert.equal(s.puzzle.source, 'lichess');
  assert.deepEqual(asked, ['fork']);
  puzzles.move({ from: 'e7', to: 'e5' });
  await settle();
  assert.equal(puzzles.getState().weak.points[0].streak, 2);
  puzzles.destroy();
});
