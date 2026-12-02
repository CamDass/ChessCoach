// Minimal accessible modal sheet (in-page; alert/confirm are unavailable).
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

export function createModalRoot(host) {
  const root = h('div', { class: 'modal-root', hidden: true });
  host.append(root);
  let current = null;

  function close() {
    if (!current) return;
    const { onClose, returnFocus } = current;
    current = null;
    root.classList.remove('open');
    root.hidden = true;
    root.replaceChildren();
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
    returnFocus?.focus?.({ preventScroll: true });
  }

  function onKey(e) {
    if (!current) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {
      const f = [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0]; const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
  }

  function open({ title, body, actions = [], onClose, cls = '' }) {
    if (current) close();
    current = { onClose, returnFocus: document.activeElement };
    const titleId = `m-${Math.random().toString(36).slice(2, 8)}`;
    const sheet = h('div', { class: `sheet ${cls}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div', { class: 'sheet-head' },
        h('h2', { id: titleId, class: 'sheet-title', text: title }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('modal.close'), onclick: close }, icon('close', { size: 18 }))),
      h('div', { class: 'sheet-body' }, body),
      actions.length ? h('div', { class: 'sheet-actions' }, actions.map((a) => h('button', {
        class: `btn ${a.primary ? 'btn-primary' : 'btn-secondary'}`, type: 'button', text: a.label,
        onclick: () => { if (a.onClick?.() !== false) close(); },
      }))) : null);
    root.replaceChildren(h('div', { class: 'scrim', onclick: close }), sheet);
    root.hidden = false;
    requestAnimationFrame(() => root.classList.add('open'));
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => (sheet.querySelector('.sheet-actions .btn-primary') || sheet.querySelector('.sheet-head .icon-btn'))?.focus({ preventScroll: true }));
    return close;
  }

  return { open, close, isOpen: () => !!current };
}
