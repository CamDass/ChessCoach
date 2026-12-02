// Game-over card (over the board) and the Review tab (summary, classification table).
import { h, s, setText, setHidden } from './dom.js';
import { icon } from './icons.js';
import { badge, CLASS_ORDER } from './badges.js';
import { avatar } from './bars.js';
import { t, botText, fmtNum } from './i18n.js';

export function outcome(st) {
  if (!st.result) return null;
  if (!st.result.winner) return 'draw';
  return st.result.winner === st.playerColor ? 'win' : 'loss';
}

const title = (o) => t(o === 'win' ? 'go.win' : o === 'loss' ? 'go.loss' : o === 'draw' ? 'go.draw' : 'go.over');

export function ring(value, size = 88, label = t('ring.accuracy')) {
  const v = typeof value === 'number' ? Math.max(0, Math.min(100, value)) : null;
  const r = 40; const c = 2 * Math.PI * r;
  const wrap = h('div', { class: 'ring', style: { '--size': `${size}px` }, role: 'img', 'aria-label': v == null ? t('ring.na', { label }) : `${label} ${fmtNum(v, 1)}` });
  const svg = s('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
    s('circle', { cx: 50, cy: 50, r, class: 'ring-bg' }),
    s('circle', { cx: 50, cy: 50, r, class: 'ring-fg', 'stroke-dasharray': `${c}`, 'stroke-dashoffset': `${v == null ? c : c * (1 - v / 100)}` }));
  wrap.append(svg, h('div', { class: 'ring-val' }, h('strong', { text: v == null ? '–' : fmtNum(v, 1) }), h('span', { text: label })));
  return wrap;
}

export function createGameOver(ctx) {
  const { controller, bots } = ctx;
  const el = h('div', { class: 'gameover', hidden: true });
  let sig = '';
  function update(st) {
    const key = st.status === 'over' && st.result ? `${st.moves.length}|${st.result.winner}|${st.result.reason}` : '';
    const show = !!key && ctx.ui.overDismissed !== key && ctx.ui.view === 'play';
    setHidden(el, !show);
    if (!show) return;
    const s2 = `${key}|${st.summary ? st.summary.accuracy : 'pending'}|${st.summary?.estimatedElo}|${st.result.text}`;
    if (s2 === sig) return;
    sig = s2;
    const o = outcome(st);
    const bot = bots.find((b) => b.id === st.botId);
    const sum = st.summary;
    const card = h('div', { class: `go-card go-${o}`, role: 'dialog', 'aria-label': title(o) },
      h('button', { class: 'icon-btn go-close', type: 'button', 'aria-label': t('modal.close'), onclick: () => { ctx.ui.overDismissed = key; ctx.rerender(); } }, icon('close', { size: 18 })),
      h('div', { class: 'go-head' },
        h('div', { class: 'go-trophy', 'aria-hidden': 'true' }, icon(o === 'win' ? 'trophy' : o === 'draw' ? 'flip' : 'flag', { size: 22 })),
        h('h2', { class: 'go-title', text: title(o) }),
        h('p', { class: 'go-reason', text: st.result.text || st.result.reason || '' })),
      h('div', { class: 'go-players' },
        h('div', { class: 'go-p' }, avatar(null, 56), h('span', { text: t('bar.you') })),
        sum ? ring(sum.accuracy, 84) : h('div', { class: 'go-pending' }, h('span', { class: 'spinner' }), h('span', { class: 'muted', text: t('go.reviewing') })),
        h('div', { class: 'go-p' }, avatar(bot, 56), h('span', { text: bot ? bot.name : t('go.bot') }))),
      sum && sum.estimatedElo ? h('p', { class: 'go-elo' }, t('go.playedLike'), h('strong', { text: String(sum.estimatedElo) })) : null,
      h('div', { class: 'go-actions' },
        h('button', { class: 'btn btn-primary btn-lg', type: 'button', onclick: () => { ctx.ui.overDismissed = key; ctx.setTab('review'); } }, icon('star', { size: 18 }), t('go.review')),
        h('div', { class: 'go-row' },
          h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => controller.openSetup() }, t('act.newBot')),
          h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => controller.newGame({ botId: st.botId, color: st.playerColor }) }, t('act.rematch')))));
    el.replaceChildren(h('div', { class: 'go-scrim' }), card);
  }
  return { el, update };
}

function bulletList(title, items, cls) {
  if (!items || !items.length) return null;
  return h('section', { class: `sec rv-list ${cls}` }, h('h3', { class: 'sec-title', text: title }), h('ul', {}, items.map((t) => h('li', { text: t }))));
}

export function createReviewTab(ctx) {
  const { controller, bots } = ctx;
  const el = h('div', { class: 'tab-review' });
  let sig = '';
  function update(st) {
    const s1 = JSON.stringify([st.status, st.summary, st.result, st.playerColor, st.settings?.moveBadges, st.settings?.lang]);
    if (s1 === sig) return;
    sig = s1;
    const sum = st.summary;
    if (!sum) {
      el.replaceChildren(h('div', { class: 'empty' },
        st.status === 'over' ? h('span', { class: 'spinner lg' }) : h('div', { class: 'empty-ic' }, icon('star', { size: 22 })),
        h('p', { class: 'empty-title', text: t(st.status === 'over' ? 'review.pendingTitle' : 'review.beforeTitle') }),
        h('p', { class: 'empty-text muted', text: t(st.status === 'over' ? 'review.pendingText' : 'review.beforeText') })));
      return;
    }
    const o = outcome(st);
    const counts = sum.counts || {};
    const table = h('div', { class: 'cls-table', role: 'table', 'aria-label': t('review.table') },
      CLASS_ORDER.map((c) => h('div', { class: `cls-row${counts[c] ? '' : ' zero'}`, role: 'row' },
        h('span', { class: 'cls-name', role: 'cell' }, badge(c, { size: 20 }), h('span', { class: `cls-text cls-${c}`, text: t(`cls.${c}`) })),
        h('span', { class: `cls-count cls-${c}`, role: 'cell', text: String(counts[c] || 0) }))));
    const phase = (name, v) => h('div', { class: 'phase' }, h('span', { class: 'muted', text: name }), h('strong', { text: v == null ? '–' : `${Math.round(v)}` }));
    const sugg = sum.suggestedBotId ? bots.find((b) => b.id === sum.suggestedBotId) : null;
    // replaceChildren() prints null as text, so empty sections are filtered out.
    el.replaceChildren(...[
      h('div', { class: `rv-hero go-${o}` },
        ring(sum.accuracy, 96),
        h('div', { class: 'rv-hero-text' },
          h('span', { class: 'eyebrow', text: title(o) }),
          h('p', { class: 'rv-reason', text: st.result?.text || '' }),
          sum.estimatedElo ? h('p', {}, h('span', { class: 'muted', text: t('review.rating') }), h('strong', { text: String(sum.estimatedElo) })) : null,
          sum.acpl != null ? h('p', {}, h('span', { class: 'muted', text: t('review.acpl') }), h('strong', { text: String(Math.round(sum.acpl)) })) : null)),
      h('div', { class: 'phases' }, phase(t('phase.opening'), sum.phases?.opening), phase(t('phase.middlegame'), sum.phases?.middlegame), phase(t('phase.endgame'), sum.phases?.endgame)),
      sum.keyMoment ? h('button', { class: 'key-moment', type: 'button', onclick: () => controller.goTo(sum.keyMoment.ply) },
        h('span', { class: 'km-ic', 'aria-hidden': 'true' }, icon('bolt', { size: 18 })),
        h('span', { class: 'km-text' }, h('strong', { text: t('review.keyMoment', { n: Math.ceil(sum.keyMoment.ply / 2) }) }), h('span', { text: sum.keyMoment.text })),
        icon('chevron', { size: 16 })) : null,
      h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('review.yourMoves') }), table),
      bulletList(t('review.strengths'), sum.strengths, 'good'),
      bulletList(t('review.toWork'), sum.weaknesses, 'bad'),
      bulletList(t('review.next'), sum.nextSteps, 'next'),
      sugg ? h('button', { class: 'suggest', type: 'button', onclick: () => { ctx.selectBot(sugg.id); controller.openSetup(); } },
        avatar(sugg, 40),
        h('span', { class: 'km-text' }, h('strong', { text: t('review.suggest', { name: sugg.name, elo: sugg.elo }) }), h('span', { class: 'muted', text: botText(sugg, 'tagline') || t('review.suggestSub') })),
        icon('chevron', { size: 16 })) : null,
    ].filter(Boolean));
  }
  return { el, update };
}

export { setText };
