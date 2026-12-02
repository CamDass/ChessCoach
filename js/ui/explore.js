// Free exploration on any board: move the pieces at any moment to try ideas, like an analysis board.
// Moves build a tree of variations hanging from the position where the exploration began. Nothing here
// touches the real game or puzzle.
import { Chess } from '../../vendor/chess.js';
import { h, setHidden } from './dom.js';
import { icon } from './icons.js';
import { badge, CLASS_META } from './badges.js';
import { t, san as lsan, fmtNum } from './i18n.js';

const tryMove = (chess, move) => {
  try {
    return chess.move(move);
  } catch {
    return null;
  }
};
const uciOf = (m) => m.from + m.to + (m.promotion ?? '');

/** Legal moves of a position, in the shape the board expects. */
export function legalOf(fen) {
  const legal = {};
  try {
    for (const m of new Chess(fen).moves({ verbose: true })) {
      const list = (legal[m.from] ??= []);
      if (!list.some((x) => x.to === m.to)) list.push({ to: m.to, promotion: Boolean(m.promotion) });
    }
  } catch { /* unreadable position: nothing can move */ }
  return legal;
}

const makeNode = (fen, move = null, parent = null) => ({ fen, move, parent, children: [], result: null, asked: false });

/** The tree itself, without any display. */
export function createTree(fen, lastMove = null) {
  const root = makeNode(fen);
  root.lastMove = lastMove;
  let current = root;
  return {
    root,
    get current() {
      return current;
    },
    /** Plays a move from the current position; a move already tried is simply opened again. */
    play({ from, to, promotion } = {}) {
      const chess = new Chess(current.fen);
      const played = tryMove(chess, { from, to, promotion });
      if (!played) return false;
      const uci = uciOf(played);
      let child = current.children.find((c) => c.move.uci === uci);
      if (!child) {
        child = makeNode(chess.fen(), { uci, san: played.san, from: played.from, to: played.to, color: played.color }, current);
        current.children.push(child);
      }
      current = child;
      return true;
    },
    go(node) {
      current = node;
    },
    back() {
      if (!current.parent) return false;
      current = current.parent;
      return true;
    },
    forward() {
      if (!current.children.length) return false;
      [current] = current.children;
      return true;
    },
    toStart() {
      current = root;
    },
    toEnd() {
      while (current.children.length) [current] = current.children;
    },
    /** Removes the current move and everything played after it. */
    remove() {
      const { parent } = current;
      if (!parent) return false;
      parent.children = parent.children.filter((c) => c !== current);
      current = parent;
      return true;
    },
  };
}

const evalText = (e) => {
  if (!e) return '';
  if (e.mate != null) return e.mate === 0 ? '#' : `#${e.mate}`;
  if (e.cp == null) return '';
  return `${e.cp > 0 ? '+' : ''}${fmtNum(e.cp / 100, 1)}`;
};

/** Every variation as text in English notation: "17... Qxf2+ 18. Kxf2 (18. Kh1 Qf1#) cxb3". */
export function treeText(root) {
  const label = (node, forced) => {
    const number = Number(node.parent.fen.split(' ')[5]) || 1;
    const white = node.move.color === 'w';
    return `${white ? `${number}. ` : forced ? `${number}... ` : ''}${node.move.san}`;
  };
  const line = (node, forced) => {
    const out = [];
    let at = node;
    let number = forced;
    while (at.children.length) {
      const [main, ...others] = at.children;
      out.push(label(main, number));
      number = false;
      for (const other of others) {
        out.push(`(${[label(other, true), line(other, false)].filter(Boolean).join(' ')})`);
        number = true;
      }
      at = main;
    }
    return out.join(' ');
  };
  return line(root, true);
}

/**
 * @param {object} deps
 * @param [deps.evaluate] (fen, uci) => Promise<{ verdict, evalWhite, reply, line, text }>  engine opinion
 * @param {() => void} deps.onChange  the board has to be drawn again
 */
export function createExplorer({ evaluate = null, onChange }) {
  let tree = null;
  let options = { key: '', canStart: false, engine: false };
  let startedKey = '';
  const el = h('div', { class: 'explore', hidden: true });

  const changed = () => {
    ask();
    draw();
    onChange();
  };

  /** Asks the engine about the move just shown, once, where the engine may speak. */
  function ask() {
    const node = tree?.current;
    if (!evaluate || !options.engine || !node?.move || node.asked) return;
    node.asked = true;
    const mine = tree;
    const run = (attempt) => evaluate(node.parent.fen, node.move.uci).then((result) => {
      node.result = result;
      if (tree === mine) {
        draw();
        onChange();
      }
    }, (error) => {
      // A take-back elsewhere cancels every search: ask again.
      if (error?.name === 'AbortError' && attempt < 3 && tree === mine) return run(attempt + 1);
      node.asked = false;
      return null;
    });
    run(1);
  }

  function exit() {
    if (!tree) return;
    tree = null;
    draw();
    onChange();
  }

  function start(anchor) {
    tree = createTree(anchor.fen, anchor.lastMove ?? null);
    startedKey = options.key;
  }

  /** A move made on the board. Starts exploring from `anchor` when needed. */
  function move(m, anchor) {
    const fresh = !tree;
    if (fresh) start(anchor);
    if (!tree.play(m)) {
      if (fresh) tree = null;
      return false;
    }
    changed();
    return true;
  }

  /** 'first' | 'prev' | 'next' | 'last'; false when not exploring (the screen then does its own). */
  function nav(direction) {
    if (!tree) return false;
    if (direction === 'prev') {
      if (!tree.back()) {
        exit();
        return true;
      }
    } else if (direction === 'next') tree.forward();
    else if (direction === 'first') tree.toStart();
    else tree.toEnd();
    changed();
    return true;
  }

  /**
   * The explored board, for the coach: { fen, startFen, moves: SAN from the start to this position,
   * verdicts, tree: every variation tried, as text }. Null when not exploring.
   */
  function snapshot() {
    if (!tree) return null;
    const path = [];
    for (let node = tree.current; node.parent; node = node.parent) path.unshift(node);
    return {
      fen: tree.current.fen,
      startFen: tree.root.fen,
      moves: path.map((node) => node.move.san),
      verdicts: path.map((node) => (options.engine ? node.result?.verdict ?? null : null)),
      tree: treeText(tree.root),
    };
  }

  /** What the board must show while exploring; null otherwise. */
  function view() {
    if (!tree) return null;
    const node = tree.current;
    const m = node.move;
    const result = options.engine ? node.result : null;
    let check = null;
    const chess = new Chess(node.fen);
    if (chess.inCheck()) {
      check = chess.board().flat().find((p) => p && p.type === 'k' && p.color === chess.turn())?.square ?? null;
    }
    const reply = result?.reply?.uci;
    return {
      fen: node.fen,
      legal: legalOf(node.fen),
      lastMove: m ? { from: m.from, to: m.to } : node.lastMove,
      checkSquare: check,
      arrows: reply ? [{ from: reply.slice(0, 2), to: reply.slice(2, 4), kind: 'best' }] : [],
      badge: m && result && CLASS_META[result.verdict] ? { square: m.to, cls: result.verdict } : null,
      evaluation: result?.evalWhite ?? null,
    };
  }

  function moveButton(node, forceNumber) {
    const before = node.parent.fen.split(' ');
    const number = Number(before[5]) || 1;
    const white = node.move.color === 'w';
    const prefix = white ? `${number}.` : forceNumber ? `${number}…` : '';
    return h('button', {
      class: `ex-mv${node === tree.current ? ' on' : ''}`, type: 'button', 'aria-current': node === tree.current ? 'step' : null,
      onclick: () => { tree.go(node); changed(); },
    }, prefix ? h('span', { class: 'ex-num', text: prefix }) : null, lsan(node.move.san));
  }

  /** The variations as text: the first continuation inline, the others between brackets. */
  function line(node, forceNumber) {
    const out = [];
    let at = node;
    let number = forceNumber;
    while (at.children.length) {
      const [main, ...others] = at.children;
      out.push(moveButton(main, number));
      number = false;
      for (const other of others) {
        out.push(h('span', { class: 'ex-sub' }, '(', moveButton(other, true), ...line(other, false), ')'));
        number = true;
      }
      at = main;
    }
    return out;
  }

  function draw() {
    if (!tree) {
      setHidden(el, !options.canStart);
      el.classList.remove('is-on');
      if (options.canStart) {
        el.replaceChildren(h('button', {
          class: 'btn btn-plain btn-sm ex-start', type: 'button', onclick: () => { if (options.anchor) { start(options.anchor()); changed(); } },
        }, icon('flip', { size: 15 }), t('explore.start')), options.engine ? h('p', { class: 'muted small', text: t('explore.freeHint') }) : null);
      } else el.replaceChildren();
      return;
    }
    setHidden(el, false);
    el.classList.add('is-on');
    const node = tree.current;
    const r = options.engine ? node.result : null;
    const moves = line(tree.root, true);
    el.replaceChildren(...[
      h('div', { class: 'ex-head' },
        h('strong', { text: t('explore.title') }),
        node.move ? h('button', { class: 'btn btn-plain btn-sm', type: 'button', onclick: () => { tree.remove(); changed(); } }, t('explore.remove')) : null,
        h('button', { class: 'btn btn-tinted btn-sm', type: 'button', onclick: exit }, t('explore.exit'))),
      moves.length ? h('div', { class: 'ex-line' }, ...moves) : h('p', { class: 'muted small', text: t('explore.empty') }),
      r ? h('div', { class: 'ex-verdict' },
        CLASS_META[r.verdict] ? badge(r.verdict, { size: 18 }) : null,
        h('span', {}, h('strong', { text: `${evalText(r.evalWhite)} ` }), h('span', { text: r.text || '' }),
          r.line?.length ? h('span', { class: 'muted mono small', text: ` ${r.line.slice(0, 5).map((x) => lsan(x)).join(' ')}` }) : null)) : null,
      options.engine && node.move && !r ? h('p', { class: 'muted small', text: t('explore.thinking') }) : null,
      !options.engine ? h('p', { class: 'muted small', text: t('explore.noEngine') }) : null,
    ].filter(Boolean));
  }

  let sig = '';
  /**
   * Call on every render of the screen.
   * key: changes when another game or puzzle is on the board (the exploration then ends).
   * canStart: offer the button; anchor(): the position on screen; engine: the engine may speak.
   */
  function sync(next) {
    options = next;
    if (tree && startedKey !== next.key) tree = null;
    const s = `${Boolean(tree)}|${next.canStart}|${next.engine}|${document.documentElement.lang}`;
    if (s !== sig) {
      sig = s;
      draw();
      ask();
    }
  }

  return {
    el,
    get active() {
      return tree !== null;
    },
    sync,
    move,
    nav,
    view,
    snapshot,
    exit,
  };
}
