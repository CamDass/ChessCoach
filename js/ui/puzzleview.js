// Puzzle training screen: board first, calm status, no spoilers (themes hidden until the puzzle is over).
import { h, setText, setHidden, toggleClass } from './dom.js';
import { icon } from './icons.js';
import { Board } from './board.js';
import { avatar } from './bars.js';
import { pieceSvg } from './pieces.js';
import { createAssistCard } from './coachpanel.js';
import { createChat } from './chat.js';
import { createExplorer, legalOf } from './explore.js';
import { t, san as lsan, fmtNum, fmtDate, themeName } from './i18n.js';

const MODES = ['rated', 'review', 'mistakes', 'weak'];
const OVER = new Set(['solved', 'failed']);

function signed(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n === 0) return '';
  return n > 0 ? `+${Math.round(n)}` : `−${Math.abs(Math.round(n))}`;
}

export function createPuzzleView(ctx) {
  const pz = ctx.puzzles;
  const ui = ctx.ui;
  let ps = pz.getState();

  /* ---------- board column ---------- */
  const explorer = createExplorer({ evaluate: ctx.evaluate, onChange: () => render(ps) });
  const anchor = () => ({ fen: ps.fen, lastMove: ps.lastMove });
  /** An answer when the puzzle waits for one; anything else tries an idea on the side. */
  const board = new Board({
    interactive: true, label: t('board.label'),
    onMove: (m) => (!explorer.active && ps.legal?.[m.from]?.some((x) => x.to === m.to) ? pz.move(m) : explorer.move(m, anchor())),
  });
  const topAv = h('div', { class: 'avatar avatar-puzzle', style: { '--size': '40px' }, 'aria-hidden': 'true' }, pieceSvg('wn', 'pc coach-pc'));
  const topName = h('span', { class: 'pbar-name' });
  const topRating = h('span', { class: 'pbar-rating' });
  const topInfo = h('span', { class: 'pbar-adv pz-info' });
  const topBar = h('div', { class: 'pbar pbar-top' }, h('div', { class: 'pbar-av' }, topAv),
    h('div', { class: 'pbar-info' }, h('div', { class: 'pbar-line' }, topName, topRating), h('div', { class: 'pbar-line pbar-sub' }, topInfo)));
  const youRating = h('span', { class: 'pbar-rating' });
  const youDelta = h('span', { class: 'pz-delta' });
  const turnText = h('span', { class: 'pill-text' });
  const turnPill = h('div', { class: 'pbar-pill' }, h('span', { class: 'pill-dot turn-dot', 'aria-hidden': 'true' }), turnText);
  const bottomBar = h('div', { class: 'pbar pbar-bottom' }, h('div', { class: 'pbar-av' }, avatar(null, 40)),
    h('div', { class: 'pbar-info' }, h('div', { class: 'pbar-line' }, h('span', { class: 'pbar-name', text: t('bar.you') }), youRating), h('div', { class: 'pbar-line pbar-sub' }, youDelta)),
    turnPill);
  const boardWrap = h('div', { class: 'board-wrap' }, board.el);
  const boardCol = h('div', { class: 'board-col pz-col' }, topBar, h('div', { class: 'board-row' }, boardWrap), bottomBar);

  /* ---------- panel: puzzle tab ---------- */
  const ratingVal = h('strong', { class: 'pz-rating-val' });
  const ratingDelta = h('span', { class: 'pz-delta big' });
  const ratingRow = h('div', { class: 'pz-rating' }, h('span', { class: 'muted', text: t('pz.yourRating') }), h('div', { class: 'pz-rating-line' }, ratingVal, ratingDelta));

  const modeSeg = h('div', { class: 'seg pz-modes', role: 'radiogroup', 'aria-label': t('pz.modes'), style: { '--n': '4' } }, h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
  const modeBtns = MODES.map((m, i) => {
    const count = h('span', { class: 'mode-count' });
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'radio' }, h('span', { text: t(`pz.mode.${m}`) }), count);
    b._count = count;
    b.addEventListener('click', () => pz.setMode(m));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      const j = Math.max(0, Math.min(MODES.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      pz.setMode(MODES[j]); modeBtns[j].focus();
    });
    modeSeg.append(b);
    return b;
  });

  const status = h('div', { class: 'pz-status', 'aria-live': 'polite' });
  const assist = createAssistCard();

  // solution playback
  const solLine = h('ol', { class: 'sol-line', 'aria-label': t('pz.solutionAria') });
  const solPrev = h('button', { class: 'nav-btn', type: 'button', 'aria-label': t('pz.solPrev'), title: t('pz.solPrev') }, icon('prev', { size: 20 }));
  const solNext = h('button', { class: 'nav-btn', type: 'button', 'aria-label': t('pz.solNext'), title: t('pz.solNext') }, icon('next', { size: 20 }));
  solPrev.addEventListener('click', () => pz.solutionStep(-1));
  solNext.addEventListener('click', () => pz.solutionStep(1));
  const solution = h('section', { class: 'sec pz-solution', hidden: true },
    h('h3', { class: 'sec-title', text: t('pz.solution') }), solLine, h('div', { class: 'sol-nav' }, solPrev, solNext));

  // training settings
  const targetVal = h('output', { class: 'pz-target-val' });
  const slider = h('input', { class: 'pz-slider', type: 'range', min: '800', max: '2800', step: '50', 'aria-label': t('pz.targetAria') });
  let sliderTimer = null;
  slider.addEventListener('input', () => {
    setText(targetVal, slider.value);
    clearTimeout(sliderTimer);
    sliderTimer = setTimeout(() => pz.setTargetRating(Number(slider.value)), 250);
  });
  slider.addEventListener('keydown', (e) => e.stopPropagation());
  const minus = h('button', { class: 'stepper', type: 'button', 'aria-label': t('pz.minus'), text: '−' });
  const plus = h('button', { class: 'stepper', type: 'button', 'aria-label': t('pz.plus'), text: '+' });
  minus.addEventListener('click', () => pz.setTargetRating(Math.max(800, (ps.rating?.target || 1200) - 50)));
  plus.addEventListener('click', () => pz.setTargetRating(Math.min(2800, (ps.rating?.target || 1200) + 50)));
  const autoSw = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': t('pz.auto') }, h('span', { class: 'knob' }));
  autoSw.addEventListener('click', () => pz.setAutoRating(!(ps.rating?.auto)));
  const themeSel = h('select', { class: 'pz-select', 'aria-label': t('pz.theme') });
  themeSel.addEventListener('change', () => pz.setTheme(themeSel.value || null));
  const training = h('details', { class: 'pz-training' },
    h('summary', {}, icon('sliders', { size: 16 }), h('span', { text: t('pz.training') }), icon('chevronDown', { size: 16, cls: 'hist-chev' })),
    h('div', { class: 'group' },
      h('div', { class: 'row stack' },
        h('div', { class: 'row-label pz-target-head' }, h('span', { text: t('pz.target') }), targetVal),
        h('div', { class: 'pz-target-ctl' }, minus, slider, plus)),
      h('div', { class: 'row' }, h('div', { class: 'row-label' }, h('span', { text: t('pz.auto') }), h('span', { class: 'row-sub', text: t('pz.autoSub') })), autoSw),
      h('div', { class: 'row stack' }, h('div', { class: 'row-label' }, h('span', { text: t('pz.theme') })), themeSel)));
  if (ui.pzTrainingOpen) training.open = true;
  training.addEventListener('toggle', () => { ui.pzTrainingOpen = training.open; });

  const weakBox = h('section', { class: 'sec pz-weakpoints', hidden: true });
  const tabPuzzle = h('div', { class: 'pane pz-pane' }, ratingRow, modeSeg, status, assist.el, solution, weakBox, training);

  /* ---------- panel: coach tab ---------- */
  const chat = createChat({
    mode: 'puzzle',
    ask: (text) => pz.askCoach(text, explorer.snapshot()),
    stop: () => pz.stopCoach(),
    clear: () => pz.clearChat(),
    onFocusChange: (f) => ctx.onInputFocus?.(f),
  });
  const tabCoach = h('div', { class: 'pane pz-pane' }, chat.el);

  /* ---------- panel: stats tab ---------- */
  const tabStats = h('div', { class: 'pane pz-pane' });

  const tabs = [
    { id: 'puzzle', label: t('pz.tabPuzzle'), el: tabPuzzle },
    { id: 'coach', label: t('pz.tabCoach'), el: tabCoach },
    { id: 'stats', label: t('pz.tabStats'), el: tabStats },
  ];
  const tabBar = h('div', { class: 'seg panel-tabs', role: 'tablist', 'aria-label': t('pz.panel'), style: { '--n': '3' } }, h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
  const tabBtns = new Map();
  const body = h('div', { class: 'panel-body' });
  tabs.forEach((tb, i) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'tab', id: `pztab-${tb.id}`, 'aria-controls': `pzpane-${tb.id}` }, h('span', { text: tb.label }));
    b.addEventListener('click', () => setTab(tb.id));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3];
      setTab(n.id); tabBtns.get(n.id).focus();
    });
    tabBtns.set(tb.id, b);
    tabBar.append(b);
    tb.el.id = `pzpane-${tb.id}`;
    tb.el.setAttribute('role', 'tabpanel');
    tb.el.setAttribute('aria-labelledby', `pztab-${tb.id}`);
    body.append(tb.el);
  });

  /* ---------- footer ---------- */
  const act = (ic, label, fn, cls = '') => {
    const lab = h('span', { text: label });
    const b = h('button', { class: `act ${cls}`, type: 'button' }, icon(ic, { size: 20 }), lab);
    b._label = lab;
    b.addEventListener('click', fn);
    return b;
  };
  const bAdvice = act('bulb', t('act.advice'), () => pz.requestAdvice(), 'act-hint');
  const bRetry = act('retry', t('pz.retry'), () => pz.retry());
  const bSolution = act('eye', t('pz.solution'), () => pz.showSolution());
  const bNext = act('next', t('pz.next'), () => pz.next(), 'act-primary');
  const navBtn = (ic, label, fn) => {
    const b = h('button', { class: 'nav-btn', type: 'button', 'aria-label': label, title: label }, icon(ic, { size: 22 }));
    b.addEventListener('click', fn);
    return b;
  };
  const navFirst = navBtn('first', t('navb.first'), () => { if (!explorer.nav('first')) pz.goTo(0); });
  const navPrev = navBtn('prev', t('navb.prev'), () => { if (!explorer.nav('prev')) pz.step(-1); });
  const navNext = navBtn('next', t('navb.next'), () => { if (!explorer.nav('next')) pz.step(1); });
  const navLast = navBtn('last', t('pz.navLast'), () => { if (!explorer.nav('last')) pz.goTo(null); });
  const foot = h('div', { class: 'panel-foot pz-foot' }, h('div', { class: 'nav-row' }, navFirst, navPrev, navNext, navLast),
    h('div', { class: 'actions' }, bAdvice, bRetry, bSolution, bNext));

  const panel = h('aside', { class: 'panel', 'aria-label': t('pz.panel') }, h('div', { class: 'game-panel' }, h('div', { class: 'panel-head' }, tabBar), explorer.el, body, foot));
  const el = h('div', { class: 'stage pz-stage' }, boardCol, panel);

  function setTab(id) { ui.pzTab = id; render(ps); }

  /* ---------- status card ---------- */
  function statusCard(p) {
    const puzzle = p.puzzle;
    const side = puzzle?.playerColor === 'b' ? t('pz.sideBlack') : t('pz.sideWhite');
    const prog = p.progress || { done: 0, total: 0 };
    const dots = () => h('div', { class: 'pz-dots', 'aria-hidden': 'true' }, Array.from({ length: prog.total || 0 }, (_, i) =>
      h('i', { class: i < prog.done ? 'done' : i === prog.done && !OVER.has(p.status) ? 'cur' : '' })));
    const progressLine = () => (prog.total ? h('div', { class: 'pz-progress' }, dots(), h('span', { text: t('pz.progress', { n: Math.min(prog.done + 1, prog.total), total: prog.total }) })) : null);
    const fb = p.feedback;
    const fbEl = fb && fb.text ? h('div', { class: `pz-feedback fb-${fb.kind}` },
      h('p', { text: fb.text }),
      fb.refutation?.san ? h('p', { class: 'muted', text: t('pz.refutation', { san: lsan(fb.refutation.san) }) }) : null) : null;
    const worked = () => (p.weak?.current ? h('p', { class: 'wp-worked' }, icon('target', { size: 15 }),
      h('span', { text: t(p.weak.own ? 'pz.workedOwn' : 'pz.workedSimilar', { name: p.weak.current.label }) })) : null);
    const themes = () => (puzzle?.themes?.length && puzzle.source !== 'mistake' ? h('div', { class: 'pz-themes' }, h('span', { class: 'drill-label', text: t('pz.themes') }),
      h('div', { class: 'theme-chips' }, puzzle.themes.map((th) => h('span', { class: 'theme-chip', text: themeName(th) })))) : null);

    const playOnBtn = () => (p.canPlayOn
      ? h('button', { class: 'btn btn-tinted btn-sm pz-playon', type: 'button', onclick: () => pz.playOn() }, t('pz.playOn'))
      : null);

    switch (p.status) {
      case 'sim': {
        const sim = p.sim || {};
        const text = sim.over ? t(`pz.sim.${sim.over}`) : sim.thinking ? t('pz.opponent') : t('pz.simText');
        return h('div', { class: 'pz-card' },
          h('div', { class: 'pz-card-head' },
            h('span', { class: `pz-turn ${puzzle?.playerColor === 'b' ? 'b' : 'w'}`, 'aria-hidden': 'true' }),
            h('div', {}, h('h3', { text: t('pz.simTitle') }), h('p', { class: 'muted', text }))),
          fbEl,
          h('button', { class: 'btn btn-tinted btn-sm pz-playon', type: 'button', onclick: () => pz.stopPlayOn() }, t('pz.simBack')));
      }
      case 'idle':
        return h('div', { class: 'empty' }, h('div', { class: 'empty-ic' }, icon('target', { size: 22 })),
          h('p', { class: 'empty-title', text: t('pz.idleTitle') }), h('p', { class: 'empty-text muted', text: t('pz.idleText') }),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => pz.open() }, t('pz.start')));
      case 'loading':
        return h('div', { class: 'empty' }, h('span', { class: 'spinner lg' }), h('p', { class: 'muted', text: t('pz.loading') }));
      case 'empty': {
        const txt = p.mode === 'review' ? 'pz.emptyReview' : p.mode === 'mistakes' ? 'pz.emptyMistakes' : p.mode === 'weak' ? 'pz.weakEmpty' : 'pz.emptyTheme';
        return h('div', { class: 'empty' }, h('div', { class: 'empty-ic' }, icon('check', { size: 22 })),
          h('p', { class: 'empty-title', text: t('pz.emptyTitle') }), h('p', { class: 'empty-text muted', text: t(txt) }),
          p.themeFilter ? h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => pz.setTheme(null) }, t('pz.clearTheme')) : null);
      }
      case 'error':
        return h('div', { class: 'eng-card is-error' }, h('div', { class: 'eng-ic' }, icon('warn', { size: 20 })),
          h('div', { class: 'eng-main' }, h('div', { class: 'eng-title', text: t('pz.errorTitle') }), p.error ? h('div', { class: 'eng-tech', text: p.error }) : null),
          h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => pz.open() }, icon('retry', { size: 16 }), t('engine.retry')));
      case 'solved':
        return h('div', { class: 'pz-card ok' },
          h('div', { class: 'pz-card-head' }, h('span', { class: 'pz-badge ok', 'aria-hidden': 'true' }, icon('check', { size: 18 })),
            h('div', {}, h('h3', { text: t('pz.solved') }), h('p', { class: 'muted', text: p.missed ? t('pz.missedNote') : t('pz.solvedText') }))),
          fbEl && fb.kind !== 'solved' ? fbEl : null, worked(), themes(), playOnBtn());
      case 'failed':
        return h('div', { class: 'pz-card bad' },
          h('div', { class: 'pz-card-head' }, h('span', { class: 'pz-badge bad', 'aria-hidden': 'true' }, icon('close', { size: 18 })),
            h('div', {}, h('h3', { text: t('pz.failed') }), h('p', { class: 'muted', text: t('pz.failedText') }))),
          fbEl, worked(), themes(), playOnBtn());
      default: { // solving, opponent, checking
        const head = p.status === 'opponent' ? t('pz.opponent') : p.status === 'checking' ? t('pz.checking') : t('pz.findBest', { side });
        return h('div', { class: 'pz-card' },
          h('div', { class: 'pz-card-head' },
            h('span', { class: `pz-turn ${puzzle?.playerColor === 'b' ? 'b' : 'w'}`, 'aria-hidden': 'true' }),
            h('div', {}, h('h3', { text: head }), progressLine())),
          fbEl,
          prog.done === 0 && !fb ? h('p', { class: 'pz-tip' }, icon('bulb', { size: 15 }), h('span', { text: t('pz.calcTip') })) : null);
      }
    }
  }

  /* ---------- weak points ---------- */
  function weakList(p, limit) {
    const w = p.weak || { points: [] };
    if (!w.points.length) return h('p', { class: 'muted', text: t('pz.weakEmpty') });
    return h('ul', { class: 'weak-points' }, w.points.slice(0, limit).map((point) => h('li', { class: w.focus === point.theme ? 'on' : '' },
      h('div', { class: 'wp-main' },
        h('strong', { text: point.label }),
        h('span', { class: 'muted small', text: [t(point.count === 1 ? 'pz.weakOnce' : 'pz.weakCount', { n: point.count }),
          point.solved + point.failed ? t('pz.themeRate', { solved: point.solved, attempted: point.solved + point.failed }) : null].filter(Boolean).join(' · ') })),
      h('span', { class: `wp-level ${point.level}`, text: t(`pz.level.${point.level}`) }),
      h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => { setTab('puzzle'); pz.trainWeak(point.theme); } }, t('pz.trainThis')))));
  }
  function renderWeak(p) {
    weakBox.replaceChildren(...[
      h('h3', { class: 'sec-title', text: t('pz.weakTitle') }),
      weakList(p, 6),
      p.weak?.focus ? h('button', { class: 'btn btn-plain btn-sm', type: 'button', onclick: () => pz.trainWeak(null) }, t('pz.weakAll')) : null,
    ].filter(Boolean));
  }

  /* ---------- stats tab ---------- */
  function renderStats(p) {
    const s = p.stats || { attempted: 0, solved: 0, streak: 0, bestStreak: 0, byTheme: [], history: [] };
    const stat = (label, value) => h('div', { class: 'stat' }, h('strong', { text: value }), h('span', { text: label }));
    const rate = s.attempted ? (s.solved / s.attempted) * 100 : null;
    const weak = (s.byTheme || []).filter((x) => x.attempted >= 2)
      .map((x) => ({ ...x, rate: x.solved / x.attempted }))
      .sort((a, b) => a.rate - b.rate || b.attempted - a.attempted).slice(0, 5);
    const hist = (s.history || []).slice(-12).reverse();
    const confirm = ui.pzResetConfirm;
    tabStats.replaceChildren(...[
      h('div', { class: 'stats pz-stats' },
        stat(t('pz.stats.attempted'), String(s.attempted)), stat(t('pz.stats.solved'), String(s.solved)),
        stat(t('pz.stats.rate'), rate == null ? '–' : `${fmtNum(rate, 0)}${document.documentElement.lang === 'fr' ? ' ' : ''}%`),
        stat(t('pz.stats.streak'), String(s.streak)), stat(t('pz.stats.best'), String(s.bestStreak))),
      h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('pz.weakTitle') }), weakList(p, 12)),
      h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('pz.weakest') }),
        weak.length ? h('ul', { class: 'weak-list pz-weak' }, weak.map((w) => h('li', {},
          h('div', { class: 'weak-line' }, h('span', { text: themeName(w.theme) }),
            h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => { pz.setMode('rated'); pz.setTheme(w.theme); setTab('puzzle'); } }, t('pz.trainThis'))),
          h('div', { class: 'weak-bar' }, h('i', { style: { width: `${Math.max(4, (1 - w.rate) * 100)}%` } })),
          h('span', { class: 'muted small', text: t('pz.themeRate', { solved: w.solved, attempted: w.attempted }) }))))
          : h('p', { class: 'muted', text: t('pz.weakestNone') })),
      h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('pz.history') }),
        hist.length ? h('ul', { class: 'games-list' }, hist.map((x) => h('li', { class: 'game-row' },
          h('div', { class: 'game-main' }, h('strong', { text: x.rating ? `${t('pz.puzzle')} ${x.rating}` : t('pz.fromGame') }), h('span', { class: 'muted', text: fmtDate(x.date) })),
          h('span', { class: `res-pill r-${x.result === 'solved' ? 'win' : 'loss'}`, text: t(x.result === 'solved' ? 'pz.res.solved' : 'pz.res.failed') }),
          h('span', { class: `pz-delta ${x.delta > 0 ? 'up' : x.delta < 0 ? 'down' : ''}`, text: signed(x.delta) || '·' }))))
          : h('p', { class: 'muted', text: t('pz.historyNone') })),
      h('div', { class: 'sec' }, confirm
        ? h('div', { class: 'confirm inline', role: 'alertdialog', 'aria-label': t('pz.resetQ') },
          h('span', { class: 'confirm-text' }, h('strong', { text: t('pz.resetQ') }), ' ', h('span', { class: 'muted', text: t('pz.resetNote') })),
          h('div', { class: 'confirm-actions' },
            h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { ui.pzResetConfirm = false; render(ps); } }, t('common.cancel')),
            h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => { ui.pzResetConfirm = false; pz.resetStats(); } }, t('reset.ok'))))
        : h('button', { class: 'btn btn-plain danger-text', type: 'button', onclick: () => { ui.pzResetConfirm = true; render(ps); } }, icon('trash', { size: 16 }), t('pz.resetStats'))),
    ]);
  }

  /* ---------- render ---------- */
  let statusSig = '';
  let statsSig = '';
  let solSig = '';
  let themesSig = '';
  let weakSig = '';

  function render(p) {
    ps = p || pz.getState();
    const puzzle = ps.puzzle;
    const over = OVER.has(ps.status);
    const tab = ui.pzTab || 'puzzle';
    const hist = ps.history || { index: 0, max: 0 };
    const looking = !ps.solution && hist.index < hist.max; // an older position is on the board

    // board
    const arrows = [];
    if (!looking && ps.assist?.stage >= 2 && ps.assist.hint?.from) arrows.push({ from: ps.assist.hint.from, to: ps.assist.hint.to, kind: 'hint' });
    if (ps.feedback?.refutation?.from) arrows.push({ from: ps.feedback.refutation.from, to: ps.feedback.refutation.to, kind: 'refute' });
    const orientation = ps.orientation || puzzle?.playerColor || 'w';
    // No engine opinion while the puzzle is unsolved.
    explorer.sync({ key: puzzle?.key ?? '', canStart: ps.status === 'solving' || over, engine: over || ps.status === 'sim', anchor });
    const tried = puzzle ? explorer.view() : null;
    const waiting = (ps.status === 'sim' || (ps.status === 'solving' && !looking)) && Object.keys(ps.legal || {}).length;
    board.update(tried ? { ...tried, orientation, highlightColor: null } : {
      fen: ps.fen || '8/8/8/8/8/8/8/8 w - - 0 1',
      orientation,
      legal: !puzzle || ps.status === 'loading' ? {} : waiting ? ps.legal : legalOf(ps.fen),
      lastMove: ps.lastMove, checkSquare: ps.checkSquare, arrows, badge: null,
    });

    // bars
    setText(topName, puzzle?.source === 'mistake' ? t('pz.fromGame') : t('pz.puzzle'));
    setText(topRating, puzzle?.rating ? `(${puzzle.rating})` : '');
    setText(topInfo, puzzle?.info || '');
    setText(youRating, ps.rating ? `(${ps.rating.user})` : '');
    const d = signed(ps.rating?.delta);
    setText(youDelta, d);
    youDelta.className = `pz-delta ${ps.rating?.delta > 0 ? 'up' : ps.rating?.delta < 0 ? 'down' : ''}`;
    const turnColor = (ps.fen || '').split(' ')[1] || puzzle?.playerColor || 'w';
    const turnLabel = looking ? t('pz.viewing') : ps.status === 'solved' ? t('pz.solved') : ps.status === 'failed' ? t('pz.failed') : puzzle ? t(turnColor === 'b' ? 'pz.blackToPlay' : 'pz.whiteToPlay') : '';
    setText(turnText, turnLabel);
    setHidden(turnPill, !turnLabel);
    toggleClass(bottomBar, 'is-active', ps.status === 'solving' && !looking);
    turnPill.dataset.turn = turnColor;

    // tabs
    const idx = tabs.findIndex((x) => x.id === tab);
    tabBar.style.setProperty('--i', String(Math.max(0, idx)));
    for (const tb of tabs) {
      const on = tb.id === tab;
      const b = tabBtns.get(tb.id);
      toggleClass(b, 'on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      setHidden(tb.el, !on);
    }

    // rating + modes
    setText(ratingVal, ps.rating ? String(ps.rating.user) : '–');
    setText(ratingDelta, d);
    ratingDelta.className = `pz-delta big ${ps.rating?.delta > 0 ? 'up' : ps.rating?.delta < 0 ? 'down' : ''}`;
    MODES.forEach((m, i) => {
      const on = ps.mode === m;
      toggleClass(modeBtns[i], 'on', on);
      modeBtns[i].setAttribute('aria-checked', String(on));
      modeBtns[i].tabIndex = on ? 0 : -1;
      if (on) modeSeg.style.setProperty('--i', String(i));
    });
    const due = ps.review?.due || 0;
    const mc = ps.mistakes?.count || 0;
    setText(modeBtns[1]._count, due ? String(due) : '');
    setText(modeBtns[2]._count, mc ? String(mc) : '');
    modeBtns[1].setAttribute('aria-label', `${t('pz.mode.review')}${due ? `, ${t('pz.dueCount', { n: due })}` : ''}`);

    // status
    const ss = JSON.stringify([ps.status, ps.mode, ps.themeFilter, puzzle?.key, puzzle?.themes, ps.progress, ps.feedback, ps.missed, ps.error, ps.sim, ps.canPlayOn, ps.weak?.current]);
    if (ss !== statusSig) { statusSig = ss; status.replaceChildren(statusCard(ps)); }
    assist.update(over ? null : ps.assist);
    setHidden(weakBox, ps.mode !== 'weak' || !ps.weak?.points.length);
    const wg = JSON.stringify([ps.mode, ps.weak?.points, ps.weak?.focus, document.documentElement.lang]);
    if (ps.mode === 'weak' && wg !== weakSig) { weakSig = wg; renderWeak(ps); }

    // solution
    const sol = ps.solution;
    setHidden(solution, !sol);
    if (sol) {
      const sg = JSON.stringify(sol);
      if (sg !== solSig) {
        solSig = sg;
        solLine.replaceChildren(...sol.line.map((m, i) => {
          const b = h('li', { class: `sol-mv${i < sol.index ? ' played' : ''}${i === sol.index - 1 ? ' current' : ''}`, text: lsan(m.san) });
          if (i === sol.index - 1) b.setAttribute('aria-current', 'step');
          return b;
        }));
        solPrev.disabled = sol.index <= 0;
        solNext.disabled = sol.index >= sol.line.length;
      }
    } else solSig = '';

    // training settings
    const tgt = ps.rating?.target || 1200;
    if (document.activeElement !== slider) { slider.value = String(tgt); setText(targetVal, String(tgt)); }
    minus.disabled = tgt <= 800;
    plus.disabled = tgt >= 2800;
    autoSw.setAttribute('aria-checked', String(!!ps.rating?.auto));
    const th = JSON.stringify([ps.themes, ps.themeFilter, document.documentElement.lang]);
    if (th !== themesSig) {
      themesSig = th;
      const opts = [h('option', { value: '', text: t('pz.allThemes') }),
        ...[...(ps.themes || [])].sort((a, b) => themeName(a).localeCompare(themeName(b))).map((x) => h('option', { value: x, text: themeName(x) }))];
      themeSel.replaceChildren(...opts);
      themeSel.value = ps.themeFilter || '';
    }

    // chat
    chat.update(ps.chat);

    // stats
    if (tab === 'stats') {
      const sg = JSON.stringify([ps.stats, ps.weak, ui.pzResetConfirm, document.documentElement.lang]);
      if (sg !== statsSig) { statsSig = sg; renderStats(ps); }
    }

    // footer
    navFirst.disabled = navPrev.disabled = !puzzle || (!explorer.active && hist.index <= 0 && !ps.feedback?.refutation);
    navNext.disabled = navLast.disabled = !puzzle || (!explorer.active && hist.index >= hist.max);
    const solving = ps.status === 'solving';
    const stage = ps.assist?.stage || 0;
    bAdvice._label.textContent = stage >= 1 ? t('act.showMove') : t('act.advice');
    bAdvice.disabled = !solving || looking || stage >= 2 || !!ps.assist?.loading;
    toggleClass(bAdvice, 'loading', !!ps.assist?.loading);
    bRetry.disabled = !(over || ps.status === 'sim' || (ps.progress?.done > 0 && solving));
    bSolution.disabled = !puzzle || !!ps.solution || ps.status === 'loading' || ps.status === 'opponent';
    bNext.disabled = ps.status === 'loading';
    toggleClass(bNext, 'act-primary', over || ps.status === 'sim' || ps.status === 'empty' || ps.status === 'error');
  }

  return {
    el,
    render,
    onShow() { if (pz.getState().status === 'idle') pz.open(); },
    onKey(e) {
      if (!ps.puzzle) return false;
      if (e.key === 'ArrowLeft') { if (!explorer.nav('prev')) pz.step(-1); return true; }
      if (e.key === 'ArrowRight') { if (!explorer.nav('next')) pz.step(1); return true; }
      if (e.key === 'Home') { if (!explorer.nav('first')) pz.goTo(0); return true; }
      if (e.key === 'End') { if (!explorer.nav('last')) pz.goTo(null); return true; }
      return false;
    },
  };
}
