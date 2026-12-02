// The Chess Coach mark (same drawing as assets/logo.svg): a pawn on an open book, drawn like the board pieces.
// Pawn from the app piece set (cm-chessboard, CC BY-SA 3.0). Inline so it works from any page path.
import { s } from './dom.js';

let n = 0;

export function brandMark(size = 36) {
  const id = `cc-mark-${++n}`;
  const path = (d, extra = {}) => s('path', { d, ...extra });
  return s('svg', { class: 'brand-mark', viewBox: '0 0 1024 1024', width: size, height: size, 'aria-hidden': 'true', focusable: 'false' },
    s('defs', {},
      s('linearGradient', { id, x1: 0.2, y1: 0, x2: 0.8, y2: 1 },
        s('stop', { offset: 0, 'stop-color': '#a9d672' }),
        s('stop', { offset: 0.55, 'stop-color': '#6ea842' }),
        s('stop', { offset: 1, 'stop-color': '#4d8429' })),
      s('filter', { id: `${id}-sh`, x: '-20%', y: '-20%', width: '140%', height: '150%' },
        s('feDropShadow', { dx: 0, dy: 0.7, stdDeviation: 0.7, 'flood-opacity': 0.28 }))),
    s('rect', { width: 1024, height: 1024, rx: 230, fill: `url(#${id})` }),
    s('g', { transform: 'translate(122 100.55) scale(19.5)', fill: '#fff', stroke: '#000', 'stroke-width': 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      s('g', { filter: `url(#${id}-sh)` },
      path('M 3.8 27.2 L 3.8 36 C 10 34.8 16.5 35.6 20 38 C 23.5 35.6 30 34.8 36.2 36 L 36.2 27.2 C 30 26 23.5 26.8 20 29.2 C 16.5 26.8 10 26 3.8 27.2 Z'),
      path('M 20 28 C 16.5 25.5 11 24.8 5.4 25.8 L 5.4 34 C 11 33 16.5 33.7 20 36 Z'),
      path('M 20 28 C 23.5 25.5 29 24.8 34.6 25.8 L 34.6 34 C 29 33 23.5 33.7 20 36 Z'),
      path('M 8.2 28.4 C 11 28 14.4 28.4 17 29.8 M 8.2 31.2 C 11 30.8 14.4 31.2 17 32.6 M 31.8 28.4 C 29 28 25.6 28.4 23 29.8 M 31.8 31.2 C 29 30.8 25.6 31.2 23 32.6', { fill: 'none', 'stroke-width': 0.9 }),
      s('g', { transform: 'translate(11 4.2) scale(0.9)' },
        path('M10,0 C8.15833333,0 6.66666667,1.50129032 6.66666667,3.35483871 C6.66666667,4.10129032 6.90833333,4.78903226 7.31666667,5.35096774 C5.69166667,6.29032258 4.58333333,8.04322581 4.58333333,10.0645161 C4.58333333,11.7670968 5.36666667,13.2851613 6.59166667,14.2832258 C4.09166667,15.1722581 0.416666667,18.9380645 0.416666667,25.5806452 L19.5833333,25.5806452 C19.5833333,18.9380645 15.9083333,15.1722581 13.4083333,14.2832258 C14.6333333,13.2851613 15.4166667,11.7670968 15.4166667,10.0645161 C15.4166667,8.04322581 14.3083333,6.29032258 12.6833333,5.35096774 C13.0916667,4.78903226 13.3333333,4.10129032 13.3333333,3.35483871 C13.3333333,1.50129032 11.8416667,0 10,0 Z', { 'stroke-width': 1.5 })))));
}
