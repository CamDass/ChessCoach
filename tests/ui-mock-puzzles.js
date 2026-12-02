// Mock puzzle controller + shared chat/advice helpers for tests/ui-mock.html.
import { Chess } from '../vendor/chess.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const STRATEGY = {
  en: {
    focus: 'tactic', title: 'Look for a forcing move',
    advice: 'Your pieces are more active than your opponent’s. Before anything quiet, list every check and capture, then see which one leaves a piece unprotected.',
    questions: ['Which enemy piece is defended only once?', 'Is there a check that also attacks something?', 'What does your opponent threaten if you play slowly?'],
  },
  fr: {
    focus: 'tactic', title: 'Cherche un coup forcé',
    advice: 'Tes pièces sont plus actives que celles de ton adversaire. Avant tout coup tranquille, liste chaque échec et chaque prise, puis vois lequel laisse une pièce sans défense.',
    questions: ['Quelle pièce adverse n’est défendue qu’une fois ?', 'Y a-t-il un échec qui attaque aussi autre chose ?', 'Que menace ton adversaire si tu joues lentement ?'],
  },
};

const ANSWERS = {
  en: 'There is no direct threat against your king. The weak spot is the pawn on f7: it is defended only by the king.\n\nLook for a way to add a second attacker before your opponent castles.',
  fr: 'Il n’y a pas de menace directe contre ton roi. Le point faible est le pion f7 : il n’est défendu que par le roi.\n\nCherche à ajouter un deuxième attaquant avant que ton adversaire ne roque.',
};
const ERRORS = { en: 'Claude did not answer in time. Try again.', fr: 'Claude n’a pas répondu à temps. Réessaie.' };

/** Chat behaviour shared by the game mock and the puzzle mock. owner: { s, emit(), lang() } */
export function attachChat(owner, { fail = false } = {}) {
  let n = 0;
  let stopped = false;
  owner.askCoach = async (text) => {
    const s = owner.s;
    if (s.chat.busy) return;
    stopped = false;
    const lang = owner.lang();
    const src = s.chat.claude ? 'claude' : 'engine';
    const uid = `u${++n}`; const cid = `c${n}`;
    s.chat = { ...s.chat, busy: true, messages: [...s.chat.messages, { id: uid, role: 'user', text }, { id: cid, role: 'coach', text: '', source: src, pending: true, error: null }] };
    owner.emit();
    await wait(900);
    const upd = (patch) => { s.chat = { ...s.chat, messages: s.chat.messages.map((m) => (m.id === cid ? { ...m, ...patch } : m)) }; owner.emit(); };
    if (fail) { upd({ pending: false, error: ERRORS[lang] }); s.chat = { ...s.chat, busy: false }; owner.emit(); return; }
    const full = ANSWERS[lang];
    for (let i = 1; i <= 4 && !stopped; i++) { upd({ text: full.slice(0, Math.round((full.length * i) / 4)) }); await wait(250); }
    upd({ pending: false });
    s.chat = { ...s.chat, busy: false };
    owner.emit();
  };
  owner.stopCoach = () => { stopped = true; const s = owner.s; s.chat = { ...s.chat, busy: false, messages: s.chat.messages.map((m) => ({ ...m, pending: false })) }; owner.emit(); };
  owner.clearChat = () => { owner.s.chat = { ...owner.s.chat, messages: [] }; owner.emit(); };
}

/** Preset chat states for screenshots. */
export function chatPreset(kind, lang, claude = true) {
  const q = lang === 'fr' ? 'Quelle est la menace ?' : 'What is the threat?';
  const base = [{ id: 'u1', role: 'user', text: q }];
  const src = claude ? 'claude' : 'engine';
  if (kind === 'pending') return { busy: true, claude, messages: [...base, { id: 'c1', role: 'coach', text: '', source: src, pending: true }] };
  if (kind === 'error') return { busy: false, claude, messages: [...base, { id: 'c1', role: 'coach', text: '', source: src, pending: false, error: ERRORS[lang] }] };
  return { busy: false, claude, messages: [...base, { id: 'c1', role: 'coach', text: ANSWERS[lang], source: src }, { id: 'u2', role: 'user', text: lang === 'fr' ? 'Et si je joue Fxf7+ ?' : 'What if I play Bxf7+?' }, { id: 'c2', role: 'coach', text: lang === 'fr' ? 'Après Fxf7+ Rxf7, tu as donné un fou pour un pion : le roi noir est exposé, mais il te faut une suite forcée.' : 'After Bxf7+ Kxf7 you gave a bishop for a pawn: the black king is exposed, but you need a forcing follow-up.', source: 'engine' }] };
}

// A real line: player is Black, at least 3 player moves.
const SETUP = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'O-O', 'd6'];
const LINE = ['Bg5', 'h6', 'Bxf6', 'Qxf6', 'Nc3', 'Bg4'];

function buildPuzzle() {
  const c = new Chess();
  for (const m of SETUP) c.move(m);
  const fen = c.fen();
  const moves = [];
  const sans = [];
  for (const m of LINE) { const mv = c.move(m); moves.push(mv.from + mv.to + (mv.promotion || '')); sans.push(mv.san); }
  return { fen, moves, sans };
}

export class MockPuzzles {
  constructor({ lang = 'en', scenario = null, mode = 'rated', claude = true, chatFail = false } = {}) {
    this._lang = lang;
    this.subs = new Set();
    this.data = buildPuzzle();
    this.chess = new Chess(this.data.fen);
    this.idx = 0;
    this.n = 0;
    this.s = {
      status: 'idle', mode, themeFilter: null,
      themes: ['fork', 'pin', 'skewer', 'discoveredAttack', 'deflection', 'mateIn2', 'endgame', 'sacrifice', 'quietMove', 'zugzwang'],
      puzzle: null, missed: false, feedback: null,
      assist: { stage: 0, strategy: null, hint: null, loading: false },
      chat: { messages: [], busy: false, claude },
      solution: null,
      rating: { user: 1284, target: 1300, auto: true, delta: null },
      stats: {
        attempted: 37, solved: 24, streak: 3, bestStreak: 7,
        byTheme: [{ theme: 'fork', attempted: 9, solved: 7 }, { theme: 'pin', attempted: 6, solved: 2 }, { theme: 'skewer', attempted: 4, solved: 1 }, { theme: 'deflection', attempted: 5, solved: 3 }, { theme: 'quietMove', attempted: 3, solved: 1 }],
        history: Array.from({ length: 9 }, (_, i) => ({ date: new Date(Date.UTC(2026, 10, 20 + Math.floor(i / 3), 18)).toISOString(), key: `lichess:${i}`, rating: 1150 + i * 30, result: i % 3 === 1 ? 'failed' : 'solved', delta: i % 3 === 1 ? -11 : 8 })),
      },
      review: { due: 2, total: 5 }, mistakes: { count: 3 },
      error: null,
    };
    attachChat(this, { fail: chatFail });
    if (scenario) this.preset(scenario);
  }

  lang() { return this._lang; }
  subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  emit() { const st = this.getState(); for (const f of this.subs) f(st); }
  set(p) { Object.assign(this.s, p); this.emit(); }

  getState() {
    const c = this.chess;
    const legal = {};
    if (this.s.status === 'solving') {
      for (const m of c.moves({ verbose: true })) {
        const l = (legal[m.from] ||= []);
        if (!l.some((x) => x.to === m.to)) l.push({ to: m.to, promotion: !!m.promotion });
      }
    }
    let checkSquare = null;
    if (c.inCheck()) for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === c.turn()) checkSquare = p.square;
    const hist = c.history({ verbose: true });
    const last = hist.at(-1);
    return {
      ...this.s,
      fen: c.fen(),
      orientation: this.s.puzzle?.playerColor || 'w',
      lastMove: last ? { from: last.from, to: last.to } : this.lastMove || null,
      checkSquare, legal,
      progress: { done: Math.floor(this.idx / 2), total: Math.floor(this.data.moves.length / 2) },
    };
  }

  /* ---- internals ---- */
  playIdx() {
    const u = this.data.moves[this.idx];
    const mv = this.chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    this.idx++;
    return mv;
  }

  async load({ instant = false } = {}) {
    this.n++;
    const pc = new Chess(this.data.fen).turn() === 'w' ? 'b' : 'w';
    this.chess = new Chess(this.data.fen);
    this.idx = 0;
    Object.assign(this.s, {
      status: instant ? 'solving' : 'opponent',
      puzzle: { key: this.s.mode === 'mistakes' ? `mistake:${this.n}` : `lichess:mock${this.n}`, source: this.s.mode === 'mistakes' ? 'mistake' : 'lichess', rating: this.s.mode === 'mistakes' ? null : 1312, themes: [], playerColor: pc, info: this.s.mode === 'mistakes' ? (this._lang === 'fr' ? 'Contre Leo, 21 oct.' : 'Vs Leo, Oct 21') : null },
      missed: false, feedback: null, solution: null, error: null,
      assist: { stage: 0, strategy: null, hint: null, loading: false },
    });
    if (instant) { this.playIdx(); return; }
    this.emit();
    await wait(600);
    this.playIdx();
    this.set({ status: 'solving' });
  }

  finish(ok) {
    const delta = this.s.mode === 'rated' ? (ok && !this.s.missed ? 9 : -12) : null;
    const r = this.s.rating;
    Object.assign(this.s, {
      status: ok ? 'solved' : 'failed',
      puzzle: { ...this.s.puzzle, themes: ['pin', 'middlegame', 'long'] },
      rating: delta == null ? r : { ...r, user: r.user + delta, delta },
      feedback: ok ? { kind: 'solved', text: this._lang === 'fr' ? 'Bien joué, la variante est complète.' : 'Well played, the line is complete.', refutation: null } : this.s.feedback,
    });
  }

  /* ---- API ---- */
  open() { if (this.s.status === 'idle' || this.s.status === 'error') { this.set({ status: 'loading' }); setTimeout(() => this.load(), 500); } }
  next() { this.set({ status: 'loading' }); setTimeout(() => this.load(), 500); }
  retry() { this.load(); }

  move({ from, to, promotion }) {
    if (this.s.status !== 'solving') return false;
    const uci = from + to + (promotion || '');
    const expected = this.data.moves[this.idx];
    let mv;
    try { mv = this.chess.move({ from, to, promotion: promotion || 'q' }); } catch { return false; }
    if (uci === expected || expected.startsWith(uci) || this.chess.isCheckmate()) {
      this.idx++;
      this.s.feedback = { kind: 'good', text: this._lang === 'fr' ? 'Bon coup. Continue.' : 'Good move. Keep going.', refutation: null };
      this.s.assist = { stage: 0, strategy: null, hint: null, loading: false };
      if (this.idx >= this.data.moves.length) { this.finish(true); this.emit(); return true; }
      this.s.status = 'opponent';
      this.emit();
      setTimeout(() => { this.playIdx(); this.set({ status: 'solving' }); }, 600);
      return true;
    }
    this.s.status = 'checking';
    this.emit();
    setTimeout(() => {
      const replies = this.chess.moves({ verbose: true });
      const rep = replies.find((r) => r.captured) || replies[0];
      const fr = this._lang === 'fr';
      const firstMiss = !this.s.missed;
      this.s.missed = true;
      if (firstMiss && this.s.mode === 'rated') this.s.rating = { ...this.s.rating, user: this.s.rating.user - 12, delta: -12 };
      this.s.feedback = { kind: 'wrong', text: fr ? `${mv.san} ne marche pas : l’adversaire a une bonne réponse. Réessaie.` : `${mv.san} does not work: your opponent has a good answer. Try again.`, refutation: rep ? { from: rep.from, to: rep.to, san: rep.san } : null };
      this.chess.undo();
      this.set({ status: 'solving' });
    }, 600);
    return true;
  }

  async requestAdvice() {
    const a = this.s.assist;
    if (a.stage === 0) {
      this.set({ assist: { ...a, stage: 1, loading: true } });
      await wait(700);
      this.set({ assist: { stage: 1, strategy: STRATEGY[this._lang], hint: null, loading: false } });
    } else if (a.stage === 1) {
      this.s.missed = true;
      this.set({ assist: { ...a, stage: 2, loading: true } });
      await wait(500);
      const u = this.data.moves[this.idx];
      const c = new Chess(this.chess.fen());
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4) });
      this.set({ assist: { ...this.s.assist, loading: false, hint: { from: mv.from, to: mv.to, uci: u, san: mv.san, text: this._lang === 'fr' ? 'Ce coup gagne un temps et garde l’initiative.' : 'It gains a tempo and keeps the initiative.' } } });
    }
  }

  showSolution() {
    if (this.s.status !== 'solved') { this.s.missed = true; this.finish(false); }
    const c = new Chess(this.data.fen);
    c.move({ from: this.data.moves[0].slice(0, 2), to: this.data.moves[0].slice(2, 4) });
    this.chess = c;
    this.s.solution = { index: 0, line: this.data.moves.slice(1).map((u, i) => ({ uci: u, san: this.data.sans[i + 1] })) };
    this.emit();
  }

  solutionStep(d) {
    const sol = this.s.solution;
    if (!sol) return;
    const index = Math.max(0, Math.min(sol.line.length, sol.index + d));
    const c = new Chess(this.data.fen);
    c.move({ from: this.data.moves[0].slice(0, 2), to: this.data.moves[0].slice(2, 4) });
    for (let i = 0; i < index; i++) { const u = sol.line[i].uci; c.move({ from: u.slice(0, 2), to: u.slice(2, 4) }); }
    this.chess = c;
    this.set({ solution: { ...sol, index } });
  }

  setTargetRating(n) { this.set({ rating: { ...this.s.rating, target: n, auto: false } }); }
  setAutoRating(v) { this.set({ rating: { ...this.s.rating, auto: v, target: v ? this.s.rating.user : this.s.rating.target } }); }
  setMode(m) {
    this.s.mode = m;
    if (m === 'review' && !this.s.review.due) { this.set({ status: 'empty', puzzle: null }); return; }
    this.next();
  }
  setTheme(th) {
    this.s.themeFilter = th;
    if (th === 'zugzwang') { this.set({ status: 'empty', puzzle: null }); return; }
    this.next();
  }
  resetStats() { this.set({ stats: { attempted: 0, solved: 0, streak: 0, bestStreak: 0, byTheme: [], history: [] }, rating: { user: 1200, target: 1200, auto: true, delta: null } }); }
  setLanguage(l) {
    this._lang = l;
    if (this.s.assist.strategy) this.s.assist = { ...this.s.assist, strategy: STRATEGY[l] };
    this.emit();
  }

  /** Static states for screenshots. */
  preset(kind) {
    const fr = this._lang === 'fr';
    switch (kind) {
      case 'idle': break;
      case 'loading': this.s.status = 'loading'; break;
      case 'empty': this.s.status = 'empty'; this.s.review.due = 0; break;
      case 'empty-theme': this.s.status = 'empty'; this.s.themeFilter = 'zugzwang'; break;
      case 'error': this.s.status = 'error'; this.s.error = 'puzzles/index.json: 404 Not Found'; break;
      default: {
        this.load({ instant: true });
        if (kind === 'opponent') { this.chess = new Chess(this.data.fen); this.idx = 0; this.s.status = 'opponent'; }
        if (kind === 'progress' || kind === 'checking' || kind === 'wrong' || kind === 'assist2') { this.playIdx(); this.playIdx(); }
        if (kind === 'checking') this.s.status = 'checking';
        if (kind === 'wrong') {
          this.s.missed = true;
          this.s.feedback = { kind: 'wrong', text: fr ? 'Fxf3 ne marche pas : la dame noire reprend avec gain de temps. Réessaie.' : 'Bxf3 does not work: the black queen takes back with tempo. Try again.', refutation: { from: 'd1', to: 'f3', san: 'Qxf3' } };
          this.s.rating = { ...this.s.rating, delta: -12 };
        }
        if (kind === 'assist1') this.s.assist = { stage: 1, strategy: STRATEGY[this._lang], hint: null, loading: false };
        if (kind === 'assist2') {
          const u = this.data.moves[this.idx];
          this.s.assist = { stage: 2, strategy: STRATEGY[this._lang], loading: false, hint: { from: u.slice(0, 2), to: u.slice(2, 4), uci: u, san: this.data.sans[this.idx], text: fr ? 'Ce coup gagne un temps et garde l’initiative.' : 'It gains a tempo and keeps the initiative.' } };
        }
        if (kind === 'solved') { while (this.idx < this.data.moves.length) this.playIdx(); this.finish(true); }
        if (kind === 'failed') { this.s.missed = true; this.s.feedback = { kind: 'wrong', text: fr ? 'Fxf3 ne marche pas.' : 'Bxf3 does not work.', refutation: null }; this.finish(false); }
        if (kind === 'solution') { this.showSolution(); this.solutionStep(2); }
        if (kind.startsWith('chat-')) this.s.chat = chatPreset(kind.slice(5), this._lang, this.s.chat.claude);
      }
    }
  }
}
