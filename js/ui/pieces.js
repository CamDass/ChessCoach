// Piece sprite: fetched once, injected hidden, drawn with <use href="#wk">.
import { s } from './dom.js';

const GLYPH = { wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙', bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟' };
let spritePromise = null;

export function loadSprite() {
  if (spritePromise) return spritePromise;
  const url = new URL('../../vendor/pieces/standard.svg', import.meta.url);
  spritePromise = fetch(url)
    .then((r) => { if (!r.ok) throw new Error(`Pieces ${r.status}`); return r.text(); })
    .then((txt) => {
      const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
      const svg = doc.documentElement;
      if (!svg || svg.nodeName !== 'svg') throw new Error('Bad piece sprite');
      // Inner shape ids repeat ("Shape"); drop them so the page has no duplicate ids.
      for (const el of svg.querySelectorAll('[id]')) {
        if (!/^[wb][kqrbnp]$/.test(el.id)) el.removeAttribute('id');
      }
      const holder = document.importNode(svg, true);
      holder.setAttribute('aria-hidden', 'true');
      holder.setAttribute('width', '0');
      holder.setAttribute('height', '0');
      holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
      holder.removeAttribute('viewBox');
      document.body.prepend(holder);
      document.documentElement.classList.remove('cc-nosprite');
    })
    .catch((err) => {
      spritePromise = null;
      document.documentElement.classList.add('cc-nosprite');
      throw err;
    });
  return spritePromise;
}

/** <svg> drawing one piece, e.g. pieceSvg('wn'). */
export function pieceSvg(code, cls = 'pc') {
  const svg = s('svg', { class: cls, viewBox: '0 0 40 40', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(s('use', { href: `#${code}` }));
  // Fallback glyph, shown only if the sprite failed to load (html.cc-nosprite).
  svg.append(s('text', { class: 'pc-glyph', x: 20, y: 32, 'text-anchor': 'middle', 'font-size': 34, text: GLYPH[code] || '' }));
  return svg;
}

export function pieceGlyph(code) { return GLYPH[code] || ''; }
