// Shared fakes for the controller tests. They follow SPEC.md.
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';

export const abortError = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });
export const parse = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
export const toUci = (m) => m.from + m.to + (m.promotion ?? '');
export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
export async function flush(n = 10) {
  for (let i = 0; i < n; i++) await tick();
}

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------
export class FakeEngine {
  constructor({ replies = [], manual = [] } = {}) {
    this.replies = [...replies];
    this.manual = new Set(manual); // request kinds resolved by hand: 'bot', 'analyse'
    this.pending = [];
    this.log = [];
    this.cancels = 0;
    this.loads = 0;
    this.ignoreCancel = false;
    this.failBot = null;
    this.failAnalyse = null;
    this.failLoad = null;
  }

  load() {
    this.loads++;
    return this.failLoad ? Promise.reject(this.failLoad) : Promise.resolve();
  }

  request(kind, fen, produce) {
    this.log.push({ kind, fen });
    return new Promise((resolve, reject) => {
      const item = {
        kind,
        fen,
        run: () => {
          this.remove(item);
          const failure = kind === 'bot' ? this.failBot : this.failAnalyse;
          if (failure) reject(failure);
          else resolve(produce());
        },
        reject: (error) => {
          this.remove(item);
          reject(error);
        },
      };
      this.pending.push(item);
      if (!this.manual.has(kind)) {
        setImmediate(() => this.pending.includes(item) && item.run());
      }
    });
  }

  remove(item) {
    const i = this.pending.indexOf(item);
    if (i >= 0) this.pending.splice(i, 1);
  }

  analyse(fen) {
    return this.request('analyse', fen, () => ({
      fen,
      depth: 10,
      bestMove: null,
      lines: [{ multipv: 1, move: null, pv: [], cp: 30, mate: null, depth: 10 }],
    }));
  }

  botMove(fen) {
    return this.request('bot', fen, () => {
      const move = this.replies.shift() ?? toUci(new Chess(fen).moves({ verbose: true })[0]);
      return { move, variant: 'lite', fallback: false };
    });
  }

  cancel() {
    this.cancels++;
    if (this.ignoreCancel) return;
    for (const item of [...this.pending]) item.reject(abortError());
  }

  count(kind) {
    return this.pending.filter((p) => p.kind === kind).length;
  }

  /** Resolves the oldest pending request of a kind, then lets the app react. */
  async step(kind) {
    const item = this.pending.find((p) => p.kind === kind);
    assert.ok(item, `no pending ${kind} request`);
    item.run();
    await flush();
  }
}

export class FakeCoach {
  constructor(engine, { lang = 'en', idPrefix = '' } = {}) {
    this.engine = engine;
    this.lang = lang;
    this.idPrefix = idPrefix; // a real coach does not reuse its ids after a reload
    this.held = []; // advice the coach holds
    this.languageCalls = [];
    this.holdLanguage = false;
    this.pendingLanguage = [];
    this.failLanguage = false;
    this.reviews = new Map();
    this.started = []; // plies whose review was started
    this.resolved = [];
    this.removed = [];
    this.resets = [];
    this.frequency = null;
    this.adviceCalls = 0;
    this.summaryCalls = 0;
    this.active = 0;
    this.maxActive = 0;
    this.last = null;
    this.failPly = null;
    this.classifications = {}; // ply -> classification other than 'good'
    this.strategyCalls = [];
    this.evaluations = [];
    this.factCalls = [];
    this.questions = [];
    this.verdicts = {}; // uci -> verdict returned by evaluateMove
    this.bestSan = null;
    this.failEvaluation = false;
    this.generation = 0;
    this.playerColor = 'w';
    this.reportCalls = [];
    this.failReport = false;
    this.importCalls = 0;
    this.holdImport = null; // set to [] to resolve importState by hand
  }

  reset(options) {
    this.generation++;
    this.playerColor = options?.playerColor ?? 'w';
    this.resets.push(options);
    this.held = [];
    this.reviews.clear();
    this.last = null;
  }

  setFrequency(v) {
    this.frequency = v;
  }

  /** The raw engine search the chat context uses. */
  _analyseFn(fen) {
    return this.engine.analyse(fen);
  }

  setLanguage(lang) {
    this.languageCalls.push(lang);
    if (this.failLanguage) return Promise.reject(new Error('language failed'));
    this.lang = lang;
    // Rendered at call time: the worst case when things change before it resolves.
    // Like the real coach, it re-renders what it holds.
    for (const [ply, r] of this.reviews) this.reviews.set(ply, { ...r, ...reviewText(lang) });
    const data = {
      reviews: [...this.reviews.values()].map((r) => ({ ...r, ...reviewText(lang) })),
      advice: this.held.map((a) => ({ ...a, ...adviceText(lang, a.ply) })),
    };
    if (!this.holdLanguage) return Promise.resolve(data);
    return new Promise((resolve) => this.pendingLanguage.push({ lang, resolve: () => resolve(data) }));
  }

  async reviewMove({ fenBefore, uci, historyUci }) {
    const lang = this.lang; // a review in flight keeps the language it started with
    const generation = this.generation;
    const ply = historyUci.length;
    this.started.push(ply);
    this.maxActive = Math.max(this.maxActive, ++this.active);
    try {
      // The history must lead to fenBefore.
      const chess = new Chess();
      for (const m of historyUci.slice(0, -1)) chess.move(parse(m));
      assert.equal(chess.fen(), fenBefore);
      if (this.failPly === ply) throw new Error('coach bug');
      await this.engine.analyse(fenBefore);
      const played = chess.move(parse(uci));
      assert.equal(historyUci.at(-1), uci);
      const mate = chess.isCheckmate();
      const review = {
        ply,
        moveNumber: Math.ceil(ply / 2),
        color: played.color,
        uci,
        san: played.san,
        classification: this.classifications[ply] ?? 'good',
        label: '',
        cpLoss: 10,
        winBefore: 50,
        winAfter: mate ? 100 : 50,
        accuracy: 90,
        evalWhite: mate ? { cp: null, mate: 0 } : { cp: ply * 10, mate: null },
        ...bestMoveFor(fenBefore, uci),
        reply: null,
        themes: [],
        ...reviewText(lang),
      };
      if (generation !== this.generation) return review;
      this.reviews.set(ply, review);
      this.last = review;
      this.resolved.push(ply);
      return review;
    } finally {
      this.active--;
    }
  }

  exportState() {
    return JSON.parse(JSON.stringify({ version: 1, playerColor: this.playerColor, reviews: [...this.reviews.values()] }));
  }

  importState(data) {
    this.importCalls++;
    this.reset({ playerColor: data?.playerColor });
    for (const review of Array.isArray(data?.reviews) ? data.reviews : []) {
      if (review?.ply) this.reviews.set(review.ply, { ...review, ...reviewText(this.lang) });
    }
    const value = { reviews: [...this.reviews.values()], advice: [] };
    if (!this.holdImport) return value;
    return new Promise((resolve) => this.holdImport.push(() => resolve(value)));
  }

  gameReport(options) {
    this.reportCalls.push(options);
    if (this.failReport) throw new Error('report bug');
    const { playerColor, headers, source } = options;
    const mine = [...this.reviews.values()].filter((r) => r.color === playerColor).sort((a, b) => a.ply - b.ply);
    const counts = {};
    for (const r of mine) counts[r.classification] = (counts[r.classification] ?? 0) + 1;
    const accuracy = mine.length ? 90 : null;
    return {
      summary: {
        accuracy,
        acpl: 10,
        counts,
        weaknesses: [this.lang === 'fr' ? 'Pièces en prise' : 'Loose pieces'],
        weaknessKeys: ['loose-pieces'],
      },
      headline: `${this.lang}: headline`,
      story: [],
      opening: null,
      evals: [],
      keyMoments: [],
      timeNotes: [],
      patterns: [],
      lessons: [],
      lang: this.lang,
      comments: mine.map((r) => r.comment),
      record: {
        id: 'coach-id',
        date: headers?.date ?? '2000-01-01',
        source,
        result: null,
        playerColor,
        opponent: 'coach-opponent',
        accuracy,
        acpl: 10,
        counts,
        weaknesses: ['loose-pieces'],
        phases: { opening: accuracy },
        opening: null,
        mistakes: mine.filter((r) => r.classification !== 'good')
          .map((r) => ({ ply: r.ply, phase: 'opening', classification: r.classification, themes: ['hung-piece'], cpLoss: 200, clock: null })),
      },
    };
  }

  nextAdvice() {
    this.adviceCalls++;
    const { ply, label } = this.last;
    const advice = {
      id: `${this.idPrefix}a${ply}`,
      ply,
      kind: 'tip',
      severity: 'info',
      points: [],
      fen: null,
      arrow: null,
      ...adviceText(label === 'Bon' ? 'fr' : 'en', ply),
    };
    this.held.push(advice);
    return advice;
  }

  async hint(fen) {
    await this.engine.analyse(fen);
    const text = this.lang === 'fr' ? 'Prends le centre.' : 'Take the centre.';
    return { from: 'e2', to: 'e4', uci: 'e2e4', san: 'e4', text };
  }

  async strategy(fen) {
    const lang = this.lang;
    this.strategyCalls.push(fen);
    await this.engine.analyse(fen);
    return {
      focus: 'center',
      title: lang === 'fr' ? 'Le centre' : 'The centre',
      advice: lang === 'fr' ? 'Occupe le centre.' : 'Occupy the centre.',
      questions: ['?'],
    };
  }

  async evaluateMove(fen, move) {
    const lang = this.lang;
    this.evaluations.push({ fen, move });
    await this.engine.analyse(fen);
    if (this.failEvaluation) throw new Error('evaluation failed');
    const chess = new Chess(fen);
    let played = null;
    try {
      played = chess.move(parse(move));
    } catch {
      return { legal: false, uci: null, san: null, verdict: null, line: [], reply: null, text: 'illegal' };
    }
    const reply = chess.moves({ verbose: true })[0] ?? null;
    return {
      legal: true,
      uci: toUci(played),
      san: played.san,
      verdict: this.verdicts[toUci(played)] ?? 'mistake',
      evalWhite: { cp: 0, mate: null },
      bestSan: this.bestSan,
      replySan: reply?.san ?? null,
      line: reply ? [reply.san] : [],
      reply: reply ? { uci: toUci(reply), san: reply.san } : null,
      text: this.evaluationText ?? (lang === 'fr' ? 'Ce coup est faible.' : 'This move is weak.'),
    };
  }

  async positionFacts(fen) {
    this.factCalls.push(fen);
    await this.engine.analyse(fen);
    return this.facts ?? { fen, sideToMove: fen.split(' ')[1], eval: { cp: 25, mate: null } };
  }

  buildChatPrompt({ facts, historySan, playerColor, mode }) {
    return `PROMPT ${mode} ${playerColor} [${historySan.join(' ')}] ${facts.sideToMove}`;
  }

  async answerQuestion(question, context) {
    const lang = this.lang;
    this.questions.push({ question, context });
    await this.engine.analyse(context.fen);
    return { text: `engine(${lang}): ${question}` };
  }

  removeFromPly(ply) {
    this.removed.push(ply);
    for (const key of [...this.reviews.keys()]) if (key >= ply) this.reviews.delete(key);
    this.held = this.held.filter((a) => a.ply < ply);
  }

  summary({ result }) {
    this.summaryCalls++;
    return {
      accuracy: this.reviews.size ? 90 : null,
      acpl: 10,
      counts: { good: this.reviews.size },
      estimatedElo: 900,
      phases: { opening: null, middlegame: null, endgame: null },
      strengths: [],
      weaknesses: [this.lang === 'fr' ? 'Pièces en prise' : 'Loose pieces'],
      weaknessKeys: ['loose-pieces'],
      lang: this.lang,
      nextSteps: [],
      suggestedBotId: null,
      keyMoment: null,
      reviewedPlies: [...this.reviews.keys()],
      reason: result.reason,
    };
  }

  buildPrompt(advice) {
    return `Explain ${advice.id}`;
  }
}

/** The first legal move other than the one played, as the "best" one. */
function bestMoveFor(fenBefore, uci) {
  const move = new Chess(fenBefore).moves({ verbose: true }).find((m) => toUci(m) !== uci);
  if (!move) return { best: null, bestLine: [] };
  return { best: { uci: toUci(move), san: move.san }, bestLine: [move.san] };
}

function reviewText(lang) {
  return lang === 'fr' ? { label: 'Bon', comment: 'Bien joué.' } : { label: 'Good', comment: 'Well played.' };
}

function adviceText(lang, ply) {
  return lang === 'fr'
    ? { title: `Coup ${ply}`, summary: 'Résumé', drill: 'Exercice' }
    : { title: `Move ${ply}`, summary: 'Summary', drill: 'Drill' };
}

export function memory() {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

/** A page with the `sample` capability; every call waits to be resolved by the test. */
export function fakeHost({ tools = 4 } = {}) {
  const calls = [];
  const sample = (input, options) => new Promise((resolve, reject) => {
    calls.push({ prompt: input, turns: input, options, resolve, reject });
  });
  if (tools !== null) sample.limits = async () => (tools ? { tools: { maxCount: tools } } : {});
  return { calls, host: { claude: { use: async (name) => (name === 'sample' ? sample : null) } } };
}

/**
 * The functions of js/pgn.js and js/chesscom.js. A fake "game text" is a PGN tag line followed
 * by JSON: an array of games, or { errors }. chess.com requests wait to be resolved by the test.
 */
export function fakeImporter() {
  const requests = [];
  return {
    requests,
    parsed: [],
    parseGames(text) {
      this.parsed.push(text);
      try {
        const data = JSON.parse(text.slice(text.indexOf('\n') + 1));
        return Array.isArray(data) ? { games: data, errors: [] } : { games: [], errors: data.errors };
      } catch {
        return { games: [], errors: [{ index: 0, code: 'no-moves', detail: null }] };
      }
    },
    toPgn: (game) => `PGN ${game.id} ${game.moves.join(' ')}`,
    parseChessComLink(text) {
      const match = /chess\.com\/game\/(live|daily)\/(\d+)/.exec(text);
      if (!match) return null;
      return { kind: match[1], id: match[2], url: `https://www.chess.com/game/${match[1]}/${match[2]}` };
    },
    fetchChessComGame(link, options) {
      return new Promise((resolve, reject) => requests.push({ link, options, resolve, reject }));
    },
  };
}

export const gameText = (...games) => `[Event "fake"]\n${JSON.stringify(games)}`;
export const errorText = (code, detail = null) => `[Event "fake"]\n${JSON.stringify({ errors: [{ index: 0, code, detail }] })}`;
