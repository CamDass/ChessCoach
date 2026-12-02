// Chat with the coach: messages, suggestion chips, input (Enter sends), Stop, source label.
// All dynamic text goes through textContent.
import { h, setText, setHidden, toggleClass, setAttr } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { coachAvatar } from './bars.js';
import { renderMarkdown } from './markdown.js';

/**
 * opts: { mode: 'game'|'puzzle', ask(text), stop(), clear(), onFocusChange(focused) }
 */
export function createChat(opts) {
  const { mode } = opts;
  const list = h('div', { class: 'chat-list', role: 'log', 'aria-live': 'polite', 'aria-label': t('chat.aria') });
  const empty = h('p', { class: 'chat-empty muted', text: t('chat.empty') });
  const sourceNote = h('span', { class: 'chat-source' });
  const clearBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('chat.clear'), title: t('chat.clear') }, icon('trash', { size: 15 }));
  clearBtn.addEventListener('click', () => opts.clear());

  const chipKeys = mode === 'puzzle' ? ['chat.p1', 'chat.p2', 'chat.p3', 'chat.whatIf'] : ['chat.g1', 'chat.g2', 'chat.g3', 'chat.g4', 'chat.g5'];
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('chat.suggestions') }, chipKeys.map((k) => {
    const b = h('button', { class: 'chip-btn', type: 'button', text: t(k) });
    b.addEventListener('click', () => {
      if (k === 'chat.whatIf') {
        input.value = t('chat.whatIfPrefix');
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
        syncSend();
      } else if (!busy) opts.ask(t(k));
    });
    return b;
  }));

  const input = h('input', {
    class: 'chat-input', type: 'text', enterkeyhint: 'send', autocomplete: 'off', maxlength: '500',
    placeholder: t('chat.placeholder'), 'aria-label': t('chat.placeholder'),
  });
  const sendBtn = h('button', { class: 'chat-send', type: 'submit', 'aria-label': t('chat.send'), title: t('chat.send') }, icon('next', { size: 18 }));
  const stopBtn = h('button', { class: 'chat-stop', type: 'button', hidden: true }, h('i', { class: 'stop-sq', 'aria-hidden': 'true' }), t('chat.stop'));
  stopBtn.addEventListener('click', () => opts.stop());
  const form = h('form', { class: 'chat-form' }, input, stopBtn, sendBtn);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    syncSend();
    opts.ask(text);
  });
  // Arrow keys in the field must not step through the game.
  input.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') e.stopPropagation(); });
  input.addEventListener('input', () => syncSend());
  input.addEventListener('focus', () => {
    opts.onFocusChange?.(true);
    setTimeout(() => form.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 300);
  });
  input.addEventListener('blur', () => opts.onFocusChange?.(false));

  const el = h('section', { class: `chat chat-${mode}` },
    h('div', { class: 'chat-head' },
      h('h3', { class: 'sec-title', text: t('chat.title') }),
      sourceNote, clearBtn),
    empty, list, chips, form);

  let busy = false;
  const nodes = new Map(); // id -> { el, body, sig }
  function syncSend() { sendBtn.disabled = busy || !input.value.trim(); }

  function renderMsg(m) {
    const coach = m.role !== 'user';
    const body = h('div', { class: 'msg-body' });
    if (m.pending && !m.text) body.append(h('div', { class: 'typing', 'aria-label': t('assist.thinking') }, h('i'), h('i'), h('i')));
    else if (coach) body.append(...renderMarkdown(m.text));
    else body.append(h('p', { text: m.text || '' }));
    if (m.error) body.append(h('p', { class: 'msg-error', text: typeof m.error === 'string' ? m.error : t('chat.error') }));
    const meta = coach && !m.pending && (m.text || m.error)
      ? h('span', { class: `msg-src src-${m.source === 'claude' ? 'claude' : 'engine'}`, text: t(m.source === 'claude' ? 'chat.byClaude' : 'chat.byEngine') })
      : null;
    return h('div', { class: `msg ${coach ? 'msg-coach' : 'msg-user'}${m.pending ? ' is-pending' : ''}${m.error ? ' is-error' : ''}` },
      coach ? coachAvatar(26) : null,
      h('div', { class: 'msg-bubble' },
        h('span', { class: 'sr-only', text: `${t(coach ? 'chat.coach' : 'chat.you')}: ` }),
        body, meta));
  }

  function update(chat) {
    const c = chat || { messages: [], busy: false, claude: false };
    busy = !!c.busy;
    const msgs = c.messages || [];
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    const seen = new Set();
    let changed = false;
    msgs.forEach((m, i) => {
      seen.add(m.id);
      const sig = JSON.stringify([m.text, m.pending, m.error, m.source]);
      let n = nodes.get(m.id);
      if (!n) {
        n = { el: renderMsg(m), sig };
        nodes.set(m.id, n);
        changed = true;
      } else if (n.sig !== sig) {
        const fresh = renderMsg(m);
        n.el.replaceWith(fresh);
        n.el = fresh;
        n.sig = sig;
        changed = true;
      }
      if (list.children[i] !== n.el) { list.insertBefore(n.el, list.children[i] || null); changed = true; }
    });
    for (const [id, n] of nodes) if (!seen.has(id)) { n.el.remove(); nodes.delete(id); changed = true; }
    if (changed && (nearBottom || msgs.at(-1)?.role === 'user')) list.scrollTop = list.scrollHeight;
    setHidden(empty, msgs.length > 0);
    setHidden(list, msgs.length === 0);
    setHidden(clearBtn, msgs.length === 0 || busy);
    setHidden(stopBtn, !busy);
    setHidden(sendBtn, busy);
    toggleClass(el, 'is-busy', busy);
    for (const b of chips.children) b.disabled = busy;
    setText(sourceNote, t(c.claude ? 'chat.modeClaude' : 'chat.modeEngine'));
    setAttr(sourceNote, 'data-src', c.claude ? 'claude' : 'engine');
    syncSend();
  }

  return { el, update, focus: () => input.focus() };
}
