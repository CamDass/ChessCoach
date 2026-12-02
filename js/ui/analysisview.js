// "Analyze": import a finished game (chess.com link or PGN), then a full coach review.
import { h, s, setText, setHidden, toggleClass } from './dom.js';
import { icon } from './icons.js';
import { Board } from './board.js';
import { createEvalBar } from './bars.js';
import { createMoveList } from './moves.js';
import { createChat } from './chat.js';
import { createExplorer, legalOf } from './explore.js';
import { badge, CLASS_META } from './badges.js';
import { ring } from './review.js';
import { pieceSvg } from './pieces.js';
import { t, san as lsan, fmtNum, fmtDate } from './i18n.js';
import { scoreWin } from '../coach.js';

const REVIEW = new Set(['analyzing', 'done']);
const KIND_CLS = { mistake: 'mistake', blunder: 'blunder', miss: 'miss', opportunity: 'great', good: 'best', brilliant: 'brilliant' };

function initialOf(name) { return (String(name || '?').trim()[0] || '?').toUpperCase(); }
function nameAvatar(name, color) {
  return h('div', { class: `avatar avatar-name ${color === 'b' ? 'av-black' : 'av-white'}`, style: { '--size': '40px' }, 'aria-hidden': 'true' }, h('span', { text: initialOf(name) }));
}
function fmtClock(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60); const r = Math.floor(sec % 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
function resultText(r) { return r === '1/2-1/2' ? '½-½' : r || '*'; }
function gameTitle(hd) { return `${hd?.white || t('an.white')} – ${hd?.black || t('an.black')}`; }

/** Clickable win% graph (White's view). */
function evalGraph(evals, { current, moments, onPick, total = 0 }) {
  const pts = (evals || []).filter((e) => typeof e.win === 'number');
  const W = 320; const H = 84;
  // While the game is still being analysed, `total` keeps the horizontal scale fixed so the curve grows to the right.
  const maxPly = Math.max(1, total, ...pts.map((e) => e.ply));
  const x = (ply) => (ply / maxPly) * W;
  const y = (win) => H - (win / 100) * H;
  const svg = s('svg', { class: 'evalgraph', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': t('an.graphAria') });
  svg.append(s('rect', { x: 0, y: 0, width: W, height: H, class: 'eg-black' }));
  if (pts.length) {
    const end = total ? x(pts.at(-1).ply) : W;
    const line = [`M0 ${y(50)}`, ...pts.map((e) => `L${x(e.ply).toFixed(1)} ${y(e.win).toFixed(1)}`), `L${end.toFixed(1)} ${y(pts.at(-1).win).toFixed(1)}`];
    svg.append(s('path', { d: `${line.join(' ')} L${end.toFixed(1)} ${H} L0 ${H} Z`, class: 'eg-white' }));
  }
  svg.append(s('line', { x1: 0, x2: W, y1: H / 2, y2: H / 2, class: 'eg-mid' }));
  for (const m of moments || []) {
    const e = pts.find((p) => p.ply === m.ply);
    if (e) svg.append(s('circle', { cx: x(m.ply), cy: y(e.win), r: 3.2, class: `eg-dot k-${m.kind}` }));
  }
  if (current != null) svg.append(s('line', { x1: x(current), x2: x(current), y1: 0, y2: H, class: 'eg-cur' }));
  svg.addEventListener('click', (ev) => {
    const r = svg.getBoundingClientRect();
    onPick(Math.round(((ev.clientX - r.left) / r.width) * maxPly));
  });
  return svg;
}

/** PGN time control in seconds ("180", "600+5", "1/86400") in readable form; unknown formats stay as they are. */
function timeControlText(tc) {
  if (!tc) return null;
  const daily = /^1\/(\d+)$/.exec(tc);
  if (daily) return t('an.perMove', { n: Math.max(1, Math.round(Number(daily[1]) / 86400)) });
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc);
  if (!m) return tc;
  const base = Number(m[1]);
  const main = base >= 60 ? `${Math.floor(base / 60)} min${base % 60 ? ` ${base % 60} s` : ''}` : `${base} s`;
  return m[2] ? `${main} + ${m[2]} s` : main;
}

export function createAnalysisView(ctx) {
  const an = ctx.analysis;
  const ui = ctx.ui;
  let st = an.getState();

  /* =============== import screen =============== */
  const input = h('textarea', { class: 'an-input', rows: '5', placeholder: t('an.placeholder'), 'aria-label': t('an.inputLabel'), spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
  });
  input.addEventListener('focus', () => ctx.onInputFocus?.(true));
  input.addEventListener('blur', () => ctx.onInputFocus?.(false));
  const file = h('input', { type: 'file', accept: '.pgn,.txt,text/plain', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  const fileBtn = h('button', { class: 'btn btn-secondary', type: 'button' }, icon('download', { size: 16, cls: 'flip-y' }), t('an.file'));
  fileBtn.addEventListener('click', () => file.click());
  const readFile = (f) => {
    if (!f) return;
    f.text().then((txt) => an.importFile(txt, f.name), () => {});
  };
  file.addEventListener('change', () => { readFile(file.files?.[0]); file.value = ''; });
  const go = h('button', { class: 'btn btn-primary', type: 'button' }, t('an.import'));
  const submit = () => { const v = input.value.trim(); if (v) an.importText(v); };
  go.addEventListener('click', submit);
  const drop = h('div', { class: 'an-drop' }, input, h('p', { class: 'an-drop-hint muted', text: t('an.dropHint') }));
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => readFile(e.dataTransfer?.files?.[0]));

  const userInput = h('input', { class: 'an-user', type: 'text', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', placeholder: t('an.userPlaceholder'), 'aria-label': t('an.user'), 'aria-describedby': 'an-user-help' });
  userInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); findGames(); }
  });
  userInput.addEventListener('change', () => an.setUsername(userInput.value.trim()));
  userInput.addEventListener('focus', () => ctx.onInputFocus?.(true));
  userInput.addEventListener('blur', () => ctx.onInputFocus?.(false));

  const errorBox = h('div', { class: 'an-error', role: 'alert', hidden: true });

  /* ---------- favorite account ---------- */
  const favInput = h('input', { class: 'an-user', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: t('an.userPlaceholder'), 'aria-label': t('an.favTitle') });
  const saveFav = () => { ui.anFavEdit = false; an.setFavorite(favInput.value.trim()); renderFavorite(an.getState()); };
  favInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); saveFav(); }
  });
  favInput.addEventListener('focus', () => ctx.onInputFocus?.(true));
  favInput.addEventListener('blur', () => ctx.onInputFocus?.(false));
  const favoriteCard = h('section', { class: 'card an-favorite', 'aria-live': 'polite' });

  function renderFavorite(p) {
    const f = p.favorite || { name: '', status: 'idle' };
    const loading = f.status === 'loading';
    const editing = !f.name || ui.anFavEdit;
    const title = h('h2', { class: 'card-title', text: t('an.favTitle') });
    if (editing) {
      if (document.activeElement !== favInput) favInput.value = f.name;
      favoriteCard.replaceChildren(title,
        h('div', { class: 'an-user-row' }, favInput, h('button', { class: 'btn btn-primary', type: 'button', onclick: saveFav }, t('an.favSave'))),
        h('p', { class: 'muted an-help', text: t('an.favHelp') }));
      return;
    }
    favoriteCard.replaceChildren(...[
      title,
      h('div', { class: 'an-fav-head' }, nameAvatar(f.name, 'w'),
        h('div', { class: 'game-main' }, h('strong', { text: f.name }), h('span', { class: 'muted', text: 'chess.com' })),
        h('button', { class: 'btn btn-plain btn-sm', type: 'button', onclick: () => { ui.anFavEdit = true; renderFavorite(an.getState()); favInput.focus(); } }, t('an.favChange'))),
      h('button', { class: 'btn btn-primary btn-xl', type: 'button', disabled: loading, onclick: () => an.analyzeFavorite() },
        loading ? h('span', { class: 'spinner' }) : icon('bolt', { size: 18 }), t(loading ? 'an.loadingGames' : 'an.favAnalyze')),
      f.error ? h('div', { class: 'an-error', role: 'alert' }, h('div', { class: 'an-error-ic', 'aria-hidden': 'true' }, icon('warn', { size: 18 })),
        h('div', {}, h('p', { class: 'an-error-msg', text: f.error.message }),
          f.error.code === 'blocked' ? h('p', { class: 'muted', text: t('an.tip.blocked') }) : null)) : null,
    ].filter(Boolean));
  }

  /* ---------- my latest chess.com games ---------- */
  const findBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => findGames() }, t('an.findGames'));
  function findGames() {
    an.setUsername(userInput.value.trim());
    ui.anRecentAsked = true;
    an.loadRecent?.();
  }
  const recentBody = h('div', { class: 'an-recent-body', 'aria-live': 'polite' });
  const recentCard = h('section', { class: 'card an-recent' },
    h('h2', { class: 'card-title', text: t('an.recentTitle') }),
    h('div', { class: 'an-userbox' },
      h('label', { class: 'an-label', text: t('an.user') }),
      h('div', { class: 'an-user-row' }, userInput, findBtn),
      h('p', { id: 'an-user-help', class: 'muted an-help', text: t('an.userHelp') })),
    recentBody);

  function renderRecent(p) {
    const r = p.recent || { status: 'idle', games: [], hasMore: false };
    const loading = r.status === 'loading';
    findBtn.disabled = loading;
    const rows = r.games.map((g) => {
      const white = g.color === 'w';
      const b = h('button', { class: 'an-lib-open', type: 'button', onclick: () => an.openRecent(g.url) },
        nameAvatar(white ? g.black : g.white, white ? 'b' : 'w'),
        h('div', { class: 'game-main' },
          h('strong', { text: `${white ? g.black : g.white}${(white ? g.blackElo : g.whiteElo) ? ` (${white ? g.blackElo : g.whiteElo})` : ''}` }),
          h('span', { class: 'muted', text: [g.endTime ? fmtDate(new Date(g.endTime).toISOString()) : null, g.timeClass ? t(`an.tc.${g.timeClass}`) : null,
            t(white ? 'an.white' : 'an.black'), g.analyzed ? t('an.analyzed') : null].filter(Boolean).join(' · ') })),
        h('span', { class: `res-pill r-${g.outcome}`, text: t(`res.${g.outcome}`) }),
        icon('chevron', { size: 16 }));
      return h('li', { class: 'game-row an-lib-row' }, b);
    });
    recentBody.replaceChildren(...[
      rows.length ? h('ul', { class: 'games-list' }, rows) : null,
      r.status === 'ready' && !rows.length ? h('p', { class: 'muted', text: t('an.noRecent') }) : null,
      r.error ? h('div', { class: 'an-error', role: 'alert' }, h('div', { class: 'an-error-ic', 'aria-hidden': 'true' }, icon('warn', { size: 18 })),
        h('div', {}, h('p', { class: 'an-error-msg', text: r.error.message }),
          r.error.code === 'blocked' ? h('p', { class: 'muted', text: t('an.tip.blocked') }) : null)) : null,
      loading ? h('div', { class: 'an-busy' }, h('span', { class: 'spinner' }), h('span', { text: t('an.loadingGames') })) : null,
      r.hasMore && !loading ? h('button', { class: 'btn btn-secondary an-more', type: 'button', onclick: () => an.loadMoreRecent() }, t('an.more')) : null,
    ].filter(Boolean));
  }
  const busy = h('div', { class: 'an-busy', hidden: true }, h('span', { class: 'spinner' }), h('span', { text: t('an.importing') }));
  const chooseBox = h('section', { class: 'card an-choose', hidden: true });
  const readyBox = h('section', { class: 'card an-ready', hidden: true });
  const library = h('section', { class: 'card an-library' });

  const importCard = h('section', { class: 'card an-import' },
    h('h2', { class: 'card-title', text: t('an.importTitle') }),
    h('p', { class: 'muted an-sub', text: t('an.importSub') }),
    drop,
    h('div', { class: 'an-row' }, go, fileBtn, file),
    busy, errorBox,
    h('details', { class: 'an-how' },
      h('summary', {}, icon('info', { size: 16 }), h('span', { text: t('an.howTitle') }), icon('chevronDown', { size: 16, cls: 'hist-chev' })),
      h('ol', {}, h('li', { text: t('an.how1') }), h('li', { text: t('an.how2') }), h('li', { text: t('an.how3') }), h('li', { text: t('an.how4') }))));

  const importPage = h('div', { class: 'page an-page' },
    h('header', { class: 'page-head' }, h('h1', { class: 'large-title', text: t('an.title') }), h('p', { class: 'muted page-sub', text: t('an.sub') })),
    h('div', { class: 'page-body' }, favoriteCard, recentCard, importCard, chooseBox, readyBox, library));

  /* =============== review screen =============== */
  const explorer = createExplorer({ evaluate: ctx.evaluate, onChange: () => render(st) });
  /** Any move can be tried at any moment, also while the game is being analysed. */
  const board = new Board({
    interactive: true, label: t('board.label'),
    onMove: (m) => {
      const list = st.moves || [];
      const at = st.viewPly == null ? list.length : st.viewPly;
      if (!explorer.active && list[at]?.uci === m.from + m.to + (m.promotion ?? '')) {
        an.goTo(at + 1 >= list.length ? null : at + 1); // the game's own next move
        return true;
      }
      return explorer.move(m, { fen: st.fen, lastMove: st.lastMove });
    },
  });
  const evalBar = createEvalBar();
  const bar = (pos) => {
    const av = h('div', { class: 'pbar-av' });
    const name = h('span', { class: 'pbar-name' });
    const elo = h('span', { class: 'pbar-rating' });
    const sub = h('span', { class: 'pbar-adv' });
    const clock = h('span', { class: 'pill-text' });
    const pill = h('div', { class: 'pbar-pill clock' }, clock);
    const el = h('div', { class: `pbar pbar-${pos}` }, av, h('div', { class: 'pbar-info' }, h('div', { class: 'pbar-line' }, name, elo), h('div', { class: 'pbar-line pbar-sub' }, sub)), pill);
    let avSig = '';
    return {
      el,
      update({ color, hd, isPlayer, clockSec, active }) {
        const nm = (color === 'w' ? hd?.white : hd?.black) || t(color === 'w' ? 'an.white' : 'an.black');
        const sig = nm + color;
        if (sig !== avSig) { avSig = sig; av.replaceChildren(nameAvatar(nm, color)); }
        setText(name, nm);
        const e = color === 'w' ? hd?.whiteElo : hd?.blackElo;
        setText(elo, e ? `(${e})` : '');
        setText(sub, isPlayer ? t('an.youTag') : '');
        const c = fmtClock(clockSec);
        setText(clock, c);
        setHidden(pill, !c);
        toggleClass(el, 'is-active', !!active);
      },
    };
  };
  const topBar = bar('top');
  const bottomBar = bar('bottom');
  const boardWrap = h('div', { class: 'board-wrap' }, board.el);
  const boardCol = h('div', { class: 'board-col an-col' }, topBar.el, h('div', { class: 'board-row' }, evalBar.el, boardWrap), bottomBar.el);

  // panel tabs
  const reportPane = h('div', { class: 'pane an-report' });
  const movesList = createMoveList({ onGoTo: (ply) => { explorer.exit(); an.goTo(ply >= (st.moves || []).length ? null : ply); } });
  const chat = createChat({ mode: 'game', ask: (x) => an.askCoach(x, explorer.snapshot()), stop: () => an.stopCoach(), clear: () => an.clearChat(), onFocusChange: (f) => ctx.onInputFocus?.(f) });
  const coachPane = h('div', { class: 'pane tab-coach an-coach' }, chat.el);
  movesList.el.classList.add('pane');
  const tabs = [
    { id: 'report', label: t('an.tabReport'), el: reportPane },
    { id: 'moves', label: t('tab.moves'), el: movesList.el },
    { id: 'coach', label: t('tab.coach'), el: coachPane },
  ];
  const tabBar = h('div', { class: 'seg panel-tabs', role: 'tablist', 'aria-label': t('an.panel'), style: { '--n': '3' } }, h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
  const tabBtns = new Map();
  const body = h('div', { class: 'panel-body' });
  tabs.forEach((tb, i) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'tab', id: `antab-${tb.id}`, 'aria-controls': `anpane-${tb.id}` }, h('span', { text: tb.label }));
    b.addEventListener('click', () => { ui.anTab = tb.id; render(st); });
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3];
      ui.anTab = n.id; render(st); tabBtns.get(n.id).focus();
    });
    tabBtns.set(tb.id, b);
    tabBar.append(b);
    tb.el.id = `anpane-${tb.id}`;
    tb.el.setAttribute('role', 'tabpanel');
    tb.el.setAttribute('aria-labelledby', `antab-${tb.id}`);
    body.append(tb.el);
  });

  // footer
  const nb = (ic, label, fn) => { const b = h('button', { class: 'nav-btn', type: 'button', 'aria-label': label, title: label }, icon(ic, { size: 22 })); b.addEventListener('click', fn); return b; };
  const cur = () => (st.viewPly == null ? (st.moves || []).length : st.viewPly);
  const goPrev = () => { if (!explorer.nav('prev') && cur() > 0) an.goTo(cur() - 1); };
  const goNext = () => { if (!explorer.nav('next') && st.viewPly != null) an.goTo(cur() + 1 >= st.moves.length ? null : cur() + 1); };
  const goStart = () => { if (!explorer.nav('first')) an.goTo(0); };
  const goEnd = () => { if (!explorer.nav('last')) an.goTo(null); };
  const bFirst = nb('first', t('navb.first'), goStart);
  const bPrev = nb('prev', t('navb.prev'), goPrev);
  const bNext = nb('next', t('navb.next'), goNext);
  const bLast = nb('last', t('an.end'), goEnd);
  const act = (ic, label, fn, cls = '') => { const b = h('button', { class: `act ${cls}`, type: 'button' }, icon(ic, { size: 20 }), h('span', { text: label })); b.addEventListener('click', fn); return b; };
  const bExport = act('share', t('ex.export'), () => ctx.openExport({ title: gameTitle(st.game?.headers), text: an.exportPgn() }));
  const bTrain = act('target', t('an.train'), () => ctx.trainMistakes());
  const bNew = act('plus', t('an.new'), () => an.reset(), 'act-primary');
  const foot = h('div', { class: 'panel-foot an-foot' }, h('div', { class: 'nav-row' }, bFirst, bPrev, bNext, bLast), h('div', { class: 'actions' }, bExport, bTrain, bNew));
  const panel = h('aside', { class: 'panel', 'aria-label': t('an.panel') }, h('div', { class: 'game-panel' }, h('div', { class: 'panel-head' }, tabBar), explorer.el, body, foot));
  const reviewStage = h('div', { class: 'stage an-stage' }, boardCol, panel);

  const el = h('div', { class: 'an-root' }, importPage, reviewStage);

  /* =============== render helpers =============== */
  function renderError(err) {
    if (!err) { errorBox.hidden = true; return; }
    const tipKey = {
      blocked: 'an.tip.blocked', 'need-username': 'an.tip.needUser', 'not-found': 'an.tip.notFound', 'illegal-move': 'an.tip.illegal',
      'no-moves': 'an.tip.noMoves', empty: 'an.tip.empty', variant: 'an.tip.variant', 'custom-start': 'an.tip.variant',
      'in-progress': 'an.tip.inProgress', 'unsupported-link': 'an.tip.unsupported', 'too-large': 'an.tip.tooLarge', engine: 'an.tip.engine',
    }[err.code] || 'an.tip.failed';
    errorBox.replaceChildren(h('div', { class: 'an-error-ic', 'aria-hidden': 'true' }, icon('warn', { size: 18 })),
      h('div', {}, h('p', { class: 'an-error-msg', text: err.message || t('an.tip.failed') }), h('p', { class: 'muted', text: t(tipKey) })));
    errorBox.hidden = false;
  }

  function renderChoose(list) {
    chooseBox.replaceChildren(
      h('h2', { class: 'card-title', text: t('an.chooseTitle', { n: list.length }) }),
      h('ul', { class: 'games-list an-cands' }, list.map((c) => {
        const b = h('button', { class: 'an-cand', type: 'button' },
          h('div', { class: 'game-main' }, h('strong', { text: gameTitle(c.headers) }),
            h('span', { class: 'muted', text: [c.headers?.date ? fmtDate(c.headers.date) : null, t('an.plies', { n: c.plies }), c.headers?.event].filter(Boolean).join(' · ') })),
          h('span', { class: 'res-pill', text: resultText(c.headers?.result) }), icon('chevron', { size: 16 }));
        b.addEventListener('click', () => an.chooseGame(c.index));
        return h('li', {}, b);
      })));
  }

  function renderReady(p) {
    const hd = p.game?.headers || {};
    if (!ui.anSide || ui.anSideFor !== p.game?.id) { ui.anSide = p.guessedColor || p.playerColor || 'w'; ui.anSideFor = p.game?.id; }
    const seg = h('div', { class: 'seg seg-lg', role: 'radiogroup', 'aria-label': t('an.whichSide'), style: { '--n': '2', '--i': ui.anSide === 'b' ? '1' : '0' } }, h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
    ['w', 'b'].forEach((c) => {
      const on = ui.anSide === c;
      const nm = (c === 'w' ? hd.white : hd.black) || t(c === 'w' ? 'an.white' : 'an.black');
      const b = h('button', { class: `seg-btn${on ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(on) },
        h('span', { class: 'seg-art' }, pieceSvg(`${c}k`)), h('span', { class: 'an-side-name', text: nm }));
      b.addEventListener('click', () => { ui.anSide = c; renderReady(st); });
      seg.append(b);
    });
    const start = h('button', { class: 'btn btn-primary btn-xl', type: 'button' }, t('an.start'));
    start.addEventListener('click', () => an.analyze({ playerColor: ui.anSide }));
    // replaceChildren() prints null as text, so optional parts are filtered out.
    readyBox.replaceChildren(...[
      h('div', { class: 'an-game-head' },
        h('div', {}, h('h2', { class: 'card-title', text: gameTitle(hd) }),
          h('p', { class: 'muted', text: [hd.date ? fmtDate(hd.date) : null, hd.event, timeControlText(hd.timeControl), t('an.plies', { n: p.game?.moves?.length || 0 })].filter(Boolean).join(' · ') })),
        h('span', { class: 'res-pill big', text: resultText(hd.result) })),
      h('h3', { class: 'sec-title', text: t('an.whichSide') }),
      seg,
      p.guessedColor ? h('p', { class: 'muted an-help', text: t('an.guessed') }) : null,
      start,
      h('button', { class: 'btn btn-plain', type: 'button', onclick: () => an.reset() }, t('common.cancel')),
    ].filter(Boolean));
  }

  function renderLibrary(p) {
    const lib = p.library || [];
    const confirmId = ui.anDelete;
    library.replaceChildren(
      h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: t('an.library') })),
      lib.length ? h('ul', { class: 'games-list' }, lib.map((g) => {
        const res = g.result === 'win' ? 'r-win' : g.result === 'loss' ? 'r-loss' : '';
        const openBtn = h('button', { class: 'an-lib-open', type: 'button' },
          nameAvatar(g.playerColor === 'w' ? g.headers?.black : g.headers?.white, g.playerColor === 'w' ? 'b' : 'w'),
          h('div', { class: 'game-main' }, h('strong', { text: gameTitle(g.headers) }),
            h('span', { class: 'muted', text: [fmtDate(g.headers?.date || g.analyzedAt), typeof g.accuracy === 'number' ? `${t('ring.accuracy')} ${fmtNum(g.accuracy, 1)}` : null].filter(Boolean).join(' · ') })),
          h('span', { class: `res-pill ${res}`, text: g.result ? t(`res.${g.result}`) : resultText(g.headers?.result) }));
        openBtn.addEventListener('click', () => an.openSaved(g.id));
        const exp = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('ex.export'), title: t('ex.export') }, icon('share', { size: 15 }));
        exp.addEventListener('click', () => ctx.openExport({ title: gameTitle(g.headers), text: an.exportPgn(g.id) }));
        const del = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('an.delete'), title: t('an.delete') }, icon('trash', { size: 15 }));
        del.addEventListener('click', () => { ui.anDelete = g.id; renderLibrary(st); requestAnimationFrame(() => library.querySelector('.confirm .btn-secondary')?.focus()); });
        const row = h('li', { class: 'game-row an-lib-row' }, openBtn, exp, del);
        if (confirmId === g.id) {
          return h('li', { class: 'game-row' }, h('div', { class: 'confirm inline', role: 'alertdialog', 'aria-label': t('an.deleteQ') },
            h('span', { class: 'confirm-text' }, h('strong', { text: t('an.deleteQ') }), ' ', h('span', { class: 'muted', text: t('an.deleteNote') })),
            h('div', { class: 'confirm-actions' },
              h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { ui.anDelete = null; renderLibrary(st); } }, t('common.cancel')),
              h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => { ui.anDelete = null; an.deleteSaved(g.id); } }, t('an.delete')))));
        }
        return row;
      })) : h('p', { class: 'muted', text: t('an.libraryEmpty') }));
  }

  function renderReport(p) {
    const rep = p.report;
    const kids = [];
    if (p.status === 'analyzing') {
      const pr = p.progress || { done: 0, total: 0 };
      const frac = pr.total ? pr.done / pr.total : 0;
      kids.push(h('div', { class: 'an-progress', role: 'status' },
        h('div', { class: 'eng-row' }, h('strong', { text: t('an.analyzing') }), h('span', { class: 'eng-pct', text: t('an.progress', { done: pr.done, total: pr.total }) })),
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(pr.total || 0), 'aria-valuenow': String(pr.done || 0) },
          h('div', { class: 'progress-fill', style: { transform: `scaleX(${Math.max(0.02, frac)})` } })),
        h('p', { class: 'muted an-help', text: t('an.analyzingNote') }),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => an.cancel() }, t('common.cancel'))));
    }
    if (!rep) {
      // The curve is drawn as the moves are reviewed (the evaluation after each one, White's view).
      const live = (p.moves || []).filter((m) => m.review?.evalWhite).map((m) => ({ ply: m.ply, win: Math.round(scoreWin(m.review.evalWhite) * 10) / 10 }));
      if (live.length && p.status === 'analyzing') {
        kids.push(h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('an.graph') }),
          evalGraph(live, { current: null, moments: [], total: (p.moves || []).length, onPick: (ply) => an.goTo(ply >= p.moves.length ? null : ply) })));
      }
      reportPane.replaceChildren(...kids);
      return;
    }
    const sum = rep.summary || {};
    const pc = p.playerColor;
    // Headline + story: the coach's explanation is the centrepiece.
    kids.push(h('div', { class: 'an-coach-hero' },
      h('div', { class: 'coach-bubble' },
        h('div', { class: 'avatar avatar-coach', style: { '--size': '44px' }, 'aria-hidden': 'true' }, pieceSvg('wn', 'pc coach-pc')),
        h('div', { class: 'bubble an-story' },
          h('h2', { class: 'an-headline', text: rep.headline || '' }),
          ...(rep.story || []).map((para) => h('p', { text: para })),
          rep.opening?.text ? h('p', { class: 'an-opening' },
            // the text usually starts with the opening's name already
            rep.opening.name && rep.opening.text.startsWith(rep.opening.name) ? null : h('strong', { text: `${rep.opening.name || t('phase.opening')} · ` }),
            rep.opening.text) : null))));
    // Score
    const counts = sum.counts || {};
    kids.push(h('div', { class: 'rv-hero' },
      ring(sum.accuracy, 92),
      h('div', { class: 'rv-hero-text' },
        h('span', { class: 'eyebrow', text: t('an.yourGame', { side: t(pc === 'b' ? 'an.black' : 'an.white') }) }),
        sum.estimatedElo ? h('p', {}, h('span', { class: 'muted', text: t('review.rating') }), h('strong', { text: String(sum.estimatedElo) })) : null,
        h('div', { class: 'an-mini-counts' }, ['brilliant', 'great', 'best', 'inaccuracy', 'mistake', 'miss', 'blunder'].filter((c) => counts[c]).map((c) =>
          h('span', { class: `mini-count cls-${c}`, title: t(`cls.${c}`) }, badge(c, { size: 16 }), h('b', { text: String(counts[c]) })))))));
    // Both players side by side
    const opp = rep.opponent;
    if (opp && opp.accuracy != null) {
      const row = (who, color, summary, you) => h('div', { class: `an-vs-side${you ? ' you' : ''}` },
        h('span', { class: 'an-vs-name', text: who || t(color === 'b' ? 'an.black' : 'an.white') }),
        ring(summary.accuracy, 64),
        h('div', { class: 'an-mini-counts' }, ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'].filter((c) => summary.counts?.[c]).map((c) =>
          h('span', { class: `mini-count cls-${c}`, title: t(`cls.${c}`) }, badge(c, { size: 14 }), h('b', { text: String(summary.counts[c]) })))));
      const hd = p.game?.headers || {};
      kids.push(h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('an.bothPlayers') }),
        h('div', { class: 'an-vs' },
          row(t('an.you'), pc, sum, true),
          row(opp.name || hd[opp.color === 'w' ? 'white' : 'black'], opp.color, opp, false))));
    }
    // Graph
    if (rep.evals?.length) {
      kids.push(h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('an.graph') }),
        evalGraph(rep.evals, { current: p.viewPly == null ? (p.moves || []).length : p.viewPly, moments: rep.keyMoments, onPick: (ply) => an.goTo(ply >= p.moves.length ? null : ply) })));
    }
    // Key moments
    if (rep.keyMoments?.length) {
      kids.push(h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('an.moments') }),
        h('div', { class: 'an-moments' }, rep.keyMoments.map((m) => {
          const cls = KIND_CLS[m.kind] || 'good';
          const active = ui.anMoment === m.ply && p.viewPly === m.ply - 1;
          const card = h('article', { class: `km-card k-${m.kind}${active ? ' active' : ''}` },
            h('div', { class: 'km-head' }, badge(cls, { size: 20 }),
              h('strong', { text: m.title }),
              h('span', { class: 'muted km-ply', text: t('advice.move', { n: Math.ceil(m.ply / 2) }) })),
            m.text ? h('p', { text: m.text }) : null,
            m.why ? h('p', { class: 'km-why' }, h('span', { class: 'drill-label', text: t('an.why') }), h('span', { text: m.why })) : null,
            h('div', { class: 'advice-actions' },
              h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => { ui.anMoment = m.ply; an.goTo(Math.max(0, m.ply - 1)); } },
                icon('eye', { size: 15 }), m.better?.san ? t('an.showBetter', { san: lsan(m.better.san) }) : t('an.showPosition')),
              h('button', { class: 'btn btn-plain btn-sm', type: 'button', onclick: () => { ui.anMoment = null; an.goTo(m.ply); } }, t('an.seePlayed'))));
          return card;
        }))));
    }
    if (rep.timeNotes?.length) kids.push(h('section', { class: 'sec rv-list next' }, h('h3', { class: 'sec-title', text: t('an.time') }), h('ul', {}, rep.timeNotes.map((x) => h('li', { text: x })))));
    if (rep.patterns?.length) kids.push(h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('an.patterns') }), patternList(rep.patterns)));
    // What the badges mean, brilliant moves included
    kids.push(h('details', { class: 'an-legend' },
      h('summary', {}, icon('info', { size: 16 }), h('span', { text: t('an.legend') }), icon('chevronDown', { size: 16, cls: 'hist-chev' })),
      h('ul', {}, ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'].map((c) =>
        h('li', {}, badge(c, { size: 18 }), h('span', {}, h('strong', { text: t(`cls.${c}`) }), ' ', h('span', { class: 'muted', text: t(`cls.desc.${c}`) })))))));
    if (rep.lessons?.length) {
      kids.push(h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: t('an.lessons') }),
        h('div', { class: 'an-lessons' }, rep.lessons.map((l, i) => h('article', { class: 'lesson' },
          h('span', { class: 'lesson-n', text: String(i + 1) }),
          h('div', {}, h('h4', { text: l.title }), h('p', { text: l.text }),
            l.drill ? h('div', { class: 'drill' }, h('div', { class: 'drill-icon', 'aria-hidden': 'true' }, icon('target', { size: 18 })), h('div', {}, h('div', { class: 'drill-label', text: t('advice.tryThis') }), h('p', { text: l.drill }))) : null))))));
    }
    const mistakes = (rep.keyMoments || []).filter((m) => ['mistake', 'blunder', 'miss'].includes(m.kind)).length;
    if (mistakes && ctx.puzzles) {
      kids.push(h('button', { class: 'suggest an-train', type: 'button', onclick: () => ctx.trainMistakes() },
        h('span', { class: 'km-ic', 'aria-hidden': 'true' }, icon('target', { size: 18 })),
        h('span', { class: 'km-text' }, h('strong', { text: t('an.trainTitle') }), h('span', { class: 'muted', text: t('an.trainText', { n: mistakes }) })),
        icon('chevron', { size: 16 })));
    }
    reportPane.replaceChildren(...kids.filter(Boolean));
  }

  /* =============== render =============== */
  let reportSig = '';
  let libSig = '';
  let chooseSig = '';
  let readySig = '';
  let recentSig = '';
  let favSig = '';

  function render(p) {
    st = p || an.getState();
    const reviewMode = REVIEW.has(st.status) || (st.status === 'error' && st.report);
    setHidden(importPage, reviewMode);
    setHidden(reviewStage, !reviewMode);
    const mode = reviewMode ? 'review' : 'import';
    // Opening a game from the bottom of the list must show its board, not the middle of the review.
    if (el.dataset.mode && el.dataset.mode !== mode) window.scrollTo(0, 0);
    el.dataset.mode = mode;

    if (!reviewMode) {
      if (document.activeElement !== userInput) userInput.value = st.username || '';
      const importing = st.status === 'importing';
      setHidden(busy, !importing);
      go.disabled = importing;
      fileBtn.disabled = importing;
      renderError(st.status === 'error' || st.error ? st.error : null);
      if (st.error?.code === 'need-username' && ui.anFocusedErr !== st.error) { ui.anFocusedErr = st.error; requestAnimationFrame(() => userInput.focus()); }
      setHidden(importCard, st.status === 'choose' || st.status === 'ready');
      setHidden(recentCard, st.status === 'choose' || st.status === 'ready' || !an.loadRecent);
      setHidden(favoriteCard, st.status === 'choose' || st.status === 'ready' || !an.analyzeFavorite);
      const fs = JSON.stringify([st.favorite, document.documentElement.lang]);
      if (fs !== favSig) { favSig = fs; renderFavorite(st); }
      const gs = JSON.stringify([st.recent, document.documentElement.lang]);
      if (gs !== recentSig) { recentSig = gs; renderRecent(st); }
      setHidden(chooseBox, st.status !== 'choose');
      const cs = JSON.stringify([st.status, st.candidates, document.documentElement.lang]);
      if (st.status === 'choose' && cs !== chooseSig) { chooseSig = cs; renderChoose(st.candidates || []); }
      setHidden(readyBox, st.status !== 'ready');
      const rs = JSON.stringify([st.status, st.game?.id, st.guessedColor, document.documentElement.lang]);
      if (st.status === 'ready' && rs !== readySig) { readySig = rs; renderReady(st); }
      const ls = JSON.stringify([st.library, ui.anDelete, document.documentElement.lang]);
      if (ls !== libSig) { libSig = ls; renderLibrary(st); }
      return;
    }

    // board
    const moves = st.moves || [];
    const shownPly = st.viewPly == null ? moves.length : st.viewPly;
    const shown = shownPly > 0 ? moves[shownPly - 1] : null;
    const cls = shown?.review?.classification;
    const arrows = [];
    const km = ui.anMoment != null ? st.report?.keyMoments?.find((m) => m.ply === ui.anMoment) : null;
    if (km && st.viewPly === km.ply - 1) {
      const a = km.arrow || (km.better?.uci ? { from: km.better.uci.slice(0, 2), to: km.better.uci.slice(2, 4) } : null);
      if (a) arrows.push({ ...a, kind: 'best' });
    }
    const showBadges = ctx.settings()?.moveBadges !== false;
    // Moving to another position of the game leaves the variation behind.
    explorer.sync({ key: `${st.game?.id ?? ''}|${st.viewPly ?? 'end'}`, canStart: false, engine: true });
    const tried = explorer.view();
    board.update(tried ? { ...tried, orientation: st.orientation || st.playerColor || 'w', highlightColor: null } : {
      fen: st.fen, orientation: st.orientation || st.playerColor || 'w',
      legal: legalOf(st.fen), lastMove: st.lastMove, checkSquare: st.checkSquare, arrows,
      badge: showBadges && cls && shown ? { square: shown.to, cls } : null,
      highlightColor: showBadges && cls && CLASS_META[cls] ? `color-mix(in srgb, ${CLASS_META[cls].color} 50%, transparent)` : null,
    });
    const orientation = st.orientation || st.playerColor || 'w';
    evalBar.update({ evaluation: tried?.evaluation ?? st.evaluation, turn: (tried?.fen || st.fen || '').split(' ')[1] || 'w', orientation, visible: ctx.settings()?.evalBar !== false });
    toggleClass(el, 'no-eval', ctx.settings()?.evalBar === false);

    // bars + clocks at the displayed ply
    const hd = st.game?.headers || {};
    const clockFor = (color) => {
      for (let i = shownPly - 1; i >= 0; i--) if (moves[i]?.color === color && typeof moves[i].clock === 'number') return moves[i].clock;
      return null;
    };
    const turn = (st.fen || '').split(' ')[1];
    const topColor = orientation === 'w' ? 'b' : 'w';
    const botColor = topColor === 'w' ? 'b' : 'w';
    topBar.update({ color: topColor, hd, isPlayer: st.playerColor === topColor, clockSec: clockFor(topColor), active: turn === topColor });
    bottomBar.update({ color: botColor, hd, isPlayer: st.playerColor === botColor, clockSec: clockFor(botColor), active: turn === botColor });

    // tabs
    const tab = ui.anTab || 'report';
    tabBar.style.setProperty('--i', String(Math.max(0, tabs.findIndex((x) => x.id === tab))));
    for (const tb of tabs) {
      const on = tb.id === tab;
      const b = tabBtns.get(tb.id);
      toggleClass(b, 'on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      setHidden(tb.el, !on);
    }
    if (tab === 'report') {
      const sg = JSON.stringify([st.status, st.progress, st.report, st.viewPly, ui.anMoment, document.documentElement.lang]);
      if (sg !== reportSig) { reportSig = sg; renderReport(st); }
    }
    movesList.update({ moves, viewPly: st.viewPly, settings: ctx.settings() || {} });
    chat.update(st.chat);

    // footer
    bFirst.disabled = bPrev.disabled = !explorer.active && shownPly === 0;
    bNext.disabled = bLast.disabled = !explorer.active && st.viewPly == null;
    bExport.disabled = !st.game;
    bTrain.disabled = !ctx.puzzles || st.status !== 'done';
  }

  return {
    el,
    render,
    /** Lists the saved player's games the first time the screen is opened. */
    onShow() {
      const now = an.getState();
      if (!ui.anRecentAsked && now.username && now.recent?.status === 'idle') { ui.anRecentAsked = true; an.loadRecent(); }
    },
    onKey(e) {
      if (!REVIEW.has(st.status)) return false;
      if (e.key === 'ArrowLeft') { goPrev(); return true; }
      if (e.key === 'ArrowRight') { goNext(); return true; }
      if (e.key === 'Home') { goStart(); return true; }
      if (e.key === 'End') { goEnd(); return true; }
      return false;
    },
  };
}

/** Pattern list shared with the Progress screen. */
export function patternList(patterns) {
  return h('ul', { class: 'patterns' }, patterns.map((p) => h('li', { class: 'pattern' },
    h('div', { class: 'pattern-head' },
      h('strong', { text: p.title }),
      p.trend ? h('span', { class: `trend trend-${p.trend}`, text: t(`an.trend.${p.trend}`) }) : null),
    p.text ? h('p', { class: 'muted', text: p.text }) : null,
    !p.text && p.of ? h('span', { class: 'small muted', text: t('an.inGames', { n: p.games, of: p.of }) }) : null)));
}
