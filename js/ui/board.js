// Interactive chessboard: persistent DOM, diffed pieces, pointer drag + click-click,
// keyboard focus grid, SVG arrows, promotion picker, classification badge.
import { h, s, toggleClass, setAttr, reducedMotion } from './dom.js';
import { parseFen, diffPositions, displayPos, squareAt, FILES } from './util.js';
import { t } from './i18n.js';
import { pieceSvg } from './pieces.js';
import { badge as makeBadge, CLASS_META } from './badges.js';

const ARROW_COLORS = {
  user: 'rgba(255, 170, 0, 0.82)',
  hint: 'rgba(129, 182, 76, 0.9)',
  advice: 'rgba(72, 146, 255, 0.85)',
  best: 'rgba(129, 182, 76, 0.75)',
  refute: 'rgba(229, 72, 60, 0.85)',
};

export class Board {
  constructor({ interactive = true, label = 'Chessboard', onMove = null, coords = true } = {}) {
    this.interactive = interactive;
    this.onMove = onMove;
    this.orientation = 'w';
    this.fen = null;
    this.pieceMap = new Map(); // sq -> { el, code }
    this.legal = {};
    this.selected = null;
    this.drag = null;
    this.promo = null;
    this.userArrows = new Map();
    this.userMarks = new Set();
    this.rightStart = null;
    this.focusSq = 'e2';
    this.lastState = {};
    this.cellSig = new Array(64).fill('');

    this.el = h('div', { class: `board${interactive ? ' is-interactive' : ''}` });
    this.grid = h('div', { class: 'b-squares', role: interactive ? 'grid' : 'img', 'aria-label': label });
    this.cells = [];
    for (let row = 0; row < 8; row++) {
      const rowEl = h('div', { role: interactive ? 'row' : null, class: 'b-row' });
      for (let col = 0; col < 8; col++) {
        const cell = h('div', {
          class: `sq ${(row + col) % 2 ? 'dark' : 'light'}`,
          role: interactive ? 'gridcell' : null,
          tabindex: interactive ? '-1' : null,
          style: { gridRow: String(row + 1), gridColumn: String(col + 1) },
        });
        cell._row = row; cell._col = col;
        cell._rank = h('span', { class: 'co co-r', 'aria-hidden': 'true' });
        cell._file = h('span', { class: 'co co-f', 'aria-hidden': 'true' });
        if (coords) {
          if (col === 0) cell.append(cell._rank);
          if (row === 7) cell.append(cell._file);
        }
        rowEl.append(cell);
        this.cells.push(cell);
      }
      this.grid.append(rowEl);
    }
    this.piecesLayer = h('div', { class: 'b-pieces', 'aria-hidden': 'true' });
    this.arrowSvg = s('svg', { class: 'b-arrows', viewBox: '0 0 8 8', 'aria-hidden': 'true' });
    this.badgeEl = h('div', { class: 'b-badge', 'aria-hidden': 'true', hidden: true });
    this.promoEl = h('div', { class: 'b-promo', hidden: true });
    this.el.append(this.grid, this.piecesLayer, this.arrowSvg, this.badgeEl, this.promoEl);

    if (interactive) this.bindPointer();
    this.updateCoords();
  }

  /* ---------- public ---------- */

  update(st) {
    const prev = this.lastState;
    this.lastState = st;
    const orientationChanged = st.orientation !== this.orientation;
    if (orientationChanged) {
      this.orientation = st.orientation || 'w';
      this.updateCoords();
    }
    this.legal = st.legal || {};
    if (this.selected && !this.legal[this.selected]) this.select(null, false);

    if (st.fen !== this.fen || orientationChanged) {
      if (st.fen !== this.fen && this.drag) this.cancelDrag();
      if (st.fen !== this.fen && this.promo) this.closePromo(false);
      this.setPosition(st.fen, { animate: !orientationChanged && st.animate !== false });
    }
    if (st.fen !== prev.fen || orientationChanged) {
      // New position: user drawings go away, like on most boards.
      if (st.fen !== prev.fen) { this.userArrows.clear(); this.userMarks.clear(); }
    }
    this.renderSquares();
    this.renderArrows();
    this.renderBadge();
  }

  clearUserDrawings() {
    this.userArrows.clear();
    this.userMarks.clear();
    this.renderSquares();
    this.renderArrows();
  }

  /* ---------- geometry ---------- */

  cellOf(sq) {
    const { col, row } = displayPos(sq, this.orientation);
    return this.cells[row * 8 + col];
  }

  squareOfCell(cell) { return squareAt(cell._col, cell._row, this.orientation); }

  squareFromPoint(x, y) {
    const r = this.el.getBoundingClientRect();
    const col = Math.floor(((x - r.left) / r.width) * 8);
    const row = Math.floor(((y - r.top) / r.height) * 8);
    return squareAt(col, row, this.orientation);
  }

  place(el, sq) {
    const { col, row } = displayPos(sq, this.orientation);
    el.style.transform = `translate(${col * 100}%, ${row * 100}%)`;
  }

  updateCoords() {
    for (const cell of this.cells) {
      const sq = this.squareOfCell(cell);
      cell._rank.textContent = sq[1];
      cell._file.textContent = sq[0];
      cell.dataset.sq = sq;
    }
  }

  /* ---------- pieces ---------- */

  makePiece(code, sq) {
    const el = h('div', { class: `piece p-${code}` });
    el.append(pieceSvg(code));
    this.place(el, sq);
    return el;
  }

  setPosition(fen, { animate = true } = {}) {
    const next = parseFen(fen);
    const prev = new Map([...this.pieceMap].map(([sq, p]) => [sq, p.code]));
    const doAnim = animate && this.fen != null && !reducedMotion();
    this.fen = fen;
    const { moves, adds, removes } = diffPositions(prev, next);
    const old = this.pieceMap;
    const map = new Map();
    for (const [sq, p] of old) if (next.get(sq) === p.code) map.set(sq, p);
    toggleClass(this.piecesLayer, 'no-anim', !doAnim);
    if (!doAnim) void this.piecesLayer.offsetWidth;
    for (const m of moves) {
      const p = old.get(m.from);
      p.el.classList.remove('dragging');
      this.place(p.el, m.to);
      map.set(m.to, p);
    }
    for (const r of removes) {
      const p = old.get(r.sq);
      if (!p) continue;
      if (doAnim) {
        p.el.classList.add('leaving');
        setTimeout(() => p.el.remove(), 200);
      } else p.el.remove();
    }
    for (const a of adds) {
      const el = this.makePiece(a.code, a.sq);
      if (doAnim) el.classList.add('entering');
      this.piecesLayer.append(el);
      if (doAnim) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('entering')));
      map.set(a.sq, { el, code: a.code });
    }
    this.pieceMap = map;
    // Orientation flip with an unchanged FEN: diffPositions finds nothing, so re-place every piece.
    for (const [sq, p] of map) this.place(p.el, sq);
    if (!doAnim) requestAnimationFrame(() => this.piecesLayer.classList.remove('no-anim'));
  }

  /** Instantly show a move on the board (for drops) before the controller confirms it. */
  applyLocal(from, to) {
    const mover = this.pieceMap.get(from);
    if (!mover) return;
    const victim = this.pieceMap.get(to);
    if (victim) { victim.el.remove(); }
    this.piecesLayer.classList.add('no-anim');
    mover.el.classList.remove('dragging');
    mover.el.style.removeProperty('--drag');
    this.place(mover.el, to);
    void mover.el.offsetWidth;
    requestAnimationFrame(() => this.piecesLayer.classList.remove('no-anim'));
    this.pieceMap.delete(from);
    this.pieceMap.set(to, mover);
  }

  revert() {
    const fen = this.fen;
    this.fen = null; // force a rebuild without animation
    for (const p of this.pieceMap.values()) p.el.remove();
    this.pieceMap = new Map();
    this.setPosition(fen, { animate: false });
  }

  /* ---------- squares & overlays ---------- */

  renderSquares() {
    const st = this.lastState;
    const targets = new Map();
    if (this.selected) for (const t of this.legal[this.selected] || []) targets.set(t.to, t);
    const hl = st.highlightColor || null;
    for (let i = 0; i < 64; i++) {
      const cell = this.cells[i];
      const sq = this.squareOfCell(cell);
      const cls = [];
      if (st.lastMove && (st.lastMove.from === sq || st.lastMove.to === sq)) cls.push('last');
      if (this.selected === sq) cls.push('sel');
      if (st.checkSquare === sq) cls.push('check');
      if (targets.has(sq)) cls.push(this.pieceMap.has(sq) ? 'cap' : 'dot');
      if (this.drag && this.drag.moved && this.drag.over === sq) cls.push('hover');
      if (this.userMarks.has(sq)) cls.push('mark');
      if (this.interactive && this.legal[sq]) cls.push('movable');
      const sig = cls.join(' ') + '|' + (hl || '');
      const piece = this.pieceMap.get(sq);
      const label = `${sq}${piece ? `, ${t(`piece.${piece.code}`)}` : ''}${targets.has(sq) ? `, ${t('board.legal')}` : ''}${this.selected === sq ? `, ${t('board.selected')}` : ''}`;
      if (this.cellSig[i] !== sig) {
        this.cellSig[i] = sig;
        cell.className = `sq ${(cell._row + cell._col) % 2 ? 'dark' : 'light'} ${cls.join(' ')}`.trim();
        if (hl) cell.style.setProperty('--hl', hl); else cell.style.removeProperty('--hl');
      }
      if (this.interactive) {
        setAttr(cell, 'aria-label', label);
        setAttr(cell, 'aria-selected', this.selected === sq ? 'true' : null);
        const tab = sq === this.focusSq ? '0' : '-1';
        if (cell.getAttribute('tabindex') !== tab) cell.setAttribute('tabindex', tab);
      }
    }
  }

  renderArrows() {
    const st = this.lastState;
    const list = [];
    for (const a of st.arrows || []) if (a && a.from && a.to && a.from !== a.to) list.push(a);
    for (const a of this.userArrows.values()) list.push({ ...a, kind: 'user' });
    const sig = JSON.stringify(list) + this.orientation;
    if (sig === this.arrowSig) return;
    this.arrowSig = sig;
    this.arrowSvg.replaceChildren();
    for (const a of list) this.arrowSvg.append(this.drawArrow(a.from, a.to, ARROW_COLORS[a.kind] || ARROW_COLORS.user));
  }

  drawArrow(from, to, color) {
    const A = displayPos(from, this.orientation);
    const B = displayPos(to, this.orientation);
    const ax = A.col + 0.5; const ay = A.row + 0.5;
    const bx = B.col + 0.5; const by = B.row + 0.5;
    const dx = bx - ax; const dy = by - ay;
    const g = s('g', { opacity: 1 });
    const w = 0.17; const headL = 0.36; const headW = 0.42;
    const knight = (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
    let pts;
    if (knight) {
      const corner = Math.abs(dy) > Math.abs(dx) ? [ax, by] : [bx, ay];
      pts = [[ax, ay], corner, [bx, by]];
    } else pts = [[ax, ay], [bx, by]];
    // shorten start a little, end at head base
    const [p0, p1] = [pts[0], pts[1]];
    const l0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const start = [p0[0] + ((p1[0] - p0[0]) / l0) * 0.22, p0[1] + ((p1[1] - p0[1]) / l0) * 0.22];
    const pl = pts[pts.length - 2]; const pe = pts[pts.length - 1];
    const le = Math.hypot(pe[0] - pl[0], pe[1] - pl[1]);
    const ux = (pe[0] - pl[0]) / le; const uy = (pe[1] - pl[1]) / le;
    const tip = [pe[0] - ux * 0.08, pe[1] - uy * 0.08];
    const base = [tip[0] - ux * headL, tip[1] - uy * headL];
    const mid = pts.slice(1, -1);
    const d = [start, ...mid, base].map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join(' ');
    g.append(s('path', { d, stroke: color, 'stroke-width': w, fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'butt' }));
    const nx = -uy; const ny = ux;
    const head = [tip, [base[0] + nx * headW / 2, base[1] + ny * headW / 2], [base[0] - nx * headW / 2, base[1] - ny * headW / 2]];
    g.append(s('polygon', { points: head.map((p) => p.map((v) => v.toFixed(3)).join(',')).join(' '), fill: color }));
    return g;
  }

  renderBadge() {
    const b = this.lastState.badge;
    if (!b || !CLASS_META[b.cls]) { this.badgeEl.hidden = true; this.badgeSig = ''; return; }
    const sig = `${b.square}|${b.cls}|${this.orientation}`;
    if (sig === this.badgeSig) return;
    this.badgeSig = sig;
    this.badgeEl.replaceChildren(makeBadge(b.cls, { size: 24, title: false }));
    this.place(this.badgeEl, b.square);
    this.badgeEl.hidden = false;
    this.badgeEl.classList.remove('pop');
    void this.badgeEl.offsetWidth;
    this.badgeEl.classList.add('pop');
  }

  /* ---------- selection & moves ---------- */

  select(sq, render = true) {
    this.selected = sq;
    if (sq) this.focusSq = sq;
    if (render) this.renderSquares();
  }

  targetOf(from, to) {
    return (this.legal[from] || []).find((t) => t.to === to) || null;
  }

  tryMove(from, to, dropped) {
    const t = this.targetOf(from, to);
    if (!t) return false;
    this.select(null);
    if (dropped) this.applyLocal(from, to);
    if (t.promotion) {
      this.openPromo(from, to, dropped);
      return true;
    }
    const ok = this.onMove ? this.onMove({ from, to }) : false;
    if (!ok && dropped) this.revert();
    return ok;
  }

  openPromo(from, to, dropped) {
    const color = this.pieceMap.get(dropped ? to : from)?.code[0] || (to[1] === '8' ? 'w' : 'b');
    const { col, row } = displayPos(to, this.orientation);
    const down = row === 0;
    this.promo = { from, to, dropped };
    this.promoEl.replaceChildren();
    const colEl = h('div', { class: `promo-col ${down ? 'down' : 'up'}`, role: 'dialog', 'aria-label': t('board.promote'), style: { left: `${col * 12.5}%` } });
    const choices = ['q', 'n', 'r', 'b'];
    choices.forEach((p) => {
      const btn = h('button', { class: 'promo-btn', type: 'button', 'aria-label': t('board.promoteTo', { piece: t(`piece.${p}`) }), onclick: (e) => { e.stopPropagation(); this.choosePromo(p); } });
      btn.append(pieceSvg(color + p));
      colEl.append(btn);
    });
    colEl.append(h('button', { class: 'promo-cancel', type: 'button', 'aria-label': t('board.cancelPromo'), text: '✕', onclick: (e) => { e.stopPropagation(); this.closePromo(true); } }));
    this.promoEl.append(h('div', { class: 'promo-scrim', onpointerdown: (e) => { e.stopPropagation(); this.closePromo(true); } }), colEl);
    this.promoEl.hidden = false;
    requestAnimationFrame(() => colEl.querySelector('button')?.focus({ preventScroll: true }));
  }

  choosePromo(p) {
    const pr = this.promo;
    if (!pr) return;
    this.promo = null;
    this.promoEl.hidden = true;
    this.promoEl.replaceChildren();
    const ok = this.onMove ? this.onMove({ from: pr.from, to: pr.to, promotion: p }) : false;
    if (!ok && pr.dropped) this.revert();
  }

  closePromo(revert) {
    const pr = this.promo;
    this.promo = null;
    this.promoEl.hidden = true;
    this.promoEl.replaceChildren();
    if (pr && pr.dropped && revert) this.revert();
  }

  /* ---------- pointer ---------- */

  bindPointer() {
    const el = this.el;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMoveEvt(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', () => this.cancelDrag());
    el.addEventListener('lostpointercapture', () => { if (this.drag && !this.drag.done) this.cancelDrag(); });
    this.grid.addEventListener('keydown', (e) => this.onKey(e));
    this.grid.addEventListener('focusin', (e) => {
      const cell = e.target.closest?.('.sq');
      if (cell) this.focusSq = this.squareOfCell(cell);
    });
  }

  onDown(e) {
    if (this.promo) return;
    const sq = this.squareFromPoint(e.clientX, e.clientY);
    if (!sq) return;
    if (e.button === 2) { this.rightStart = sq; return; }
    if (e.button !== 0) return;
    if (this.userArrows.size || this.userMarks.size) this.clearUserDrawings();
    if (this.selected && this.selected !== sq && this.targetOf(this.selected, sq)) {
      e.preventDefault();
      this.tryMove(this.selected, sq, false);
      return;
    }
    const piece = this.pieceMap.get(sq);
    if (piece && this.legal[sq]) {
      e.preventDefault();
      const wasSelected = this.selected === sq;
      this.select(sq);
      const rect = this.el.getBoundingClientRect();
      this.drag = { from: sq, el: piece.el, x0: e.clientX, y0: e.clientY, moved: false, wasSelected, rect, over: sq, id: e.pointerId };
      try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    } else {
      this.select(null);
    }
  }

  onMoveEvt(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const dist = Math.hypot(e.clientX - d.x0, e.clientY - d.y0);
    if (!d.moved && dist < 4) return;
    if (!d.moved) {
      d.moved = true;
      d.el.classList.add('dragging');
      d.rect = this.el.getBoundingClientRect();
    }
    const size = d.rect.width / 8;
    const x = e.clientX - d.rect.left - size / 2;
    const y = e.clientY - d.rect.top - size / 2;
    d.el.style.transform = `translate(${x}px, ${y}px)`;
    const over = this.squareFromPoint(e.clientX, e.clientY);
    if (over !== d.over) { d.over = over; this.renderSquares(); }
  }

  onUp(e) {
    if (e.button === 2) {
      const sq = this.squareFromPoint(e.clientX, e.clientY);
      const start = this.rightStart;
      this.rightStart = null;
      if (!sq || !start) return;
      if (sq === start) {
        if (this.userMarks.has(sq)) this.userMarks.delete(sq); else this.userMarks.add(sq);
      } else {
        const key = start + sq;
        if (this.userArrows.has(key)) this.userArrows.delete(key); else this.userArrows.set(key, { from: start, to: sq });
      }
      this.renderSquares();
      this.renderArrows();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    d.done = true;
    this.drag = null;
    try { this.el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.moved) {
      const target = this.squareFromPoint(e.clientX, e.clientY);
      if (target && target !== d.from && this.targetOf(d.from, target)) {
        this.tryMove(d.from, target, true);
      } else {
        d.el.classList.remove('dragging');
        this.place(d.el, d.from);
        if (target !== d.from) this.select(null); else this.renderSquares();
      }
    } else if (d.wasSelected) {
      this.select(null);
    }
  }

  cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.el.classList.remove('dragging');
    if (this.pieceMap.get(d.from)?.el === d.el) this.place(d.el, d.from);
    this.renderSquares();
  }

  /* ---------- keyboard ---------- */

  onKey(e) {
    const cell = e.target.closest?.('.sq');
    if (!cell) return;
    let { _col: col, _row: row } = cell;
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'Home' || k === 'End') {
      e.preventDefault();
      e.stopPropagation();
      if (k === 'ArrowLeft') col = Math.max(0, col - 1);
      if (k === 'ArrowRight') col = Math.min(7, col + 1);
      if (k === 'ArrowUp') row = Math.max(0, row - 1);
      if (k === 'ArrowDown') row = Math.min(7, row + 1);
      if (k === 'Home') col = 0;
      if (k === 'End') col = 7;
      const next = this.cells[row * 8 + col];
      this.focusSq = this.squareOfCell(next);
      this.renderSquares();
      next.focus();
    } else if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const sq = this.squareOfCell(cell);
      if (this.selected && this.selected !== sq && this.targetOf(this.selected, sq)) this.tryMove(this.selected, sq, false);
      else if (this.selected === sq) this.select(null);
      else if (this.legal[sq]) this.select(sq);
      else this.select(null);
    } else if (k === 'Escape') {
      if (this.selected) { e.stopPropagation(); this.select(null); }
    }
  }
}

export { FILES };
