// Player bars (avatar, name, rating, captured pieces, material, turn pill) and eval bar.
import { h, setText, setHidden, toggleClass } from './dom.js';
import { icon } from './icons.js';
import { pieceSvg } from './pieces.js';
import { sortCaptured, evalFraction, formatEval, evalLeader } from './util.js';
import { t, localDecimal } from './i18n.js';

export function avatar(bot, size = 40) {
  if (!bot) {
    return h('div', { class: 'avatar avatar-you', style: { '--size': `${size}px` }, 'aria-hidden': 'true' }, icon('person', { size: Math.round(size * 0.6) }));
  }
  return h('div', {
    class: 'avatar', 'aria-hidden': 'true',
    style: { '--size': `${size}px`, '--av': bot.color || '#6b7280' },
  }, h('span', { text: bot.initial || (bot.name || '?')[0] }));
}

export function coachAvatar(size = 40) {
  const el = h('div', { class: 'avatar avatar-coach', style: { '--size': `${size}px` }, 'aria-hidden': 'true' });
  el.append(pieceSvg('wn', 'pc coach-pc'));
  return el;
}

export function createPlayerBar(position) {
  const av = h('div', { class: 'pbar-av' });
  const name = h('span', { class: 'pbar-name' });
  const rating = h('span', { class: 'pbar-rating' });
  const caps = h('div', { class: 'pbar-caps', 'aria-label': t('bar.capturedLabel') });
  const adv = h('span', { class: 'pbar-adv' });
  const pillText = h('span', { class: 'pill-text' });
  const pill = h('div', { class: 'pbar-pill' }, h('span', { class: 'pill-dot', 'aria-hidden': 'true' }), pillText);
  const el = h('div', { class: `pbar pbar-${position}` },
    av,
    h('div', { class: 'pbar-info' },
      h('div', { class: 'pbar-line' }, name, rating),
      h('div', { class: 'pbar-line pbar-sub' }, caps, adv)),
    pill);
  let sig = '';
  let avSig = '';

  function update({ who, bot, color, captured, material, active, thinking, label, engineNote }) {
    const avKey = who === 'player' ? 'you' : bot?.id || 'none';
    if (avKey !== avSig) { avSig = avKey; av.replaceChildren(avatar(who === 'player' ? null : bot, 40)); }
    setText(name, who === 'player' ? t('bar.you') : bot?.name || t('bar.opponent'));
    setText(rating, who === 'player' ? '' : bot ? `(${bot.elo})` : '');
    // pieces this side captured = opponent-coloured pieces
    const other = color === 'w' ? 'b' : 'w';
    const list = sortCaptured(captured?.[other] || []);
    const capSig = other + list.join('');
    if (capSig !== sig) {
      sig = capSig;
      caps.replaceChildren();
      let prevType = null;
      let group = null;
      for (const p of list) {
        if (p !== prevType) { group = h('span', { class: 'cap-group' }); caps.append(group); prevType = p; }
        group.append(pieceSvg(other + p, 'pc cap'));
      }
      caps.setAttribute('aria-label', list.length ? t('bar.captured', { n: list.length }) : t('bar.noCaptures'));
    }
    const m = color === 'w' ? material : -material;
    setText(adv, m > 0 ? `+${m}` : '');
    toggleClass(el, 'is-active', !!active);
    toggleClass(el, 'is-thinking', !!thinking);
    setText(pillText, engineNote || label || '');
    setHidden(pill, !(engineNote || label));
  }

  return { el, update };
}

export function createEvalBar() {
  const fill = h('div', { class: 'eval-fill' });
  const label = h('span', { class: 'eval-label' });
  const el = h('div', { class: 'evalbar', role: 'meter', 'aria-label': t('eval.label'), 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill, label);
  function update({ evaluation, turn, orientation, visible }) {
    setHidden(el, !visible);
    if (!visible) return;
    const frac = evalFraction(evaluation, turn);
    const white = orientation === 'b' ? 1 - frac : frac;
    // white part grows from the bottom when White is at the bottom
    el.style.setProperty('--white', String(frac));
    toggleClass(el, 'flipped', orientation === 'b');
    const txt = localDecimal(formatEval(evaluation, turn));
    setText(label, txt);
    const leader = evalLeader(evaluation, turn);
    toggleClass(label, 'on-white', leader === 'w');
    toggleClass(label, 'at-top', (leader === 'w') === (orientation === 'b'));
    el.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
    el.setAttribute('aria-valuetext', evaluation ? `${t(leader === 'w' ? 'eval.white' : 'eval.black')} ${txt}` : t('eval.even'));
    void white;
  }
  return { el, update };
}
