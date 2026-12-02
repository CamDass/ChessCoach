// Two-column move list with classification badges; diffed, keeps scroll.
import { h, setText, toggleClass, setHidden } from './dom.js';
import { icon } from './icons.js';
import { badge } from './badges.js';
import { pieceSvg } from './pieces.js';
import { pairMoves, sanParts } from './util.js';
import { t, san as lsan } from './i18n.js';

function moveCell(m, showBadge, onClick) {
  const btn = h('button', { class: 'mv', type: 'button', 'aria-label': `${t(m.color === 'w' ? 'moves.white' : 'moves.black', { san: lsan(m.san) })}${m.review ? `, ${t(`cls.${m.review.classification}`)}` : ''}` });
  btn.addEventListener('click', () => onClick(m.ply));
  const { piece, rest } = sanParts(m.san);
  const san = h('span', { class: 'mv-san' });
  if (piece) san.append(pieceSvg(`${m.color}${piece}`, 'pc fig'));
  san.append(lsan(rest));
  if (showBadge && m.review) btn.append(badge(m.review.classification, { size: 16 }));
  btn.append(san);
  return btn;
}

export function createMoveList({ onGoTo, onExport = null }) {
  const list = h('ol', { class: 'movelist', 'aria-label': t('moves.aria') });
  const scroller = h('div', { class: 'moves-scroll' }, list);
  const empty = h('div', { class: 'empty' },
    h('div', { class: 'empty-ic' }, icon('list', { size: 22 })),
    h('p', { class: 'empty-title', text: t('moves.none') }),
    h('p', { class: 'empty-text muted', text: t('moves.noneText') }));
  const exportBtn = onExport ? h('button', { class: 'btn btn-tinted btn-sm moves-export', type: 'button', hidden: true }, icon('share', { size: 15 }), t('ex.export')) : null;
  if (exportBtn) exportBtn.addEventListener('click', () => onExport());
  const el = h('div', { class: 'tab-moves' }, scroller, empty, exportBtn);
  const rows = [];
  const cellSig = [];
  let lastCurrent = -1;

  function update(st) {
    const showBadges = st.settings?.moveBadges !== false;
    const pairs = pairMoves(st.moves || []);
    setHidden(empty, pairs.length > 0);
    setHidden(scroller, pairs.length === 0);
    if (exportBtn) setHidden(exportBtn, pairs.length === 0);
    while (rows.length > pairs.length) { rows.pop().el.remove(); cellSig.pop(); }
    pairs.forEach((p, i) => {
      let row = rows[i];
      if (!row) {
        const num = h('span', { class: 'mv-num', 'aria-hidden': 'true' });
        const w = h('div', { class: 'mv-cell' });
        const b = h('div', { class: 'mv-cell' });
        row = { el: h('li', { class: 'mv-row' }, num, w, b), num, w, b };
        rows.push(row); cellSig.push('');
        list.append(row.el);
      }
      setText(row.num, `${p.n}.`);
      const sig = [p.w, p.b].map((m) => (m ? `${m.ply}${m.san}${m.review?.classification || ''}` : '-')).join('/') + showBadges;
      if (sig !== cellSig[i]) {
        cellSig[i] = sig;
        row.w.replaceChildren(p.w ? moveCell(p.w, showBadges, onGoTo) : '');
        row.b.replaceChildren(p.b ? moveCell(p.b, showBadges, onGoTo) : '');
      }
    });
    const current = st.viewPly == null ? (st.moves || []).length : st.viewPly;
    let curEl = null;
    list.querySelectorAll('.mv.current').forEach((b) => { b.classList.remove('current'); b.removeAttribute('aria-current'); });
    if (current > 0) {
      const m = st.moves[current - 1];
      if (m) {
        const row = rows[Math.ceil(m.ply / 2) - 1];
        const cell = m.color === 'b' ? row?.b : row?.w;
        curEl = cell?.firstChild || null;
        if (curEl) { toggleClass(curEl, 'current', true); curEl.setAttribute('aria-current', 'step'); }
      }
    }
    if (current !== lastCurrent && curEl && scroller.offsetParent) {
      lastCurrent = current;
      const top = curEl.offsetTop - scroller.offsetTop;
      const bottom = top + curEl.offsetHeight;
      if (top < scroller.scrollTop + 4) scroller.scrollTop = Math.max(0, top - 8);
      else if (bottom > scroller.scrollTop + scroller.clientHeight - 4) scroller.scrollTop = bottom - scroller.clientHeight + 8;
    } else if (current !== lastCurrent) lastCurrent = current;
  }

  return { el, update };
}
