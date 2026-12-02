// Move classification metadata and badge icons.
import { s } from './dom.js';
import { t } from './i18n.js';

export const CLASS_META = {
  brilliant: { color: '#1baca6', glyph: '!!' },
  great: { color: '#5b8bb0', glyph: '!' },
  best: { color: '#81b64c', shape: 'star' },
  excellent: { color: '#81b64c', shape: 'thumb' },
  good: { color: '#95b776', shape: 'check' },
  book: { color: '#a88764', shape: 'book' },
  forced: { color: '#95b776', shape: 'arrow' },
  inaccuracy: { color: '#f0c15c', glyph: '?!' },
  mistake: { color: '#e6912c', glyph: '?' },
  miss: { color: '#ee6b55', shape: 'x' },
  blunder: { color: '#ca3431', glyph: '??' },
};

export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];

const SHAPES = {
  star: 'M12 5.2l2 4.1 4.5.6-3.3 3.1.8 4.5-4-2.2-4 2.2.8-4.5-3.3-3.1 4.5-.6z',
  thumb: 'M7.3 11v6.8H5.6V11zM9 17.8h5.8a1.7 1.7 0 0 0 1.7-1.3l.9-4.1a1.3 1.3 0 0 0-1.3-1.6h-3.4l.5-2.6a1.2 1.2 0 0 0-2.2-.9L9 11.2z',
  check: 'M7.5 12.3l3 3 6-6.3',
  book: 'M12 8.4c-1.5-1.1-3.6-1.4-5.6-1v8.8c2-.4 4.1-.1 5.6 1 1.5-1.1 3.6-1.4 5.6-1V7.4c-2-.4-4.1-.1-5.6 1z',
  arrow: 'M7 12h9M12.5 8l4 4-4 4',
  x: 'M8.5 8.5l7 7M15.5 8.5l-7 7',
};

/** Round classification badge (SVG). */
export function badge(cls, { size = 18, title = true } = {}) {
  const meta = CLASS_META[cls];
  if (!meta) return null;
  const label = t(`cls.${cls}`);
  const svg = s('svg', { class: `badge badge-${cls}`, viewBox: '0 0 24 24', width: size, height: size, role: 'img', 'aria-label': label, focusable: 'false' });
  if (title) svg.append(s('title', { text: label }));
  svg.append(s('circle', { cx: 12, cy: 12, r: 11, fill: meta.color }));
  svg.append(s('circle', { cx: 12, cy: 12, r: 11, fill: 'none', stroke: 'rgba(0,0,0,.18)', 'stroke-width': 1 }));
  if (meta.glyph) {
    svg.append(s('text', {
      x: 12, y: 12.6, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: '#fff',
      'font-size': meta.glyph.length > 1 ? 11 : 13, 'font-weight': 800,
      'font-family': '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif',
      'letter-spacing': '-0.5',
      text: meta.glyph,
    }));
  } else {
    const filled = meta.shape === 'star' || meta.shape === 'thumb' || meta.shape === 'book';
    svg.append(s('path', {
      d: SHAPES[meta.shape], fill: filled ? '#fff' : 'none', stroke: '#fff',
      'stroke-width': filled ? 0.6 : 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  }
  return svg;
}

export const SEVERITY = {
  good: { color: 'var(--sev-good)' },
  info: { color: 'var(--sev-info)' },
  warning: { color: 'var(--sev-warning)' },
  critical: { color: 'var(--sev-critical)' },
};
