// Mock analysis controller (import a game + coach review) for tests/ui-mock.html.
// &view=analyze&an=idle|importing|choose|ready|analyzing|done|blocked|need-username|illegal|not-found|engine|empty-library
import { Chess } from '../vendor/chess.js';
import { attachChat, chatPreset } from './ui-mock-puzzles.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SANS = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3', 'Be7', 'O-O', 'O-O',
  'Be3', 'Be6', 'f4', 'exf4', 'Rxf4', 'Nc6', 'Qd2', 'Ne5', 'Rf1', 'Neg4', 'Bxg4', 'Bxg4', 'h3', 'Be6', 'Nd4', 'Qd7', 'Rad1', 'Rac8'];
const CLASSES = ['book', 'book', 'book', 'book', 'best', 'excellent', 'good', 'inaccuracy', 'best', 'mistake', 'best', 'great', 'blunder', 'best', 'good', 'miss', 'best'];

const HEADERS = {
  white: 'kasparov_fan', black: 'sample_player', whiteElo: '1342', blackElo: '1298', result: '0-1', date: '2026-11-28',
  event: 'Live Chess', site: 'Chess.com', link: 'https://www.chess.com/game/live/123456789', timeControl: '600', termination: 'won on time', eco: 'B90',
};

const TEXT = {
  en: {
    headline: 'A sharp Najdorf you held together, then won on the clock',
    story: [
      'You knew the opening well: the first ten moves matched theory and you developed calmly.',
      'The middlegame turned on move 13. Your knight jump to g4 looked active but left e5 to White; the engine prefers keeping the knight in the centre.',
      'After the bishop trade White had a clear plan on the f-file. You defended accurately, and your opponent ran out of time in a better position.',
    ],
    opening: { name: 'Sicilian Najdorf, English Attack', leftBookPly: 10, text: 'You followed theory until move 5.' },
    moments: [
      { ply: 20, kind: 'mistake', title: 'exf4 opened the f-file for White', text: 'Taking on f4 brought the white rook into play with tempo.', why: 'Open files help the side with more pieces ready to use them.', better: { uci: 'b8d7', san: 'Nbd7' } },
      { ply: 26, kind: 'blunder', title: 'Neg4 lost a pawn', text: 'The knight looked aggressive but it can simply be taken.', why: 'A piece that goes forward without support is often lost.', better: { uci: 'e5c4', san: 'Nc4' } },
      { ply: 30, kind: 'miss', title: 'You missed Bxh3', text: 'The pawn on h3 was defended only once after Nd4.', why: 'Count attackers and defenders after every enemy move.', better: { uci: 'e6h3', san: 'Bxh3' } },
    ],
    timeNotes: ['You spent 3 minutes on move 12 and then played the next ten moves in under 20 seconds each.'],
    patterns: [
      { key: 'loose-knight', title: 'Knights sent forward without support', text: 'This happened in 3 of your last 5 games.', games: 3, of: 5, trend: 'worse' },
      { key: 'opening', title: 'Opening preparation', text: 'You left theory later than in previous games.', games: 4, of: 5, trend: 'better' },
    ],
    lessons: [
      { title: 'Check the square before you jump', text: 'Before a knight move, count who attacks and defends the target square.', drill: 'In your next three games, say out loud the defenders of every square your knight lands on.' },
      { title: 'Keep files closed when behind in development', text: 'Captures that open lines help the side with more active pieces.', drill: 'Find two positions in your games where a capture opened a file for your opponent.' },
    ],
  },
  fr: {
    headline: 'Une Najdorf tranchante bien tenue, puis gagnée à la pendule',
    story: [
      'Tu connaissais bien l’ouverture : les dix premiers coups suivaient la théorie et tu t’es développé calmement.',
      'Le milieu de jeu a basculé au 13e coup. Le saut de cavalier en g4 semblait actif mais laissait e5 aux Blancs ; le moteur préfère garder le cavalier au centre.',
      'Après l’échange des fous, les Blancs avaient un plan clair sur la colonne f. Tu as défendu avec précision, et ton adversaire a perdu au temps dans une meilleure position.',
    ],
    opening: { name: 'Sicilienne Najdorf, attaque anglaise', leftBookPly: 10, text: 'Tu as suivi la théorie jusqu’au 5e coup.' },
    moments: [
      { ply: 20, kind: 'mistake', title: 'exf4 a ouvert la colonne f aux Blancs', text: 'La prise en f4 a fait entrer la tour blanche avec gain de temps.', why: 'Les colonnes ouvertes aident le camp qui a le plus de pièces prêtes à s’en servir.', better: { uci: 'b8d7', san: 'Nbd7' } },
      { ply: 26, kind: 'blunder', title: 'Cg4 a perdu un pion', text: 'Le cavalier semblait agressif mais il peut simplement être pris.', why: 'Une pièce qui avance sans soutien est souvent perdue.', better: { uci: 'e5c4', san: 'Nc4' } },
      { ply: 30, kind: 'miss', title: 'Tu as manqué Fxh3', text: 'Le pion h3 n’était défendu qu’une fois après Cd4.', why: 'Compte attaquants et défenseurs après chaque coup adverse.', better: { uci: 'e6h3', san: 'Bxh3' } },
    ],
    timeNotes: ['Tu as passé 3 minutes sur le 12e coup, puis joué les dix suivants en moins de 20 secondes chacun.'],
    patterns: [
      { key: 'loose-knight', title: 'Cavaliers envoyés en avant sans soutien', text: 'C’est arrivé dans 3 de tes 5 dernières parties.', games: 3, of: 5, trend: 'worse' },
      { key: 'opening', title: 'Préparation de l’ouverture', text: 'Tu es sorti de la théorie plus tard que dans tes parties précédentes.', games: 4, of: 5, trend: 'better' },
    ],
    lessons: [
      { title: 'Vérifie la case avant de sauter', text: 'Avant un coup de cavalier, compte qui attaque et qui défend la case visée.', drill: 'Dans tes trois prochaines parties, dis à voix haute les défenseurs de chaque case où arrive ton cavalier.' },
      { title: 'Garde les colonnes fermées si tu es en retard de développement', text: 'Les prises qui ouvrent des lignes aident le camp aux pièces les plus actives.', drill: 'Trouve dans tes parties deux positions où une prise a ouvert une colonne à ton adversaire.' },
    ],
  },
};

const ERRORS = {
  blocked: { en: 'Chess.com cannot be reached from this page.', fr: 'Impossible de joindre chess.com depuis cette page.' },
  'need-username': { en: 'Your chess.com username is needed to find this game.', fr: 'Ton pseudo chess.com est nécessaire pour retrouver cette partie.' },
  'illegal-move': { en: 'Move 14 for Black (Nxe9) is not a legal move.', fr: 'Le 14e coup des Noirs (Cxe9) n’est pas un coup légal.' },
  'not-found': { en: 'That game was not found on chess.com.', fr: 'Cette partie est introuvable sur chess.com.' },
  engine: { en: 'The engine stopped during the analysis.', fr: 'Le moteur s’est arrêté pendant l’analyse.' },
};

function buildMoves() {
  const c = new Chess();
  let clockW = 600; let clockB = 600;
  return SANS.map((s, i) => {
    let m;
    try { m = c.move(s); } catch { const all = c.moves({ verbose: true }); m = c.move(all.find((x) => !x.captured && x.piece !== 'k') || all[0]); }
    if (m.color === 'w') clockW -= 8 + (i % 5) * 4; else clockB -= 10 + (i % 4) * 6;
    return { ply: i + 1, san: m.san, uci: m.from + m.to + (m.promotion || ''), from: m.from, to: m.to, color: m.color, fenAfter: c.fen(), review: null, clock: m.color === 'w' ? clockW : clockB };
  });
}

function review(m, k, lang) {
  const cls = CLASSES[k % CLASSES.length];
  const fr = lang === 'fr';
  const label = cls[0].toUpperCase() + cls.slice(1);
  return { ply: m.ply, moveNumber: Math.ceil(m.ply / 2), color: m.color, uci: m.uci, san: m.san, classification: cls, label, cpLoss: 0, winBefore: 50, winAfter: 50, accuracy: 80,
    evalWhite: { cp: 20, mate: null }, best: { uci: 'b8d7', san: 'Nbd7' }, bestLine: ['Nbd7', 'Qd2'], reply: null,
    comment: fr ? 'Coup commenté par le coach (exemple).' : 'Coach comment on this move (sample).', themes: [] };
}

const LIBRARY = [
  { id: 'g1', headers: HEADERS, playerColor: 'b', accuracy: 81.2, result: 'win', analyzedAt: '2026-11-28T20:00:00Z' },
  { id: 'g2', headers: { ...HEADERS, white: 'sample_player', black: 'pawnstorm77', whiteElo: '1290', blackElo: '1315', result: '0-1', date: '2026-11-25' }, playerColor: 'w', accuracy: 68.4, result: 'loss', analyzedAt: '2026-11-25T19:00:00Z' },
  { id: 'g3', headers: { ...HEADERS, white: 'sample_player', black: 'Leo (bot)', result: '1/2-1/2', date: '2026-11-21' }, playerColor: 'w', accuracy: 74.9, result: 'draw', analyzedAt: '2026-11-21T19:00:00Z' },
];

export class MockAnalysis {
  constructor({ lang = 'en', scenario = 'idle', claude = true } = {}) {
    this._lang = lang;
    this.subs = new Set();
    this.all = buildMoves();
    this.s = {
      status: 'idle', error: null, candidates: [], game: null, playerColor: null, guessedColor: null,
      progress: { done: 0, total: 0 }, moves: [], report: null, viewPly: null,
      chat: { messages: [], busy: false, claude },
      library: scenario === 'empty-library' ? [] : LIBRARY.slice(), username: 'sample_player',
    };
    attachChat(this);
    this.preset(scenario);
  }

  lang() { return this._lang; }
  subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  emit() { const st = this.getState(); for (const f of this.subs) f(st); }
  set(p) { Object.assign(this.s, p); this.emit(); }

  getState() {
    const moves = this.s.moves;
    const shown = this.s.viewPly == null ? moves.length : this.s.viewPly;
    const fen = shown ? moves[shown - 1].fenAfter : new Chess().fen();
    const c = new Chess(fen);
    let checkSquare = null;
    if (c.inCheck()) for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === c.turn()) checkSquare = p.square;
    const ev = this.s.report?.evals?.find((e) => e.ply === shown);
    const cp = ev ? Math.round((ev.win - 50) * 12) : 0;
    return {
      ...this.s, moves: moves.slice(), fen, checkSquare,
      lastMove: shown ? { from: moves[shown - 1].from, to: moves[shown - 1].to } : null,
      orientation: this.s.playerColor || 'w',
      evaluation: moves.length ? { cp, mate: null } : null,
    };
  }

  game() { return { id: 'g1', headers: HEADERS, moves: this.all.map((m) => m.uci), san: this.all.map((m) => m.san), clocks: this.all.map((m) => m.clock) }; }

  report() {
    const T = TEXT[this._lang];
    const evals = this.all.map((m, i) => ({ ply: m.ply, win: Math.max(4, Math.min(96, 50 + Math.sin(i / 4) * 18 - (i > 24 ? (i - 24) * 3 : 0) + (i > 30 ? 30 : 0))) }));
    return {
      summary: { accuracy: 81.2, acpl: 38, estimatedElo: 1380, counts: { book: 4, best: 5, excellent: 1, good: 2, great: 1, inaccuracy: 1, mistake: 1, miss: 1, blunder: 1 }, phases: { opening: 95, middlegame: 72, endgame: null }, strengths: [], weaknesses: [], nextSteps: [] },
      headline: T.headline, story: T.story, opening: T.opening, evals,
      keyMoments: T.moments.map((m) => ({ ...m, arrow: null, fenBefore: this.all[m.ply - 2]?.fenAfter })),
      timeNotes: T.timeNotes, patterns: T.patterns, lessons: T.lessons, record: {},
    };
  }

  /* ---- API ---- */
  importText(text) {
    this.set({ status: 'importing', error: null });
    setTimeout(() => {
      if (/chess\.com/.test(text)) { this.set({ status: 'error', error: { code: 'blocked', message: ERRORS.blocked[this._lang] } }); return; }
      if (/\[Event/g.test(text) && (text.match(/\[Event/g) || []).length > 1) { this.preset('choose'); this.emit(); return; }
      this.preset('ready'); this.emit();
    }, 700);
  }
  importFile(text) { this.importText(text || '1. e4'); }
  chooseGame() { this.preset('ready'); this.emit(); }

  async analyze({ playerColor }) {
    this.s.playerColor = playerColor;
    this.s.status = 'analyzing';
    this.s.moves = [];
    this.s.report = null;
    this.s.progress = { done: 0, total: this.all.length };
    this.cancelled = false;
    for (let i = 0; i < this.all.length && !this.cancelled; i++) {
      const m = { ...this.all[i] };
      if (m.color === playerColor) m.review = review(m, i, this._lang);
      this.s.moves.push(m);
      this.s.progress = { done: i + 1, total: this.all.length };
      this.s.viewPly = null;
      this.emit();
      await wait(90);
    }
    if (this.cancelled) return;
    this.s.report = this.report();
    this.s.status = 'done';
    this.emit();
  }

  cancel() { this.cancelled = true; this.preset('ready'); this.emit(); }
  reset() { this.cancelled = true; Object.assign(this.s, { status: 'idle', error: null, game: null, moves: [], report: null, viewPly: null, candidates: [] }); this.emit(); }
  goTo(ply) { this.set({ viewPly: ply == null || ply >= this.s.moves.length ? null : Math.max(0, ply) }); }
  openSaved() { this.preset('done'); this.emit(); }
  deleteSaved(id) { this.set({ library: this.s.library.filter((g) => g.id !== id) }); }
  setUsername(name) { this.set({ username: name }); }
  exportPgn() {
    const hd = HEADERS;
    const tags = `[Event "${hd.event}"]\n[Site "${hd.site}"]\n[Date "${hd.date.replace(/-/g, '.')}"]\n[White "${hd.white}"]\n[Black "${hd.black}"]\n[Result "${hd.result}"]\n[WhiteElo "${hd.whiteElo}"]\n[BlackElo "${hd.blackElo}"]\n[ECO "${hd.eco}"]\n`;
    const body = this.all.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m.san}` : m.san)).join(' ');
    return `${tags}\n${body} ${hd.result}\n`;
  }
  setLanguage(l) {
    this._lang = l;
    if (this.s.report) this.s.report = this.report();
    if (this.s.error && ERRORS[this.s.error.code]) this.s.error = { ...this.s.error, message: ERRORS[this.s.error.code][l] };
    this.emit();
  }

  preset(kind) {
    const s = this.s;
    switch (kind) {
      case 'importing': s.status = 'importing'; break;
      case 'choose':
        s.status = 'choose';
        s.candidates = [
          { index: 0, headers: HEADERS, plies: 34 },
          { index: 1, headers: { ...HEADERS, white: 'sample_player', black: 'pawnstorm77', result: '0-1', date: '2026-11-25' }, plies: 61 },
          { index: 2, headers: { ...HEADERS, white: 'queenside_q', black: 'sample_player', result: '1/2-1/2', date: '2026-11-20', event: 'Daily Chess' }, plies: 88 },
        ];
        break;
      case 'ready': s.status = 'ready'; s.game = this.game(); s.guessedColor = 'b'; break;
      case 'analyzing':
        s.status = 'analyzing'; s.game = this.game(); s.playerColor = 'b';
        s.moves = this.all.slice(0, 14).map((m, i) => (m.color === 'b' ? { ...m, review: review(m, i, this._lang) } : { ...m }));
        s.progress = { done: 14, total: this.all.length };
        break;
      case 'done':
      case 'done-chat':
        s.status = 'done'; s.game = this.game(); s.playerColor = 'b';
        s.moves = this.all.map((m, i) => (m.color === 'b' ? { ...m, review: review(m, i, this._lang) } : { ...m }));
        s.progress = { done: this.all.length, total: this.all.length };
        s.report = this.report();
        if (kind === 'done-chat') s.chat = chatPreset('answered', this._lang, s.chat.claude);
        break;
      default:
        if (ERRORS[kind] || kind === 'illegal') {
          const code = kind === 'illegal' ? 'illegal-move' : kind;
          s.status = 'error';
          s.error = { code, message: ERRORS[code][this._lang] };
        }
    }
  }
}
