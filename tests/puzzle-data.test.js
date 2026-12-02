import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { createPuzzleData, TRAINABLE_THEMES } from '../js/puzzle-data.js';
import { parseRow, replay, zstdChunks } from '../tools/build-puzzles.js';

const base = new URL('../puzzles/', import.meta.url);
const read = (file) => readFileSync(new URL(file, base), 'utf8');
const index = JSON.parse(read('index.json'));
const records = index.buckets.map((bucket) => ({ bucket, list: JSON.parse(read(bucket.file)) }));
const isMateTheme = (theme) => theme === 'mate' || theme.endsWith('Mate') || theme.startsWith('mateIn');

describe('puzzle files', () => {
  test('index describes 100-point buckets from 800 to 2799', () => {
    assert.equal(index.version, 1);
    assert.match(index.source, /Lichess.*CC0/);
    assert.deepEqual(index.buckets.map((b) => b.min), Array.from({ length: 20 }, (_, i) => 800 + i * 100));
    for (const { bucket, list } of records) {
      assert.equal(bucket.max, bucket.min + 99);
      assert.equal(list.length, bucket.count);
      assert.ok(list.length >= 150 && list.length <= 260, `${bucket.file}: ${list.length}`);
    }
    assert.equal(index.total, records.reduce((sum, r) => sum + r.list.length, 0));
  });

  test('small enough to publish, one record per line, no stray files', () => {
    const files = readdirSync(base).sort();
    assert.deepEqual(files, [...index.buckets.map((b) => b.file), 'index.json'].sort());
    const bytes = files.reduce((sum, file) => sum + statSync(new URL(file, base)).size, 0);
    assert.ok(bytes < 3_000_000, `${bytes} bytes`);
    for (const { bucket, list } of records) assert.equal(read(bucket.file).trim().split('\n').length, list.length + 2);
  });

  test('every record is well formed, in its bucket, unique, with at least 3 player moves', () => {
    const ids = new Set();
    const positions = new Set();
    for (const { bucket, list } of records) {
      for (const record of list) {
        assert.equal(record.length, 5);
        const [id, fen, line, rating, themes] = record;
        assert.match(id, /^[A-Za-z0-9]{4,8}$/);
        assert.match(line, /^[a-h][1-8][a-h][1-8][qrbn]?( [a-h][1-8][a-h][1-8][qrbn]?)+$/);
        assert.match(themes, /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/);
        const plies = line.split(' ').length;
        assert.ok(plies % 2 === 0 && plies >= 6 && plies <= 14, `${id}: ${plies} plies`);
        assert.ok(rating >= bucket.min && rating <= bucket.max, `${id}: ${rating}`);
        ids.add(id);
        positions.add(fen.split(' ').slice(0, 4).join(' '));
      }
    }
    assert.equal(ids.size, index.total);
    assert.equal(positions.size, index.total);
  });

  test('every line is legal, and mates stay a small minority of each bucket', () => {
    for (const { bucket, list } of records) {
      let mates = 0;
      for (const [id, fen, line, , themes] of list) {
        const end = replay(fen, line.split(' '));
        assert.ok(end, `${id}: illegal line`);
        if (end.isCheckmate() || themes.split(' ').some(isMateTheme)) mates += 1;
      }
      assert.ok(mates / list.length <= 0.15, `${bucket.file}: ${mates} mates`);
    }
  });

  test('mostly 3 to 5 player moves and a wide mix of themes', () => {
    const all = records.flatMap((r) => r.list);
    const short = all.filter((r) => r[2].split(' ').length <= 10).length;
    assert.ok(short / all.length >= 0.9);
    for (const { bucket, list } of records) {
      for (const theme of ['quietMove', 'defensiveMove', 'endgame', 'middlegame', 'fork']) {
        assert.ok(list.some((r) => r[4].split(' ').includes(theme)), `${bucket.file} lacks ${theme}`);
      }
      assert.ok(list.filter((r) => r[4].split(' ').includes('endgame')).length / list.length <= 0.65);
    }
    for (const [theme, count] of Object.entries(index.themes)) {
      assert.equal(count, all.filter((r) => r[4].split(' ').includes(theme)).length, theme);
    }
  });
});

/** Two small buckets served from memory. */
function fake() {
  const record = (id, rating, themes) => [id, 'fen', 'a2a3 a7a6 b2b3 b7b6 c2c3 c7c6', rating, themes];
  const files = {
    'index.json': {
      version: 1,
      total: 5,
      buckets: [
        { min: 1100, max: 1199, file: 'bucket-1100.json', count: 3, themes: { fork: 2, pin: 1 } },
        { min: 2000, max: 2099, file: 'bucket-2000.json', count: 2, themes: { skewer: 2 } },
      ],
      themes: { skewer: 25, fork: 40, pin: 3, crushing: 90 },
    },
    'bucket-1100.json': [record('aaaa', 1110, 'fork'), record('bbbb', 1160, 'pin'), record('cccc', 1190, 'fork'), ['bad']],
    'bucket-2000.json': [record('dddd', 2010, 'skewer'), record('eeee', 2090, 'skewer')],
  };
  const requests = [];
  const failures = new Set();
  const fetchJson = async (path) => {
    requests.push(path);
    if (failures.delete(path)) throw new Error('offline');
    return structuredClone(files[path]);
  };
  return { files, requests, failures, data: createPuzzleData({ fetchJson }) };
}

describe('loader', () => {
  test('picks near the rating and loads only what it needs, once', async () => {
    const { data, requests } = fake();
    const first = await data.pick({ rating: 1100, random: () => 0 });
    assert.deepEqual(first, { id: 'aaaa', fen: 'fen', moves: 'a2a3 a7a6 b2b3 b7b6 c2c3 c7c6'.split(' '), rating: 1110, themes: ['fork'] });
    assert.equal((await data.pick({ rating: 1190, random: () => 0.999 })).id, 'cccc');
    await data.loadIndex();
    assert.deepEqual(requests, ['index.json', 'bucket-1100.json']);
  });

  test('widens when the neighbourhood is empty, honours theme and exclusions', async () => {
    const { data, requests } = fake();
    const seen = new Set();
    for (let i = 0; i < 5; i += 1) seen.add((await data.pick({ rating: 1120, exclude: seen })).id);
    assert.equal(seen.size, 5);
    assert.equal(await data.pick({ rating: 1120, exclude: seen }), null);
    assert.equal((await data.pick({ rating: 2800, random: () => 0 })).id, 'dddd');
    assert.equal(await data.pick({ theme: 'zugzwang' }), null);
    const skewers = fake();
    assert.equal((await skewers.data.pick({ rating: 800, theme: 'skewer', random: () => 0 })).id, 'dddd');
    assert.deepEqual(skewers.requests, ['index.json', 'bucket-2000.json'], 'buckets without the theme are not loaded');
    assert.ok(requests.length === 3);
  });

  test('defaults to 1200 and never leaves the closest window early', async () => {
    const { data } = fake();
    const seen = new Set();
    for (let i = 0; i < 20; i += 1) seen.add((await data.pick({ random: () => i / 20 })).id);
    assert.deepEqual([...seen].sort(), ['bbbb', 'cccc']); // within 50 of 1200; 'aaaa' (1110) is not
  });

  test('byId with or without a rating, and callers cannot corrupt the cache', async () => {
    const { data, requests } = fake();
    const puzzle = await data.byId('eeee', 2090);
    assert.equal(puzzle.rating, 2090);
    assert.deepEqual(requests, ['index.json', 'bucket-2000.json']);
    puzzle.moves.length = 0;
    puzzle.themes.push('x');
    assert.equal((await data.byId('eeee')).moves.length, 6);
    assert.deepEqual((await data.byId('eeee')).themes, ['skewer']);
    assert.equal((await data.byId('aaaa', 2500)).id, 'aaaa', 'a wrong rating still finds it');
    assert.equal(await data.byId('zzzz', 1200), null);
  });

  test('themes: trainable ones that have enough puzzles, in display order', async () => {
    assert.deepEqual(await fake().data.themes(), ['fork', 'skewer']);
  });

  test('a failed download is reported and retried', async () => {
    const { data, failures } = fake();
    failures.add('index.json');
    await assert.rejects(data.pick(), /offline/);
    failures.add('bucket-1100.json');
    await assert.rejects(data.pick(), /offline/);
    assert.ok(await data.pick());
  });

  test('default fetch resolves puzzles/ from the module, and the real data works', async (t) => {
    const urls = [];
    t.mock.method(globalThis, 'fetch', async (url) => {
      urls.push(url.href);
      return new Response(readFileSync(url));
    });
    const data = createPuzzleData();
    const used = new Set();
    for (const rating of [400, 800, 1200, 1850, 2799, 3200]) {
      const puzzle = await data.pick({ rating, exclude: used });
      assert.ok(Math.abs(puzzle.rating - Math.max(800, Math.min(2799, rating))) <= 400, `${rating} -> ${puzzle.rating}`);
      assert.ok(replay(puzzle.fen, puzzle.moves));
      assert.deepEqual(await data.byId(puzzle.id, puzzle.rating), puzzle);
      used.add(puzzle.id);
    }
    assert.ok(urls.every((url) => url.startsWith(base.href)));
    const themes = await data.themes();
    assert.ok(themes.length >= 30 && themes.every((theme) => TRAINABLE_THEMES.includes(theme)));
    for (const theme of themes) {
      assert.ok((await data.pick({ rating: 1200, theme })).themes.includes(theme), theme);
    }
  });
});

describe('build tool', () => {
  const row = '00008,r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24,f2g3 e6e7 b2b1 b3c1 b1c1 h6c1,1819,77,95,10446,'
    + 'crushing hangingPiece long middlegame,https://lichess.org/787zsVup/black#48,,';

  test('parseRow accepts a real row and names the bad field otherwise', () => {
    assert.equal(parseRow(row).rating, 1819);
    assert.equal(parseRow(row.replace('00008', '../etc')), 'id');
    assert.equal(parseRow(row.replace('f2g3', 'f2g9')), 'moves');
    assert.equal(parseRow(row.replace(',1819,', ',1e9,')), 'rating');
    assert.equal(parseRow(row.replace('crushing', '<script>')), 'themes');
    assert.equal(parseRow(row.replace('https://lichess.org', 'http://example.com')), 'url');
    assert.equal(parseRow(`${row},extra`), 'columns');
    assert.equal(parseRow('x'.repeat(5000)), 'length');
  });

  test('replay refuses illegal moves, bad promotions and illegal positions', () => {
    const fen = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
    assert.ok(replay(fen, ['a7a8q']));
    assert.equal(replay(fen, ['a7a8']), null);
    assert.equal(replay(fen, ['e1e2q']), null);
    assert.equal(replay(fen, ['e1e5']), null);
    assert.equal(replay('4k3/4R3/8/8/8/8/8/4K3 w - - 0 1', []), null);
    assert.equal(replay('nonsense', []), null);
  });

  test('zstd: every frame is read, skippable frames included', { skip: !zlib.zstdCompressSync }, async () => {
    const folder = await mkdtemp(join(tmpdir(), 'cc-zstd-'));
    try {
      let state = 1;
      const noisy = Buffer.alloc(900_000);
      for (let i = 0; i < noisy.length; i += 1) {
        state = (state * 48271) % 2147483647;
        noisy[i] = state & (i % 3 ? 7 : 255);
      }
      const parts = [Buffer.from('first line\n'), noisy, Buffer.alloc(500_000, 97), Buffer.from('last\n')];
      const skippable = Buffer.from([0x50, 0x2a, 0x4d, 0x18, 4, 0, 0, 0, 1, 2, 3, 4]);
      const frames = parts.flatMap((part, i) => [skippable, zlib.zstdCompressSync(part, {
        params: { [zlib.constants.ZSTD_c_checksumFlag]: i % 2 },
      })]);
      const file = join(folder, 'data.zst');
      await writeFile(file, Buffer.concat(frames));
      const out = [];
      for await (const chunk of zstdChunks(file)) out.push(chunk);
      assert.ok(Buffer.concat(out).equals(Buffer.concat(parts)));

      await writeFile(file, Buffer.concat(frames).subarray(0, -3));
      await assert.rejects(async () => { for await (const chunk of zstdChunks(file)) void chunk; }, /Truncated/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
