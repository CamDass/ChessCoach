// The Markdown of Claude's answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown } from '../js/ui/markdown.js';

/** Back to a compact text form: <strong>x</strong>. */
const flat = (parts) => parts.map((p) => (typeof p === 'string' ? p : `<${p.tag}>${flat(p.children)}</${p.tag}>`)).join('');

test('bold, italic, code and links; unfinished marks stay as typed', () => {
  assert.equal(flat(parseInline('Joue **Cf3** puis *roque*, `e4` et ***vite***.')),
    'Joue <strong>Cf3</strong> puis <em>roque</em>, <code>e4</code> et <strong><em>vite</em></strong>.');
  assert.equal(flat(parseInline('__fort__ et _doux_ mais mon_nom_ici 2 * 3 * 4')),
    '<strong>fort</strong> et <em>doux</em> mais mon_nom_ici 2 * 3 * 4');
  assert.equal(flat(parseInline('voir [ce lien](https://example.com) **en cours')), 'voir ce lien **en cours');
  assert.equal(flat(parseInline('<img src=x onerror=1>')), '<img src=x onerror=1>');
});

test('headings, lists, quotes, tables and code blocks', () => {
  const blocks = parseMarkdown([
    '## Le plan', '', 'Deux idées :', '- **centre**', '  tenu par les pions', '', '- roque', '',
    '1. Calcule', '2. Vérifie', '', '> À retenir', '| Coup | Avis |', '|---|---|', '| Cf3 | bon |', '```', '1. e4 e5', '```',
  ].join('\n'));
  assert.deepEqual(blocks.map((b) => b.type), ['h', 'p', 'ul', 'ol', 'quote', 'table', 'pre']);
  assert.equal(blocks[2].items.length, 2);
  assert.equal(blocks[2].items[0].length, 2);
  assert.equal(blocks[3].items.length, 2);
  assert.equal(blocks[5].rows.length, 2);
  assert.equal(blocks[6].text, '1. e4 e5');
});

test('a move number is not a list; a list may start anywhere', () => {
  assert.deepEqual(parseMarkdown('19. De4 était une gaffe.').map((b) => b.type), ['p']);
  assert.deepEqual(parseMarkdown('3. ... e5 tient le centre').map((b) => b.type), ['p']);
  const [list] = parseMarkdown('3. Développe tes pièces');
  assert.deepEqual([list.type, list.start], ['ol', 3]);
});
