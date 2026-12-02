// Coach tab: speech bubble (move review / hint), latest advice card, earlier advice.
import { h, setText, setHidden } from './dom.js';
import { renderMarkdown } from './markdown.js';
import { icon } from './icons.js';
import { badge, CLASS_META } from './badges.js';
import { t, san as lsan } from './i18n.js';
import { coachAvatar } from './bars.js';
import { createChat } from './chat.js';

const QUIET = new Set(['best', 'brilliant', 'great', 'book', 'forced', 'excellent']);

export function classPhrase(cls, label) {
  return CLASS_META[cls] ? t(`phrase.${cls}`) : String(label || cls || '').toLowerCase();
}

const SEV_IDS = ['good', 'info', 'warning', 'critical'];
export const sevLabel = (sev) => t(`sev.${SEV_IDS.includes(sev) ? sev : 'info'}`);

/** Latest player review at or before the displayed ply. */
export function reviewForDisplay(st) {
  const shown = st.viewPly == null ? st.moves.length : st.viewPly;
  for (let i = Math.min(shown, st.moves.length) - 1; i >= 0; i--) {
    const m = st.moves[i];
    if (m.review) return m.review;
  }
  return null;
}

export function bubbleContent(st) {
  const live = st.viewPly == null;
  if (st.status === 'setup') return { kind: 'greet', text: t('coach.greetSetup') };
  if (live && st.hintLoading && !st.assist) return { kind: 'typing', text: t('coach.typingHint') };
  if (live && st.hint && !(st.assist && st.assist.stage >= 1)) return { kind: 'hint', text: st.hint.text || t('coach.consider', { san: lsan(st.hint.san) }), san: st.hint.san };
  if (live && st.reviewing) return { kind: 'typing', text: t('coach.typingMove') };
  const r = reviewForDisplay(st);
  if (r) return { kind: 'review', review: r };
  if (st.status === 'over' && st.result) return { kind: 'greet', text: st.result.text || t('coach.gameOver') };
  return { kind: 'greet', text: t(st.playerColor === 'b' ? 'coach.greetBlack' : 'coach.greetWhite') };
}

export function renderBubble(content) {
  const body = h('div', { class: 'bubble-body' });
  if (content.kind === 'typing') {
    body.append(h('div', { class: 'typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('p', { class: 'muted', text: content.text }));
  } else if (content.kind === 'hint') {
    body.append(h('div', { class: 'bubble-title' }, h('span', { class: 'chip chip-hint' }, icon('bulb', { size: 14 }), t('coach.hint'))),
      h('p', { text: content.text }));
  } else if (content.kind === 'review') {
    const r = content.review;
    const meta = CLASS_META[r.classification] || { label: r.label || '' };
    body.append(h('div', { class: 'bubble-title' },
      badge(r.classification, { size: 20 }),
      h('strong', { text: lsan(r.san) }),
      h('span', { class: `cls-text cls-${r.classification}`, text: classPhrase(r.classification, r.label || meta.label) })));
    if (r.comment) body.append(h('p', { text: r.comment }));
    if (r.best && r.best.san && !QUIET.has(r.classification) && r.best.san !== r.san) {
      const line = (r.bestLine || []).slice(r.bestLine?.[0] === r.best.san ? 1 : 0, 5);
      body.append(h('p', { class: 'best-line' }, h('span', { class: 'muted', text: t('coach.bestWas') }), h('strong', { text: lsan(r.best.san) }),
        line.length ? h('span', { class: 'muted mono', text: `  ${lsan(line.join(' '))}` }) : null));
    }
  } else {
    body.append(h('p', { text: content.text }));
  }
  return body;
}

/**
 * Advice card. ctx: { st, controller, onShow(advice), compact, latest }
 */
export function renderAdvice(a, ctx) {
  const { st, controller } = ctx;
  const card = h('article', { class: `advice sev-${a.severity || 'info'}${ctx.compact ? ' compact' : ''}`, 'aria-label': t('advice.aria', { title: a.title }) });
  if (!ctx.compact) {
    card.append(h('div', { class: 'advice-head' },
      h('span', { class: 'sev-chip' }, h('span', { class: 'sev-dot', 'aria-hidden': 'true' }), sevLabel(a.severity)),
      h('span', { class: 'advice-move muted', text: a.ply ? t('advice.afterMove', { n: Math.ceil(a.ply / 2) }) : '' })),
    h('h3', { class: 'advice-title', text: a.title }));
  }
  if (a.summary) card.append(h('p', { class: 'advice-summary', text: a.summary }));
  if (a.points && a.points.length) {
    card.append(h('ul', { class: 'advice-points' }, a.points.map((p) => h('li', { text: p }))));
  }
  if (a.drill) {
    card.append(h('div', { class: 'drill' },
      h('div', { class: 'drill-icon', 'aria-hidden': 'true' }, icon('target', { size: 18 })),
      h('div', {}, h('div', { class: 'drill-label', text: t('advice.tryThis') }), h('p', { text: a.drill }))));
  }
  const actions = h('div', { class: 'advice-actions' });
  if (a.fen || a.arrow) {
    actions.append(h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => ctx.onShow(a) }, icon('eye', { size: 16 }), t('advice.show')));
  }
  const cl = st.claude || {};
  const answer = cl.answers ? cl.answers[a.id] : null;
  const loading = cl.loadingId === a.id;
  if (cl.available && !answer && !loading) {
    actions.append(h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => controller.askClaude(a.id) }, icon('sparkles', { size: 16 }), t('advice.explain')));
  }
  if (ctx.latest && controller.dismissAdvice) {
    actions.append(h('button', { class: 'btn btn-plain btn-sm', type: 'button', onclick: () => controller.dismissAdvice(a.id) }, icon('check', { size: 16 }), t('advice.gotIt')));
  }
  if (actions.childElementCount) card.append(actions);

  if (cl.available && (loading || answer || (cl.error && ctx.errorFor === a.id))) {
    const box = h('div', { class: 'deeper', 'aria-live': 'polite' });
    box.append(h('div', { class: 'deeper-head' }, icon('sparkles', { size: 15 }), t('advice.deeper')));
    if (loading) {
      box.append(h('div', { class: 'deeper-loading' }, h('div', { class: 'typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { class: 'muted', text: t('advice.writing') })));
    } else if (answer) {
      box.append(...renderMarkdown(answer));
    } else if (cl.error) {
      box.classList.add('is-error');
      box.append(h('p', { text: cl.error }), h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => controller.askClaude(a.id) }, icon('retry', { size: 16 }), t('advice.tryAgain')));
    }
    card.append(box);
  }
  return card;
}

export function adviceSig(a, st, errorFor) {
  const cl = st.claude || {};
  return [a.id, cl.available, cl.loadingId === a.id, cl.answers?.[a.id] || '', errorFor === a.id ? cl.error : ''].join('|');
}

const FOCUS_IDS = ['mate', 'defend', 'save-piece', 'win-material', 'tactic', 'trade', 'development', 'king-safety', 'center', 'attack', 'pawns', 'endgame', 'improve-piece', 'calculate'];

/** Two-step advice card: strategy (stage 1), then the move (stage 2). Never shows the move at stage 1. */
export function createAssistCard() {
  const el = h('article', { class: 'assist', 'aria-label': t('assist.aria'), 'aria-live': 'polite', hidden: true });
  let sig = '';
  function update(assist) {
    const a = assist || { stage: 0 };
    const show = a.stage >= 1 || a.loading;
    el.hidden = !show;
    if (!show) { sig = ''; return; }
    const s1 = JSON.stringify([a.stage, a.loading, a.strategy, a.hint, getLangSig()]);
    if (s1 === sig) return;
    sig = s1;
    const st = a.strategy;
    const kids = [];
    kids.push(h('div', { class: 'assist-head' },
      h('span', { class: 'chip chip-strategy' }, icon('target', { size: 14 }), t('assist.strategy')),
      st && FOCUS_IDS.includes(st.focus) ? h('span', { class: 'assist-focus', text: t(`focus.${st.focus}`) }) : null));
    if (!st) {
      kids.push(h('div', { class: 'deeper-loading' }, h('div', { class: 'typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { class: 'muted', text: t('assist.thinking') })));
    } else {
      if (st.title) kids.push(h('h3', { class: 'assist-title', text: st.title }));
      if (st.advice) kids.push(h('p', { class: 'assist-text', text: st.advice }));
      if (st.questions && st.questions.length) {
        kids.push(h('div', { class: 'assist-q' }, h('div', { class: 'drill-label', text: t('assist.questions') }),
          h('ul', {}, st.questions.map((q) => h('li', { text: q })))));
      }
      if (a.stage >= 2 && a.hint) {
        kids.push(h('div', { class: 'assist-move' },
          h('div', { class: 'drill-label', text: t('assist.move') }),
          h('p', {}, h('strong', { class: 'assist-san', text: lsan(a.hint.san) })),
          a.hint.text ? h('p', { text: a.hint.text }) : null));
      } else if (a.stage === 2 && a.loading) {
        kids.push(h('div', { class: 'deeper-loading' }, h('div', { class: 'typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))));
      } else if (a.stage === 1 && !a.loading) {
        kids.push(h('p', { class: 'assist-next muted', text: t('assist.nextStep') }));
      }
    }
    el.replaceChildren(...kids.filter(Boolean));
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  }
  return { el, update };
}

let langSig = 0;
const getLangSig = () => t('assist.strategy') + langSig;

export function createCoachTab(ctx) {
  const bubbleBody = h('div', { class: 'bubble' });
  const bubbleWrap = h('div', { class: 'coach-bubble' }, coachAvatar(44), bubbleBody);
  const latestHost = h('div', { class: 'advice-latest' });
  const latestEmpty = h('div', { class: 'empty' },
    h('div', { class: 'empty-ic' }, icon('bubble', { size: 22 })),
    h('p', { class: 'empty-title', text: t('advice.none') }),
    h('p', { class: 'empty-text muted' }));
  const historyList = h('div', { class: 'advice-history' });
  const historySec = h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('advice.earlier') }), historyList);
  const latestSec = h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('advice.title') }), latestHost, latestEmpty);
  const assist = createAssistCard();
  const c = ctx.controller;
  const chat = c.askCoach ? createChat({
    mode: 'game',
    ask: (text) => c.askCoach(text),
    stop: () => c.stopCoach?.(),
    clear: () => c.clearChat?.(),
    onFocusChange: (f) => ctx.onInputFocus?.(f),
  }) : null;
  const el = h('div', { class: 'tab-coach' }, bubbleWrap, assist.el, latestSec, chat ? chat.el : null, historySec);
  let bubbleSig = '';
  let latestSig = '';
  let histSig = '';
  const open = new Set();

  function update(st) {
    assist.update(st.status === 'playing' && st.viewPly == null ? st.assist : null);
    if (chat) chat.update(st.chat);
    const content = bubbleContent(st);
    const bs = JSON.stringify(content);
    if (bs !== bubbleSig) {
      bubbleSig = bs;
      bubbleBody.replaceChildren(renderBubble(content));
      bubbleBody.className = `bubble bubble-${content.kind}${content.kind === 'review' ? ` cls-${content.review.classification}` : ''}`;
    }
    const list = st.advice || [];
    const latest = list[list.length - 1] || null;
    const errorFor = st.claude?.error ? ctx.lastAsked() : null;
    const ls = latest ? adviceSig(latest, st, errorFor) : 'none';
    if (ls !== latestSig) {
      const isNew = latest && latestSig.split('|')[0] !== latest.id;
      latestSig = ls;
      latestHost.replaceChildren(latest ? renderAdvice(latest, { ...ctx, st, latest: true, errorFor }) : '');
      if (isNew) { latestHost.classList.remove('pop'); void latestHost.offsetWidth; latestHost.classList.add('pop'); }
    }
    setHidden(latestEmpty, !!latest);
    const freq = st.settings?.frequency;
    setText(latestEmpty.lastChild, freq === 'auto' || !freq ? t('advice.noneAuto') : t('advice.noneEvery', { n: freq }));

    const earlier = list.slice(0, -1).reverse();
    const hs = earlier.map((a) => adviceSig(a, st, errorFor)).join('#');
    if (hs !== histSig) {
      histSig = hs;
      historyList.replaceChildren(...earlier.map((a) => {
        const d = h('details', { class: `hist sev-${a.severity || 'info'}` });
        if (open.has(a.id)) d.open = true;
        d.addEventListener('toggle', () => { if (d.open) open.add(a.id); else open.delete(a.id); });
        d.append(h('summary', {},
          h('span', { class: 'sev-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'hist-title', text: a.title }),
          h('span', { class: 'hist-move muted', text: a.ply ? t('advice.move', { n: Math.ceil(a.ply / 2) }) : '' }),
          icon('chevronDown', { size: 16, cls: 'hist-chev' })),
        renderAdvice(a, { ...ctx, st, compact: true, errorFor }));
        return d;
      }));
    }
    setHidden(historySec, !earlier.length);
  }

  return { el, update };
}
