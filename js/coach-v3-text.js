// Texts for the full game report (Version 3), English and French. Same conventions as coach-text.js.

import { helpers, finish } from './coach-text.js';

const NBSP = ' ';
export const clockText = (s) => {
  if (s == null || !Number.isFinite(s)) return '';
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/** French durations: "30 s", "4 min 10 s", "1 h 05 min". */
export const clockFr = (s) => {
  if (s == null || !Number.isFinite(s)) return '';
  const v = Math.max(0, Math.round(s));
  const h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), sec = v % 60;
  if (h) return `${h}${NBSP}h${NBSP}${String(m).padStart(2, '0')}${NBSP}min`;
  if (m) return sec ? `${m}${NBSP}min${NBSP}${sec}${NBSP}s` : `${m}${NBSP}min`;
  return `${sec}${NBSP}s`;
};

const BUCKET = {
  en: ['losing', 'worse', 'about equal', 'better', 'winning'],
  fr: ['perdante', 'inférieure', 'équilibrée', 'supérieure', 'gagnante'],
};
export function bucketOf(win) { return win < 20 ? 0 : win < 40 ? 1 : win <= 60 ? 2 : win <= 80 ? 3 : 4; }

const PHASE_EN = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' };
const PHASE_FR = { opening: 'Ouverture', middlegame: 'Milieu de partie', endgame: 'Finale' };

// "why it happened" per theme, in plain words
const WHY = {
  en: {
    'hung-piece': 'The move was played without the blunder check: nobody asked what the opponent could capture afterwards.',
    'ignored-threat': 'The opponent\'s previous move created a threat, and this move did not answer it.',
    'bad-trade': 'The exchange was not counted to the end: who takes last, and what is left?',
    'allowed-mate': 'The opponent\'s checks after this move were not looked at, so the danger to the king was missed.',
    'back-rank': 'The king had no escape square, and the back rank was left without a defender.',
    fork: 'Two pieces were left where a single enemy piece could attack both.',
    pin: 'Pieces were left lined up, so an enemy bishop, rook or queen could pin them.',
    skewer: 'Valuable pieces were left on one line, so an enemy piece could attack through them.',
    'discovered-attack': 'An enemy piece was hiding a line piece behind it, and that line was not watched.',
    'missed-mate': 'Not every check was looked at: one of them won the game.',
    'missed-material': 'Captures were not checked first: an enemy piece was there for the taking.',
    'missed-fork': 'Double attacks were not looked for: one move could hit two targets.',
    'missed-chance': 'The opponent\'s mistake went unnoticed: after their move, forcing moves were not checked first.',
    'king-safety': 'The king\'s safety was neglected: castling, or the pawns in front of the king.',
    'early-queen': 'The queen came out before the minor pieces, so it could be chased with tempo.',
    'same-piece-twice': 'Time was spent moving the same piece again instead of developing a new one.',
    development: 'Development was slow: knights and bishops were still at home.',
    'king-activity': 'In the endgame the king stayed passive when it should have joined the fight.',
    'passed-pawn': 'A passed pawn was not pushed or supported.',
    'trade-when-ahead': 'With extra material, a chance to trade pieces was skipped.',
  },
  fr: {
    'hung-piece': 'Le coup a été joué sans la vérification anti-gaffe : personne ne s\'est demandé ce que l\'adversaire pouvait prendre ensuite.',
    'ignored-threat': 'Le coup précédent de l\'adversaire créait une menace, et ce coup n\'y a pas répondu.',
    'bad-trade': 'L\'échange n\'a pas été compté jusqu\'au bout : qui prend en dernier, et que reste-t-il ?',
    'allowed-mate': 'Les échecs de l\'adversaire après ce coup n\'ont pas été regardés, donc le danger pour le roi est passé inaperçu.',
    'back-rank': 'Le roi n\'avait aucune case de fuite et la dernière rangée est restée sans défenseur.',
    fork: 'Deux pièces sont restées là où une seule pièce adverse pouvait les attaquer toutes les deux.',
    pin: 'Des pièces sont restées alignées, et un fou, une tour ou une dame adverse a pu les clouer.',
    skewer: 'Des pièces précieuses sont restées sur une même ligne, et une pièce adverse a pu les prendre en enfilade.',
    'discovered-attack': 'Une pièce adverse cachait une pièce de ligne derrière elle, et cette ligne n\'a pas été surveillée.',
    'missed-mate': 'Tous les échecs n\'ont pas été regardés : l\'un d\'eux gagnait la partie.',
    'missed-material': 'Les prises n\'ont pas été vérifiées en premier : une pièce adverse était à prendre.',
    'missed-fork': 'Les doubles attaques n\'ont pas été cherchées : un seul coup pouvait toucher deux cibles.',
    'missed-chance': 'L\'erreur de l\'adversaire est passée inaperçue : après son coup, les coups forçants n\'ont pas été vérifiés en premier.',
    'king-safety': 'La sécurité du roi a été négligée : le roque, ou les pions devant le roi.',
    'early-queen': 'La dame est sortie avant les pièces mineures, et elle a pu être chassée en perdant du temps.',
    'same-piece-twice': 'Du temps a été perdu à rejouer la même pièce au lieu d\'en développer une nouvelle.',
    development: 'Le développement a été lent : des cavaliers et des fous étaient encore à la maison.',
    'king-activity': 'En finale, le roi est resté passif alors qu\'il devait entrer dans le combat.',
    'passed-pawn': 'Un pion passé n\'a été ni poussé ni soutenu.',
    'trade-when-ahead': 'Avec du matériel en plus, une occasion d\'échanger des pièces a été laissée de côté.',
  },
};

const KIND_NOUN = {
  en: { blunder: 'your blunder', mistake: 'your mistake', miss: 'a missed chance' },
  fr: { blunder: 'ta gaffe', mistake: 'ton erreur', miss: 'une occasion manquée' },
};

const EN = {
  // headline
  'h.win': 'A win', 'h.loss': 'A loss', 'h.draw': 'A draw', 'h.unknown': 'Game review',
  'h.acc': (p, H) => ` with ${H.pct(p.acc)} accuracy`,
  'h.byYou': (p, H) => `, decided by ${KIND_NOUN.en[p.cls] || 'your mistake'} on move ${p.n} (${H.mv(p.move)})`,
  'h.byThem': (p) => `, decided when your opponent went wrong on move ${p.n}`,
  'h.slipped': (p) => `, where a winning chance slipped away on move ${p.n}`,
  'h.clean': () => ' with no decisive mistake',
  'h.gradual': () => ', lost step by step rather than by one big mistake',
  'ls.replayTitle': () => 'Study your costliest move',
  'ls.replayText': (p, H) => `${H.mv(p.move)} cost the most in this game; the engine preferred ${H.san(p.best)}. After your move it shows: ${H.line(p.line)}.`,
  'h.end': () => '.',
  // story
  'st.opening': (p) => `${p.name ? `The game followed the ${p.name}${p.left ? ` and left known lines on move ${p.left}` : ''}.` : 'The game started outside my opening book.'}`,
  'st.phase': (p, H) => `${PHASE_EN[p.phase]}: ${p.from === p.to ? `the position stayed ${BUCKET.en[p.to]} for you` : `you went from ${BUCKET.en[p.from]} to ${BUCKET.en[p.to]}`} (${p.moves} move${p.moves === 1 ? '' : 's'}, ${H.pct(p.acc)} accuracy)${p.cause ? `, mainly because of ${H.mv(p.cause)} (${p.causeLabel})` : ''}.`,
  'st.gift': (p, H) => `Your opponent went wrong on move ${p.n} (${H.mv(p.move)}); ${p.used ? 'you took the chance' : 'you did not punish it'}.`,
  'st.clean': () => 'No real mistakes in this phase.',
  'st.end.mate': (p) => `The game ended in checkmate${p.you ? ': you delivered it' : ''}.`,
  'st.end.mated': () => 'The game ended with your king checkmated.',
  'st.end.result': (p) => ({ win: 'You won the game.', loss: 'You lost the game.', draw: 'The game was drawn.' })[p.r],
  'st.end.time': (p) => ({ win: 'You won on time.', loss: 'You lost on time.', draw: 'The game was drawn.' })[p.r],
  'st.short': (p) => `A very short game: only ${p.n} of your moves to judge, so this review says little about your level.`,
  // opening block
  'op.text': (p) => `${p.name}. ${p.idea}${p.left ? ` The game left the known lines on move ${p.left}${p.who === 'you' ? ', with your move' : p.who === 'them' ? ', with your opponent\'s move' : ''}.` : ' The whole game stayed in known lines.'}`,
  // key moments
  'km.title': (p, H) => `Move ${p.n}: ${p.label} (${H.mv(p.move)})`,
  'km.titleGift': (p, H) => `Move ${p.n}: your opponent's mistake (${H.mv(p.move)})`,
  'km.titleGood': (p, H) => `Move ${p.n}: ${p.label} (${H.mv(p.move)})`,
  'km.unknownWhy': () => 'There is no simple pattern here: compare your move with the better one and follow the engine line.',
  'km.lowClock': (p) => ` You had only ${clockText(p.clock)} left: this was a time-trouble decision.`,
  'km.plentyClock': (p) => ` You still had ${clockText(p.clock)} on the clock, so this was not about speed but about what was checked.`,
  'km.longThink': (p) => ` You spent ${clockText(p.think)} on this move.`,
  'km.giftUsed': (p, H) => `Your opponent's ${H.mv(p.move)} gave you a chance, and you used it.`,
  'km.giftMissed': (p, H) => `Your opponent's ${H.mv(p.move)} gave you a chance, but your answer did not punish it.`,
  'km.giftWhy': () => 'After every opponent move, ask what it left behind, then look at checks and captures first.',
  'km.goodWhy': () => 'You looked at the forcing moves and found the only strong continuation.',
  'km.brilliantWhy': () => 'A sacrifice that works: you gave up material on purpose and the engine confirms your position stays good. Ask yourself what the sacrificed piece opened up, and look for that idea in your own games.',
  // time notes
  'tn.lowErrors': (p) => `${p.n} of your ${p.total} mistake${p.total === 1 ? '' : 's'} came with less than ${clockText(p.limit)} on the clock. In time trouble, play simple safe moves and keep your pieces protected.`,
  'tn.plentyErrors': (p) => `${p.total === 1 ? 'Your mistake' : p.total === 2 ? 'Both of your mistakes' : `All ${p.total} of your mistakes`} came with plenty of time left (more than ${clockText(p.limit)}): the problem was what you checked, not the clock.`,
  'tn.mixed': (p) => `${p.low} mistake${p.low === 1 ? '' : 's'} came in time trouble and ${p.plenty} with plenty of time.`,
  'tn.longThinkError': (p, H) => `Your longest think (${clockText(p.think)} on ${H.mv(p.move)}) ended in a ${p.label.toLowerCase()}: when you think long, finish with the blunder check before moving.`,
  'tn.timeTrouble': (p) => `You were under ${clockText(p.limit)} from move ${p.n} on.`,
  'tn.fastOpening': (p) => `You played the opening fast (about ${clockText(p.avg)} per move) and kept time for the middlegame: good.`,
  // patterns
  'pt.need': (p) => `Not enough games yet to say what keeps coming back: ${p.n} reviewed game${p.n === 1 ? '' : 's'}, at least 3 needed.`,
  'pt.theme': (p) => `In ${p.games} of your last ${p.of} games.`,
  'pt.better': () => ' It happens less often than before.',
  'pt.worse': () => ' It happens more often lately.',
  'pt.same': () => ' No change yet.',
  'pt.again': (p) => ` It happened again in this game (move ${p.n}).`,
  'pt.notThisGame': () => ' Not in this game: good.',
  'pt.accTitle': () => 'Accuracy',
  'pt.acc': (p) => `Average accuracy: ${Math.round(p.recent)}% over your last ${p.k} games, against ${Math.round(p.before)}% in the ${p.k} before.`,
  'pt.blTitle': () => 'Blunders per game',
  'pt.bl': (p) => `${p.recent.toFixed(1)} blunders per game over your last ${p.k} games, against ${p.before.toFixed(1)} in the ${p.k} before.`,
  'pt.timeTitle': () => 'Mistakes in time trouble',
  'pt.time': (p) => `In ${p.games} of your last ${p.of} games you made a mistake with less than 30 seconds left.`,
  'pt.needTitle': () => 'More games needed',
  // lessons
  'ls.instance': (p, H) => `In this game: ${H.mv(p.move)}.`,
  'ls.timeTitle': () => 'Use your clock better',
  'ls.timeText': (p) => `${p.n} of your mistakes came in time trouble.`,
  'ls.timeDrill': () => 'Spend less time in the opening on moves you know, and keep at least a third of your time for the second half of the game.',
  'ls.giftTitle': () => 'Punish your opponent\'s mistakes',
  'ls.giftText': (p, H) => `Your opponent went wrong ${p.n === 1 ? `once (${H.mv(p.move)})` : `${p.n} times`} without being punished.`,
};

const FR = {
  'h.win': 'Une victoire', 'h.loss': 'Une défaite', 'h.draw': 'Une nulle', 'h.unknown': 'Bilan de la partie',
  'h.acc': (p, H) => ` avec ${H.pct(p.acc)} de précision`,
  'h.byYou': (p, H) => `, décidée par ${KIND_NOUN.fr[p.cls] || 'ton erreur'} au coup ${p.n} (${H.mv(p.move)})`,
  'h.byThem': (p) => `, décidée quand ton adversaire s'est trompé au coup ${p.n}`,
  'h.slipped': (p) => `, où une occasion de gagner t'a échappé au coup ${p.n}`,
  'h.clean': () => ' sans erreur décisive',
  'h.gradual': () => ', perdue petit à petit plutôt que sur une seule grosse erreur',
  'ls.replayTitle': () => 'Étudie ton coup le plus coûteux',
  'ls.replayText': (p, H) => `${H.mv(p.move)} a coûté le plus cher dans cette partie ; le moteur préférait ${H.san(p.best)}. Après ton coup, il montre : ${H.line(p.line)}.`,
  'h.end': () => '.',
  'st.opening': (p, H) => `${p.name ? `La partie a suivi ${H.dans({ name: p.name, gender: p.gender }).replace(/^dans /, '')}${p.left ? ` et a quitté les lignes connues au coup ${p.left}` : ''}.` : 'La partie a commencé hors de mon répertoire d\'ouvertures.'}`,
  'st.phase': (p, H) => `${PHASE_FR[p.phase]} : ${p.from === p.to ? `ta position est restée ${BUCKET.fr[p.to]}` : `ta position est passée ${/^[aeiouéè]/.test(BUCKET.fr[p.from]) ? "d'" : 'de '}${BUCKET.fr[p.from]} à ${BUCKET.fr[p.to]}`} (${p.moves} coup${p.moves > 1 ? 's' : ''}, ${H.pct(p.acc)} de précision)${p.cause ? `, surtout à cause de ${H.mv(p.cause)} (${p.causeLabel.toLowerCase()})` : ''}.`,
  'st.gift': (p, H) => `Ton adversaire s'est trompé au coup ${p.n} (${H.mv(p.move)}) ; ${p.used ? 'tu as saisi l\'occasion' : 'tu ne l\'as pas puni'}.`,
  'st.clean': () => 'Pas de vraie erreur dans cette phase.',
  'st.end.mate': (p) => `La partie s'est terminée par un échec et mat${p.you ? ', donné par toi' : ''}.`,
  'st.end.mated': () => 'La partie s\'est terminée par le mat de ton roi.',
  'st.end.result': (p) => ({ win: 'Tu as gagné la partie.', loss: 'Tu as perdu la partie.', draw: 'La partie s\'est terminée par une nulle.' })[p.r],
  'st.end.time': (p) => ({ win: 'Tu as gagné au temps.', loss: 'Tu as perdu au temps.', draw: 'La partie s\'est terminée par une nulle.' })[p.r],
  'st.short': (p) => `Une partie très courte : seulement ${p.n} de tes coups à juger, donc ce bilan dit peu de chose sur ton niveau.`,
  'op.text': (p) => `${p.name}. ${p.idea}${p.left ? ` La partie a quitté les lignes connues au coup ${p.left}${p.who === 'you' ? ', avec ton coup' : p.who === 'them' ? ', avec le coup de ton adversaire' : ''}.` : ' Toute la partie est restée dans les lignes connues.'}`,
  'km.title': (p, H) => `Coup ${p.n} : ${p.label.toLowerCase()} (${H.mv(p.move)})`,
  'km.titleGift': (p, H) => `Coup ${p.n} : l'erreur de ton adversaire (${H.mv(p.move)})`,
  'km.titleGood': (p, H) => `Coup ${p.n} : ${p.label.toLowerCase()} (${H.mv(p.move)})`,
  'km.unknownWhy': () => 'Il n\'y a pas de motif simple ici : compare ton coup avec le meilleur et suis la variante du moteur.',
  'km.lowClock': (p) => ` Il te restait seulement ${clockFr(p.clock)} : c'était une décision prise en manque de temps.`,
  'km.plentyClock': (p) => ` Il te restait encore ${clockFr(p.clock)} à la pendule : ce n'était donc pas une question de vitesse, mais de ce qui a été vérifié.`,
  'km.longThink': (p) => ` Tu as passé ${clockFr(p.think)} sur ce coup.`,
  'km.giftUsed': (p, H) => `Le coup ${H.mv(p.move)} de ton adversaire t'offrait une occasion, et tu l'as saisie.`,
  'km.giftMissed': (p, H) => `Le coup ${H.mv(p.move)} de ton adversaire t'offrait une occasion, mais ta réponse ne l'a pas puni.`,
  'km.giftWhy': () => 'Après chaque coup adverse, demande-toi ce qu\'il a laissé derrière lui, puis regarde d\'abord les échecs et les prises.',
  'km.goodWhy': () => 'Tu as regardé les coups forçants et trouvé la seule bonne suite.',
  'km.brilliantWhy': () => 'Un sacrifice qui marche : tu as donné du matériel exprès et le moteur confirme que ta position reste bonne. Demande-toi ce que la pièce sacrifiée a ouvert, et cherche cette idée dans tes propres parties.',
  'tn.lowErrors': (p) => `${p.n} de tes ${p.total} erreur${p.total > 1 ? 's' : ''} sont arrivées avec moins de ${clockFr(p.limit)} à la pendule. En manque de temps, joue des coups simples et sûrs et garde tes pièces protégées.`.replace(/^1 de tes 1 erreur sont arrivées/, 'Ton erreur est arrivée'),
  'tn.plentyErrors': (p) => `${p.total === 1 ? 'Ton erreur est arrivée' : p.total === 2 ? 'Tes deux erreurs sont arrivées' : `Tes ${p.total} erreurs sont toutes arrivées`} avec beaucoup de temps (plus de ${clockFr(p.limit)}) : le problème était ce que tu as vérifié, pas la pendule.`,
  'tn.mixed': (p) => `${p.low} erreur${p.low > 1 ? 's' : ''} en manque de temps et ${p.plenty} avec beaucoup de temps.`,
  'tn.longThinkError': (p, H) => `Ta plus longue réflexion (${clockFr(p.think)} sur ${H.mv(p.move)}) s'est terminée par ${p.cls === 'blunder' ? 'une gaffe' : p.cls === 'miss' ? 'une occasion manquée' : p.cls === 'inaccuracy' ? 'une imprécision' : 'une erreur'} : quand tu réfléchis longtemps, termine par la vérification anti-gaffe avant de jouer.`,
  'tn.timeTrouble': (p) => `Tu étais sous ${clockFr(p.limit)} à partir du coup ${p.n}.`,
  'tn.fastOpening': (p) => `Tu as joué l'ouverture vite (environ ${clockFr(p.avg)} par coup) et gardé du temps pour le milieu de partie : bien.`,
  'pt.need': (p) => `Pas encore assez de parties pour dire ce qui revient : ${p.n} partie${p.n > 1 ? 's' : ''} analysée${p.n > 1 ? 's' : ''}, il en faut au moins 3.`,
  'pt.theme': (p) => `Dans ${p.games} de tes ${p.of} dernières parties.`,
  'pt.better': () => ' Ça arrive moins souvent qu\'avant.',
  'pt.worse': () => ' Ça arrive plus souvent ces derniers temps.',
  'pt.same': () => ' Pas de changement pour l\'instant.',
  'pt.again': (p) => ` C'est encore arrivé dans cette partie (coup ${p.n}).`,
  'pt.notThisGame': () => ' Pas dans cette partie : bien.',
  'pt.accTitle': () => 'Précision',
  'pt.acc': (p) => `Précision moyenne : ${Math.round(p.recent)} % sur tes ${p.k} dernières parties, contre ${Math.round(p.before)} % sur les ${p.k} précédentes.`,
  'pt.blTitle': () => 'Gaffes par partie',
  'pt.bl': (p) => `${p.recent.toFixed(1).replace('.', ',')} gaffe${p.recent >= 2 ? 's' : ''} par partie sur tes ${p.k} dernières parties, contre ${p.before.toFixed(1).replace('.', ',')} sur les ${p.k} précédentes.`,
  'pt.timeTitle': () => 'Erreurs en manque de temps',
  'pt.time': (p) => `Dans ${p.games} de tes ${p.of} dernières parties, tu as fait une erreur avec moins de 30 secondes à la pendule.`,
  'pt.needTitle': () => 'Il faut plus de parties',
  'ls.instance': (p, H) => `Dans cette partie : ${H.mv(p.move)}.`,
  'ls.timeTitle': () => 'Mieux gérer ta pendule',
  'ls.timeText': (p) => `${p.n} de tes erreurs sont arrivées en manque de temps.`,
  'ls.timeDrill': () => 'Passe moins de temps dans l\'ouverture sur les coups que tu connais, et garde au moins un tiers de ton temps pour la seconde moitié de la partie.',
  'ls.giftTitle': () => 'Punis les erreurs de ton adversaire',
  'ls.giftText': (p, H) => `Ton adversaire s'est trompé ${p.n === 1 ? `une fois (${H.mv(p.move)})` : `${p.n} fois`} sans être puni.`,
};

const DICT = { en: EN, fr: FR };

export function t3(key, p = {}, lang = 'en') {
  const l = lang === 'fr' ? 'fr' : 'en';
  const e = DICT[l][key] ?? EN[key];
  if (e == null) return '';
  const s = typeof e === 'function' ? e(p, helpers(l)) : String(e);
  return finish(s, l);
}
export function whyText(theme, lang) {
  const l = lang === 'fr' ? 'fr' : 'en';
  const s = WHY[l][theme];
  return s ? finish(s, l) : null;
}
export function v3Keys(lang) { return Object.keys(DICT[lang === 'fr' ? 'fr' : 'en']); }
export function whyKeys(lang) { return Object.keys(WHY[lang === 'fr' ? 'fr' : 'en']); }
void NBSP;
