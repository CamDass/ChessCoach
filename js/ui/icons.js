// SF-Symbols-like line icons, 24x24, drawn inline.
import { s } from './dom.js';

const P = {
  board: [['rect', { x: 4, y: 4, width: 16, height: 16, rx: 3 }], ['path', { d: 'M4 12h16M12 4v16', opacity: 0.35 }], ['path', { d: 'M4.8 4.8h7.2v7.2H4.8zM12 12h7.2v7.2H12z', fill: 'currentColor', stroke: 'none', opacity: 0.9 }]],
  chart: [['path', { d: 'M4 20h16' }], ['path', { d: 'M7 16v-4M12 16V7M17 16v-7' }]],
  sliders: [['path', { d: 'M4 7h9M17 7h3M4 17h3M11 17h9' }], ['circle', { cx: 15, cy: 7, r: 2.2 }], ['circle', { cx: 9, cy: 17, r: 2.2 }]],
  info: [['circle', { cx: 12, cy: 12, r: 8.5 }], ['path', { d: 'M12 11v5.5' }], ['circle', { cx: 12, cy: 7.8, r: 0.6, fill: 'currentColor' }]],
  flip: [['path', { d: 'M8 19V5M8 5 4.5 8.5M8 5l3.5 3.5M16 5v14M16 19l-3.5-3.5M16 19l3.5-3.5' }]],
  undo: [['path', { d: 'M9 14 4.5 9.5 9 5' }], ['path', { d: 'M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3' }]],
  bulb: [['path', { d: 'M9.5 18h5M10.5 21h3' }], ['path', { d: 'M12 3.5a5.8 5.8 0 0 0-3.4 10.5c.6.5.9 1.1.9 1.8v.2h5v-.2c0-.7.3-1.3.9-1.8A5.8 5.8 0 0 0 12 3.5z' }]],
  flag: [['path', { d: 'M5.5 21V4' }], ['path', { d: 'M5.5 4.5h12l-2.5 4 2.5 4h-12' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  first: [['path', { d: 'M7 6v12M17 6l-6 6 6 6' }]],
  prev: [['path', { d: 'M15 6l-6 6 6 6' }]],
  next: [['path', { d: 'M9 6l6 6-6 6' }]],
  last: [['path', { d: 'M17 6v12M7 6l6 6-6 6' }]],
  close: [['path', { d: 'M7 7l10 10M17 7 7 17' }]],
  check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  sparkles: [['path', { d: 'M11 3.5l1.6 4.4 4.4 1.6-4.4 1.6L11 15.5l-1.6-4.4L5 9.5l4.4-1.6zM18 14l.8 2.2 2.2.8-2.2.8L18 20l-.8-2.2-2.2-.8 2.2-.8z' }]],
  eye: [['path', { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
  retry: [['path', { d: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3' }], ['path', { d: 'M19.5 4.5v4.5H15' }]],
  trash: [['path', { d: 'M4.5 7h15M10 11v6M14 11v6M6.5 7l.9 12.5h9.2L17.5 7M9.5 7V4.5h5V7' }]],
  person: [['circle', { cx: 12, cy: 8.5, r: 3.8 }], ['path', { d: 'M4.5 20.5c.6-3.9 3.7-6 7.5-6s6.9 2.1 7.5 6' }]],
  download: [['path', { d: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14' }]],
  target: [['circle', { cx: 12, cy: 12, r: 8.5 }], ['circle', { cx: 12, cy: 12, r: 4.5 }], ['circle', { cx: 12, cy: 12, r: 0.8, fill: 'currentColor' }]],
  chevron: [['path', { d: 'M9.5 6l6 6-6 6' }]],
  chevronDown: [['path', { d: 'M6 9.5l6 6 6-6' }]],
  warn: [['path', { d: 'M12 4 2.8 19.5h18.4z' }], ['path', { d: 'M12 10v4.5' }], ['circle', { cx: 12, cy: 17, r: 0.6, fill: 'currentColor' }]],
  trophy: [['path', { d: 'M7.5 4.5h9v4a4.5 4.5 0 0 1-9 0z' }], ['path', { d: 'M7.5 6.5H4.5a3 3 0 0 0 3 3M16.5 6.5h3a3 3 0 0 1-3 3M12 13v4M8.5 20h7M9.5 17h5' }]],
  bolt: [['path', { d: 'M13 3 5 13.5h6L10 21l8-10.5h-6z' }]],
  book: [['path', { d: 'M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13' }]],
  share: [['path', { d: 'M12 15V3.5M8 7.5l4-4 4 4M6 11v8.5h12V11' }]],
  dots: [['circle', { cx: 6, cy: 12, r: 1.2, fill: 'currentColor' }], ['circle', { cx: 12, cy: 12, r: 1.2, fill: 'currentColor' }], ['circle', { cx: 18, cy: 12, r: 1.2, fill: 'currentColor' }]],
  bubble: [['path', { d: 'M4.5 6.5a2.5 2.5 0 0 1 2.5-2.5h10a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 17 16h-6.5L6 20v-4H7a2.5 2.5 0 0 1-2.5-2.5z' }]],
  list: [['path', { d: 'M9 7h11M9 12h11M9 17h11' }], ['circle', { cx: 4.8, cy: 7, r: 0.9, fill: 'currentColor' }], ['circle', { cx: 4.8, cy: 12, r: 0.9, fill: 'currentColor' }], ['circle', { cx: 4.8, cy: 17, r: 0.9, fill: 'currentColor' }]],
  star: [['path', { d: 'M12 4l2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.9 2.6 1.1-5.3-4-3.7 5.4-.6z' }]],
};

export function icon(name, { size = 20, label, cls = '' } = {}) {
  const parts = P[name] || P.info;
  const svg = s('svg', {
    class: `ic ${cls}`.trim(),
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': label ? null : 'true',
    role: label ? 'img' : null,
    'aria-label': label || null,
    focusable: 'false',
  });
  for (const [tag, attrs] of parts) svg.append(s(tag, attrs));
  return svg;
}
