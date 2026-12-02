// Chess Coach UI shell. mountApp(root, controller, { bots }) renders everything from state.
import { h, setText, setHidden, toggleClass, setAttr } from './dom.js';
import { icon } from './icons.js';
import { loadSprite } from './pieces.js';
import { Board } from './board.js';
import { CLASS_META } from './badges.js';
import { createPlayerBar, createEvalBar, coachAvatar } from './bars.js';
import { createSetup, createEngineCard } from './setup.js';
import { createCoachTab, bubbleContent, classPhrase, sevLabel } from './coachpanel.js';
import { createMoveList } from './moves.js';
import { createGameOver, createReviewTab } from './review.js';
import { createProgress, createSettings, createAbout } from './pages.js';
import { createModalRoot } from './modal.js';
import { brandMark } from './brand.js';
import { createPuzzleView } from './puzzleview.js';
import { createAnalysisView } from './analysisview.js';
import { createExplorer, legalOf } from './explore.js';
import { openExport } from './export.js';
import { t as tr, setLang, san as lsan } from './i18n.js';
import { normalizeLang, detectLang } from '../lang.js';

const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function mountApp(root, controller, { bots = [], puzzles = null, analysis = null, claude = null, evaluate = null, native = null } = {}) {
  loadSprite().catch(() => { /* glyph fallback via .cc-nosprite */ });

  const first = controller.getState();
  const savedBot = LS.get('cc.ui.bot');
  const ui = {
    view: 'play',
    tab: first.status === 'over' ? 'review' : 'coach',
    selectedBot: bots.some((b) => b.id === savedBot) ? savedBot : (first.botId && bots.some((b) => b.id === first.botId) ? first.botId : bots[Math.min(2, bots.length - 1)]?.id),
    side: ['w', 'b', 'random'].includes(LS.get('cc.ui.side')) ? LS.get('cc.ui.side') : 'w',
    overDismissed: null,
    resetConfirm: false,
    resignConfirm: false,
    adviceArrowId: null,
    seenAdvice: (first.advice || []).length,
    peekSeen: (first.advice || []).at?.(-1)?.id || null,
    noticeHidden: null,
    lastAsked: null,
    prevStatus: first.status,
    langPref: LS.get('cc.ui.lang'),
  };

  // The whole UI is rebuilt once when the language changes (no reload); ui state survives.
  const langOf = (st) => normalizeLang(st.settings?.lang || ui.langPref || detectLang());
  let shell = null;
  let shellLang = null;
  function renderAll(st) {
    const lang = langOf(st);
    if (!shell || lang !== shellLang) {
      shell?.destroy();
      setLang(lang);
      shellLang = lang;
      document.documentElement.lang = lang;
      shell = mountShell(root, controller, bots, ui, st, setLanguage, puzzles, analysis, claude, evaluate, native);
      if (puzzles) shell.renderPuzzles(puzzles.getState());
      if (analysis) shell.renderAnalysis(analysis.getState());
    }
    shell.render(st);
  }
  function setLanguage(lang) {
    const l = normalizeLang(lang);
    ui.langPref = l;
    LS.set('cc.ui.lang', l);
    controller.setSettings({ lang: l });
    renderAll(controller.getState());
    requestAnimationFrame(() => root.querySelector(`.view:not([hidden]) .seg-btn[lang="${l}"]`)?.focus({ preventScroll: true }));
  }
  const unsubscribe = controller.subscribe((st) => renderAll(st));
  const unsubClaude = claude?.subscribe?.(() => renderAll(controller.getState()));
  const unsubNative = native?.subscribe?.(() => renderAll(controller.getState()));
  const unsubPuzzles = puzzles?.subscribe?.((ps) => shell?.renderPuzzles(ps));
  const unsubAnalysis = analysis?.subscribe?.((as) => shell?.renderAnalysis(as));
  renderAll(first);
  return {
    destroy() { unsubscribe?.(); unsubClaude?.(); unsubNative?.(); unsubPuzzles?.(); unsubAnalysis?.(); shell?.destroy(); root.replaceChildren(); },
  };
}

function mountShell(root, controller, bots, ui, first, setLanguage, puzzles, analysis, claude, evaluate, native) {
  let state = first;

  const ctx = {
    controller: {
      ...controller,
      newGame: (o) => controller.newGame(o),
      askClaude: (id) => { ui.lastAsked = id; controller.askClaude(id); },
      dismissAdvice: controller.dismissAdvice ? (id) => controller.dismissAdvice(id) : null,
      goTo: (p) => controller.goTo(p),
      openSetup: () => { ui.view = 'play'; controller.openSetup(); },
      resetProfile: () => controller.resetProfile(),
      retryEngine: () => controller.retryEngine(),
      setSettings: (p) => controller.setSettings(p),
      askCoach: controller.askCoach ? (text) => controller.askCoach(text, explorer.snapshot()) : null, // with the board on screen
      stopCoach: () => controller.stopCoach?.(),
      clearChat: () => controller.clearChat?.(),
    },
    puzzles,
    analysis,
    claude,
    native,
    evaluate,
    settings: () => state.settings,
    openExport: (o) => openExport(modal, o),
    trainMistakes: () => { if (!puzzles) return; ui.pzTab = 'puzzle'; setView('puzzles'); if (puzzles.trainWeak) puzzles.trainWeak(null); else puzzles.setMode('mistakes'); },
    onInputFocus: (f) => toggleClass(app, 'kbd-open', f),
    bots,
    ui,
    rerender: () => render(state),
    setView: (v) => setView(v),
    setTab: (t) => setTab(t),
    selectBot: (id) => { ui.selectedBot = id; LS.set('cc.ui.bot', id); render(state); },
    selectSide: (v) => { ui.side = v; LS.set('cc.ui.side', v); render(state); },
    lastAsked: () => ui.lastAsked,
    onShow: (a) => showAdvice(a),
    setLang: (l) => setLanguage(l),
  };

  /* ---------- shell ---------- */
  const app = h('div', { class: 'cc-app' });
  const navItems = [
    { id: 'play', label: tr('nav.play'), ic: 'board' },
    ...(puzzles ? [{ id: 'puzzles', label: tr('nav.puzzles'), ic: 'target' }] : []),
    ...(analysis ? [{ id: 'analyze', label: tr('nav.analyze'), ic: 'bolt' }] : []),
    { id: 'progress', label: tr('nav.progress'), ic: 'chart' },
    { id: 'settings', label: tr('nav.settings'), ic: 'sliders' },
    { id: 'about', label: tr('nav.about'), ic: 'info' },
  ];
  const navBtns = new Map();
  const brand = h('div', { class: 'brand', 'aria-hidden': 'true' }, brandMark(36), h('span', { class: 'brand-name', text: 'Chess Coach' }));
  const nav = h('nav', { class: 'rail', 'aria-label': tr('nav.main') }, brand,
    h('div', { class: 'rail-items' }, navItems.map((n) => {
      const b = h('button', { class: 'rail-btn', type: 'button', 'data-view': n.id }, icon(n.ic, { size: 24 }), h('span', { class: 'rail-label', text: n.label }));
      b.addEventListener('click', () => setView(n.id));
      navBtns.set(n.id, b);
      return b;
    })));

  /* ---------- play view ---------- */
  const explorer = createExplorer({ evaluate, onChange: () => render(state) });
  const anchor = () => ({ fen: state.displayFen || state.fen, lastMove: state.lastMove });
  /** A real move when it is the player's turn; anything else tries an idea on the side. */
  function onBoardMove(m) {
    if (!explorer.active) {
      if (state.legal?.[m.from]?.some((x) => x.to === m.to)) return controller.move(m);
      // Replaying the game's own next move just steps forward.
      const at = state.viewPly == null ? (state.moves || []).length : state.viewPly;
      const following = state.moves?.[at];
      if (following && following.uci === m.from + m.to + (m.promotion ?? '')) {
        controller.goTo(at + 1 >= state.moves.length ? null : at + 1);
        return true;
      }
    }
    return explorer.move(m, anchor());
  }
  const board = new Board({ interactive: true, label: tr('board.label'), onMove: onBoardMove });
  const evalBar = createEvalBar();
  const topBar = createPlayerBar('top');
  const bottomBar = createPlayerBar('bottom');
  const engineOverlay = createEngineCard({ onRetry: () => controller.retryEngine() });
  const engineWrap = h('div', { class: 'board-overlay', hidden: true }, engineOverlay.el);
  const gameOver = createGameOver(ctx);
  const boardWrap = h('div', { class: 'board-wrap' }, board.el, engineWrap, gameOver.el);
  const peekText = h('span', { class: 'peek-text' });
  const peekTag = h('span', { class: 'peek-tag' });
  const peek = h('button', { class: 'coach-peek', type: 'button', title: tr('peek.open') },
    coachAvatar(34), h('span', { class: 'peek-main' }, peekTag, peekText), icon('chevron', { size: 16 }));
  peek.addEventListener('click', () => {
    setTab('coach');
    const lat = (state.advice || []).at(-1);
    ui.peekSeen = lat ? lat.id : null;
    requestAnimationFrame(() => panel.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  });
  const boardCol = h('div', { class: 'board-col' },
    topBar.el,
    h('div', { class: 'board-row' }, evalBar.el, boardWrap),
    bottomBar.el,
    peek);

  // panel
  const setup = createSetup(ctx);
  const coachTab = createCoachTab(ctx);
  const movesTab = createMoveList({
    onGoTo: (ply) => controller.goTo(ply >= state.moves.length ? null : ply),
    onExport: controller.exportPgn ? () => openExport(modal, { title: tr('ex.title'), text: controller.exportPgn() }) : null,
  });
  const reviewTab = createReviewTab(ctx);
  const tabDefs = [
    { id: 'coach', label: tr('tab.coach'), el: coachTab.el },
    { id: 'moves', label: tr('tab.moves'), el: movesTab.el },
    { id: 'review', label: tr('tab.review'), el: reviewTab.el },
  ];
  const tabBtns = new Map();
  const tabBar = h('div', { class: 'seg panel-tabs', role: 'tablist', 'aria-label': tr('tab.panel') }, h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
  const tabBody = h('div', { class: 'panel-body' });
  tabDefs.forEach((t) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': `pane-${t.id}` }, h('span', { text: t.label }), h('i', { class: 'tab-dot', 'aria-hidden': 'true', hidden: true }));
    b.addEventListener('click', () => setTab(t.id));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      const vis = tabDefs.filter((d) => !tabBtns.get(d.id).hidden);
      const i = vis.findIndex((d) => d.id === t.id);
      const n = vis[(i + (e.key === 'ArrowRight' ? 1 : vis.length - 1)) % vis.length];
      setTab(n.id); tabBtns.get(n.id).focus();
    });
    tabBtns.set(t.id, b);
    tabBar.append(b);
    t.el.id = `pane-${t.id}`;
    t.el.setAttribute('role', 'tabpanel');
    t.el.setAttribute('aria-labelledby', `tab-${t.id}`);
    t.el.classList.add('pane');
    tabBody.append(t.el);
  });

  const navBtn = (ic, label, fn) => {
    const b = h('button', { class: 'nav-btn', type: 'button', 'aria-label': label, title: label }, icon(ic, { size: 22 }));
    b.addEventListener('click', fn);
    return b;
  };
  const cur = () => (state.viewPly == null ? state.moves.length : state.viewPly);
  const goPrev = () => { if (!explorer.nav('prev') && cur() > 0) controller.goTo(cur() - 1); };
  const goNext = () => { if (!explorer.nav('next') && state.viewPly != null) controller.goTo(cur() + 1 >= state.moves.length ? null : cur() + 1); };
  const goFirst = () => { if (!explorer.nav('first') && state.moves.length) controller.goTo(0); };
  const goLast = () => { if (!explorer.nav('last') && state.viewPly != null) controller.goTo(null); };
  const btnFirst = navBtn('first', tr('navb.first'), goFirst);
  const btnPrev = navBtn('prev', tr('navb.prev'), goPrev);
  const btnNext = navBtn('next', tr('navb.next'), goNext);
  const btnLast = navBtn('last', tr('navb.last'), goLast);
  const navRow = h('div', { class: 'nav-row' }, btnFirst, btnPrev, btnNext, btnLast);

  const actBtn = (ic, label, fn, cls = '') => {
    const b = h('button', { class: `act ${cls}`, type: 'button' }, icon(ic, { size: 20 }), h('span', { text: label }));
    b.addEventListener('click', fn);
    return b;
  };
  const btnHint = actBtn('bulb', tr('act.advice'), () => (controller.requestAdvice ? controller.requestAdvice() : controller.requestHint()), 'act-hint');
  const btnUndo = actBtn('undo', tr('act.undo'), () => controller.undo());
  const btnFlip = actBtn('flip', tr('act.flip'), () => controller.flip(), 'act-flip');
  const btnResign = actBtn('flag', tr('act.resign'), () => { ui.resignConfirm = true; render(state); requestAnimationFrame(() => resignCancel.focus()); });
  const btnNew = actBtn('plus', tr('act.newBot'), () => ctx.controller.openSetup(), 'act-primary');
  const btnRematch = actBtn('retry', tr('act.rematch'), () => controller.newGame({ botId: state.botId, color: state.playerColor }));
  const btnExport = actBtn('share', tr('ex.export'), () => openExport(modal, { title: tr('ex.title'), text: controller.exportPgn?.() || '' }));
  const actions = h('div', { class: 'actions' }, btnHint, btnUndo, btnFlip, btnResign, btnExport, btnNew, btnRematch);
  const resignCancel = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { ui.resignConfirm = false; render(state); btnResign.focus(); } }, tr('common.cancel'));
  const resignOk = h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => { ui.resignConfirm = false; controller.resign(); } }, tr('act.resign'));
  const resignBox = h('div', { class: 'confirm inline', role: 'alertdialog', 'aria-label': tr('resign.aria'), hidden: true },
    h('span', { class: 'confirm-text' }, h('strong', { text: tr('resign.q') }), h('span', { class: 'muted', text: tr('resign.note') })),
    h('div', { class: 'confirm-actions' }, resignCancel, resignOk));
  const foot = h('div', { class: 'panel-foot' }, navRow, actions, resignBox);
  const gamePanel = h('div', { class: 'game-panel' }, h('div', { class: 'panel-head' }, tabBar), explorer.el, tabBody, foot);
  const panel = h('aside', { class: 'panel', 'aria-label': tr('panel.side') }, setup.el, gamePanel);

  const stage = h('div', { class: 'stage' }, boardCol, panel);
  const views = {
    play: h('section', { class: 'view view-play', 'aria-label': tr('nav.play') }, stage),
  };
  const puzzleView = puzzles ? createPuzzleView(ctx) : null;
  if (puzzleView) views.puzzles = h('section', { class: 'view view-puzzles', 'aria-label': tr('nav.puzzles'), hidden: true }, puzzleView.el);
  const analysisView = analysis ? createAnalysisView(ctx) : null;
  if (analysisView) views.analyze = h('section', { class: 'view view-analyze', 'aria-label': tr('nav.analyze'), hidden: true }, analysisView.el);
  const progress = createProgress(ctx);
  const settings = createSettings(ctx);
  const about = createAbout();
  views.progress = h('section', { class: 'view view-page', 'aria-label': tr('nav.progress'), hidden: true }, progress.el);
  views.settings = h('section', { class: 'view view-page', 'aria-label': tr('nav.settings'), hidden: true }, settings.el);
  views.about = h('section', { class: 'view view-page', 'aria-label': tr('nav.about'), hidden: true }, about.el);

  const toastText = h('span', { class: 'toast-text' });
  const toast = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true },
    icon('info', { size: 18 }), toastText,
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': tr('toast.dismiss'), onclick: () => { ui.noticeHidden = state.notice; render(state); } }, icon('close', { size: 16 })));
  let toastTimer = null;
  let toastFor = null;

  const main = h('main', { class: 'main' }, ...Object.values(views));
  app.append(nav, main, toast);
  root.replaceChildren(app);
  const modal = createModalRoot(app);

  /* ---------- behaviour ---------- */
  function setView(v) {
    if (ui.view === v) {
      // Tapping the Analysis tab again while a game is open starts a new analysis, like "Another game".
      if (v === 'analyze' && analysis && analysis.getState().status !== 'idle') {
        analysis.reset();
        main.scrollTop = 0;
      }
      return;
    }
    ui.view = v;
    if (v !== 'progress') ui.resetConfirm = false;
    render(state);
    const t = views[v]?.querySelector('.large-title');
    if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); }
    main.scrollTop = 0;
    if (v !== 'play') window.scrollTo?.(0, 0);
    if (v === 'puzzles') puzzleView?.onShow();
    if (v === 'analyze') analysisView?.onShow();
  }

  function setTab(t) {
    if (ui.view !== 'play') ui.view = 'play';
    ui.tab = t;
    render(state);
  }

  function showAdvice(a) {
    if (a.fen) {
      const mini = new Board({ interactive: false, label: tr('board.positionFor', { title: a.title }) });
      mini.update({ fen: a.fen, orientation: state.orientation || 'w', arrows: a.arrow ? [{ ...a.arrow, kind: 'advice' }] : [], animate: false });
      modal.open({
        title: a.title,
        cls: 'sheet-board',
        body: h('div', { class: 'preview' }, h('div', { class: 'preview-board' }, mini.el),
          a.summary ? h('p', { class: 'muted', text: a.summary }) : null,
          a.arrow ? h('p', { class: 'preview-legend' }, h('i', { class: 'lg-arrow', 'aria-hidden': 'true' }), tr('preview.legend', { from: a.arrow.from, to: a.arrow.to })) : null),
        actions: [{ label: tr('preview.done'), primary: true }],
      });
    } else if (a.arrow) {
      ui.adviceArrowId = ui.adviceArrowId === a.id ? null : a.id;
      ui.adviceArrowFen = state.displayFen;
      ui.view = 'play';
      render(state);
      if (matchMedia('(max-width: 760px)').matches) boardWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  const onKeyDown = (e) => {
    if (modal.isOpen()) return;
    const t = e.target;
    if (t && (t.closest?.('input, textarea, select, [contenteditable="true"], .b-squares, .seg, .bot-grid'))) return;
    if (ui.view === 'puzzles' && puzzleView && !e.altKey && !e.ctrlKey && !e.metaKey) { if (puzzleView.onKey(e)) e.preventDefault(); return; }
    if (ui.view === 'analyze' && analysisView && !e.altKey && !e.ctrlKey && !e.metaKey) { if (analysisView.onKey(e)) e.preventDefault(); return; }
    if (ui.view !== 'play' || state.status === 'setup') return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); goPrev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); goNext(); }
    else if (e.key === 'Home') { e.preventDefault(); goFirst(); }
    else if (e.key === 'End') { e.preventDefault(); goLast(); }
    else if (e.key === 'f' || e.key === 'F') { controller.flip(); }
  };
  document.addEventListener('keydown', onKeyDown);

  /* ---------- render ---------- */
  function render(st) {
    state = st;
    const status = st.status;

    // transitions
    if (status !== ui.prevStatus) {
      if (status === 'over') { ui.tab = 'review'; ui.resignConfirm = false; }
      if (status === 'playing' && ui.prevStatus !== 'playing') { ui.tab = 'coach'; ui.overDismissed = null; ui.resignConfirm = false; ui.adviceArrowId = null; }
      if (status === 'setup') { ui.resignConfirm = false; ui.view = 'play'; }
      ui.prevStatus = status;
    }
    if (status !== 'over' && ui.tab === 'review') ui.tab = 'coach';

    // theme
    const theme = st.settings?.theme || 'system';
    const de = document.documentElement;
    if (theme === 'system') { if (de.hasAttribute('data-theme')) de.removeAttribute('data-theme'); } else setAttr(de, 'data-theme', theme);
    setAttr(app, 'data-board', st.settings?.boardTheme || 'green');
    setAttr(app, 'data-status', status);
    setAttr(app, 'data-view', ui.view);

    // nav
    for (const [id, b] of navBtns) {
      toggleClass(b, 'on', ui.view === id);
      setAttr(b, 'aria-current', ui.view === id ? 'page' : null);
    }
    for (const [id, v] of Object.entries(views)) setHidden(v, ui.view !== id);

    // board
    const setupMode = status === 'setup';
    const orientation = setupMode ? (ui.side === 'b' ? 'b' : 'w') : (st.orientation || 'w');
    const moves = st.moves || [];
    const shownPly = st.viewPly == null ? moves.length : st.viewPly;
    const shown = shownPly > 0 ? moves[shownPly - 1] : null;
    const showBadges = st.settings?.moveBadges !== false;
    const cls = shown?.review?.classification;
    const arrows = [];
    if (st.hint && st.viewPly == null && status === 'playing') arrows.push({ from: st.hint.from, to: st.hint.to, kind: 'hint' });
    if (ui.adviceArrowId) {
      const a = (st.advice || []).find((x) => x.id === ui.adviceArrowId);
      if (a?.arrow && ui.adviceArrowFen === st.displayFen) arrows.push({ ...a.arrow, kind: 'advice' });
      else ui.adviceArrowId = null;
    }
    // The engine stays silent while a game is being played: exploring must not play it for you.
    explorer.sync({
      key: `${st.botId}|${st.playerColor}|${status === 'setup' ? 'setup' : moves[0]?.uci ?? ''}`,
      canStart: status === 'playing',
      engine: status === 'over',
      anchor,
    });
    const tried = setupMode ? null : explorer.view();
    const hostLegal = st.legal && Object.keys(st.legal).length ? st.legal : null;
    board.update(tried ? { ...tried, orientation, highlightColor: null } : {
      fen: st.displayFen || st.fen,
      orientation,
      legal: setupMode ? {} : hostLegal ?? legalOf(st.displayFen || st.fen),
      lastMove: st.lastMove,
      checkSquare: st.checkSquare,
      arrows,
      badge: showBadges && cls && shown ? { square: shown.to, cls } : null,
      highlightColor: showBadges && cls && CLASS_META[cls] ? hexA(CLASS_META[cls].color, 0.5) : null,
    });
    evalBar.update({
      evaluation: tried?.evaluation ?? st.evaluation, turn: (tried?.fen || st.displayFen || st.fen || '').split(' ')[1] || st.turn,
      orientation, visible: st.settings?.evalBar !== false && !setupMode,
    });
    toggleClass(app, 'no-eval', st.settings?.evalBar === false || setupMode);

    // bars
    const playerColor = setupMode ? (ui.side === 'b' ? 'b' : 'w') : (st.playerColor || 'w');
    const selBot = bots.find((b) => b.id === (setupMode ? ui.selectedBot : st.botId)) || null;
    const eng = st.engine || {};
    const barFor = (color) => {
      const isPlayer = color === playerColor;
      const active = status === 'playing' && st.turn === color && st.viewPly == null;
      const thinking = !isPlayer && st.botThinking;
      let label = '';
      if (status === 'playing') label = isPlayer ? (active ? tr('bar.yourMove') : '') : thinking ? tr('bar.thinking') : '';
      if (status === 'over' && st.result) label = st.result.winner === color ? tr('bar.winner') : st.result.winner ? '' : tr('bar.draw');
      const engineNote = !isPlayer && !setupMode && eng.status === 'loading' ? tr('bar.loading', { pct: `${Math.round((eng.progress || 0) * 100)}${shellLangIsFr() ? '\u202f' : ''}%` }) : '';
      return { who: isPlayer ? 'player' : 'bot', bot: selBot, color, captured: setupMode ? { w: [], b: [] } : st.captured, material: setupMode ? 0 : st.material || 0, active, thinking, label, engineNote };
    };
    const topColor = orientation === 'w' ? 'b' : 'w';
    topBar.update(barFor(topColor));
    bottomBar.update(barFor(topColor === 'w' ? 'b' : 'w'));

    // overlays
    const engBusy = status === 'playing' && (eng.status === 'loading' || eng.status === 'error');
    setHidden(engineWrap, !engBusy);
    if (engBusy) engineOverlay.update(eng);
    gameOver.update(st);

    // panel
    setHidden(setup.el, !setupMode);
    setHidden(gamePanel, setupMode);
    if (setupMode) setup.update(st);
    else {
      setHidden(tabBtns.get('review'), status !== 'over');
      const visTabs = tabDefs.filter((t) => t.id !== 'review' || status === 'over');
      tabBar.style.setProperty('--n', String(visTabs.length));
      visTabs.forEach((t, i) => { if (t.id === ui.tab) tabBar.style.setProperty('--i', String(i)); });
      for (const t of tabDefs) {
        const on = t.id === ui.tab;
        const b = tabBtns.get(t.id);
        toggleClass(b, 'on', on);
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        setHidden(t.el, !on);
      }
      const advCount = (st.advice || []).length;
      if (ui.tab === 'coach') ui.seenAdvice = advCount;
      if (advCount < ui.seenAdvice) ui.seenAdvice = advCount;
      setHidden(tabBtns.get('coach').querySelector('.tab-dot'), !(advCount > ui.seenAdvice));
      coachTab.update(st);
      movesTab.update(st);
      if (status === 'over' || ui.tab === 'review') reviewTab.update(st);

      // footer
      const playing = status === 'playing';
      const live = st.viewPly == null;
      btnFirst.disabled = !explorer.active && shownPly === 0;
      btnPrev.disabled = !explorer.active && shownPly === 0;
      btnNext.disabled = !explorer.active && live;
      btnLast.disabled = !explorer.active && live;
      const myTurn = playing && live && st.turn === st.playerColor;
      const stage = st.assist?.stage || 0;
      const advLoading = !!(st.assist?.loading || st.hintLoading);
      btnHint.lastChild.textContent = stage >= 1 ? tr('act.showMove') : tr('act.advice');
      btnHint.disabled = !myTurn || advLoading || stage >= 2 || !Object.keys(st.legal || {}).length;
      toggleClass(btnHint, 'loading', advLoading);
      btnUndo.disabled = !playing || !moves.some((m) => m.color === st.playerColor);
      for (const b of [btnHint, btnUndo, btnResign]) setHidden(b, !playing);
      for (const b of [btnNew, btnRematch]) setHidden(b, playing);
      setHidden(btnExport, playing || !controller.exportPgn || !moves.length);
      btnResign.disabled = !playing;
      setHidden(resignBox, !(playing && ui.resignConfirm));
      setHidden(actions, playing && ui.resignConfirm);
    }

    // mobile coach peek
    const latest = (st.advice || []).at(-1);
    const unseen = latest && latest.id !== ui.peekSeen && ui.tab !== 'coach';
    let peekSev = latest?.severity || 'info';
    const bc = bubbleContent(st);
    let peekLine = '';
    let tag = '';
    if (latest && (unseen || !(bc.kind === 'review' || bc.kind === 'hint' || bc.kind === 'typing'))) {
      tag = unseen ? tr('peek.new') : sevLabel(latest.severity);
      peekLine = latest.title;
    } else if (bc.kind === 'review') {
      tag = `${lsan(bc.review.san)} ${classPhrase(bc.review.classification, bc.review.label)}`;
      peekLine = bc.review.comment || '';
      peekSev = ['blunder', 'mistake', 'miss'].includes(bc.review.classification) ? 'critical' : bc.review.classification === 'inaccuracy' ? 'warning' : 'good';
    } else {
      tag = bc.kind === 'hint' ? tr('coach.hint') : tr('peek.coach');
      peekLine = bc.text || '';
      peekSev = bc.kind === 'hint' ? 'good' : 'info';
    }
    setText(peekTag, tag);
    setText(peekText, peekLine);
    setAttr(peek, 'data-sev', peekSev);
    toggleClass(peek, 'is-new', !!unseen);
    setHidden(peek, setupMode || ui.view !== 'play');

    // pages
    if (ui.view === 'progress') progress.update(st);
    if (ui.view === 'settings') settings.update(st);

    // notice
    const showNotice = !!st.notice && ui.noticeHidden !== st.notice;
    setHidden(toast, !showNotice);
    if (showNotice) {
      setText(toastText, st.notice);
      if (toastFor !== st.notice) {
        toastFor = st.notice;
        clearTimeout(toastTimer);
        const n = st.notice;
        toastTimer = setTimeout(() => { if (state.notice === n) { ui.noticeHidden = n; render(state); } }, 7000);
      }
    }
  }

  return {
    render,
    renderPuzzles: (ps) => { if (puzzleView) puzzleView.render(ps); },
    renderAnalysis: (as) => { if (analysisView) analysisView.render(as); },
    destroy() {
      document.removeEventListener('keydown', onKeyDown);
      clearTimeout(toastTimer);
      modal.close();
    },
  };
}

const shellLangIsFr = () => document.documentElement.lang === 'fr';
