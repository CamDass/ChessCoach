// "Ask Claude": the artifact `sample` capability on claude.ai, or, when the app runs on a computer,
// the local server (claude-bridge.js), which goes through the Claude Code installed there.
// Without either, `available` stays false and the engine answers.
import { normalizeLang } from './lang.js';

// Failures that will not go away during this view: hide the feature, never ask again.
const PERMANENT = new Set([
  'not_granted',
  'sampling_disabled',
  'not_declared',
  'capability_disabled',
  'capability_removed',
]);

// Model for every coach request on claude.ai. Falls back to the tier if the model cannot be used.
const MODEL = Object.freeze({ model: 'claude-opus-5-5', effort: 'medium', modelTier: 'complex' });

const MESSAGES = {
  en: {
    rate_limited: 'Claude is getting too many requests, or your usage limit is reached. Please try again later.',
    session_expired: 'Your session has expired. Sign in again, then retry.',
    refused: 'Claude could not answer this one.',
    prompt_too_large: 'This position is too long to send to Claude.',
    other: 'Claude could not be reached. Please try again.',
  },
  fr: {
    rate_limited: 'Claude reçoit trop de demandes, ou ta limite d’utilisation est atteinte. Réessaie plus tard.',
    session_expired: 'Ta session a expiré. Reconnecte-toi, puis réessaie.',
    refused: 'Claude n’a pas pu répondre à cette demande.',
    prompt_too_large: 'Cette position est trop longue pour être envoyée à Claude.',
    other: 'Impossible de joindre Claude. Réessaie.',
  },
};

/** User-facing text for a failure code, in the given language. */
export function claudeMessage(code, lang) {
  const texts = MESSAGES[normalizeLang(lang)];
  return Object.hasOwn(texts, code) ? texts[code] : texts.other;
}

const MOVE = /(?<![A-Za-z0-9])(?:O-O(?:-O)?|0-0(?:-0)?|[a-h][1-8][a-h][1-8][qrbn]?|[KQRBNDTFC]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBNDTFC])?)(?![A-Za-z0-9])/g;

/** The conversation as one text. Moves named in the question are checked beforehand. */
async function localPrompt(turns, tools, signal) {
  const [first, ...rest] = turns;
  const question = rest.pop() ?? first;
  const parts = [first.content];
  if (rest.length) {
    parts.push(`Conversation so far:\n${rest.map((m) => `${m.role === 'user' ? 'Player' : 'Coach'}: ${m.content}`).join('\n')}`);
  }
  if (question !== first) parts.push(`Player's question: ${question.content}`);
  const check = tools.find((tool) => tool.name === 'evaluate_move');
  const named = check ? [...new Set(question.content.match(MOVE) ?? [])].slice(0, 3) : [];
  for (const move of named) {
    try {
      const result = await check.execute({ move }, { signal });
      parts.push(`Engine check of "${move}": ${JSON.stringify(result)}`);
    } catch {
      // The answer simply does without it.
    }
  }
  parts.push('Use the Stockfish tools if you have them. Without them, rely on the engine data above, and say so if it does not cover the question.');
  return parts.join('\n\n');
}

/**
 * Returns immediately; availability is resolved in the background (`ready`),
 * because it can take several seconds and must not delay startup.
 *
 * ask() resolves with { text, truncated } and rejects with
 * { code, message, text?, hide } where `message` is safe to show to the user,
 * written in the `lang` passed to ask().
 * Call ask() only in response to a user click: it spends the viewer's usage.
 */
export function createClaude({ host = globalThis.window, fetchFn = host?.fetch?.bind(host) } = {}) {
  let sample = null;
  let available = false;
  let source = null; // 'claude.ai' | 'local'
  let state = 'checking'; // 'connected' | 'logged-out' | 'not-installed' | 'restart' | 'declined' | 'error' | 'unavailable'
  const watchers = new Set();

  function update(next, via = source) {
    state = next;
    source = via;
    available = next === 'connected';
    for (const fn of [...watchers]) fn();
  }

  /** Asks the local server whether Claude Code is installed and signed in. */
  async function checkLocal() {
    if (!fetchFn) {
      update('unavailable', null);
      return;
    }
    const onComputer = /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(host?.location?.hostname ?? '');
    try {
      const response = await fetchFn('api/claude/status', { cache: 'no-store' });
      const data = await response.json();
      if (data?.proxy !== 'chess-coach' || !data.state) throw new Error('No Claude bridge here');
      update(data.state, 'local');
    } catch {
      // On the computer this means the server predates this feature: it has to be started again.
      update(onComputer ? 'restart' : 'unavailable', onComputer ? 'local' : null);
    }
  }
  let toolLimit = null; // promise of the number of tools a call may offer
  let toolsRefused = false;

  const ready = (async () => {
    try {
      sample = (await host?.claude?.use?.('sample')) ?? null;
    } catch {
      sample = null;
    }
    if (typeof sample === 'function') update('connected', 'claude.ai');
    else await checkLocal();
    return available;
  })();

  /** One question to the local server; the answer arrives line by line. */
  async function askLocal(prompt, { onText, onData, board, signal, lang }) {
    let result = null;
    let partial = '';
    const read = (line) => {
      if (!line.trim()) return;
      const message = JSON.parse(line);
      if (typeof message.seen === 'string') onData?.(message.seen); // an engine result Claude read
      if (message.error) result = { error: message.error };
      else if (message.done) result = { text: message.text };
      if (typeof message.text === 'string') {
        partial = message.text;
        onText?.(partial);
      }
    };
    try {
      const response = await fetchFn('api/claude', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, board }), signal,
      });
      if (!response.ok) {
        result = { error: response.status === 429 ? 'rate_limited' : 'failed' };
      } else if (response.body?.getReader) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop();
          lines.forEach(read);
          if (done) break;
        }
        read(buffer);
      } else {
        (await response.text()).split('\n').forEach(read);
      }
    } catch {
      throw failure(signal?.aborted ? 'cancelled' : 'upstream_error', partial || undefined, lang);
    }
    if (result && !result.error) return { text: result.text, truncated: false };
    const code = result?.error ?? 'upstream_error';
    if (code === 'logged-out' || code === 'not-installed') {
      update(code);
      // Hidden failure: the engine answers instead.
      throw { code, hide: true, message: '', text: undefined };
    }
    throw failure(code, partial || undefined, lang);
  }

  function failure(code, text, lang) {
    const hide = PERMANENT.has(code);
    if (hide) update('declined');
    return {
      code,
      hide,
      message: hide || code === 'cancelled' ? '' : claudeMessage(code, lang),
      // A refused answer is withdrawn: nothing partial may stay on screen.
      text: code === 'refused' ? undefined : text,
    };
  }

  /** How many page tools this view accepts; 0 when it cannot say or cannot run any. */
  function maxTools() {
    toolLimit ??= (async () => {
      try {
        const limits = await sample.limits?.();
        return limits?.tools?.maxCount ?? 0;
      } catch {
        return 0;
      }
    })();
    return toolsRefused ? Promise.resolve(0) : toolLimit;
  }

  return {
    ready,
    get available() {
      return available;
    },
    /** { source: 'claude.ai'|'local'|null, state } for the Settings screen. */
    get status() {
      return { source, state };
    },
    /** Checks the local connection again (after signing in, for example). */
    async refresh() {
      await ready;
      if (typeof sample === 'function') return available;
      update('checking');
      await checkLocal();
      return available;
    },
    subscribe(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    async ask(prompt, { onText, signal, lang } = {}) {
      if (!available) throw failure('not_granted');
      if (source === 'local') return askLocal(prompt, { onText, signal, lang });
      const options = {
        ...MODEL,
        onText: ({ text }) => onText?.(text),
      };
      if (signal) options.signal = signal;
      try {
        const answer = await sample(prompt, options);
        return { text: answer?.text ?? '', truncated: answer?.truncated === true };
      } catch (error) {
        throw failure(error?.code ?? 'upstream_error', error?.text, lang);
      }
    },
    /**
     * One chat turn: `turns` is [{ role, content }] starting and ending on a user turn.
     * Never cached; tools are offered only where this view supports them. Only call on a user send.
     */
    async chat(turns, { onText, onData, board, signal, tools = [], lang } = {}) {
      if (!available) throw failure('not_granted');
      if (source === 'local') {
        const prompt = await localPrompt(turns, tools, signal);
        if (signal?.aborted) throw failure('cancelled');
        return askLocal(prompt, { onText, onData, board, signal, lang });
      }
      const offered = tools.length ? tools.slice(0, await maxTools()) : [];
      if (signal?.aborted) throw failure('cancelled');
      const call = async (withTools) => {
        const options = { cache: false, ...MODEL, onText: ({ text }) => onText?.(text) };
        if (signal) options.signal = signal;
        if (withTools.length) options.tools = withTools;
        const answer = await sample(turns, options);
        return { text: answer?.text ?? '', truncated: answer?.truncated === true };
      };
      try {
        try {
          return await call(offered);
        } catch (error) {
          if (error?.code !== 'tools_unavailable' || !offered.length) throw error;
          toolsRefused = true;
          return await call([]); // plain calls still work
        }
      } catch (error) {
        throw failure(error?.code ?? 'upstream_error', error?.text, lang);
      }
    },
  };
}
