// Setup: bot hero, bot grid, side picker, Play button. Also the shared engine status card.
import { h, setText, setHidden, toggleClass } from './dom.js';
import { icon } from './icons.js';
import { avatar } from './bars.js';
import { pieceSvg } from './pieces.js';
import { t, botText, getLang } from './i18n.js';
import { LANGS } from '../lang.js';

export function createEngineCard({ onRetry }) {
  const title = h('div', { class: 'eng-title' });
  const msg = h('div', { class: 'eng-msg muted' });
  const tech = h('div', { class: 'eng-tech' });
  const pct = h('span', { class: 'eng-pct' });
  const bar = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('div', { class: 'progress-fill' }));
  const retry = h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => onRetry() }, icon('retry', { size: 16 }), t('engine.retry'));
  const ic = h('div', { class: 'eng-ic', 'aria-hidden': 'true' });
  const el = h('div', { class: 'eng-card', role: 'status', 'aria-live': 'polite' },
    ic, h('div', { class: 'eng-main' }, h('div', { class: 'eng-row' }, title, pct), msg, bar, tech), retry);
  let icSig = '';
  function update(engine) {
    const status = engine?.status;
    const show = status === 'loading' || status === 'error';
    setHidden(el, !show);
    if (!show) return;
    const err = status === 'error';
    toggleClass(el, 'is-error', err);
    if (icSig !== status) { icSig = status; ic.replaceChildren(err ? icon('warn', { size: 20 }) : h('span', { class: 'spinner' })); }
    const full = engine.variant === 'full';
    setText(title, t(err ? 'engine.failed' : full ? 'engine.downloadingFull' : 'engine.loading'));
    setText(msg, t(err ? 'engine.errorNote' : full ? 'engine.fullNote' : 'engine.liteNote'));
    // The engine's message is English: only shown as a technical detail when something failed.
    setText(tech, err && engine.message ? t('engine.detail', { msg: engine.message }) : '');
    setHidden(tech, !(err && engine.message));
    const p = Math.round((engine.progress || 0) * 100);
    setText(pct, err ? '' : `${p}%`);
    setHidden(bar, err);
    setHidden(retry, !err);
    bar.firstChild.style.transform = `scaleX(${Math.max(0.02, engine.progress || 0)})`;
    bar.setAttribute('aria-valuenow', String(p));
  }
  return { el, update };
}

/** Small EN / FR segmented switch. */
export function langSwitch(ctx, cls = 'lang-switch') {
  const cur = getLang();
  const seg = h('div', { class: `seg ${cls}`, role: 'radiogroup', 'aria-label': t('lang.label'), style: { '--n': String(LANGS.length), '--i': String(LANGS.indexOf(cur)) } },
    h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
  LANGS.forEach((l) => {
    const on = l === cur;
    const b = h('button', { class: `seg-btn${on ? ' on' : ''}`, type: 'button', role: 'radio', lang: l, 'aria-checked': String(on), 'aria-label': l === 'fr' ? 'Français' : 'English', tabindex: on ? '0' : '-1', text: l.toUpperCase() });
    b.addEventListener('click', () => ctx.setLang(l));
    seg.append(b);
  });
  return seg;
}

export function createSetup(ctx) {
  const { bots, ui, controller } = ctx;
  const heroAv = h('div', { class: 'hero-av' });
  const heroName = h('h2', { class: 'hero-name' });
  const heroElo = h('span', { class: 'hero-elo' });
  const heroTag = h('p', { class: 'hero-tag' });
  const heroDesc = h('p', { class: 'hero-desc' });
  const heroNote = h('p', { class: 'hero-note' }, icon('download', { size: 15 }), h('span', { text: t('setup.dlNote') }));
  const hero = h('div', { class: 'hero' },
    heroAv,
    h('div', { class: 'hero-text' }, h('div', { class: 'hero-line' }, heroName, heroElo), heroTag),
  );
  const quote = h('div', { class: 'hero-quote' }, heroDesc, heroNote);

  const grid = h('div', { class: 'bot-grid', role: 'radiogroup', 'aria-label': t('setup.choose') });
  const tiles = new Map();
  bots.forEach((b) => {
    const tile = h('button', { class: 'bot-tile', type: 'button', role: 'radio', 'aria-label': t(b.variant === 'full' ? 'setup.botAriaDl' : 'setup.botAria', { name: b.name, elo: b.elo }) },
      avatar(b, 52),
      h('span', { class: 'bot-name', text: b.name }),
      h('span', { class: 'bot-elo', text: String(b.elo) }),
      b.variant === 'full' ? h('span', { class: 'bot-dl', title: t('setup.dlTitle') }, icon('download', { size: 11 }), t('setup.dlShort')) : null);
    tile.addEventListener('click', () => ctx.selectBot(b.id));
    tile.addEventListener('keydown', (e) => {
      const i = bots.indexOf(b);
      let j = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = Math.min(bots.length - 1, i + 1);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = Math.max(0, i - 1);
      if (j != null) { e.preventDefault(); e.stopPropagation(); ctx.selectBot(bots[j].id); tiles.get(bots[j].id).focus(); }
    });
    tiles.set(b.id, tile);
    grid.append(tile);
  });

  const sides = [
    { v: 'w', label: t('setup.white'), art: () => pieceSvg('wk') },
    { v: 'random', label: t('setup.random'), art: () => h('span', { class: 'rand-king' }, pieceSvg('wk'), pieceSvg('bk')) },
    { v: 'b', label: t('setup.black'), art: () => pieceSvg('bk') },
  ];
  const seg = h('div', { class: 'seg seg-lg', role: 'radiogroup', 'aria-label': t('setup.playAs') });
  const segBtns = sides.map((sd) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'radio' }, h('span', { class: 'seg-art' }, sd.art()), h('span', { text: sd.label }));
    b.addEventListener('click', () => ctx.selectSide(sd.v));
    seg.append(b);
    return [sd.v, b];
  });
  seg.prepend(h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));

  const engineCard = createEngineCard({ onRetry: () => controller.retryEngine() });
  const play = h('button', { class: 'btn btn-primary btn-xl', type: 'button' }, t('setup.play'));
  play.addEventListener('click', () => controller.newGame({ botId: ui.selectedBot, color: ui.side }));

  const el = h('div', { class: 'setup' },
    h('div', { class: 'setup-scroll' },
      h('div', { class: 'setup-head' }, h('span', { class: 'eyebrow', text: t('setup.eyebrow') }), langSwitch(ctx)),
      hero, quote,
      h('h3', { class: 'sec-title', text: t('setup.opponents') }),
      grid,
      h('h3', { class: 'sec-title', text: t('setup.playAs') }),
      seg,
      engineCard.el),
    h('div', { class: 'setup-foot' }, play));

  let heroId = null;
  function update(st) {
    const bot = bots.find((b) => b.id === ui.selectedBot) || bots[0];
    if (bot && bot.id !== heroId) {
      heroId = bot.id;
      heroAv.replaceChildren(avatar(bot, 64));
      setText(heroName, bot.name);
      setText(heroElo, String(bot.elo));
      setText(heroTag, botText(bot, 'tagline'));
      setText(heroDesc, botText(bot, 'description'));
      setHidden(heroNote, bot.variant !== 'full');
      hero.style.setProperty('--av', bot.color || '#888');
    }
    for (const [id, t] of tiles) {
      const on = id === ui.selectedBot;
      toggleClass(t, 'selected', on);
      t.setAttribute('aria-checked', String(on));
      t.tabIndex = on ? 0 : -1;
    }
    segBtns.forEach(([v, b], i) => {
      const on = v === ui.side;
      toggleClass(b, 'on', on);
      b.setAttribute('aria-checked', String(on));
      if (on) seg.style.setProperty('--i', String(i));
    });
    seg.style.setProperty('--n', '3');
    engineCard.update(st.engine);
  }
  return { el, update };
}
