// Accuracy trend line chart, plain SVG.
import { h, s } from './dom.js';
import { average } from './util.js';
import { t, fmtDate, fmtNum } from './i18n.js';

export function accuracyChart(history, { bots = [] } = {}) {
  const games = (history || []).filter((g) => typeof g.accuracy === 'number').slice(-20);
  if (!games.length) {
    return h('div', { class: 'chart-empty muted', text: t('chart.empty') });
  }
  const W = 320; const H = 150; const L = 30; const R = 10; const T = 12; const B = 24;
  const x = (i) => (games.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (games.length - 1));
  const y = (v) => T + (1 - v / 100) * (H - T - B);
  const id = `g${Math.random().toString(36).slice(2, 7)}`;
  const svg = s('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': t('chart.aria', { n: games.length }) });
  svg.append(s('defs', {}, s('linearGradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 },
    s('stop', { offset: '0%', 'stop-color': 'var(--accent)', 'stop-opacity': 0.32 }),
    s('stop', { offset: '100%', 'stop-color': 'var(--accent)', 'stop-opacity': 0 }))));
  for (const v of [0, 25, 50, 75, 100]) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'chart-grid' }));
    svg.append(s('text', { x: L - 6, y: y(v), class: 'chart-axis', 'text-anchor': 'end', 'dominant-baseline': 'middle', text: String(v) }));
  }
  const pts = games.map((g, i) => [x(i), y(g.accuracy)]);
  if (pts.length > 1) {
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    svg.append(s('path', { d: `${line} L${pts[pts.length - 1][0].toFixed(1)} ${y(0)} L${pts[0][0].toFixed(1)} ${y(0)} Z`, fill: `url(#${id})` }));
    svg.append(s('path', { d: line, class: 'chart-line' }));
  }
  const avg = average(games.map((g) => g.accuracy));
  if (avg != null && games.length > 1) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(avg), y2: y(avg), class: 'chart-avg' }));
  }
  games.forEach((g, i) => {
    const bot = bots.find((b) => b.id === g.botId);
    const c = s('circle', { cx: pts[i][0], cy: pts[i][1], r: 4, class: `chart-dot r-${g.result}` });
    c.append(s('title', { text: t('chart.dot', { date: fmtDate(g.date), bot: bot ? bot.name : g.botId, result: t(`res.${g.result}`), acc: fmtNum(g.accuracy, 1) }) }));
    svg.append(c);
  });
  svg.append(s('text', { x: L, y: H - 6, class: 'chart-axis', text: fmtDate(games[0].date) }));
  if (games.length > 1) svg.append(s('text', { x: W - R, y: H - 6, class: 'chart-axis', 'text-anchor': 'end', text: fmtDate(games[games.length - 1].date) }));
  return svg;
}
