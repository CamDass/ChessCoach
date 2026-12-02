// Fake controller for developing and screenshotting the UI without engine/coach.
// Open tests/ui-mock.html?s=<scenario>[&theme=dark|light][&view=progress|settings|about][&tab=moves|review][&bare]
// Scenarios: setup, playing (default), empty, black, over, reviewing, loading, error, promo, claude, history, notice
// Version 2: &assist=1|2  &chat=pending|answered|error  &engineChat (engine instead of Claude)  &lang=fr
// Puzzles: &view=puzzles&pz=idle|loading|opponent|solving|progress|checking|wrong|assist1|assist2|solved|failed|solution|empty|empty-theme|error|chat-pending|chat-answered|chat-error
//          &pzmode=rated|review|mistakes  &pztab=puzzle|coach|stats
import { Chess } from '../vendor/chess.js';
import { mountApp } from '../js/ui/app.js';
import { MockPuzzles, attachChat, chatPreset, STRATEGY } from './ui-mock-puzzles.js';
import { MockAnalysis } from './ui-mock-analysis.js';

const params = new URLSearchParams(location.search);
const scenario = params.get('s') || 'playing';

const FALLBACK_BOTS = [
  { id: 'pip', name: 'Pip', elo: '~350', initial: 'P', color: '#f2994a', variant: 'lite', tagline: 'Just learned how the pieces move', description: 'Looks one move ahead and often leaves pieces hanging.' },
  { id: 'mia', name: 'Mia', elo: '~600', initial: 'M', color: '#e0607e', variant: 'lite', tagline: 'Keen beginner', description: 'Takes most free pieces but still blunders.' },
  { id: 'leo', name: 'Leo', elo: '~900', initial: 'L', color: '#27a387', variant: 'lite', tagline: 'Knows the basics', description: 'Sensible moves, then drops material in sharp positions.' },
  { id: 'nora', name: 'Nora', elo: '~1200', initial: 'N', color: '#3d7dd8', variant: 'lite', tagline: 'Solid club newcomer', description: 'Rarely gives anything away for free.' },
  { id: 'viktor', name: 'Viktor', elo: '~1550', initial: 'V', color: '#8b5fd6', variant: 'lite', tagline: 'Likes to attack', description: 'Sees short tactics and punishes loose pieces.' },
  { id: 'sofia', name: 'Sofia', elo: '~2000', initial: 'S', color: '#b03a48', variant: 'lite', tagline: 'Expert', description: 'Calculates well and converts small advantages.' },
  { id: 'max', name: 'Max', elo: '3500+', initial: 'X', color: '#2b303b', variant: 'full', tagline: 'Stockfish 19 with no handicap', description: 'The full engine. Expect to lose, and learn from it.' },
];

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };

const COMMENTS = {
  best: ['The engine agrees: this is the top move.', 'Exactly right. It develops with tempo.'],
  excellent: ['Very close to the best move and keeps your advantage.'],
  good: ['A solid move, though there was something a little stronger.'],
  book: ['A well-known opening move.'],
  inaccuracy: ['Playable, but it gives your opponent an easier game. Look for moves that develop a new piece.'],
  mistake: ['This lets your opponent win a pawn with a simple capture. Check what each of your pieces is defended by.'],
  blunder: ['This hangs your bishop: after the capture you cannot take back. Before each move, ask what it leaves undefended.'],
  great: ['The only good move in the position. Well found!'],
  brilliant: ['A great sacrifice: the piece cannot be taken without losing the queen.'],
  miss: ['You missed a chance to win material with a fork on e6.'],
};

const ADVICE_BANK = [
  {
    kind: 'development', severity: 'good', title: 'Nice start: pieces out, king safe',
    summary: 'You developed two minor pieces and kept your centre pawns protected. That is exactly what strong players do in the opening.',
    points: ['Knights before bishops is a good rule of thumb.', 'Castle in the next few moves to connect your rooks.'],
    drill: 'In your next game, count how many pieces you develop in the first 8 moves. Aim for four.',
    fen: null, arrow: { from: 'e1', to: 'g1' },
  },
  {
    kind: 'hanging', severity: 'critical', title: 'Your bishop on c4 was left undefended',
    summary: 'After d5, the bishop is attacked twice and defended zero times. Black wins a piece unless you move it.',
    points: ['Before each move, scan for pieces the opponent attacks.', 'Undefended pieces are the most common way to lose material.', 'Retreat to b3 keeps the bishop on the same diagonal.'],
    drill: 'Set up this position and find the safest square for the bishop in under 20 seconds.',
    fen: 'r1bqkb1r/ppp2ppp/2n2n2/3pp3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5', arrow: { from: 'c4', to: 'b3' },
  },
  {
    kind: 'plan', severity: 'warning', title: 'Castle before you attack',
    summary: 'Your king is still in the centre while the e-file is opening. One check could cost you the right to castle.',
    points: ['Short castling takes one move and tucks the king behind three pawns.', 'Attacks work better once your rooks are connected.'],
    drill: 'Play the next three games with the goal of castling before move 10.',
    fen: null, arrow: null,
  },
  {
    kind: 'tactic', severity: 'info', title: 'Look for forks with your knight',
    summary: 'Knights are the best forking pieces. The black king and rook are on the same colour square a knight jump apart.',
    points: ['A fork attacks two pieces at once.', 'Checks are the most forcing way to create a fork.'],
    drill: 'Find the knight move that attacks both the king and the rook.',
    fen: 'r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1', arrow: { from: 'd5', to: 'c7' },
  },
];

const COMMENTS_FR = {
  best: ['Le moteur est d’accord : c’est le meilleur coup.'],
  excellent: ['Très proche du meilleur coup, tu gardes ton avantage.'],
  good: ['Un coup solide, même s’il y avait un peu mieux.'],
  book: ['Un coup théorique bien connu.'],
  inaccuracy: ['Jouable, mais ça facilite la vie de ton adversaire. Cherche des coups qui développent une nouvelle pièce.'],
  mistake: ['Ton adversaire peut gagner un pion avec une prise simple. Vérifie ce qui protège chacune de tes pièces.'],
  blunder: ['Ton fou est en prise : après l’échange, tu ne peux pas reprendre. Avant chaque coup, demande-toi ce qu’il laisse sans défense.'],
  great: ['Le seul bon coup de la position. Bien trouvé !'],
  brilliant: ['Un superbe sacrifice : la pièce ne peut pas être prise sans perdre la dame.'],
  miss: ['Tu as manqué une fourchette en e6 qui gagnait du matériel.'],
};

const ADVICE_FR = {
  development: { title: 'Bon départ : pièces sorties, roi en sécurité', summary: 'Tu as développé deux pièces mineures et gardé tes pions centraux protégés. C’est exactement ce que font les bons joueurs dans l’ouverture.', points: ['Les cavaliers avant les fous : une bonne règle de base.', 'Roque dans les prochains coups pour relier tes tours.'], drill: 'Dans ta prochaine partie, compte combien de pièces tu développes en 8 coups. Vise quatre.' },
  hanging: { title: 'Ton fou en c4 est resté sans défense', summary: 'Après d5, le fou est attaqué deux fois et défendu zéro fois. Les Noirs gagnent une pièce si tu ne le déplaces pas.', points: ['Avant chaque coup, repère les pièces que l’adversaire attaque.', 'Les pièces non défendues sont la façon la plus courante de perdre du matériel.', 'Le repli en b3 garde le fou sur la même diagonale.'], drill: 'Installe cette position et trouve la case la plus sûre pour le fou en moins de 20 secondes.' },
  plan: { title: 'Roque avant d’attaquer', summary: 'Ton roi est encore au centre alors que la colonne e s’ouvre. Un seul échec pourrait te faire perdre le droit de roquer.', points: ['Le petit roque prend un coup et met le roi à l’abri derrière trois pions.', 'Les attaques fonctionnent mieux une fois les tours reliées.'], drill: 'Joue tes trois prochaines parties avec l’objectif de roquer avant le 10e coup.' },
  tactic: { title: 'Cherche les fourchettes de cavalier', summary: 'Le cavalier est la meilleure pièce pour les fourchettes. Le roi et la tour noirs sont à un saut de cavalier l’un de l’autre.', points: ['Une fourchette attaque deux pièces en même temps.', 'Les échecs sont la façon la plus forcée de créer une fourchette.'], drill: 'Trouve le coup de cavalier qui attaque à la fois le roi et la tour.' },
};

const SUMMARY_FR = {
  strengths: ['Développement rapide dans l’ouverture', 'Tu as pris le matériel offert'],
  weaknesses: ['Pièces laissées sans défense après le 10e coup', 'Roque tardif'],
  nextSteps: ['Avant chaque coup, vérifie lesquelles de tes pièces sont attaquées', 'Affronte Nora ensuite : elle punit les pièces en prise moins souvent que tu ne le crois'],
  keyMoment: { ply: 9, text: 'Fc4 a laissé le fou en prise après d5.' },
};

function relocalize(c, lang) {
  const fr = lang === 'fr';
  const en = Object.fromEntries(ADVICE_BANK.map((a) => [a.kind, a]));
  c.s.advice = c.s.advice.map((a) => ({ ...a, ...(fr ? ADVICE_FR[a.kind] : en[a.kind]) }));
  for (const m of c.s.moves) if (m.review) m.review = { ...m.review, comment: (fr ? COMMENTS_FR : COMMENTS)[m.review.classification][0] };
  if (c.s.summary) c.s.summary = { ...c.s.summary, ...(fr ? SUMMARY_FR : SUMMARY) };
  if (c.s.result?.reason === 'resign') c.s.result = { ...c.s.result, text: fr ? `${c.s.result.winner === c.s.playerColor ? 'Leo a abandonné.' : 'Tu as abandonné.'}` : `${c.s.result.winner === c.s.playerColor ? 'Leo resigned.' : 'You resigned.'}` };
  c.s.hint = null;
}

const SUMMARY = {
  accuracy: 78.4, acpl: 42, estimatedElo: 1050,
  counts: { brilliant: 0, great: 1, best: 6, excellent: 4, good: 3, book: 3, forced: 1, inaccuracy: 2, mistake: 1, miss: 1, blunder: 1 },
  phases: { opening: 91, middlegame: 72, endgame: null },
  strengths: ['Quick development in the opening', 'You took free material when it was offered'],
  weaknesses: ['Leaving pieces undefended after move 10', 'Castling late'],
  nextSteps: ['Before every move, check which of your pieces are attacked', 'Try Nora next: she punishes hanging pieces less often than you think'],
  suggestedBotId: 'nora',
  keyMoment: { ply: 9, text: 'Bc4 left the bishop hanging after d5.' },
};

function makeHistory(n) {
  const out = [];
  const res = ['win', 'loss', 'loss', 'win', 'draw', 'win', 'loss', 'win', 'win', 'loss', 'win', 'win'];
  const weak = [['Leaving pieces undefended', 'Castling late'], ['Missing forks'], ['Leaving pieces undefended'], ['Trading when ahead in development', 'Missing forks'], ['Leaving pieces undefended'], ['Weak back rank']];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 9, 3 + i * 2, 18));
    const themes = [['hung-piece'], ['fork', 'hung-piece'], ['pin'], ['hung-piece', 'ignored-threat'], ['missed-fork'], []][i % 6];
    const record = { id: `r${i}`, date: d.toISOString().slice(0, 10), source: i % 4 === 3 ? 'import' : 'bot', result: res[i % res.length], playerColor: 'w', opponent: i % 4 === 3 ? 'pawnstorm77' : 'bot', accuracy: 60 + i * 2, acpl: 50 - i, counts: {}, weaknesses: [], phases: {}, opening: null, mistakes: themes.map((th, k) => ({ ply: 10 + k * 6, phase: 'middlegame', classification: 'mistake', themes: [th], cpLoss: 180, clock: null })) };
    if (i % 4 === 3) { out.push({ date: d.toISOString(), source: 'import', opponent: ['pawnstorm77', 'queenside_q', 'kasparov_fan'][i % 3], result: res[i % res.length], accuracy: 58 + i * 2.1, counts: {}, weaknesses: weak[i % weak.length], record }); continue; }
    out.push({ record, source: 'bot', date: d.toISOString(), botId: ['mia', 'leo', 'leo', 'nora', 'leo', 'nora', 'viktor', 'nora', 'nora', 'viktor', 'nora', 'viktor'][i % 12], result: res[i % res.length], accuracy: 58 + i * 2.1 + (i % 3) * 4 - (i % 4 === 1 ? 9 : 0), counts: {}, weaknesses: weak[i % weak.length] });
  }
  return out;
}

class MockController {
  constructor(bots) {
    this.bots = bots;
    this.subs = new Set();
    this.chess = new Chess();
    this.startFen = this.chess.fen();
    this.s = {
      status: 'setup', botId: 'leo', playerColor: 'w', orientation: 'w',
      viewPly: null, moves: [], botThinking: false, reviewing: false,
      engine: { variant: 'lite', status: 'ready', progress: 1, message: '' },
      hint: null, hintLoading: false, result: null, advice: [], summary: null,
      settings: { frequency: 'auto', evalBar: true, moveBadges: true, theme: params.get('theme') || 'system', boardTheme: params.get('board') || 'green', lang: params.get('lang') || 'en' },
      profile: { games: 0, wins: 0, losses: 0, draws: 0, history: [] },
      claude: { available: true, loadingId: null, answers: {}, error: null },
      notice: null,
      assist: { stage: 0, strategy: null, hint: null, loading: false },
      chat: { messages: [], busy: false, claude: !params.has('engineChat') },
    };
    this.adviceN = 0;
    attachChat(this, { fail: params.has('claudeFail') });
  }

  lang() { return this.s.settings.lang === 'fr' ? 'fr' : 'en'; }

  async requestAdvice() {
    const a = this.s.assist;
    if (a.stage === 0) {
      this.set({ assist: { ...a, stage: 1, loading: true } });
      await wait(700);
      this.set({ assist: { stage: 1, strategy: STRATEGY[this.lang()], hint: null, loading: false } });
    } else if (a.stage === 1) {
      this.set({ assist: { ...a, stage: 2, loading: true } });
      await wait(500);
      const moves = this.chess.moves({ verbose: true });
      const m = moves.find((x) => x.captured) || moves.find((x) => x.piece === 'n') || moves[0];
      const hint = { from: m.from, to: m.to, uci: m.from + m.to, san: m.san, text: this.lang() === 'fr' ? 'Ce coup développe une pièce et vise le centre.' : 'It develops a piece and aims at the centre.' };
      this.set({ assist: { ...this.s.assist, stage: 2, loading: false, hint }, hint });
    }
  }

  subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  emit() { const st = this.getState(); for (const f of this.subs) f(st); }
  set(patch) { Object.assign(this.s, patch); this.emit(); }

  getState() {
    const s = this.s;
    const live = this.chess.fen();
    const shown = s.viewPly == null ? s.moves.length : s.viewPly;
    const displayFen = s.viewPly == null ? live : shown === 0 ? this.startFen : s.moves[shown - 1].fenAfter;
    const c = new Chess(displayFen);
    const lastMove = shown > 0 ? { from: s.moves[shown - 1].from, to: s.moves[shown - 1].to } : null;
    let checkSquare = null;
    if (c.inCheck()) {
      const t = c.turn();
      for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === t) checkSquare = p.square;
    }
    const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 } };
    let material = 0;
    for (const row of c.board()) for (const p of row) if (p) { count[p.color][p.type]++; material += (p.color === 'w' ? 1 : -1) * VALUES[p.type]; }
    const captured = { w: [], b: [] };
    for (const col of ['w', 'b']) for (const t of ['p', 'n', 'b', 'r', 'q']) for (let i = count[col][t]; i < START[t]; i++) captured[col].push(t);
    const legal = {};
    if (s.status === 'playing' && s.viewPly == null && this.chess.turn() === s.playerColor && !s.botThinking) {
      for (const m of this.chess.moves({ verbose: true })) {
        const list = (legal[m.from] ||= []);
        if (!list.some((x) => x.to === m.to)) list.push({ to: m.to, promotion: !!m.promotion });
      }
    }
    const evalCp = material * 90 + (shown % 3) * 25 - 20;
    return {
      ...s,
      moves: s.moves.slice(),
      advice: s.advice.slice(),
      fen: live, turn: this.chess.turn(), displayFen, lastMove, checkSquare, legal, captured, material,
      evaluation: c.isCheckmate() ? { cp: null, mate: 0 } : { cp: evalCp, mate: null },
    };
  }

  /* ---- actions ---- */
  newGame({ botId, color }) {
    const playerColor = color === 'random' ? (rnd() < 0.5 ? 'w' : 'b') : color;
    this.chess = new Chess();
    this.startFen = this.chess.fen();
    const bot = this.bots.find((b) => b.id === botId);
    Object.assign(this.s, { status: 'playing', botId, playerColor, orientation: playerColor, viewPly: null, moves: [], hint: null, result: null, advice: [], summary: null, botThinking: false, reviewing: false });
    this.adviceN = 0;
    if (bot?.variant === 'full') this.simulateLoad('full');
    this.emit();
    if (playerColor === 'b') this.botReply();
  }

  async simulateLoad(variant, fail = false) {
    for (let p = 0; p <= 1; p += 0.08) {
      this.set({ engine: { variant, status: 'loading', progress: p, message: variant === 'full' ? `Downloading Stockfish 19 (${Math.round(p * 99)} of 99 MB)` : 'Loading engine' } });
      await wait(160);
      if (fail && p > 0.5) { this.set({ engine: { variant, status: 'error', progress: p, message: 'The download was interrupted. Check your connection.' } }); return; }
    }
    this.set({ engine: { variant, status: 'ready', progress: 1, message: '' } });
  }

  push(m, review = null) {
    const ply = this.s.moves.length + 1;
    this.s.moves.push({ ply, san: m.san, uci: m.from + m.to + (m.promotion || ''), from: m.from, to: m.to, color: m.color, fenAfter: this.chess.fen(), review });
    return ply;
  }

  fakeReview(m, ply, cls) {
    const classification = cls || pick(['best', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'great', 'blunder']);
    return {
      ply, moveNumber: Math.ceil(ply / 2), color: m.color, uci: m.from + m.to, san: m.san,
      classification, label: classification[0].toUpperCase() + classification.slice(1),
      cpLoss: 0, winBefore: 50, winAfter: 50, accuracy: 80,
      evalWhite: { cp: 30, mate: null },
      best: { uci: 'g1f3', san: 'Nf3' }, bestLine: ['Nf3', 'Nc6', 'Bb5', 'a6'], reply: { uci: 'd7d5', san: 'd5' },
      comment: pick((this.s.settings.lang === 'fr' ? COMMENTS_FR : COMMENTS)[classification]), themes: [],
    };
  }

  move({ from, to, promotion }) {
    const s = this.s;
    if (s.status !== 'playing' || s.viewPly != null || this.chess.turn() !== s.playerColor) return false;
    let m;
    try { m = this.chess.move({ from, to, promotion: promotion || 'q' }); } catch { return false; }
    const ply = this.push(m);
    s.hint = null;
    s.assist = { stage: 0, strategy: null, hint: null, loading: false };
    s.reviewing = true;
    s.botThinking = !this.chess.isGameOver();
    this.emit();
    (async () => {
      await wait(450);
      const mv = s.moves[ply - 1];
      if (mv) mv.review = this.fakeReview(m, ply);
      s.reviewing = false;
      const playerMoves = s.moves.filter((x) => x.color === s.playerColor).length;
      if (playerMoves % 3 === 0) this.addAdvice(ply);
      this.emit();
      if (this.checkOver()) return;
      this.botReply();
    })();
    return true;
  }

  addAdvice(ply) {
    const a = ADVICE_BANK[this.adviceN % ADVICE_BANK.length];
    this.adviceN++;
    this.s.advice.push({ ...a, ...(this.s.settings.lang === 'fr' ? ADVICE_FR[a.kind] : {}), id: `adv-${this.adviceN}`, ply });
  }

  async botReply() {
    this.set({ botThinking: true });
    await wait(650);
    if (this.s.status !== 'playing') return;
    const moves = this.chess.moves({ verbose: true });
    if (!moves.length) return;
    const caps = moves.filter((m) => m.captured);
    const m = this.chess.move(caps.length && rnd() < 0.7 ? pick(caps) : pick(moves));
    this.push(m);
    this.s.botThinking = false;
    this.emit();
    this.checkOver();
  }

  checkOver() {
    const c = this.chess;
    if (!c.isGameOver()) return false;
    const winner = c.isCheckmate() ? (c.turn() === 'w' ? 'b' : 'w') : null;
    this.finish({ winner, reason: c.isCheckmate() ? 'checkmate' : 'draw', text: c.isCheckmate() ? `${winner === 'w' ? 'White' : 'Black'} wins by checkmate.` : 'Draw.' });
    return true;
  }

  async finish(result) {
    this.set({ status: 'over', result, botThinking: false, legal: {} });
    await wait(1400);
    const p = this.s.profile;
    const r = !result.winner ? 'draw' : result.winner === this.s.playerColor ? 'win' : 'loss';
    p.games++; p[r === 'win' ? 'wins' : r === 'loss' ? 'losses' : 'draws']++;
    p.history.push({ date: new Date().toISOString(), botId: this.s.botId, result: r, accuracy: SUMMARY.accuracy, counts: SUMMARY.counts, weaknesses: SUMMARY.weaknesses });
    this.set({ summary: { ...SUMMARY, ...(this.s.settings.lang === 'fr' ? SUMMARY_FR : {}) } });
  }

  undo() {
    const s = this.s;
    if (s.status !== 'playing') return;
    let n = 0;
    while (s.moves.length && (n === 0 || s.moves[s.moves.length - 1].color !== s.playerColor)) {
      this.chess.undo(); const m = s.moves.pop(); n++;
      if (m.color === s.playerColor) break;
    }
    const plies = s.moves.length;
    s.advice = s.advice.filter((a) => a.ply <= plies);
    this.set({ viewPly: null, hint: null, botThinking: false });
  }

  async requestHint() {
    this.set({ hintLoading: true });
    await wait(700);
    const moves = this.chess.moves({ verbose: true });
    const m = moves.find((x) => x.captured) || moves.find((x) => x.piece === 'n') || moves[0];
    this.set({ hintLoading: false, hint: { from: m.from, to: m.to, uci: m.from + m.to, san: m.san, text: `Look at ${m.san}: it ${m.captured ? 'wins material' : 'develops a piece toward the centre'}.` } });
  }

  resign() {
    const s = this.s;
    this.finish({ winner: s.playerColor === 'w' ? 'b' : 'w', reason: 'resign', text: 'You resigned.' });
  }

  flip() { this.set({ orientation: this.s.orientation === 'w' ? 'b' : 'w' }); }
  goTo(ply) { this.set({ viewPly: ply == null || ply >= this.s.moves.length ? null : Math.max(0, ply) }); }
  openSetup() { this.chess = new Chess(); this.startFen = this.chess.fen(); this.set({ status: 'setup', moves: [], viewPly: null, result: null, summary: null, advice: [], hint: null }); }
  setSettings(patch) {
    if (patch.lang && patch.lang !== this.s.settings.lang) relocalize(this, patch.lang);
    this.set({ settings: { ...this.s.settings, ...patch } });
  }
  dismissAdvice(id) { this.set({ advice: this.s.advice.filter((a) => a.id !== id) }); }
  async askClaude(id) {
    this.set({ claude: { ...this.s.claude, loadingId: id, error: null } });
    await wait(1600);
    if (params.has('claudeFail') && !this._failedOnce) {
      this._failedOnce = true;
      this.set({ claude: { ...this.s.claude, loadingId: null, error: 'Claude did not answer in time. Try again.' } });
      return;
    }
    const text = 'Think of every piece as needing a bodyguard.\n\nWhen your bishop went to c4 it looked active, but nothing protected it. Black only needed one pawn move, d5, to attack it with a pawn, and pawns are the cheapest attackers on the board.\n\nA quick habit: after choosing a move, look at the square you are moving to and count attackers and defenders. If attackers win, pick another square. <b>Tags</b> like this stay plain text.';
    this.set({ claude: { ...this.s.claude, loadingId: null, answers: { ...this.s.claude.answers, [id]: text } } });
  }
  retryEngine() { this.simulateLoad(this.s.engine.variant || 'full'); }
  exportPgn() {
    if (!this.s.moves.length) return '';
    const body = this.s.moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m.san}` : m.san)).join(' ');
    return `[Event "Chess Coach"]\n[White "You"]\n[Black "Bot"]\n[Result "*"]\n\n${body} *\n`;
  }
  resetProfile() { this.set({ profile: { games: 0, wins: 0, losses: 0, draws: 0, history: [] } }); }

  /* ---- scenario helpers ---- */
  playScript(sans, playerColor = 'w') {
    this.s.status = 'playing';
    this.s.playerColor = playerColor;
    this.s.orientation = playerColor;
    const classes = ['book', 'best', 'excellent', 'inaccuracy', 'best', 'blunder', 'great', 'good', 'mistake', 'best'];
    let k = 0;
    for (const san of sans) {
      const m = this.chess.move(san);
      const ply = this.push(m);
      if (m.color === playerColor) this.s.moves[ply - 1].review = this.fakeReview(m, ply, classes[k++ % classes.length]);
    }
  }
}

const SCRIPT = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'O-O', 'd6', 'Bg5', 'h6', 'Bxf6', 'Qxf6', 'Nc3', 'Bg4', 'Nd5', 'Qd8', 'c3', 'Ne7', 'Nxe7', 'Qxe7', 'h3', 'Bxf3', 'Qxf3'];

async function main() {
  let bots = FALLBACK_BOTS;
  try { bots = (await import('../js/bots.js')).BOTS || bots; } catch { /* use fallback */ }
  const c = new MockController(bots);
  c.s.profile = { games: 12, wins: 7, losses: 4, draws: 1, history: makeHistory(12) };
  if (params.has('fresh')) c.s.profile = { games: 0, wins: 0, losses: 0, draws: 0, history: [] };

  switch (scenario) {
    case 'setup': break;
    case 'empty': Object.assign(c.s, { status: 'playing', botId: 'nora' }); break;
    case 'black': c.s.botId = 'viktor'; c.playScript(SCRIPT.slice(0, 12), 'b'); c.s.advice = [{ ...ADVICE_BANK[2], id: 'a1', ply: 6 }]; break;
    case 'promo': {
      c.chess = new Chess('8/4P1k1/8/8/8/8/5K2/8 w - - 0 1'); c.startFen = c.chess.fen();
      Object.assign(c.s, { status: 'playing', botId: 'pip' }); break;
    }
    case 'loading': Object.assign(c.s, { status: 'playing', botId: 'max', botThinking: true, engine: { variant: 'full', status: 'loading', progress: 0.46, message: 'Downloading Stockfish 19 (45 of 99 MB)' } }); c.playScript(['e4']); c.s.botThinking = true; break;
    case 'error': Object.assign(c.s, { status: 'playing', botId: 'max', engine: { variant: 'full', status: 'error', progress: 0.6, message: 'The download was interrupted. Check your connection and retry.' } }); c.playScript(['d4']); break;
    case 'setup-loading': c.s.botId = 'max'; Object.assign(c.s, { engine: { variant: 'full', status: 'loading', progress: 0.3, message: 'Downloading Stockfish 19 (30 of 99 MB)' } }); break;
    case 'over':
    case 'reviewing': {
      c.s.botId = 'leo';
      c.playScript(SCRIPT);
      c.s.advice = ADVICE_BANK.slice(0, 3).map((a, i) => ({ ...a, id: `a${i}`, ply: 5 + i * 6 }));
      c.s.status = 'over';
      c.s.result = { winner: 'w', reason: 'resign', text: 'Leo resigned.' };
      if (scenario === 'over') c.s.summary = { ...SUMMARY };
      break;
    }
    case 'claude': {
      c.s.botId = 'leo';
      c.playScript(SCRIPT.slice(0, 10));
      c.s.advice = ADVICE_BANK.slice(0, 2).map((a, i) => ({ ...a, id: `a${i}`, ply: 3 + i * 6 }));
      c.s.claude.answers = {}; c.s.claude.loadingId = 'a1';
      break;
    }
    case 'notice': c.s.notice = 'Max is not available offline. Playing at full strength with the lite engine instead.'; c.s.botId = 'max'; c.playScript(SCRIPT.slice(0, 4)); break;
    case 'history': c.playScript(SCRIPT.slice(0, 16)); c.s.botId = 'nora'; c.s.viewPly = 9; c.s.advice = ADVICE_BANK.slice(0, 2).map((a, i) => ({ ...a, id: `a${i}`, ply: 3 + i * 6 })); break;
    case 'playing':
    default: {
      c.s.botId = 'leo';
      c.playScript(SCRIPT.slice(0, 18));
      c.s.advice = ADVICE_BANK.slice(0, 3).map((a, i) => ({ ...a, id: `a${i}`, ply: 5 + i * 5 }));
      c.s.claude.answers = { a0: 'Developing pieces early means each one can join the fight.\n\nYou did that well here.' };
      c.s.hint = params.has('hint') ? { from: 'f1', to: 'e1', uci: 'f1e1', san: 'Re1', text: 'Bring the rook to the open e-file.' } : null;
    }
  }
  if (params.get('claude') === 'off') c.s.claude.available = false;
  if (c.s.settings.lang === 'fr') relocalize(c, 'fr');
  const lang = c.lang();
  const a = params.get('assist');
  if (a === '1' || a === '2') {
    c.s.assist = { stage: Number(a), strategy: STRATEGY[lang], hint: null, loading: false };
    if (a === '2') { c.s.assist.hint = { from: 'f1', to: 'e1', uci: 'f1e1', san: 'Re1', text: lang === 'fr' ? 'La tour prend la colonne e qui va s’ouvrir.' : 'The rook takes the e-file before it opens.' }; c.s.hint = c.s.assist.hint; }
  }
  if (params.get('chat')) c.s.chat = chatPreset(params.get('chat'), lang, c.s.chat.claude);
  const puzzles = new MockPuzzles({ lang, scenario: params.get('pz'), mode: params.get('pzmode') || 'rated', claude: c.s.chat.claude, chatFail: params.has('claudeFail') });
  const setSettings = c.setSettings.bind(c);
  const analysis = new MockAnalysis({ lang, scenario: params.get('an') || 'idle', claude: c.s.chat.claude });
  c.setSettings = (patch) => { setSettings(patch); if (patch.lang) { puzzles.setLanguage(patch.lang); analysis.setLanguage(patch.lang); } };
  window.mockAnalysis = analysis;
  window.mock = c;
  window.mockPuzzles = puzzles;
  mountApp(document.getElementById('app'), c, { bots, puzzles, analysis });
  const view = params.get('view');
  if (view) document.querySelector(`.rail-btn[data-view="${view}"]`)?.click();
  const tab = params.get('tab');
  if (tab) document.getElementById(`tab-${tab}`)?.click();
  const pztab = params.get('pztab');
  if (pztab) document.getElementById(`pztab-${pztab}`)?.click();
  if (!params.has('bare')) {
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Mock scenario');
    sel.style.cssText = 'position:fixed;right:8px;bottom:70px;z-index:99;font:12px system-ui;opacity:.75';
    for (const s of ['setup', 'setup-loading', 'playing', 'empty', 'black', 'history', 'promo', 'loading', 'error', 'claude', 'notice', 'reviewing', 'over']) {
      const o = document.createElement('option'); o.value = s; o.textContent = s; if (s === scenario) o.selected = true; sel.append(o);
    }
    sel.addEventListener('change', () => { params.set('s', sel.value); location.search = params.toString(); });
    document.body.append(sel);
  }
}

main();
