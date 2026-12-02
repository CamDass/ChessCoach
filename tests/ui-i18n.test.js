// Dictionary consistency and formatting helpers.  node --test "tests/ui*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import { DICT, BOT_TEXT_FR, t, setLang, fmtNum, fmtPct, localDecimal, san } from '../js/ui/i18n.js';

test('English and French dictionaries have exactly the same keys', () => {
  const en = Object.keys(DICT.en).sort();
  const fr = Object.keys(DICT.fr).sort();
  assert.deepEqual(fr.filter((k) => !(k in DICT.en)), [], 'keys only in French');
  assert.deepEqual(en.filter((k) => !(k in DICT.fr)), [], 'keys missing in French');
  assert.deepEqual(en, fr);
});

test('no empty values, and placeholders match between languages', () => {
  for (const lang of ['en', 'fr']) {
    for (const [k, v] of Object.entries(DICT[lang])) {
      assert.equal(typeof v, 'string', `${lang}.${k}`);
      assert.ok(v.trim().length > 0, `${lang}.${k} is empty`);
    }
  }
  const ph = (v) => (v.match(/\{\w+\}/g) || []).sort().join(',');
  for (const k of Object.keys(DICT.en)) assert.equal(ph(DICT.fr[k]), ph(DICT.en[k]), `placeholders of ${k}`);
});

test('every bot has French tagline and description', () => {
  for (const id of ['pip', 'mia', 'leo', 'nora', 'viktor', 'sofia', 'max']) {
    assert.ok(BOT_TEXT_FR[id]?.tagline?.trim(), `${id} tagline`);
    assert.ok(BOT_TEXT_FR[id]?.description?.trim(), `${id} description`);
  }
});

test('t() switches language and fills placeholders', () => {
  setLang('fr');
  assert.equal(t('advice.move', { n: 4 }), 'coup 4');
  assert.equal(fmtNum(78.44, 1), '78,4');
  assert.equal(fmtPct(89.1, 1), '89,1 %');
  assert.equal(localDecimal('1.3'), '1,3');
  assert.equal(san('Nxf3+'), 'Cxf3+');
  setLang('en');
  assert.equal(t('advice.move', { n: 4 }), 'move 4');
  assert.equal(fmtNum(78.44, 1), '78.4');
  assert.equal(san('Nxf3+'), 'Nxf3+');
  assert.equal(t('no.such.key'), 'no.such.key');
});

test('puzzle theme names exist in both languages', async () => {
  const { THEME_NAMES, themeName } = await import('../js/ui/i18n.js');
  assert.deepEqual(Object.keys(THEME_NAMES.fr).sort(), Object.keys(THEME_NAMES.en).sort());
  for (const lang of ['en', 'fr']) for (const [k, v] of Object.entries(THEME_NAMES[lang])) assert.ok(v.trim(), `${lang}.${k}`);
  setLang('fr');
  assert.equal(themeName('fork'), 'Fourchette');
  setLang('en');
  assert.equal(themeName('someNewTheme'), 'Some new theme');
});
