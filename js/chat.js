// The conversation side of the coach, shared by the game and the puzzle controllers:
// the two-step advice and the chat (Claude when available, the engine otherwise).
//
// engine.cancel() is global: a take-back in the game also aborts the analyses requested
// here, so every coach call is simply run again while somebody still wants its answer.

import { claudeMessage } from './claude.js';
import { normalizeLang } from './lang.js';
import { buildChatContext, chatInstructions, chatTools, unknownMoves, collectSans } from './coach-chat.js';

export const MAX_QUESTION = 600;
const MAX_MESSAGES = 60;
const HISTORY_TURNS = 8;
const MAX_TURN = 2000;
const MAX_TOOL_RESULT = 12000; // characters of JSON
const ABORT_ATTEMPTS = 4;

const TEXTS = {
  en: {
    stopped: 'Stopped.',
    failed: 'I could not analyse that just now. Please ask again.',
  },
  fr: {
    stopped: 'Interrompu.',
    failed: 'Je n’ai pas pu analyser cela pour le moment. Repose ta question.',
  },
};

const isAbort = (error) => error?.name === 'AbortError';

/** Runs `task` again when it was aborted by someone else's engine.cancel(). */
export async function retryAborted(task, wanted = () => true, attempts = ABORT_ATTEMPTS) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      if (!isAbort(error) || attempt >= attempts || !wanted()) throw error;
      // Let whoever cancelled finish before queueing again.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!wanted()) throw error;
    }
  }
}

// ===========================================================================
// Two-step advice: first the strategy, then the move.
// ===========================================================================
const NO_ASSIST = Object.freeze({ stage: 0, strategy: null, hint: null, loading: false });

export function createAssist({ coach, onChange, onError = () => {} }) {
  let state = NO_ASSIST;
  let seq = 0;

  return {
    get state() {
      return state;
    },
    /** Call whenever the position or the language changes. Does not notify. */
    reset() {
      seq++;
      state = NO_ASSIST;
    },
    /**
     * Advances one step for the position `fen`.
     * @param {object} request
     * @param {() => boolean} request.stillValid  the position is still the one asked about
     * @param {() => Promise<object>} [request.hint]  replaces coach.hint(fen)
     * @param {(hint) => void} [request.onReveal]  the move is about to be shown
     */
    async request({ fen, stillValid, hint = () => coach.hint(fen), onReveal }) {
      if (state.loading || state.stage >= 2) return false;
      const mine = ++seq;
      const wanted = () => mine === seq && stillValid();
      const step = state.stage + 1;
      state = { ...state, loading: true };
      try {
        const job = retryAborted(step === 1 ? () => coach.strategy(fen) : hint, wanted);
        onChange();
        const value = await job;
        if (mine !== seq) return false;
        if (!stillValid()) {
          state = { ...state, loading: false };
          return false;
        }
        if (!value) throw new Error('The coach has no advice for this position.');
        if (step === 1) state = { stage: 1, strategy: value, hint: null, loading: false };
        else {
          onReveal?.(value);
          state = { ...state, stage: 2, hint: value, loading: false };
        }
      } catch (error) {
        if (mine !== seq) return false;
        state = { ...state, loading: false };
        if (!isAbort(error)) onError(error);
        onChange();
        return false;
      }
      onChange();
      return true;
    },
  };
}

// ===========================================================================
// Chat
// ===========================================================================
function compact(value) {
  const json = JSON.stringify(value ?? null);
  return json.length > MAX_TOOL_RESULT ? json.slice(0, MAX_TOOL_RESULT) : value ?? null;
}

/**
 * @param {object} deps
 * @param deps.coach
 * @param deps.claude  createClaude(), may be absent
 * @param {() => ({ fen, historySan, playerColor, mode, lastReview, reviews?, evals?, opponent? }|null)} deps.getContext
 * @param {() => 'en'|'fr'} deps.getLang
 * @param {() => void} deps.onChange
 */
export function createChat({ coach, claude, getContext, getLang, onChange }) {
  let messages = [];
  let pending = null; // { controller, question, reply, lang }
  let lastId = 0;
  let destroyed = false;
  const notForClaude = new WeakSet(); // messages that are not real answers

  const texts = () => TEXTS[normalizeLang(getLang())];

  function history() {
    return messages
      .filter((m) => m.text && !m.pending && !m.error && !notForClaude.has(m))
      .slice(-HISTORY_TURNS)
      .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text.slice(0, MAX_TURN) }));
  }

  /** Returns false when the question was answered by the Claude path, true to ask the engine. */
  async function answerWithClaude(job, context, earlier, wanted, finish) {
    const analysis = await retryAborted(() => buildChatContext(coach, context), wanted);
    if (!wanted()) return false;
    const instructions = chatInstructions({ analysis, historySan: context.historySan },
      { mode: context.mode, lang: job.lang, opponent: context.opponent });
    const turns = [
      { role: 'user', content: instructions },
      ...earlier,
      { role: 'user', content: job.question.text },
    ];
    // Every engine result Claude sees, to check the moves its answer names.
    const seen = collectSans(analysis);
    collectSans(context.historySan ?? [], seen); // the coach may speak of moves already played
    if (context.variation) collectSans([context.variation.tree, ...context.variation.moves], seen);
    const run = async (ctx, task) => {
      const stop = () => job.controller.signal.aborted || ctx?.signal?.aborted;
      if (stop()) throw new Error('Stopped');
      const value = await retryAborted(task, () => !stop());
      if (stop()) throw new Error('Stopped');
      return value;
    };
    const tools = chatTools(coach, context.fen, context.playerColor, run, context.variation).map((tool) => ({
      ...tool,
      async execute(input, ctx) {
        const result = compact(await tool.execute(input, ctx));
        collectSans(result, seen);
        return result;
      },
    }));
    const options = {
      lang: job.lang,
      signal: job.controller.signal,
      tools,
      // The local Claude runs the same engine tools on this computer, for this board.
      board: {
        fen: context.fen,
        playerColor: context.playerColor,
        lang: job.lang,
        variation: context.variation ? { startFen: context.variation.startFen, moves: context.variation.moves } : null,
      },
      onData: (result) => collectSans(result, seen),
      onText: (text) => {
        if (!wanted()) return;
        job.reply.text = text;
        onChange();
      },
    };
    try {
      let answer = await claude.chat(turns, options);
      if (!answer.text) throw { code: 'empty_completion' };
      // One correction round when the answer names a move the engine never produced and that is not legal now.
      const bad = unknownMoves(answer.text, context.fen, seen);
      if (bad.length && wanted()) {
        const fix = job.lang === 'fr'
          ? `Vérification automatique : ${bad.join(', ')} ne sont ni légaux dans la position actuelle ni présents dans les données du moteur. Vérifie-les avec un outil (analyse_line ou evaluate_move), puis réécris ta réponse complète, corrigée, sans mentionner cette vérification.`
          : `Automatic check: ${bad.join(', ')} are neither legal in the current position nor found in the engine data. Check them with a tool (analyse_line or evaluate_move), then rewrite your full answer, corrected, without mentioning this check.`;
        try {
          const fixed = await claude.chat([...turns, { role: 'assistant', content: answer.text }, { role: 'user', content: fix }], options);
          if (fixed.text) answer = fixed;
        } catch (error) {
          if (!wanted() || error?.code === 'cancelled') throw error;
          job.reply.text = answer.text; // keep the first answer
        }
      }
      finish({ text: answer.text });
      return false;
    } catch (error) {
      if (!wanted()) return false;
      if (error?.hide) return true; // declined or gone for good: the engine answers
      finish({
        text: error?.text ?? '',
        error: error?.message || claudeMessage(error?.code, job.lang),
      });
      return false;
    }
  }

  async function run(job, context, earlier) {
    const wanted = () => !destroyed && pending === job;
    const finish = (patch) => {
      if (!wanted()) return;
      Object.assign(job.reply, patch, { pending: false });
      pending = null;
      onChange();
    };
    try {
      if (job.reply.source === 'claude') {
        if (!(await answerWithClaude(job, context, earlier, wanted, finish))) return;
        job.question.source = 'engine';
        Object.assign(job.reply, { source: 'engine', text: '' });
        onChange();
      }
      const answer = await retryAborted(() => coach.answerQuestion(job.question.text, context), wanted);
      if (!answer?.text) throw new Error('The coach returned no answer.');
      finish({ text: answer.text });
    } catch (error) {
      if (!wanted()) return;
      if (!isAbort(error)) console.error(error);
      finish({ error: TEXTS[job.lang].failed });
    }
  }

  /** Stops the pending answer, keeping what was already written. */
  function stop({ silent = false } = {}) {
    const job = pending;
    if (!job) return;
    pending = null;
    job.controller.abort();
    job.reply.pending = false;
    if (!job.reply.text) {
      job.reply.text = texts().stopped;
      notForClaude.add(job.reply);
    }
    if (!silent) onChange();
  }

  return {
    getState: () => ({
      messages: messages.map((m) => ({ ...m })),
      busy: pending !== null,
      claude: Boolean(claude?.available),
    }),
    /**
     * Resolves true once the question is answered, false when it was not accepted. Only call on a user send.
     * `board`: the explored position on screen (explore.js snapshot), when it is not the game's own.
     */
    async ask(text, board = null) {
      const content = String(text ?? '').trim().slice(0, MAX_QUESTION);
      if (!content || pending || destroyed) return false;
      const real = getContext(); // the answer is about the position at send time
      if (!real) return false;
      // While the player tries a variation, that is the position being talked about.
      const context = board?.fen ? { ...real, fen: board.fen, variation: board, lastReview: null } : real;
      const earlier = history();
      const source = claude?.available ? 'claude' : 'engine';
      const question = { id: `q${++lastId}`, role: 'user', text: content, source, pending: false, error: null };
      const reply = { id: `r${lastId}`, role: 'coach', text: '', source, pending: true, error: null };
      messages = [...messages, question, reply].slice(-MAX_MESSAGES);
      const job = { controller: new AbortController(), question, reply, lang: normalizeLang(getLang()) };
      pending = job;
      onChange();
      await run(job, context, earlier);
      return true;
    },
    stop,
    /** Forgets the conversation. `silent` skips the notification. */
    clear({ silent = false } = {}) {
      if (!messages.length && !pending) return;
      stop({ silent: true });
      messages = [];
      if (!silent) onChange();
    },
    destroy() {
      destroyed = true;
      pending?.controller.abort();
      pending = null;
    },
  };
}
