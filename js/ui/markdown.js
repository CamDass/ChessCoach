// The small part of Markdown that Claude writes in its answers: paragraphs, bold, italic, code,
// lists, headings, quotes and tables. Text only ever reaches the page as text nodes, never as HTML;
// links keep their words and lose their address.
import { h } from './dom.js';

const INLINE = /\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\*(?![\s*])([^*]*[^\s*])\*|(?<![\p{L}\p{N}])_(?![\s_])([^_]*[^\s_])_(?![\p{L}\p{N}])|\[([^\]]+)\]\([^)\s]*\)/u;

/** One line of text to [string | { tag, children }]. Unfinished marks stay as typed. */
export function parseInline(text) {
  const out = [];
  let rest = String(text);
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) break;
    if (m.index) out.push(rest.slice(0, m.index));
    const [all, both, bold, bold2, code, italic, italic2, link] = m;
    if (both !== undefined) out.push({ tag: 'strong', children: [{ tag: 'em', children: parseInline(both) }] });
    else if (bold !== undefined || bold2 !== undefined) out.push({ tag: 'strong', children: parseInline(bold ?? bold2) });
    else if (code !== undefined) out.push({ tag: 'code', children: [code] });
    else if (italic !== undefined || italic2 !== undefined) out.push({ tag: 'em', children: parseInline(italic ?? italic2) });
    else out.push(...parseInline(link));
    rest = rest.slice(m.index + all.length);
  }
  if (rest) out.push(rest);
  return out;
}

const BULLET = /^\s*[-*+•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
// "12. Cf3" or "3. ... e5" is a chess move, not the twelfth point of a list.
const MOVE = /^(?:(?:\.\.\.|…)\s*)?(?:\*\*)?(?:O-O|0-0|[KQRBNDTFC]?[a-h]?[1-8]?x?[a-h][1-8])(?![\p{L}\p{N}])/u;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE = /^\s*```/;
const ROW = /^\s*\|(.*)\|\s*$/;
const DIVIDER = /^\s*\|?[\s:|-]+\|?\s*$/;

function listItem(line) {
  const bullet = BULLET.exec(line);
  if (bullet) return { type: 'ul', text: bullet[1] };
  const numbered = NUMBERED.exec(line);
  if (numbered && !MOVE.test(numbered[2])) return { type: 'ol', number: Number(numbered[1]), text: numbered[2] };
  return null;
}

/** The whole answer to a list of blocks. */
export function parseMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let open = null; // the block that following lines may continue
  const add = (block) => {
    blocks.push(block);
    open = block;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      const code = [];
      while (++i < lines.length && !FENCE.test(lines[i])) code.push(lines[i]);
      add({ type: 'pre', text: code.join('\n') });
      open = null;
      continue;
    }
    if (!line.trim() || RULE.test(line)) {
      // A blank line between two points does not end their list.
      if (open && open.type !== 'ul' && open.type !== 'ol') open = null;
      else if (open) open.gap = true;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      add({ type: 'h', inline: parseInline(heading[1]) });
      open = null;
      continue;
    }
    const item = listItem(line);
    if (item) {
      if (open?.type !== item.type) add({ type: item.type, start: item.number, items: [] });
      open.items.push([parseInline(item.text)]);
      open.gap = false;
      continue;
    }
    if (ROW.test(line)) {
      if (open?.type !== 'table') add({ type: 'table', rows: [] });
      if (!DIVIDER.test(line)) open.rows.push(ROW.exec(line)[1].split('|').map((cell) => parseInline(cell.trim())));
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      if (open?.type !== 'quote') add({ type: 'quote', lines: [] });
      open.lines.push(parseInline(quote[1]));
      continue;
    }
    if ((open?.type === 'ul' || open?.type === 'ol') && !open.gap && /^\s{2,}/.test(line)) {
      open.items.at(-1).push(parseInline(line.trim())); // the rest of a point
      continue;
    }
    if (open?.type !== 'p') add({ type: 'p', lines: [] });
    open.lines.push(parseInline(line.trim()));
  }
  return blocks;
}

const nodes = (inline) => inline.map((part) => (typeof part === 'string' ? part : h(part.tag, {}, ...nodes(part.children))));
const broken = (lines) => lines.flatMap((line, i) => (i ? [h('br'), ...nodes(line)] : nodes(line)));

/** DOM nodes for an answer. */
export function renderMarkdown(text) {
  return parseMarkdown(text).map((b) => {
    if (b.type === 'h') return h('p', { class: 'md-h' }, h('strong', {}, ...nodes(b.inline)));
    if (b.type === 'pre') return h('pre', { class: 'md-pre', text: b.text });
    if (b.type === 'quote') return h('blockquote', { class: 'md-quote' }, ...broken(b.lines));
    if (b.type === 'table') {
      return h('div', { class: 'md-scroll' }, h('table', { class: 'md-table' },
        h('tbody', {}, b.rows.map((row, i) => h('tr', {}, row.map((cell) => h(i ? 'td' : 'th', {}, ...nodes(cell))))))));
    }
    if (b.type === 'ul' || b.type === 'ol') {
      return h(b.type, { class: 'md-list', start: b.type === 'ol' && b.start !== 1 ? b.start : null }, b.items.map((item) => h('li', {}, ...broken(item))));
    }
    return h('p', {}, ...broken(b.lines));
  });
}
