// Export sheet: PGN text you can select, copy, or save as a .txt file.
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const today = () => new Date().toISOString().slice(0, 10);

async function saveFile(filename, data) {
  const host = globalThis.window;
  if (host?.claude?.use) {
    // Inside the artifact: the downloads capability, called from the click.
    const d = await host.claude.use('downloads');
    await d.save({ filename, data });
    return;
  }
  const url = URL.createObjectURL(new Blob([data], { type: 'text/plain;charset=utf-8' }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Open the export sheet. modal = createModalRoot(...) */
export function openExport(modal, { title, text }) {
  const pgn = String(text || '');
  const area = h('textarea', { class: 'export-text', readonly: true, spellcheck: 'false', 'aria-label': t('ex.textLabel'), rows: '10' });
  area.value = pgn;
  area.addEventListener('keydown', (e) => e.stopPropagation());
  const status = h('p', { class: 'export-status muted', role: 'status', 'aria-live': 'polite' });
  const copyBtn = h('button', { class: 'btn btn-primary', type: 'button' }, icon('check', { size: 16 }), t('ex.copy'));
  const saveBtn = h('button', { class: 'btn btn-secondary', type: 'button' }, icon('download', { size: 16 }), t('ex.save'));
  copyBtn.addEventListener('click', () => {
    const done = () => { status.textContent = t('ex.copied'); };
    const fallback = () => { area.focus(); area.select(); status.textContent = t('ex.selectHint'); };
    try {
      const p = navigator.clipboard?.writeText?.(pgn);
      if (p && p.then) p.then(done, fallback); else fallback();
    } catch { fallback(); }
  });
  saveBtn.addEventListener('click', () => {
    saveFile(`chess-coach-${today()}.txt`, pgn).then(
      () => { status.textContent = t('ex.saved'); },
      (err) => {
        if (err?.code === 'declined') return; // the viewer said no: nothing to say
        saveBtn.hidden = true;
        status.textContent = t('ex.saveUnavailable');
      },
    );
  });
  modal.open({
    title: title || t('ex.title'),
    cls: 'sheet-export',
    body: h('div', { class: 'export' },
      h('p', { class: 'muted', text: t('ex.intro') }),
      area,
      h('div', { class: 'export-actions' }, copyBtn, saveBtn),
      status),
  });
}
