// Progress, Settings and About pages.
import { h, setText, toggleClass } from './dom.js';
import { icon } from './icons.js';
import { avatar } from './bars.js';
import { accuracyChart } from './chart.js';
import { topWeaknesses, average } from './util.js';
import { t, getLang, fmtNum, fmtPct, fmtDate } from './i18n.js';
import * as coachModule from '../coach.js';
import { langSwitch } from './setup.js';
import { patternList } from './analysisview.js';
const POWERS = ['auto', 'quiet', 'balanced', 'max'];

// weaknessLabel comes from the coach; old saved English sentences pass through unchanged.
const gamePatterns = (records) => (typeof coachModule.gamePatterns === 'function' ? coachModule.gamePatterns(records, getLang()) : null);
const weaknessLabel = (w) => (typeof coachModule.weaknessLabel === 'function' ? coachModule.weaknessLabel(w, getLang()) : w);
import { pieceSvg } from './pieces.js';

function pageShell(title, subtitle, cls = '') {
  const body = h('div', { class: 'page-body' });
  const el = h('div', { class: `page ${cls}`.trim() }, h('header', { class: 'page-head' }, h('h1', { class: 'large-title', text: title }), subtitle ? h('p', { class: 'muted page-sub', text: subtitle }) : null), body);
  return { el, body };
}

/* ---------------- Progress ---------------- */

export function createProgress(ctx) {
  const { el, body } = pageShell(t('progress.title'), t('progress.sub'));
  let sig = '';
  function update(st) {
    const p = st.profile || { games: 0, wins: 0, losses: 0, draws: 0, history: [] };
    const s1 = JSON.stringify([p, ctx.ui.resetConfirm, getLang()]);
    if (s1 === sig) return;
    sig = s1;
    if (!p.games && !(p.history || []).length) {
      body.replaceChildren(h('div', { class: 'card empty big' },
        h('div', { class: 'empty-ic' }, icon('chart', { size: 26 })),
        h('p', { class: 'empty-title', text: t('progress.emptyTitle') }),
        h('p', { class: 'empty-text muted', text: t('progress.emptyText') }),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => ctx.setView('play') }, t('progress.playGame'))));
      return;
    }
    const hist = p.history || [];
    const avg = average(hist.map((g) => g.accuracy));
    const stat = (label, value, cls = '') => h('div', { class: `stat ${cls}` }, h('strong', { text: value }), h('span', { text: label }));
    const weak = topWeaknesses(hist.map((g) => ({ ...g, weaknesses: (g.weaknesses || []).map(weaknessLabel) })), 6);
    const maxW = Math.max(1, ...weak.map((w) => w.count));
    const recent = hist.slice(-10).reverse();
    const confirm = ctx.ui.resetConfirm;
    body.replaceChildren(
      h('div', { class: 'stats' },
        stat(t('stat.games'), String(p.games)), stat(t('stat.wins'), String(p.wins), 'win'), stat(t('stat.losses'), String(p.losses), 'loss'), stat(t('stat.draws'), String(p.draws), 'draw'),
        stat(t('stat.avg'), avg == null ? '–' : fmtNum(avg, 1)),
        stat(t('stat.brilliant'), String(hist.reduce((sum, g) => sum + (g.counts?.brilliant || 0), 0)), 'brilliant')),
      h('div', { class: 'cards' },
        h('section', { class: 'card' },
          h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: t('progress.trend') }),
            h('div', { class: 'legend' }, h('span', { class: 'lg r-win' }, t('legend.win')), h('span', { class: 'lg r-loss' }, t('legend.loss')), h('span', { class: 'lg r-draw' }, t('legend.draw')))),
          accuracyChart(hist, { bots: ctx.bots })),
        h('section', { class: 'card' },
          h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: t('progress.weak') })),
          weak.length ? h('ul', { class: 'weak-list' }, weak.map((w) => h('li', {},
            h('div', { class: 'weak-line' }, h('span', { text: w.text }), h('span', { class: 'muted', text: t(w.count === 1 ? 'progress.game1' : 'progress.gameN', { n: w.count }) })),
            h('div', { class: 'weak-bar' }, h('i', { style: { width: `${(w.count / maxW) * 100}%` } })))))
            : h('p', { class: 'muted', text: t('progress.weakNone') }))),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: t('progress.recent') })),
        recent.length ? h('ul', { class: 'games-list' }, recent.map((g) => {
          const bot = g.source === 'import' ? null : ctx.bots.find((b) => b.id === g.botId);
          const opp = bot ? `${bot.name} (${bot.elo})` : g.opponent || g.record?.opponent || g.botId || '?';
          const av = bot ? avatar(bot, 34) : h('div', { class: 'avatar avatar-name av-black', style: { '--size': '34px' }, 'aria-hidden': 'true' }, h('span', { text: String(opp).trim()[0]?.toUpperCase() || '?' }));
          return h('li', { class: 'game-row' }, av,
            h('div', { class: 'game-main' }, h('strong', { text: opp }), h('span', { class: 'muted', text: [fmtDate(g.date), g.source === 'import' ? 'chess.com / PGN' : null].filter(Boolean).join(' · ') })),
            h('span', { class: `res-pill r-${g.result}`, text: t(`res.${g.result === 'win' || g.result === 'loss' ? g.result : 'draw'}`) }),
            h('span', { class: 'game-acc', text: fmtPct(g.accuracy, 1) }));
        })) : h('p', { class: 'muted', text: t('progress.noRecorded') })),
      (() => {
        const pats = gamePatterns(hist.map((g) => g.record).filter(Boolean));
        if (!pats) return h('span', { hidden: true });
        return h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title', text: t('progress.patterns') })),
          pats.length ? patternList(pats) : h('p', { class: 'muted', text: t('progress.patternsNone') }));
      })(),
      h('section', { class: 'card danger' },
        confirm
          ? h('div', { class: 'confirm', role: 'alertdialog', 'aria-label': t('reset.aria') },
            h('p', {}, h('strong', { text: t('reset.q') }), ' ', h('span', { class: 'muted', text: t(p.games === 1 ? 'reset.note1' : 'reset.noteN', { n: p.games }) })),
            h('div', { class: 'confirm-actions' },
              h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { ctx.ui.resetConfirm = false; ctx.rerender(); } }, t('common.cancel')),
              h('button', { class: 'btn btn-danger', type: 'button', onclick: () => { ctx.ui.resetConfirm = false; ctx.controller.resetProfile(); ctx.rerender(); } }, t('reset.ok'))))
          : h('button', { class: 'btn btn-plain danger-text', type: 'button', onclick: () => { ctx.ui.resetConfirm = true; ctx.rerender(); requestAnimationFrame(() => body.querySelector('.confirm .btn-secondary')?.focus()); } }, icon('trash', { size: 16 }), t('reset.btn'))));
  }
  return { el, update };
}

/* ---------------- Settings ---------------- */

function segmented(label, options, onPick) {
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, h('span', { class: 'seg-thumb', 'aria-hidden': 'true' }));
  const btns = options.map((o, i) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'radio', text: o.label });
    b.addEventListener('click', () => onPick(o.value));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      const j = Math.max(0, Math.min(options.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      onPick(options[j].value); btns[j].focus();
    });
    seg.append(b);
    return b;
  });
  seg.style.setProperty('--n', String(options.length));
  return {
    el: seg,
    set(value) {
      options.forEach((o, i) => {
        const on = o.value === value;
        toggleClass(btns[i], 'on', on);
        btns[i].setAttribute('aria-checked', String(on));
        btns[i].tabIndex = on ? 0 : -1;
        if (on) seg.style.setProperty('--i', String(i));
      });
    },
  };
}

function switchCtl(label, onToggle) {
  const b = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': label }, h('span', { class: 'knob' }));
  let val = false;
  b.addEventListener('click', () => onToggle(!val));
  return { el: b, set(v) { val = !!v; b.setAttribute('aria-checked', String(val)); } };
}

const BOARD_THEMES = [
  { value: 'green', a: '#ebecd0', b: '#739552' },
  { value: 'blue', a: '#dee3e6', b: '#8ca2ad' },
  { value: 'wood', a: '#f0d9b5', b: '#b58863' },
  { value: 'graphite', a: '#c9ccd1', b: '#6f737b' },
];

export function createSettings(ctx) {
  const { el, body } = pageShell(t('settings.title'), null, 'narrow');
  const set = (patch) => ctx.controller.setSettings(patch);
  const freq = segmented(t('freq.label'), [{ label: t('freq.auto'), value: 'auto' }, { label: '3', value: 3 }, { label: '5', value: 5 }, { label: '10', value: 10 }], (v) => set({ frequency: v }));
  const theme = segmented(t('set.theme'), [{ label: t('theme.system'), value: 'system' }, { label: t('theme.light'), value: 'light' }, { label: t('theme.dark'), value: 'dark' }], (v) => set({ theme: v }));
  const evalSw = switchCtl(t('set.eval'), (v) => set({ evalBar: v }));
  const badgeSw = switchCtl(t('set.badges'), (v) => set({ moveBadges: v }));
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('set.colors') });
  const swBtns = BOARD_THEMES.map((th) => {
    const mini = h('span', { class: 'swatch-board', 'aria-hidden': 'true', style: { '--a': th.a, '--b': th.b } }, h('i'), h('i'), h('i'), h('i'));
    const name = t(`boardTheme.${th.value}`);
    const b = h('button', { class: 'swatch', type: 'button', role: 'radio', 'aria-label': name }, mini, h('span', { class: 'swatch-label', text: name }));
    b.addEventListener('click', () => set({ boardTheme: th.value }));
    swatches.append(b);
    return [th.value, b];
  });
  const freqNote = h('p', { class: 'group-foot' });
  const claudeGroup = h('div', { class: 'group' });
  let claudeSig = '';
  function renderClaude() {
    const { state, source } = ctx.claude.status;
    const on = state === 'connected';
    const open = !on && !!ctx.ui.claudeHelp;
    const sig = `${state}|${source}|${open}`;
    if (sig === claudeSig) return;
    claudeSig = sig;
    const sub = on ? t(source === 'local' ? 'claude.viaComputer' : 'claude.viaSite') : t(`claude.why.${state}`);
    const info = on || state === 'checking' ? null : h('button', {
      class: 'icon-btn claude-info', type: 'button', 'aria-label': t('claude.how'), title: t('claude.how'), 'aria-expanded': String(open),
      onclick: () => { ctx.ui.claudeHelp = !open; renderClaude(); claudeGroup.querySelector('.claude-info')?.focus(); },
    }, icon('info', { size: 18 }));
    // The published page needs no installation: only the permission asked by claude.ai.
    const onSite = source !== 'local';
    const steps = onSite ? ['claude.site1', 'claude.site2', 'claude.site3'] : ['claude.step1', 'claude.step2', 'claude.step3', 'claude.step4'];
    const code = onSite ? {} : { 'claude.step1': 'npm install -g @anthropic-ai/claude-code', 'claude.step2': 'claude auth login' };
    claudeGroup.replaceChildren(...[
      h('div', { class: 'row' },
        h('div', { class: 'row-label' }, h('span', { text: 'Claude' }), h('span', { class: 'row-sub', text: sub })),
        h('div', { class: 'claude-state' },
          h('span', { class: `claude-pill ${on ? 'on' : state === 'checking' ? 'wait' : 'off'}`, role: 'status' }, h('i', { 'aria-hidden': 'true' }),
            t(on ? 'claude.connected' : state === 'checking' ? 'claude.checking' : 'claude.disconnected')),
          info)),
      open ? h('div', { class: 'claude-help' },
        h('strong', { text: t('claude.how') }),
        h('ol', {}, steps.map((k) => h('li', {}, h('span', { text: t(k) }), code[k] ? h('code', { text: code[k] }) : null))),
        onSite ? null : h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: () => ctx.claude.refresh() }, icon('retry', { size: 16 }), t('claude.recheck'))) : null,
    ].filter(Boolean));
  }
  const powerCtl = segmented(t('power.label'), POWERS.map((v) => ({ label: t(`power.${v}`), value: v })), (v) => set({ power: v }));
  const engineGroup = h('div', { class: 'group' });
  let engineSig = '';
  function renderEngine() {
    const { state, info, power } = ctx.native.status;
    const on = state === 'on';
    const sig = `${state}|${power}|${on ? JSON.stringify(info?.powers) : ''}`;
    if (sig === engineSig) return;
    engineSig = sig;
    const threads = on ? info.powers?.[power] ?? info.powers?.auto : 0;
    const sub = on ? t('engine.native', { cpu: info.cpu, n: threads, total: info.cores }) : t(`engine.why.${state}`);
    const gpu = on && info.gpus?.length ? t('engine.gpu', { gpu: info.gpus.join(', ') }) : null;
    engineGroup.replaceChildren(...[
      h('div', { class: 'row' },
        h('div', { class: 'row-label' }, h('span', { text: t('engine.row') }), h('span', { class: 'row-sub', text: sub })),
        h('span', { class: `claude-pill ${on ? 'on' : state === 'checking' ? 'wait' : 'off'}`, role: 'status' }, h('i', { 'aria-hidden': 'true' }),
          t(on ? 'engine.fast' : state === 'checking' ? 'claude.checking' : 'engine.builtin'))),
      on ? h('div', { class: 'row stack' }, h('div', { class: 'row-label' }, h('span', { text: t('power.label') }), h('span', { class: 'row-sub', text: t(`power.sub.${power}`, { n: threads }) })), powerCtl.el) : null,
      gpu ? h('p', { class: 'group-foot', text: gpu }) : null,
    ].filter(Boolean));
    if (on) powerCtl.set(power);
  }
  const row = (label, ctl, sub) => h('div', { class: 'row' }, h('div', { class: 'row-label' }, h('span', { text: label }), sub ? h('span', { class: 'row-sub', text: sub }) : null), ctl);
  body.append(
    ...(ctx.claude?.status ? [h('h2', { class: 'group-title', text: t('claude.group') }), claudeGroup] : []),
    ...(ctx.native ? [h('h2', { class: 'group-title', text: t('engine.group') }), engineGroup] : []),
    h('h2', { class: 'group-title', text: t('group.coach') }),
    h('div', { class: 'group' }, h('div', { class: 'row stack' }, h('div', { class: 'row-label' }, h('span', { text: t('freq.label') }), h('span', { class: 'row-sub', text: t('freq.sub') })), freq.el)),
    freqNote,
    h('h2', { class: 'group-title', text: t('group.board') }),
    h('div', { class: 'group' },
      row(t('set.eval'), evalSw.el, t('set.evalSub')),
      row(t('set.badges'), badgeSw.el, t('set.badgesSub')),
      h('div', { class: 'row stack' }, h('div', { class: 'row-label' }, h('span', { text: t('set.colors') })), swatches)),
    h('h2', { class: 'group-title', text: t('group.appearance') }),
    h('div', { class: 'group' },
      h('div', { class: 'row stack' }, h('div', { class: 'row-label' }, h('span', { text: t('set.language') })), langSwitch(ctx, 'lang-wide')),
      h('div', { class: 'row stack' }, h('div', { class: 'row-label' }, h('span', { text: t('set.theme') })), theme.el)),
  );
  function update(st) {
    if (ctx.claude?.status) renderClaude();
    if (ctx.native) renderEngine();
    const s1 = st.settings || {};
    freq.set(s1.frequency ?? 'auto');
    theme.set(s1.theme || 'system');
    evalSw.set(s1.evalBar !== false);
    badgeSw.set(s1.moveBadges !== false);
    for (const [v, b] of swBtns) { const on = v === (s1.boardTheme || 'green'); toggleClass(b, 'on', on); b.setAttribute('aria-checked', String(on)); }
    setText(freqNote, s1.frequency === 'auto' || s1.frequency == null ? t('freq.noteAuto') : t('freq.noteN', { n: s1.frequency }));
  }
  return { el, update };
}

/* ---------------- About ---------------- */

export function createAbout() {
  const { el, body } = pageShell(t('about.title'), null, 'narrow');
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
  const mark = h('div', { class: 'app-icon', 'aria-hidden': 'true' }, pieceSvg('wn'));
  body.append(
    h('section', { class: 'card about-hero' }, mark,
      h('div', {}, h('h2', { class: 'card-title', text: 'Chess Coach' }),
        h('p', { class: 'muted', text: t('about.tagline') }))),
    h('section', { class: 'card' }, h('h2', { class: 'card-title', text: t('about.how') }),
      h('ul', { class: 'about-list' },
        h('li', { text: t('about.how1') }),
        h('li', { text: t('about.how2') }),
        h('li', { text: t('about.how3') }),
        h('li', { text: t('about.how4') }))),
    h('section', { class: 'card' }, h('h2', { class: 'card-title', text: t('about.credits') }),
      h('ul', { class: 'credits' },
        h('li', {}, h('strong', { text: 'Camille Dassonneville' }), h('span', { class: 'muted' }, t('credit.author'), link('https://camille.dassonneville.fr', 'camille.dassonneville.fr'), ' · ', link('https://github.com/CamDass', 'GitHub'), '.')),
        h('li', {}, h('strong', { text: 'Lichess' }), h('span', { class: 'muted' }, t('credit.lichess'), link('https://database.lichess.org/#puzzles', 'database.lichess.org'), '.')),
        h('li', {}, h('strong', { text: 'Stockfish' }), h('span', { class: 'muted' }, t('credit.stockfish'), link('https://github.com/nmrugg/stockfish.js', 'stockfish.js'), '.')),
        h('li', {}, h('strong', { text: t('credit.piecesName') }), h('span', { class: 'muted' }, t('credit.pieces'), link('https://github.com/shaack/cm-chessboard', 'cm-chessboard'), t('credit.piecesBy'))),
        h('li', {}, h('strong', { text: 'chess.js' }), h('span', { class: 'muted' }, t('credit.chessjs'))))),
    h('section', { class: 'card' }, h('h2', { class: 'card-title', text: t('about.keyboard') }),
      h('ul', { class: 'about-list kbd-list' },
        h('li', {}, h('kbd', { text: '←' }), h('kbd', { text: '→' }), t('kbd.steps')),
        h('li', {}, h('kbd', { text: t('kbd.home') }), h('kbd', { text: t('kbd.end') }), t('kbd.ends')),
        h('li', {}, h('kbd', { text: 'F' }), t('kbd.flip')),
        h('li', {}, t('kbd.board1'), h('kbd', { text: t('kbd.enter') }), t('kbd.board2')))),
  );
  return { el, update() {} };
}
