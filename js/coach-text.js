// Every sentence the coach can show, in English and French.
// The coach stores "atoms" ({ t: key, p: params, v: variant }) and renders them here, so the same
// review or advice can be re-rendered in another language without a new engine search.
// French: natural chess French, "tu", correct agreement (le fou / la tour / la dame) and elision.

import { localizeSan } from './lang.js';
import { findOpening } from './openings.js';

/** First sentence of a rendered text (French "!" / "?" may follow a no-break space). */
export function firstSentence(text) {
  const m = String(text || '').match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : String(text || '')).trim();
}

const NBSP = ' ';

/* ------------------------------------------------------------------ language helpers */

const NAME_EN = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const NAME_FR = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
const FEM = { r: true, q: true };
const NUM_EN = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const NUM_FR = ['zéro', 'une', 'deux', 'trois', 'quatre', 'cinq', 'six'];

/** "12.Nf3" / "12...Cf6" (SAN localized). */
export function formatLine(fen, sans, lang = 'en') {
  if (!sans || !sans.length) return '';
  const parts = String(fen).split(' ');
  let n = Number(parts[5]) || 1;
  let turn = parts[1] || 'w';
  const out = [];
  sans.forEach((s0, i) => {
    const s = localizeSan(s0, lang);
    if (turn === 'w') out.push(`${n}.${s}`);
    else out.push(i === 0 ? `${n}...${s}` : s);
    if (turn === 'b') n++;
    turn = turn === 'w' ? 'b' : 'w';
  });
  return out.join(' ');
}

function joinList(items, and) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}

const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const startsVowel = (s) => /^[aeiouyhéèêàâîôûœ]/i.test(s);

export function helpers(lang) {
  const fr = lang === 'fr';
  const H = {
    lang,
    san: (s) => localizeSan(s, lang),
    mv: (m) => (m ? (m.n == null ? localizeSan(m.san, lang) : `${m.n}${m.c === 'w' ? '.' : '...'}${localizeSan(m.san, lang)}`) : ''),
    line: (l) => (l ? formatLine(l.fen, l.sans, lang) : ''),
    pct: (x) => (fr ? `${Math.round(x)}${NBSP}%` : `${Math.round(x)}%`),
    name: (t) => (fr ? NAME_FR[t] : NAME_EN[t]),
  };
  if (!fr) {
    Object.assign(H, {
      at: (t, sq) => `${NAME_EN[t]} on ${sq}`,
      times: (n) => (n === 1 ? 'once' : `${NUM_EN[n] || n} times`),
      points: (n) => `${n} point${n === 1 ? '' : 's'}`,
      targets: (ts) => joinList(ts.map((x) => (x.type === 'k' ? 'king' : `${NAME_EN[x.type]} on ${x.square}`)), 'and'),
      list: (items) => joinList(items, 'and'),
    });
  } else {
    const le = (t) => (FEM[t] ? 'la ' : 'le ') + NAME_FR[t];
    const ton = (t) => (FEM[t] ? 'ta ' : 'ton ') + NAME_FR[t];
    Object.assign(H, {
      fem: (t) => !!FEM[t],
      e: (t) => (FEM[t] ? 'e' : ''),
      le, ton,
      Ton: (t) => (FEM[t] ? 'Ta ' : 'Ton ') + NAME_FR[t],
      Le: (t) => (FEM[t] ? 'La ' : 'Le ') + NAME_FR[t],
      ce: (t) => (FEM[t] ? 'cette ' : 'ce ') + NAME_FR[t],
      il: (t) => (FEM[t] ? 'elle' : 'il'),
      lePron: (t) => (FEM[t] ? 'la' : 'le'),
      at: (t, sq) => `${NAME_FR[t]} en ${sq}`,
      times: (n) => (n === 1 ? 'une fois' : `${NUM_FR[n] || n} fois`),
      points: (n) => `${n} point${n > 1 ? 's' : ''}`,
      // targets with a determiner on every item: "ton roi et ta tour en a1"
      targets: (ts, det = 'ton') => joinList(ts.map((x) => {
        const base = det === 'ton' ? ton(x.type) : le(x.type);
        return x.type === 'k' ? base : `${base} en ${x.square}`;
      }), 'et'),
      list: (items) => joinList(items, 'et'),
      // "dans la partie espagnole", "dans le gambit du roi", "dans l'ouverture anglaise"
      dans: (o) => {
        const n = lowerFirst(o.name);
        if (startsVowel(n)) return `dans l'${n}`;
        return `dans ${o.gender === 'f' ? 'la' : 'le'} ${n}`;
      },
    });
  }
  return H;
}

/* ------------------------------------------------------------------ dictionaries */

const LABELS = {
  en: {
    brilliant: 'Brilliant', great: 'Great move', best: 'Best move', excellent: 'Excellent', good: 'Good',
    book: 'Book move', forced: 'Forced', inaccuracy: 'Inaccuracy', mistake: 'Mistake', miss: 'Missed chance',
    blunder: 'Blunder',
  },
  fr: {
    brilliant: 'Brillant', great: 'Très bon coup', best: 'Meilleur coup', excellent: 'Excellent', good: 'Bon coup',
    book: 'Coup théorique', forced: 'Coup forcé', inaccuracy: 'Imprécision', mistake: 'Erreur', miss: 'Occasion manquée',
    blunder: 'Gaffe',
  },
};
export function classLabel(cls, lang) { return (LABELS[lang] || LABELS.en)[cls] || cls; }

const PHASE = {
  en: { opening: 'opening', middlegame: 'middlegame', endgame: 'endgame' },
  fr: { opening: 'ouverture', middlegame: 'milieu de partie', endgame: 'finale' },
};

const THEMES_EN = {
  'allowed-mate': {
    label: 'Missing the opponent\'s checkmate threats',
    titles: ['This allows checkmate', 'Careful: a mate was coming', 'Your king got caught'],
    lesson: 'Before each move, look at every check your opponent could give next, even the odd-looking ones.',
    drills: ['Before you move, list every check your opponent would have after it. If one of them is dangerous, pick another move.',
      'Habit: "checks first". Look at all checks for your opponent before you let go of the piece.'],
    step: 'Solve 10 "mate in 1 and 2" puzzles, then look for the same patterns against your own king.',
  },
  'back-rank': {
    label: 'A weak back rank',
    titles: ['Back-rank danger', 'Your back rank was weak'],
    lesson: 'A king behind three unmoved pawns has no escape square: a rook or queen check on the back rank can be mate.',
    drills: ['When things calm down, give your king an escape square ("luft") with h3/h6 or g3/g6.',
      'Before trading off your last rook, ask: can an enemy rook or queen reach my back rank?'],
    step: 'Do 10 back-rank mate puzzles, and make a habit of creating an escape square for your king in the middlegame.',
  },
  'missed-mate': {
    label: 'Missing checkmates',
    titles: ['You had a checkmate', 'There was a mate!', 'Mate was on the board'],
    lesson: 'When the enemy king is short of squares, look at every check: one of them may end the game.',
    drills: ['Each move, look at all of your checks first, then captures, then threats.',
      'When the enemy king has few escape squares, count them and look for a check that takes the last one.'],
    step: 'Solve 10 mate-in-2 puzzles a day for a week: look at every check first.',
  },
  'hung-piece': {
    label: 'Leaving pieces unprotected',
    titles: ['A piece was left hanging', 'Something was left unprotected', 'Free material for your opponent'],
    lesson: 'A piece is safe only if it is defended at least as many times as it is attacked (and not by a cheaper piece).',
    drills: ['Blunder check before every move: "After this move, what can my opponent capture?" Count attackers and defenders on that square.',
      'Before you move a piece, ask: "What was this piece protecting?" If something becomes unprotected, think again.',
      'Touch-and-check: before releasing a piece, look at every square your opponent attacks.'],
    step: 'Play a slow game where, before every move, you say out loud what your opponent can capture afterwards.',
  },
  'ignored-threat': {
    label: 'Not noticing the opponent\'s threats',
    titles: ['You missed a threat', 'Your opponent had a threat', 'Look at what your opponent wants'],
    lesson: 'Every opponent move has a purpose. Ask what it attacks before you start your own plan.',
    drills: ['After every opponent move, ask: "What does this move attack? What does it want to do next?"',
      'Before your own plan, scan your pieces: is any of them attacked more than it is defended?'],
    step: 'For your next 3 games, write down (or say) your opponent\'s threat after each of their moves before you choose yours.',
  },
  'bad-trade': {
    label: 'Captures that lose material',
    titles: ['That capture did not pay', 'A losing exchange', 'Count before you capture'],
    lesson: 'Before capturing, count: how many of your pieces attack the square, how many defend it, and what each piece is worth.',
    drills: ['Before any capture, count attackers and defenders on that square and add up the values of what gets traded.',
      'Capture with your cheapest piece first, and only if the numbers still work after all recaptures.'],
    step: 'Practise exchange counting: pick 5 captures from your games and count every recapture until the square is quiet.',
  },
  fork: {
    label: 'Walking into forks',
    titles: ['This allowed a fork', 'Fork alert', 'One piece, two targets'],
    lesson: 'A fork is one piece attacking two things at once. Knights and queens are the usual forkers.',
    drills: ['Look for enemy knight jumps that land on a square attacking two of your pieces (or your king and a piece).',
      'Keep your king and queen off squares a knight can attack at the same time.'],
    step: 'Solve 10 fork puzzles, then check every opponent knight move for forks in your next game.',
  },
  pin: {
    label: 'Walking into pins',
    titles: ['This allowed a pin', 'Pinned!', 'Watch the lines'],
    lesson: 'A pin traps a piece in front of a more valuable one on the same line, so it cannot move safely.',
    drills: ['When your king or queen stands on an open line, check which enemy bishop, rook or queen could use it.',
      'Avoid lining up your king and queen on the same file, rank or diagonal.'],
    step: 'Solve 10 pin puzzles and look for lined-up pieces (yours and theirs) in every position.',
  },
  skewer: {
    label: 'Walking into skewers',
    titles: ['This allowed a skewer', 'Skewer alert'],
    lesson: 'A skewer attacks a valuable piece; when it moves away, the piece behind it is lost.',
    drills: ['Do not leave your king or queen on the same line as another piece when enemy rooks, bishops or queens are around.'],
    step: 'Solve 10 skewer puzzles; they often come in endgames with rooks.',
  },
  'discovered-attack': {
    label: 'Missing discovered attacks',
    titles: ['This allowed a discovered attack', 'Hidden attacker'],
    lesson: 'When a piece moves out of the way, the rook, bishop or queen behind it can suddenly attack.',
    drills: ['Look for enemy pieces standing between their rook/bishop/queen and your king or queen. Those can unleash a discovery.'],
    step: 'Solve 10 discovered-attack puzzles.',
  },
  'missed-material': {
    label: 'Missing free material',
    titles: ['Free material was on the board', 'You could have won material', 'A gift you did not take'],
    lesson: 'When your opponent leaves something undefended, taking it is often the best move.',
    drills: ['After every opponent move, check: did they leave something undefended? Can I capture it safely?',
      'Look at every capture you have, every move, and count whether it wins material.'],
    step: 'Before each move in your next game, list all your captures and check if one wins material.',
  },
  'missed-fork': {
    label: 'Missing forks',
    titles: ['You had a fork', 'A fork was possible'],
    lesson: 'A fork wins material because your opponent can only save one of the two targets.',
    drills: ['Look for squares where one of your knights (or your queen) would attack two enemy pieces at once.'],
    step: 'Solve 10 fork puzzles; then in games, check every knight jump for double attacks.',
  },
  'missed-chance': {
    label: 'Not punishing the opponent\'s mistakes',
    titles: ['You missed a chance', 'Your opponent slipped', 'A chance to punish'],
    lesson: 'When your opponent makes a mistake, the best answer is often forcing: a check, a capture or a direct threat.',
    drills: ['After every opponent move, ask: "Why did they play that, and what did it leave behind?" Then look at checks and captures.'],
    step: 'In your next game, after each opponent move, look for a forcing move (check, capture, threat) before anything else.',
  },
  'king-safety': {
    label: 'King safety',
    titles: ['Your king is exposed', 'Mind your king', 'King safety first'],
    lesson: 'Castle early and keep the pawns in front of your castled king where they are: each pawn move there makes holes.',
    drills: ['Aim to castle within your first 10 moves.',
      'Do not push the pawns in front of your castled king unless you have a clear reason.'],
    step: 'Play 3 games where you castle before move 10 and do not move the pawns in front of your king.',
  },
  'early-queen': {
    label: 'Bringing the queen out too early',
    titles: ['Queen out too soon', 'The queen came out early'],
    lesson: 'An early queen gets chased: your opponent develops pieces with tempo while you move the queen again.',
    drills: ['In the first 6 moves, develop knights and bishops before the queen.'],
    step: 'Play your next games with one rule: no queen moves before you have developed two minor pieces.',
  },
  'same-piece-twice': {
    label: 'Moving the same piece twice in the opening',
    titles: ['Same piece again', 'Develop something new'],
    lesson: 'In the opening every move should bring a new piece into play, unless there is a tactical reason.',
    drills: ['In the opening, ask: "Which piece has not moved yet?" and develop that one.'],
    step: 'In your next game, count your developed pieces after move 8: aim for all four knights and bishops out and castled.',
  },
  development: {
    label: 'Slow development',
    titles: ['Develop your pieces', 'Pieces first'],
    lesson: 'Knights and bishops first, then castle, then connect your rooks. Edge pawn moves rarely help in the opening.',
    drills: ['In the opening, follow the order: center pawn, knights, bishops, castle.'],
    step: 'Use a simple opening plan: e4 or d4, both knights, both bishops, castle. Repeat it until it is automatic.',
  },
  'king-activity': {
    label: 'A passive king in the endgame',
    titles: ['Activate your king', 'The king is a fighter now'],
    lesson: 'With few pieces left, the king is safe and strong: bring it to the center and toward the pawns.',
    drills: ['When the queens are gone, march your king toward the center before anything else.'],
    step: 'Play 3 king-and-pawn endgames against the bot from a set position and use your king actively.',
  },
  'passed-pawn': {
    label: 'Not using passed pawns',
    titles: ['Push the passed pawn', 'Your passed pawn wants to run'],
    lesson: 'A passed pawn has no enemy pawns in front of it or on the next files: it can become a queen.',
    drills: ['When you have a passed pawn, ask every move: can I push it safely, or support it with my king or a rook behind it?'],
    step: 'Practise endgames where you have a passed pawn: push it, and put your rook behind it.',
  },
  'trade-when-ahead': {
    label: 'Not trading pieces when ahead',
    titles: ['Trade when you are ahead', 'Simplify'],
    lesson: 'When you are ahead in material, every trade of pieces makes your extra material count more.',
    drills: ['When ahead, look for even trades of pieces (not pawns) every move.'],
    step: 'When you win material, switch your goal to trading pieces until you reach a simple winning endgame.',
  },
};

const THEMES_FR = {
  'allowed-mate': {
    label: 'Ne pas voir les menaces de mat adverses',
    titles: ['Ce coup permet un mat', 'Attention : un mat arrivait', 'Ton roi s\'est fait prendre'],
    lesson: 'Avant chaque coup, regarde tous les échecs que ton adversaire pourrait donner ensuite, même ceux qui semblent bizarres.',
    drills: ['Avant de jouer, liste tous les échecs que ton adversaire aurait après ton coup. Si l\'un d\'eux est dangereux, choisis un autre coup.',
      'Réflexe « les échecs d\'abord » : regarde tous les échecs possibles de ton adversaire avant de lâcher la pièce.'],
    step: 'Résous 10 problèmes de « mat en 1 et en 2 », puis cherche les mêmes motifs contre ton propre roi.',
  },
  'back-rank': {
    label: 'Une dernière rangée fragile',
    titles: ['Danger sur la dernière rangée', 'Ta dernière rangée était faible'],
    lesson: 'Un roi derrière trois pions qui n\'ont pas bougé n\'a aucune case de fuite : un échec de tour ou de dame sur la dernière rangée peut être mat.',
    drills: ['Quand la position se calme, donne une case de fuite à ton roi avec h3/h6 ou g3/g6 (on appelle ça « faire un trou »).',
      'Avant d\'échanger ta dernière tour, demande-toi : une tour ou une dame adverse peut-elle atteindre ma dernière rangée ?'],
    step: 'Fais 10 problèmes de mat du couloir, et prends l\'habitude de créer une case de fuite pour ton roi en milieu de partie.',
  },
  'missed-mate': {
    label: 'Rater des échecs et mat',
    titles: ['Tu avais un mat', 'Il y avait un mat !', 'Le mat était sur l\'échiquier'],
    lesson: 'Quand le roi adverse manque de cases, regarde chaque échec : l\'un d\'eux peut finir la partie.',
    drills: ['À chaque coup, regarde d\'abord tous tes échecs, puis les prises, puis les menaces.',
      'Quand le roi adverse a peu de cases de fuite, compte-les et cherche l\'échec qui lui enlève la dernière.'],
    step: 'Résous 10 problèmes de mat en 2 par jour pendant une semaine : regarde chaque échec en premier.',
  },
  'hung-piece': {
    label: 'Laisser des pièces sans protection',
    titles: ['Une pièce est restée en prise', 'Quelque chose est resté sans protection', 'Du matériel offert à ton adversaire'],
    lesson: 'Une pièce n\'est en sécurité que si elle est défendue au moins autant de fois qu\'elle est attaquée (et pas par une pièce moins chère).',
    drills: ['Vérification anti-gaffe avant chaque coup : « Après ce coup, qu\'est-ce que mon adversaire peut prendre ? » Compte les attaquants et les défenseurs sur cette case.',
      'Avant de déplacer une pièce, demande-toi : « Qu\'est-ce que cette pièce protégeait ? » Si quelque chose se retrouve sans protection, réfléchis encore.',
      'Avant de lâcher une pièce, regarde toutes les cases que ton adversaire attaque.'],
    step: 'Joue une partie lente où, avant chaque coup, tu dis à voix haute ce que ton adversaire pourra prendre ensuite.',
  },
  'ignored-threat': {
    label: 'Ne pas voir les menaces adverses',
    titles: ['Tu as raté une menace', 'Ton adversaire avait une menace', 'Regarde ce que veut ton adversaire'],
    lesson: 'Chaque coup adverse a un but. Demande-toi ce qu\'il attaque avant de lancer ton propre plan.',
    drills: ['Après chaque coup adverse, demande-toi : « Qu\'est-ce que ce coup attaque ? Que veut-il faire ensuite ? »',
      'Avant ton propre plan, passe tes pièces en revue : l\'une d\'elles est-elle plus attaquée que défendue ?'],
    step: 'Pendant tes 3 prochaines parties, note (ou dis) la menace de ton adversaire après chacun de ses coups avant de choisir le tien.',
  },
  'bad-trade': {
    label: 'Des prises qui perdent du matériel',
    titles: ['Cette prise n\'a pas payé', 'Un échange perdant', 'Compte avant de prendre'],
    lesson: 'Avant de prendre, compte : combien de tes pièces attaquent la case, combien la défendent, et ce que vaut chaque pièce.',
    drills: ['Avant toute prise, compte les attaquants et les défenseurs sur la case et additionne la valeur de ce qui s\'échange.',
      'Prends d\'abord avec ta pièce la moins chère, et seulement si le compte reste bon après toutes les reprises.'],
    step: 'Entraîne-toi à compter les échanges : prends 5 captures de tes parties et compte chaque reprise jusqu\'à ce que la case soit calme.',
  },
  fork: {
    label: 'Tomber dans des fourchettes',
    titles: ['Ce coup permet une fourchette', 'Attention à la fourchette', 'Une pièce, deux cibles'],
    lesson: 'Une fourchette, c\'est une pièce qui attaque deux choses à la fois. Les cavaliers et les dames sont les spécialistes.',
    drills: ['Cherche les sauts de cavalier adverses qui atterrissent sur une case attaquant deux de tes pièces (ou ton roi et une pièce).',
      'Ne laisse pas ton roi et ta dame sur des cases qu\'un cavalier peut attaquer en même temps.'],
    step: 'Résous 10 problèmes de fourchette, puis vérifie chaque coup de cavalier adverse dans ta prochaine partie.',
  },
  pin: {
    label: 'Tomber dans des clouages',
    titles: ['Ce coup permet un clouage', 'Cloué !', 'Attention aux lignes'],
    lesson: 'Un clouage bloque une pièce devant une pièce plus précieuse sur la même ligne : elle ne peut plus bouger sans danger.',
    drills: ['Quand ton roi ou ta dame est sur une ligne ouverte, regarde quel fou, quelle tour ou quelle dame adverse pourrait l\'utiliser.',
      'Évite d\'aligner ton roi et ta dame sur la même colonne, la même rangée ou la même diagonale.'],
    step: 'Résous 10 problèmes de clouage et repère les pièces alignées (les tiennes et les siennes) dans chaque position.',
  },
  skewer: {
    label: 'Tomber dans des enfilades',
    titles: ['Ce coup permet une enfilade', 'Attention à l\'enfilade'],
    lesson: 'Une enfilade attaque une pièce précieuse ; quand elle s\'écarte, la pièce placée derrière est perdue.',
    drills: ['Ne laisse pas ton roi ou ta dame sur la même ligne qu\'une autre pièce quand des tours, des fous ou une dame adverses rôdent.'],
    step: 'Résous 10 problèmes d\'enfilade ; on les voit souvent dans les finales de tours.',
  },
  'discovered-attack': {
    label: 'Ne pas voir les attaques à la découverte',
    titles: ['Ce coup permet une attaque à la découverte', 'Un attaquant caché'],
    lesson: 'Quand une pièce s\'écarte, la tour, le fou ou la dame placé derrière peut soudain attaquer.',
    drills: ['Repère les pièces adverses placées entre leur tour, leur fou ou leur dame et ton roi ou ta dame : elles peuvent déclencher une attaque à la découverte.'],
    step: 'Résous 10 problèmes d\'attaque à la découverte.',
  },
  'missed-material': {
    label: 'Rater du matériel gratuit',
    titles: ['Du matériel gratuit était à prendre', 'Tu pouvais gagner du matériel', 'Un cadeau que tu n\'as pas pris'],
    lesson: 'Quand ton adversaire laisse quelque chose sans défense, le prendre est souvent le meilleur coup.',
    drills: ['Après chaque coup adverse, vérifie : a-t-il laissé quelque chose sans défense ? Puis-je le prendre sans risque ?',
      'À chaque coup, regarde toutes tes prises et compte si l\'une d\'elles gagne du matériel.'],
    step: 'Avant chaque coup de ta prochaine partie, liste toutes tes prises et vérifie si l\'une d\'elles gagne du matériel.',
  },
  'missed-fork': {
    label: 'Rater des fourchettes',
    titles: ['Tu avais une fourchette', 'Une fourchette était possible'],
    lesson: 'Une fourchette gagne du matériel, car ton adversaire ne peut sauver qu\'une des deux cibles.',
    drills: ['Cherche les cases où l\'un de tes cavaliers (ou ta dame) attaquerait deux pièces adverses à la fois.'],
    step: 'Résous 10 problèmes de fourchette ; en partie, vérifie chaque saut de cavalier à la recherche d\'une double attaque.',
  },
  'missed-chance': {
    label: 'Ne pas punir les erreurs adverses',
    titles: ['Tu as raté une occasion', 'Ton adversaire a glissé', 'Une occasion de punir'],
    lesson: 'Quand ton adversaire se trompe, la meilleure réponse est souvent un coup forçant : un échec, une prise ou une menace directe.',
    drills: ['Après chaque coup adverse, demande-toi : « Pourquoi a-t-il joué ça, et qu\'est-ce qu\'il a laissé derrière lui ? » Puis regarde les échecs et les prises.'],
    step: 'Dans ta prochaine partie, après chaque coup adverse, cherche d\'abord un coup forçant (échec, prise, menace).',
  },
  'king-safety': {
    label: 'La sécurité du roi',
    titles: ['Ton roi est exposé', 'Attention à ton roi', 'La sécurité du roi d\'abord'],
    lesson: 'Roque tôt et laisse les pions devant ton roi roqué à leur place : chaque coup de pion à cet endroit crée des trous.',
    drills: ['Essaie de roquer dans tes 10 premiers coups.',
      'N\'avance pas les pions devant ton roi roqué sans une vraie raison.'],
    step: 'Joue 3 parties où tu roques avant le 10e coup sans toucher aux pions devant ton roi.',
  },
  'early-queen': {
    label: 'Sortir la dame trop tôt',
    titles: ['La dame sort trop tôt', 'Une sortie de dame prématurée'],
    lesson: 'Une dame sortie tôt se fait chasser : ton adversaire développe ses pièces en gagnant du temps pendant que tu rejoues ta dame.',
    drills: ['Pendant les 6 premiers coups, développe tes cavaliers et tes fous avant la dame.'],
    step: 'Joue tes prochaines parties avec une règle : pas de coup de dame avant d\'avoir développé deux pièces mineures.',
  },
  'same-piece-twice': {
    label: 'Jouer deux fois la même pièce dans l\'ouverture',
    titles: ['Encore la même pièce', 'Développe une nouvelle pièce'],
    lesson: 'Dans l\'ouverture, chaque coup devrait faire entrer une nouvelle pièce en jeu, sauf raison tactique.',
    drills: ['Dans l\'ouverture, demande-toi : « Quelle pièce n\'a pas encore joué ? » et développe-la.'],
    step: 'Dans ta prochaine partie, compte tes pièces développées après le 8e coup : vise tes quatre cavaliers et fous sortis, et le roque fait.',
  },
  development: {
    label: 'Un développement trop lent',
    titles: ['Développe tes pièces', 'Les pièces d\'abord'],
    lesson: 'Les cavaliers et les fous d\'abord, puis le roque, puis relie tes tours. Les coups de pions sur les bords aident rarement dans l\'ouverture.',
    drills: ['Dans l\'ouverture, suis cet ordre : un pion central, les cavaliers, les fous, le roque.'],
    step: 'Utilise un plan d\'ouverture simple : e4 ou d4, les deux cavaliers, les deux fous, le roque. Répète-le jusqu\'à ce qu\'il devienne automatique.',
  },
  'king-activity': {
    label: 'Un roi passif en finale',
    titles: ['Active ton roi', 'Le roi devient un combattant'],
    lesson: 'Quand il reste peu de pièces, le roi est en sécurité et fort : amène-le au centre et vers les pions.',
    drills: ['Quand les dames ont disparu, fais marcher ton roi vers le centre avant toute autre chose.'],
    step: 'Joue 3 finales de roi et pions contre le bot depuis une position donnée, en utilisant ton roi activement.',
  },
  'passed-pawn': {
    label: 'Ne pas exploiter les pions passés',
    titles: ['Pousse le pion passé', 'Ton pion passé veut courir'],
    lesson: 'Un pion passé n\'a aucun pion adverse devant lui ni sur les colonnes voisines : il peut devenir une dame.',
    drills: ['Quand tu as un pion passé, demande-toi à chaque coup : puis-je le pousser sans risque, ou le soutenir avec mon roi ou une tour placée derrière ?'],
    step: 'Entraîne-toi sur des finales où tu as un pion passé : pousse-le, et place ta tour derrière lui.',
  },
  'trade-when-ahead': {
    label: 'Ne pas échanger quand on a l\'avantage',
    titles: ['Échange quand tu as l\'avantage', 'Simplifie'],
    lesson: 'Quand tu as plus de matériel, chaque échange de pièces rend ton avantage plus décisif.',
    drills: ['Quand tu as l\'avantage, cherche à chaque coup des échanges de pièces égaux (pas de pions).'],
    step: 'Quand tu gagnes du matériel, change d\'objectif : échange des pièces jusqu\'à une finale simple et gagnante.',
  },
};

export const THEME_IDS = Object.keys(THEMES_EN);

const WEAK_EXTRA = {
  en: { 'phase-opening': 'The opening', 'phase-middlegame': 'The middlegame', 'phase-endgame': 'The endgame', blunders: 'Blunders' },
  fr: { 'phase-opening': 'L\'ouverture', 'phase-middlegame': 'Le milieu de partie', 'phase-endgame': 'La finale', blunders: 'Les gaffes' },
};

/** Readable label for a weakness key (theme id, 'phase-*', 'blunders'); unknown input is returned unchanged. */
export function weaknessLabel(key, lang = 'en') {
  const l = lang === 'fr' ? 'fr' : 'en';
  const T = l === 'fr' ? THEMES_FR : THEMES_EN;
  if (T[key]) return finish(T[key].label, l);
  if (WEAK_EXTRA[l][key]) return WEAK_EXTRA[l][key];
  return key;
}

/* Templates: (p, H) => string. Arrays hold wording variants (picked by atom.v). */
const EN = {
  // ---- move comments: mistakes
  allowedMate1: (p, H) => `This allows ${H.mv(p.reply)}, which is checkmate.`,
  allowedMateN: (p, H) => `This allows a forced checkmate in ${p.n}${p.line && p.line.sans.length ? `: ${H.line(p.line)}` : ''}.`,
  backRank: () => 'Your king is stuck on the back rank with no escape square.',
  missedMate1: (p, H) => `You had checkmate in one with ${H.san(p.best)}.`,
  missedMateN: (p, H) => `You had a forced checkmate in ${p.n}: ${H.line(p.line)}.`,
  attackedDefended: (p, H) => `Your ${H.at(p.piece, p.sq)} is attacked ${H.times(p.a)} and ${p.d === 0 ? 'not defended at all' : `defended ${H.times(p.d)}`}.`,
  badTrade: (p, H) => `This capture loses material: after ${H.mv(p.reply)} you have given more than you took (about ${H.points(p.net)} down). ${EN.attackedDefended(p, H)}`,
  winsIt: () => 'wins it',
  winsSome: (p, H) => `wins material (about ${H.points(p.gain)})`,
  hungFree: (p, H) => `Your ${H.at(p.piece, p.sq)} is not protected, so ${H.mv(p.reply)} ${p.wins}.`,
  hungMoved: (p, H) => `Your ${H.at(p.piece, p.sq)} is attacked ${H.times(p.a)} but defended only ${H.times(p.d)}, so ${H.mv(p.reply)} ${p.wins}.`,
  ignoredThreat: (p, H) => `Your ${H.at(p.piece, p.sq)} was already under attack, and this move did not save it: ${H.mv(p.reply)} ${p.wins}.`,
  removedDefender: (p, H) => `Your ${H.name(p.mover)} was protecting the ${H.at(p.piece, p.sq)}. After it moved, ${H.mv(p.reply)} ${p.wins}.`,
  underDefended: (p, H) => `After this move your ${H.at(p.piece, p.sq)} is not defended enough: ${H.mv(p.reply)} ${p.wins}.`,
  allowedFork: (p, H) => `Then ${H.mv(p.reply)} is a fork: the ${H.name(p.forker)} attacks your ${H.targets(p.targets)} at the same time.`,
  allowedPin: (p, H) => `Then ${H.mv(p.reply)} pins your ${H.at(p.front.type, p.front.square)} to your ${p.back.type === 'k' ? 'king' : H.name(p.back.type)}${p.absolute ? ', so it cannot move at all' : ''}.`,
  allowedSkewer: (p, H) => `Then ${H.mv(p.reply)} is a skewer: it attacks your ${p.front.type === 'k' ? 'king' : H.name(p.front.type)}, and when it moves the ${H.at(p.back.type, p.back.square)} behind it falls.`,
  allowedDiscovery: (p, H) => `Then ${H.mv(p.reply)} uncovers an attack: the ${H.at(p.slider.type, p.slider.square)} now hits your ${p.target.type === 'k' ? 'king' : H.at(p.target.type, p.target.square)}.`,
  missedMaterial: (p, H) => `You could have won ${p.full ? 'the' : 'material by taking the'} ${H.at(p.piece, p.sq)} with ${H.san(p.best)}: it was not defended enough.`,
  missedFork: (p, H) => `${H.san(p.best)} would have forked the ${H.targets(p.targets)}.`,
  pawnShield: (p) => `Pushing the ${p.file}-pawn weakens the pawn shield in front of your castled king.`,
  kingWalk: () => 'Moving the king here gives up your right to castle and keeps it in the middle.',
  castleBest: (p, H) => `Castling (${H.san(p.best)}) was the move: it tucks your king away and brings a rook toward the center.`,
  earlyQueen: () => 'Bringing the queen out this early lets your opponent attack it while developing pieces.',
  samePiece: (p, H) => `This ${H.name(p.piece)} has already moved. In the opening, bring a new piece into play instead.`,
  edgePawn: () => 'Edge pawn moves do little in the opening: developing a knight or bishop is usually better.',
  developBest: (p, H) => `Developing with ${H.san(p.best)} was better: get your knights and bishops out first.`,
  kingActivity: (p, H) => `In the endgame the king is a fighter: ${H.san(p.best)} brings it closer to the action.`,
  passedPawn: (p, H) => `Your passed pawn on ${p.sq} should run: ${H.san(p.best)}.`,
  tradeAhead: (p, H) => `You are ahead in material, so trading pieces helps you: ${H.san(p.best)} offered a trade.`,
  missedChance: (p, H) => `Your opponent's last move gave you a chance, and ${p.best ? H.san(p.best) : 'another move'} would have used it.`,
  enginePrefers: (p, H) => `The engine prefers ${H.san(p.best)}.`,
  engineBetter: () => 'The engine found a better move.',
  strongestAnswer: (p, H) => `After your move, the strongest answer is ${H.line(p.line)}.`,
  better: [(p, H) => `Better was ${H.san(p.best)}.`, (p, H) => `${H.san(p.best)} was stronger.`, (p, H) => `The engine wanted ${H.san(p.best)}.`],
  // ---- move comments: good moves
  checkmate: () => 'Checkmate!',
  forcedOnly: () => 'The only legal move.',
  bookNew: (p) => `Book move: ${p.o.name}. ${p.o.idea}`,
  bookStill: (p) => `Book move: still the ${p.o.name}.`,
  bookUnknown: () => 'A well-known opening move.',
  brilliant: (p, H) => `Brilliant! You offer your ${H.at(p.piece, p.sq)}, and the engine confirms the sacrifice works.`,
  greatKeep: () => 'Great find: the only move that keeps your advantage.',
  greatHold: () => 'Great find: the only move that holds your position together.',
  wonMaterial: (p, H) => `You won material: the ${H.at(p.piece, p.sq)} was not defended enough.`,
  forkMade: (p, H) => `Nice fork: your ${H.name(p.forker)} attacks the ${H.targets(p.targets)}.`,
  castled: () => 'Castling: your king is safer and a rook comes toward the center.',
  developed: () => 'Good development: a new piece joins the game.',
  bestMove: () => 'The engine\'s top choice.',
  excellentMove: () => 'A very good move, nearly as strong as the engine\'s choice.',
  goodFine: (p, H) => `Fine, though ${H.san(p.best)} was a bit stronger.`,
  goodReasonable: () => 'A reasonable move.',
  slightlyStronger: (p, H) => `${H.san(p.best)} was slightly stronger.`,
  labelOnly: (p, H) => `${classLabel(p.cls, H.lang)}.`,
  // ---- advice
  titleWithMove: (p, H) => `${p.title} (${H.mv(p.move)})`,
  defTitle: {
    blunder: ['That was a blunder', 'Ouch, this one hurts', 'A costly slip'],
    mistake: ['A mistake', 'Not the best idea', 'This loses ground'],
    miss: ['You missed a chance', 'A chance slipped away', 'There was more here'],
    inaccuracy: ['A small inaccuracy'],
  },
  whatAllows: (p, H) => `What your move allows: ${H.line(p.line)}.`,
  betterWas: (p, H) => `Better was ${H.san(p.best)}${p.line && p.line.sans.length > 1 ? ` (${H.line(p.line)})` : ''}.`,
  chances: (p, H) => `Your winning chances went from ${H.pct(p.from)} to ${H.pct(p.to)}.`,
  genericDrill: ['Blunder check before every move: look at checks, captures and threats for your opponent after your move.',
    'Before you move, take five seconds to look at your opponent\'s best reply.'],
  praiseBrilliant: ['Brilliant!', 'What a move!'],
  praiseGreat: ['Great move!', 'Well found!', 'Only move, and you found it'],
  drillBrilliant: () => 'Keep looking for forcing moves, even ones that give up material: checks and captures first, then calculate.',
  drillGreat: () => 'When only one move works, slow down like you just did and check every forcing move.',
  ideaContinues: (p, H) => `The idea continues: ${H.line(p.line)}.`,
  openingIdea: (p) => `${p.o.name}: ${p.o.idea}`,
  allDeveloped: () => 'All four knights and bishops are developed. Good.',
  stillHome: (p, H) => `Still at home: ${p.pieces.map((u) => H.at(u.type, u.square)).join(', ')}.`,
  kingCastled: () => 'Your king is castled and safe.',
  castleSoon: () => 'Your king is not castled yet: castle soon.',
  castleLost: () => 'Your king has lost the right to castle: keep it covered.',
  queenMoved: (p, H) => `Your queen has already moved ${H.times(p.n)}: develop the other pieces first.`,
  noCenterPawn: () => 'You have not moved a center pawn (d or e) yet: they claim space and free your bishops.',
  openingGoodTitle: ['Nice opening', 'Good start'],
  openingTitle: ['Opening check-in', 'How is your opening going?'],
  openingSummary: (p, H) => `${p.good ? 'You followed the opening principles well' : 'A quick look at your opening'}${p.acc != null ? ` (accuracy so far: ${H.pct(p.acc)})` : ''}.`,
  openingGoodDrill: () => 'Keep the same order next game: center pawn, knights, bishops, castle.',
  patternTitle: [(p) => `A pattern: ${lowerFirst(p.label)}`, (p) => `This keeps happening: ${lowerFirst(p.label)}`, (p) => `One habit to fix: ${lowerFirst(p.label)}`],
  patternSummary: (p) => `${p.n} of your last ${p.m} moves had the same problem. ${p.lesson}`,
  example: (p, H) => `${H.mv(p.move)}: ${firstSentence(p.text)}`,
  first: (p) => firstSentence(p.a),
  stretchTitle: ['Strong stretch', 'Nice, steady play', 'You are playing well'],
  stretchSummary: (p, H) => `Your last ${p.n} moves: ${H.pct(p.acc)} accuracy and no mistakes.`,
  stretchStrong: (p) => `${p.n} of them matched the engine's top choice.`,
  stretchHealthy: () => 'Every move kept your position healthy.',
  keepDrill: ['Keep the same routine: after each opponent move, ask what it threatens.',
    'Keep checking checks, captures and threats before every move.'],
  checkinTitle: ['Check-in', 'Quick update', 'How it is going'],
  checkinSummary: (p, H) => `Your last ${p.n} moves: ${p.acc != null ? H.pct(p.acc) : '?'} accuracy.`,
  biggestSlip: (p, H) => `Biggest slip: ${H.mv(p.move)} (${classLabel(p.cls, H.lang)}). ${p.text}`,
  noSlips: () => 'No real slips in this stretch.',
  checkinDrill: ['Before every move: checks, captures and threats, for you and for your opponent.',
    'After every opponent move, ask: what does it attack, and what did it leave undefended?'],
  // ---- positional advice
  posCastleTitle: () => 'Get your king to safety',
  posCastleSummary: () => 'Your king is still in the middle. When the center opens up, it becomes a target.',
  posCastleCan: () => 'You can still castle: clear the pieces between your king and a rook, then castle.',
  posCastleCannot: () => 'You can no longer castle, so keep pawns in front of your king and avoid opening lines near it.',
  posDevelopTitle: () => 'Pieces still at home',
  posDevelopSummary: (p, H) => `Your ${p.pieces.map((u) => H.at(u.type, u.square)).join(' and ')} have not moved yet. Pieces at home do not help in the fight.`,
  posDevelopPoint: () => 'Bring them toward the center before starting an attack.',
  posKingTitle: () => 'Activate your king',
  posKingSummary: () => 'This is an endgame: the queens are off and the king is safe enough to fight.',
  posKingPoint: (p) => `Your king on ${p.sq} should walk toward the center and the pawns.`,
  posPasserTitle: () => 'You have a passed pawn',
  posPasserSummary: (p) => `Your pawn on ${p.sq} has no enemy pawns in its way. Passed pawns win endgames.`,
  posPasserPoint: () => 'Push it when it is safe, and support it with your king or a rook behind it.',
  posBlockTitle: () => 'Watch the enemy passed pawn',
  posBlockSummary: (p) => `Your opponent's pawn on ${p.sq} is passed and getting close to promotion.`,
  posBlockPoint: () => 'Put a piece directly in front of it (a knight is a great blocker), or bring your king.',
  posBlockDrill: () => 'Every move, check how far enemy passed pawns are from promotion.',
  posAheadTitle: () => 'You are ahead: simplify',
  posAheadSummary: (p, H) => `You are about ${H.points(p.n)} up in material.`,
  posAheadPoint: () => 'Trade pieces (not pawns) when you can, keep your king safe, and the endgame will be easy to win.',
  posBehindTitle: () => 'Behind in material: make it messy',
  posBehindSummary: (p, H) => `You are about ${H.points(p.n)} down in material.`,
  posBehindPoint1: () => 'Avoid trading pieces: each trade helps the side that is ahead.',
  posBehindPoint2: () => 'Look for active moves and threats against the enemy king.',
  posBehindDrill: () => 'When behind, ask every move: which move creates a real threat?',
  posRimTitle: () => 'A knight on the edge',
  posRimSummary: (p) => `Your knight on ${p.sq} controls few squares from the edge of the board.`,
  posRimPoint: () => 'A knight in the center controls up to 8 squares; on the edge only 4 or fewer. Look for a way back to the middle.',
  posRimDrill: () => 'Before moving a knight to the edge, count the squares it will control there.',
  posPawnsTitle: () => 'Pawn weaknesses',
  posPawnsSummary: () => 'Your pawn structure has some weak spots that can become targets later.',
  posDoubled: (p) => `Doubled pawns on the ${p.files.join(', ')}-file.`,
  posIsolated: (p) => `Isolated pawns on the ${p.files.join(', ')}-file (no friendly pawn next to them).`,
  posPawnsDrill: () => 'Before a pawn capture or pawn trade, check whether it leaves a pawn alone or doubled.',
  // ---- hint
  hintMateNow: () => 'You can checkmate right now. Look at every check.',
  hintMateIn: (p) => `There is a forced checkmate in ${p.n}. Start with checks and look at where the king can go.`,
  hintWin: (p, H) => `Your opponent's ${H.at(p.piece, p.sq)} is not defended enough. You can win material.`,
  hintFork: (p, H) => `One of your pieces can attack two things at once: look at the ${H.targets(p.targets)}.`,
  hintPin: (p, H) => `Look along the lines: you can pin the ${H.at(p.front.type, p.front.square)} to the ${p.back.type === 'k' ? 'king' : H.name(p.back.type)}.`,
  hintSkewer: (p, H) => `Look along the lines: the ${p.front.type === 'k' ? 'king' : H.at(p.front.type, p.front.square)} has something valuable behind it.`,
  hintDanger: (p, H) => `Your ${H.at(p.piece, p.sq)} is in danger: it is attacked ${H.times(p.a)} and ${p.d === 0 ? 'not defended at all' : `defended ${H.times(p.d)}`}. Save it first.`,
  hintCastle: () => 'Your king is still in the center. Get it to safety and bring a rook toward the middle.',
  hintDevelop: () => 'Bring a new piece into the game, toward the center.',
  hintCheck: () => 'A check can help you here: it forces your opponent to answer.',
  hintKing: () => 'In the endgame your king is a strong piece: bring it closer to the action.',
  hintPasser: (p) => `Your passed pawn on ${p.sq} wants to move forward.`,
  hintCapture: () => 'There is a useful capture here.',
  hintQuiet: ['No tactic here: improve your position. Which piece is doing the least?',
    'A quiet move is best here. Think about which piece can find a better square.'],
  hintSuggest: (p, H) => `${p.idea} The engine suggests ${H.san(p.san)}.`,
  hintLine: (p, H) => `How it goes on: ${H.line(p.line)}.`,
  // ---- summary
  strNoBlunders: () => 'No blunders all game.',
  strStrongMoves: (p) => `You found ${p.n} strong move${p.n === 1 ? '' : 's'} in tricky spots.`,
  'str.won-material': () => 'You spotted free material and took it.',
  'str.fork-made': () => 'You used forks to win material.',
  'str.checkmate': () => 'You finished the game with checkmate.',
  'str.castled': () => 'You got your king to safety by castling.',
  strPhase: (p, H) => `Accurate ${PHASE.en[p.phase]} play (${H.pct(p.acc)}).`,
  strSolid: () => 'Solid, accurate play overall.',
  strFinished: () => 'You played the game to the end: every finished game is practice.',
  weakPhase: (p, H) => `The ${PHASE.en[p.phase]} (${H.pct(p.acc)} accuracy)`,
  weakBlunders: (p) => `Blunders (${p.n})`,
  keyMoment: (p, H) => `${H.mv(p.move)} (${classLabel(p.cls, H.lang)}): ${p.comment}${p.from != null ? ` Your winning chances went from ${H.pct(p.from)} to ${H.pct(p.to)}.` : ''}`,
  stepReplay: (p, H) => `Set up the position before ${H.mv(p.move)} and find the better move yourself before you look.`,
  stepFill: ['Before every move, run the blunder check: checks, captures and threats for both sides.',
    'Play one slow game a day and take at least 10 seconds on every move.',
    'Do 10 tactics puzzles a day: forks, pins and mates in 1-2.'],
  eloNote: () => 'Rough estimate from one game; it can be off by several hundred points.',
};

const FR = {
  // ---- commentaires : erreurs
  allowedMate1: (p, H) => `Ce coup permet ${H.mv(p.reply)}, et c'est échec et mat.`,
  allowedMateN: (p, H) => `Ce coup permet un mat forcé en ${p.n} coups${p.line && p.line.sans.length ? `${NBSP}: ${H.line(p.line)}` : ''}.`,
  backRank: () => 'Ton roi est coincé sur sa dernière rangée, sans case de fuite.',
  missedMate1: (p, H) => `Tu avais un mat en un coup avec ${H.san(p.best)}.`,
  missedMateN: (p, H) => `Tu avais un mat forcé en ${p.n} coups${NBSP}: ${H.line(p.line)}.`,
  attackedDefended: (p, H) => (p.d === 0
    ? `${H.Ton(p.piece)} en ${p.sq} est attaqué${H.e(p.piece)} ${H.times(p.a)} et n'est pas défendu${H.e(p.piece)}.`
    : `${H.Ton(p.piece)} en ${p.sq} est attaqué${H.e(p.piece)} ${H.times(p.a)} et défendu${H.e(p.piece)} ${H.times(p.d)}.`),
  badTrade: (p, H) => `Cette prise perd du matériel${NBSP}: après ${H.mv(p.reply)}, tu as donné plus que tu n'as pris (environ ${H.points(p.net)} de moins). ${FR.attackedDefended(p, H)}`,
  winsIt: (p, H) => `${H.lePron(p.piece)} gagne`,
  winsSome: (p, H) => `gagne du matériel (environ ${H.points(p.gain)})`,
  hungFree: (p, H) => `${H.Ton(p.piece)} en ${p.sq} n'est pas protégé${H.e(p.piece)}, donc ${H.mv(p.reply)} ${p.wins}.`,
  hungMoved: (p, H) => `${H.Ton(p.piece)} en ${p.sq} est attaqué${H.e(p.piece)} ${H.times(p.a)} mais défendu${H.e(p.piece)} seulement ${H.times(p.d)}, donc ${H.mv(p.reply)} ${p.wins}.`,
  ignoredThreat: (p, H) => `${H.Ton(p.piece)} en ${p.sq} était déjà attaqué${H.e(p.piece)}, et ce coup ne l'a pas sauvé${H.e(p.piece)}${NBSP}: ${H.mv(p.reply)} ${p.wins}.`,
  removedDefender: (p, H) => `${H.Ton(p.mover)} protégeait ${H.ton(p.piece)} en ${p.sq}. Comme ${H.il(p.mover)} est parti${H.e(p.mover)}, ${H.mv(p.reply)} ${p.wins}.`,
  underDefended: (p, H) => `Après ce coup, ${H.ton(p.piece)} en ${p.sq} n'est plus assez défendu${H.e(p.piece)}${NBSP}: ${H.mv(p.reply)} ${p.wins}.`,
  allowedFork: (p, H) => `Ensuite, ${H.mv(p.reply)} est une fourchette${NBSP}: ${H.le(p.forker)} attaque en même temps ${H.targets(p.targets, 'ton')}.`,
  allowedPin: (p, H) => `Ensuite, ${H.mv(p.reply)} cloue ${H.ton(p.front.type)} en ${p.front.square} sur ${H.ton(p.back.type)}${p.absolute ? `${NBSP}: ${H.il(p.front.type)} ne peut plus bouger du tout` : ''}.`,
  allowedSkewer: (p, H) => `Ensuite, ${H.mv(p.reply)} est une enfilade${NBSP}: ${H.ton(p.front.type)} est attaqué${H.e(p.front.type)}, et dès qu'${H.il(p.front.type)} bouge, ${H.ton(p.back.type)} en ${p.back.square}, placé${H.e(p.back.type)} derrière, tombe.`,
  allowedDiscovery: (p, H) => `Ensuite, ${H.mv(p.reply)} crée une attaque à la découverte${NBSP}: ${H.le(p.slider.type)} en ${p.slider.square} attaque maintenant ${p.target.type === 'k' ? 'ton roi' : `${H.ton(p.target.type)} en ${p.target.square}`}.`,
  missedMaterial: (p, H) => (p.full
    ? `Tu pouvais gagner ${H.le(p.piece)} en ${p.sq} avec ${H.san(p.best)}${NBSP}: ${H.il(p.piece)} n'était pas assez défendu${H.e(p.piece)}.`
    : `Tu pouvais gagner du matériel en prenant ${H.le(p.piece)} en ${p.sq} avec ${H.san(p.best)}${NBSP}: ${H.il(p.piece)} n'était pas assez défendu${H.e(p.piece)}.`),
  missedFork: (p, H) => `${H.san(p.best)} faisait une fourchette sur ${H.targets(p.targets, 'le')}.`,
  pawnShield: (p) => `Avancer le pion ${p.file} affaiblit le bouclier de pions devant ton roi roqué.`,
  kingWalk: () => 'Déplacer le roi ici te fait perdre le droit de roquer et le laisse au centre.',
  castleBest: (p, H) => `Il fallait roquer (${H.san(p.best)})${NBSP}: ton roi se met à l'abri et une tour se rapproche du centre.`,
  earlyQueen: () => 'Sortir la dame si tôt permet à ton adversaire de l\'attaquer tout en développant ses pièces.',
  samePiece: (p, H) => `${H.ce(p.piece)[0].toUpperCase()}${H.ce(p.piece).slice(1)} a déjà joué. Dans l'ouverture, fais plutôt entrer une nouvelle pièce en jeu.`,
  edgePawn: () => `Les coups de pions sur les bords servent peu dans l'ouverture${NBSP}: développer un cavalier ou un fou est en général meilleur.`,
  developBest: (p, H) => `Développer avec ${H.san(p.best)} était meilleur${NBSP}: sors d'abord tes cavaliers et tes fous.`,
  kingActivity: (p, H) => `En finale, le roi est une pièce de combat${NBSP}: ${H.san(p.best)} le rapproche de l'action.`,
  passedPawn: (p, H) => `Ton pion passé en ${p.sq} doit avancer${NBSP}: ${H.san(p.best)}.`,
  tradeAhead: (p, H) => `Tu as plus de matériel, donc échanger des pièces t'aide${NBSP}: ${H.san(p.best)} proposait un échange.`,
  missedChance: (p, H) => `Le dernier coup de ton adversaire t'offrait une occasion, et ${p.best ? H.san(p.best) : 'un autre coup'} l'aurait exploitée.`,
  enginePrefers: (p, H) => `Le moteur préfère ${H.san(p.best)}.`,
  engineBetter: () => 'Le moteur a trouvé un meilleur coup.',
  strongestAnswer: (p, H) => `Après ton coup, la meilleure réponse est ${H.line(p.line)}.`,
  better: [(p, H) => `Il valait mieux jouer ${H.san(p.best)}.`, (p, H) => `${H.san(p.best)} était plus fort.`, (p, H) => `Le moteur voulait ${H.san(p.best)}.`],
  // ---- commentaires : bons coups
  checkmate: () => `Échec et mat${NBSP}!`,
  forcedOnly: () => 'Le seul coup légal.',
  bookNew: (p) => `Coup théorique${NBSP}: ${p.o.name}. ${p.o.idea}`,
  bookStill: (p, H) => `Coup théorique${NBSP}: on est toujours ${H.dans(p.o)}.`,
  bookUnknown: () => 'Un coup d\'ouverture bien connu.',
  brilliant: (p, H) => `Brillant${NBSP}! Tu offres ${H.ton(p.piece)} en ${p.sq}, et le moteur confirme que le sacrifice fonctionne.`,
  greatKeep: () => `Très bien vu${NBSP}: c'est le seul coup qui garde ton avantage.`,
  greatHold: () => `Très bien vu${NBSP}: c'est le seul coup qui tient ta position.`,
  wonMaterial: (p, H) => `Tu as gagné du matériel${NBSP}: ${H.le(p.piece)} en ${p.sq} n'était pas assez défendu${H.e(p.piece)}.`,
  forkMade: (p, H) => `Belle fourchette${NBSP}: ${H.ton(p.forker)} attaque ${H.targets(p.targets, 'le')}.`,
  castled: () => `Roque${NBSP}: ton roi est plus en sécurité et une tour se rapproche du centre.`,
  developed: () => `Bon développement${NBSP}: une nouvelle pièce entre en jeu.`,
  bestMove: () => 'Le meilleur coup selon le moteur.',
  excellentMove: () => 'Un très bon coup, presque aussi fort que le choix du moteur.',
  goodFine: (p, H) => `Correct, mais ${H.san(p.best)} était un peu plus fort.`,
  goodReasonable: () => 'Un coup raisonnable.',
  slightlyStronger: (p, H) => `${H.san(p.best)} était légèrement plus fort.`,
  labelOnly: (p, H) => `${classLabel(p.cls, H.lang)}.`,
  // ---- conseils
  titleWithMove: (p, H) => `${p.title} (${H.mv(p.move)})`,
  defTitle: {
    blunder: ['C\'était une gaffe', 'Aïe, celle-là fait mal', 'Une glissade qui coûte cher'],
    mistake: ['Une erreur', 'Pas la meilleure idée', 'Ce coup te fait perdre du terrain'],
    miss: ['Tu as raté une occasion', 'Une occasion t\'a échappé', 'Il y avait mieux ici'],
    inaccuracy: ['Une petite imprécision'],
  },
  whatAllows: (p, H) => `Ce que ton coup permet${NBSP}: ${H.line(p.line)}.`,
  betterWas: (p, H) => `Il valait mieux jouer ${H.san(p.best)}${p.line && p.line.sans.length > 1 ? ` (${H.line(p.line)})` : ''}.`,
  chances: (p, H) => `Tes chances de gain sont passées de ${H.pct(p.from)} à ${H.pct(p.to)}.`,
  genericDrill: [`Vérification anti-gaffe avant chaque coup${NBSP}: regarde les échecs, les prises et les menaces dont ton adversaire disposerait après ton coup.`,
    'Avant de jouer, prends cinq secondes pour regarder la meilleure réponse de ton adversaire.'],
  praiseBrilliant: [`Brillant${NBSP}!`, `Quel coup${NBSP}!`],
  praiseGreat: [`Très bon coup${NBSP}!`, `Bien trouvé${NBSP}!`, 'Seul coup, et tu l\'as trouvé'],
  drillBrilliant: () => `Continue à chercher les coups forçants, même ceux qui donnent du matériel${NBSP}: d'abord les échecs et les prises, puis calcule.`,
  drillGreat: () => 'Quand un seul coup fonctionne, ralentis comme tu viens de le faire et vérifie chaque coup forçant.',
  ideaContinues: (p, H) => `La suite de l'idée${NBSP}: ${H.line(p.line)}.`,
  openingIdea: (p) => `${p.o.name}${NBSP}: ${p.o.idea}`,
  allDeveloped: () => 'Tes quatre cavaliers et fous sont développés. Bien joué.',
  stillHome: (p, H) => `Pas encore sortis${NBSP}: ${p.pieces.map((u) => `${H.le(u.type)} en ${u.square}`).join(', ')}.`,
  kingCastled: () => 'Ton roi a roqué, il est en sécurité.',
  castleSoon: () => `Ton roi n'a pas encore roqué${NBSP}: roque bientôt.`,
  castleLost: () => `Ton roi a perdu le droit de roquer${NBSP}: garde-le bien protégé.`,
  queenMoved: (p, H) => `Ta dame a déjà joué ${H.times(p.n)}${NBSP}: développe d'abord les autres pièces.`,
  noCenterPawn: () => `Tu n'as pas encore joué de pion central (d ou e)${NBSP}: ils prennent de l'espace et libèrent tes fous.`,
  openingGoodTitle: ['Belle ouverture', 'Bon début'],
  openingTitle: ['Point sur l\'ouverture', `Comment se passe ton ouverture${NBSP}?`],
  openingSummary: (p, H) => `${p.good ? 'Tu as bien suivi les principes de l\'ouverture' : 'Un petit bilan de ton ouverture'}${p.acc != null ? ` (précision jusqu'ici${NBSP}: ${H.pct(p.acc)})` : ''}.`,
  openingGoodDrill: () => `Garde le même ordre à la prochaine partie${NBSP}: pion central, cavaliers, fous, roque.`,
  patternTitle: [(p) => `Un schéma qui revient${NBSP}: ${lowerFirst(p.label)}`, (p) => `Ça se répète${NBSP}: ${lowerFirst(p.label)}`, (p) => `Une habitude à corriger${NBSP}: ${lowerFirst(p.label)}`],
  patternSummary: (p) => `${p.n} de tes ${p.m} derniers coups avaient le même problème. ${p.lesson}`,
  example: (p, H) => `${H.mv(p.move)}${NBSP}: ${firstSentence(p.text)}`,
  first: (p) => firstSentence(p.a),
  stretchTitle: ['Belle série', 'Jeu solide et régulier', 'Tu joues bien'],
  stretchSummary: (p, H) => `Tes ${p.n} derniers coups${NBSP}: ${H.pct(p.acc)} de précision et aucune erreur.`,
  stretchStrong: (p) => (p.n === 1 ? 'L\'un d\'eux était le premier choix du moteur.' : `${p.n} d'entre eux étaient le premier choix du moteur.`),
  stretchHealthy: () => 'Chaque coup a gardé ta position saine.',
  keepDrill: [`Garde la même routine${NBSP}: après chaque coup adverse, demande-toi ce qu'il menace.`,
    'Continue à vérifier les échecs, les prises et les menaces avant chaque coup.'],
  checkinTitle: ['Point d\'étape', 'Petit bilan', 'Où en es-tu'],
  checkinSummary: (p, H) => `Tes ${p.n} derniers coups${NBSP}: ${p.acc != null ? H.pct(p.acc) : '?'} de précision.`,
  biggestSlip: (p, H) => `Plus gros faux pas${NBSP}: ${H.mv(p.move)} (${classLabel(p.cls, H.lang)}). ${p.text}`,
  noSlips: () => 'Pas de vrai faux pas sur cette série.',
  checkinDrill: [`Avant chaque coup${NBSP}: les échecs, les prises et les menaces, pour toi et pour ton adversaire.`,
    `Après chaque coup adverse, demande-toi${NBSP}: qu'attaque-t-il, et qu'a-t-il laissé sans défense${NBSP}?`],
  // ---- conseils de position
  posCastleTitle: () => 'Mets ton roi à l\'abri',
  posCastleSummary: () => `Ton roi est encore au centre. Quand le centre s'ouvrira, il deviendra une cible.`,
  posCastleCan: () => `Tu peux encore roquer${NBSP}: libère les cases entre ton roi et une tour, puis roque.`,
  posCastleCannot: () => 'Tu ne peux plus roquer, alors garde des pions devant ton roi et évite d\'ouvrir des lignes près de lui.',
  posDevelopTitle: () => 'Des pièces encore à la maison',
  posDevelopSummary: (p, H) => `${H.list(p.pieces.map((u, i) => `${i === 0 ? H.Ton(u.type) : H.ton(u.type)} en ${u.square}`))} n'ont pas encore bougé. Des pièces restées chez elles n'aident pas au combat.`,
  posDevelopPoint: () => 'Amène-les vers le centre avant de lancer une attaque.',
  posKingTitle: () => 'Active ton roi',
  posKingSummary: () => `C'est une finale${NBSP}: les dames ont disparu et le roi est assez en sécurité pour se battre.`,
  posKingPoint: (p) => `Ton roi en ${p.sq} doit marcher vers le centre et vers les pions.`,
  posPasserTitle: () => 'Tu as un pion passé',
  posPasserSummary: (p) => `Ton pion en ${p.sq} n'a aucun pion adverse sur sa route. Les pions passés gagnent les finales.`,
  posPasserPoint: () => 'Pousse-le quand c\'est sans risque, et soutiens-le avec ton roi ou une tour placée derrière.',
  posBlockTitle: () => 'Surveille le pion passé adverse',
  posBlockSummary: (p) => `Le pion adverse en ${p.sq} est passé et se rapproche de la promotion.`,
  posBlockPoint: () => 'Place une pièce juste devant lui (un cavalier est un excellent bloqueur), ou amène ton roi.',
  posBlockDrill: () => 'À chaque coup, vérifie à quelle distance les pions passés adverses sont de la promotion.',
  posAheadTitle: () => `Tu as l'avantage${NBSP}: simplifie`,
  posAheadSummary: (p, H) => `Tu as environ ${H.points(p.n)} de matériel en plus.`,
  posAheadPoint: () => 'Échange des pièces (pas des pions) quand tu peux, garde ton roi en sécurité, et la finale sera facile à gagner.',
  posBehindTitle: () => `Matériel en moins${NBSP}: complique la partie`,
  posBehindSummary: (p, H) => `Tu as environ ${H.points(p.n)} de matériel en moins.`,
  posBehindPoint1: () => `Évite d'échanger des pièces${NBSP}: chaque échange aide le camp qui a l'avantage.`,
  posBehindPoint2: () => 'Cherche des coups actifs et des menaces contre le roi adverse.',
  posBehindDrill: () => `Quand tu es en retard, demande-toi à chaque coup${NBSP}: quel coup crée une vraie menace${NBSP}?`,
  posRimTitle: () => 'Un cavalier sur le bord',
  posRimSummary: (p) => `Ton cavalier en ${p.sq} contrôle peu de cases depuis le bord de l'échiquier.`,
  posRimPoint: () => `Au centre, un cavalier contrôle jusqu'à 8 cases${NBSP}; sur le bord, 4 ou moins. Cherche un chemin vers le centre.`,
  posRimDrill: () => 'Avant d\'envoyer un cavalier sur le bord, compte les cases qu\'il y contrôlera.',
  posPawnsTitle: () => 'Des faiblesses de pions',
  posPawnsSummary: () => 'Ta structure de pions a quelques points faibles qui pourront devenir des cibles.',
  posDoubled: (p, H) => `Pions doublés sur ${p.files.length > 1 ? 'les colonnes' : 'la colonne'} ${H.list(p.files)}.`,
  posIsolated: (p, H) => `Pions isolés sur ${p.files.length > 1 ? 'les colonnes' : 'la colonne'} ${H.list(p.files)} (aucun pion ami à côté).`,
  posPawnsDrill: () => 'Avant une prise ou un échange de pions, vérifie si un pion se retrouve isolé ou doublé.',
  // ---- indice
  hintMateNow: () => 'Tu peux faire échec et mat tout de suite. Regarde chaque échec.',
  hintMateIn: (p) => `Il y a un mat forcé en ${p.n} coups. Commence par les échecs et regarde où le roi peut aller.`,
  hintWin: (p, H) => `${H.Le(p.piece)} adverse en ${p.sq} n'est pas assez défendu${H.e(p.piece)}. Tu peux gagner du matériel.`,
  hintFork: (p, H) => `L'une de tes pièces peut attaquer deux choses à la fois${NBSP}: regarde ${H.targets(p.targets, 'le')}.`,
  hintPin: (p, H) => `Regarde les lignes${NBSP}: tu peux clouer ${H.le(p.front.type)} en ${p.front.square} sur ${H.le(p.back.type)}.`,
  hintSkewer: (p, H) => `Regarde les lignes${NBSP}: derrière ${p.front.type === 'k' ? 'le roi' : `${H.le(p.front.type)} en ${p.front.square}`}, il y a quelque chose de précieux.`,
  hintDanger: (p, H) => `${H.Ton(p.piece)} en ${p.sq} est en danger${NBSP}: ${p.d === 0 ? `${H.il(p.piece)} est attaqué${H.e(p.piece)} ${H.times(p.a)} et n'est pas défendu${H.e(p.piece)}` : `${H.il(p.piece)} est attaqué${H.e(p.piece)} ${H.times(p.a)} et défendu${H.e(p.piece)} ${H.times(p.d)}`}. Sauve-${p.piece && FEM[p.piece] ? 'la' : 'le'} d'abord.`,
  hintCastle: () => 'Ton roi est encore au centre. Mets-le à l\'abri et rapproche une tour du centre.',
  hintDevelop: () => 'Fais entrer une nouvelle pièce en jeu, vers le centre.',
  hintCheck: () => `Un échec peut t'aider ici${NBSP}: il oblige ton adversaire à répondre.`,
  hintKing: () => `En finale, ton roi est une pièce forte${NBSP}: rapproche-le de l'action.`,
  hintPasser: (p) => `Ton pion passé en ${p.sq} veut avancer.`,
  hintCapture: () => 'Il y a une prise utile ici.',
  hintQuiet: [`Pas de tactique ici${NBSP}: améliore ta position. Quelle pièce en fait le moins${NBSP}?`,
    'Un coup calme est le meilleur ici. Réfléchis à la pièce qui pourrait trouver une meilleure case.'],
  hintSuggest: (p, H) => `${p.idea} Le moteur propose ${H.san(p.san)}.`,
  hintLine: (p, H) => `La suite${NBSP}: ${H.line(p.line)}.`,
  // ---- bilan
  strNoBlunders: () => 'Aucune gaffe de toute la partie.',
  strStrongMoves: (p) => (p.n === 1 ? 'Tu as trouvé un coup fort dans une position délicate.' : `Tu as trouvé ${p.n} coups forts dans des positions délicates.`),
  'str.won-material': () => 'Tu as repéré du matériel gratuit et tu l\'as pris.',
  'str.fork-made': () => 'Tu as utilisé des fourchettes pour gagner du matériel.',
  'str.checkmate': () => 'Tu as fini la partie par un échec et mat.',
  'str.castled': () => 'Tu as mis ton roi à l\'abri en roquant.',
  strPhase: (p, H) => ({ opening: 'Jeu précis dans l\'ouverture', middlegame: 'Jeu précis en milieu de partie', endgame: 'Jeu précis en finale' })[p.phase] + ` (${H.pct(p.acc)}).`,
  strSolid: () => 'Un jeu solide et précis dans l\'ensemble.',
  strFinished: () => `Tu as joué la partie jusqu'au bout${NBSP}: chaque partie terminée est un entraînement.`,
  weakPhase: (p, H) => `${WEAK_EXTRA.fr['phase-' + p.phase]} (${H.pct(p.acc)} de précision)`,
  weakBlunders: (p) => `Les gaffes (${p.n})`,
  keyMoment: (p, H) => `${H.mv(p.move)} (${classLabel(p.cls, H.lang)})${NBSP}: ${p.comment}${p.from != null ? ` Tes chances de gain sont passées de ${H.pct(p.from)} à ${H.pct(p.to)}.` : ''}`,
  stepReplay: (p, H) => `Remets en place la position avant ${H.mv(p.move)} et trouve toi-même le meilleur coup avant de regarder la solution.`,
  stepFill: [`Avant chaque coup, fais la vérification anti-gaffe${NBSP}: échecs, prises et menaces pour les deux camps.`,
    'Joue une partie lente par jour et prends au moins 10 secondes à chaque coup.',
    `Fais 10 problèmes de tactique par jour${NBSP}: fourchettes, clouages et mats en 1 ou 2 coups.`],
  eloNote: () => 'Estimation grossière à partir d\'une seule partie : elle peut se tromper de plusieurs centaines de points.'.replace(' :', `${NBSP}:`),
};

const DICT = { en: EN, fr: FR };
const THEMES = { en: THEMES_EN, fr: THEMES_FR };

/* ------------------------------------------------------------------ rendering */

/** Build an atom. */
export const A = (t, p = {}, v = 0) => ({ t, p, v });

/**
 * Render an atom (or an array of atoms, joined with spaces, or a plain string) in `lang`.
 * Params that are atoms (or arrays of atoms) are rendered first.
 * Theme atoms: 'th' with p = { id, f: 'label'|'titles'|'lesson'|'drills'|'step' }.
 */
export function render(atom, lang = 'en') {
  const l = lang === 'fr' ? 'fr' : 'en';
  if (atom == null) return '';
  if (typeof atom === 'string') return atom;
  if (Array.isArray(atom)) return atom.map((a) => render(a, l)).filter(Boolean).join(' ');
  const H = helpers(l);
  const p = {};
  for (const [k, val] of Object.entries(atom.p || {})) {
    if (val && typeof val === 'object' && typeof val.t === 'string') p[k] = render(val, l);
    else if (k === 'o' && val && Array.isArray(val.hist)) p[k] = findOpening(val.hist, l) || { name: '', idea: '' };
    else p[k] = val;
  }
  if (atom.t === 'th') {
    const th = THEMES[l][p.id] || THEMES_EN[p.id];
    const f = th && th[p.f];
    if (Array.isArray(f)) return finish(f[(atom.v || 0) % f.length], l);
    return finish(f || '', l);
  }
  if (atom.t === 'defTitle') {
    const arr = DICT[l].defTitle[p.cls] || DICT[l].defTitle.mistake;
    return finish(arr[(atom.v || 0) % arr.length], l);
  }
  let entry = DICT[l][atom.t] ?? EN[atom.t];
  if (entry == null) return '';
  if (Array.isArray(entry)) entry = entry[(atom.v || 0) % entry.length];
  return finish(typeof entry === 'function' ? entry(p, H) : String(entry), l);
}

/** French typography: no-break space before : ; ! ? % » and after «. */
export function finish(text, l) {
  if (l !== 'fr') return text;
  return text.replace(/ ([:;!?%»])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`);
}

/** Template keys defined for a language (for completeness tests). */
export function dictionaryKeys(lang) {
  const d = DICT[lang === 'fr' ? 'fr' : 'en'];
  return Object.keys(d);
}
export function themeKeys(lang) {
  const T = THEMES[lang === 'fr' ? 'fr' : 'en'];
  return Object.fromEntries(Object.entries(T).map(([id, v]) => [id, Object.keys(v)]));
}

/** Number of wording variants of a key (for rotation). */
export function variants(t, cls) {
  if (t === 'defTitle') return (EN.defTitle[cls] || EN.defTitle.mistake).length;
  const e = EN[t];
  return Array.isArray(e) ? e.length : 1;
}
export function themeVariants(id, f) {
  const x = THEMES_EN[id] && THEMES_EN[id][f];
  return Array.isArray(x) ? x.length : 1;
}

/* ------------------------------------------------------------------ LLM prompt */

export function promptText(d, lang) {
  const fr = lang === 'fr';
  const H = helpers(fr ? 'fr' : 'en');
  const L = [];
  if (fr) {
    L.push('Tu es un coach d\'échecs bienveillant qui parle à un débutant (classement inférieur à 1200 environ) qui veut progresser.');
    L.push(`L'élève joue les ${d.color === 'w' ? 'Blancs' : 'Noirs'} contre un adversaire informatique${d.botId ? ` (« ${d.botId} »)` : ''}.`);
    L.push(`Coups joués${NBSP}: ${d.moves || '(aucun)'}`);
    L.push('Notation française des pièces : R = roi, D = dame, T = tour, F = fou, C = cavalier.'.replace(' :', `${NBSP}:`));
    if (d.review) {
      const r = d.review;
      L.push(`Position avant le coup discuté (FEN)${NBSP}: ${r.fenBefore}`);
      L.push(`L'élève a joué ${H.mv(r.move)}, jugé «${NBSP}${classLabel(r.cls, 'fr')}${NBSP}». Chances de gain${NBSP}: ${H.pct(r.winBefore)} avant, ${H.pct(r.winAfter)} après.`);
      if (r.best) L.push(`Meilleur coup du moteur à la place${NBSP}: ${H.san(r.best)}. Variante du moteur${NBSP}: ${H.line(r.bestLine)}`);
      if (r.afterLine && r.afterLine.sans.length) L.push(`Variante du moteur après le coup de l'élève (meilleure réponse de l'adversaire)${NBSP}: ${H.line(r.afterLine)}`);
      L.push(`Position après le coup (FEN)${NBSP}: ${r.fenAfter}`);
    } else if (d.fen) {
      L.push(`Position actuelle (FEN)${NBSP}: ${d.fen}`);
    }
    L.push(`Note du coach${NBSP}: ${d.title}. ${d.summary}`);
    for (const p of d.points) L.push(`- ${p}`);
    if (d.drill) L.push(`Habitude conseillée${NBSP}: ${d.drill}`);
    L.push('');
    L.push(`Tâche${NBSP}: explique cela à l'élève en français, en 4 à 6 phrases courtes et simples, en le tutoyant. Dis quelle est l'idée clé, pourquoi elle compte et comment la repérer la prochaine fois. Explique chaque mot d'échecs que tu utilises (par exemple «${NBSP}fourchette${NBSP}» ou «${NBSP}clouage${NBSP}»). Termine par une habitude concrète.`);
    L.push(`Important${NBSP}: utilise uniquement les coups et les variantes du moteur donnés ci-dessus. N'invente pas d'autres variantes et n'affirme pas de tactique qui n'y figure pas. Si quelque chose n'est pas clair d'après ces données, dis-le au lieu de deviner. Réponds en français.`);
  } else {
    L.push('You are a friendly chess coach talking to a beginner (roughly under 1200 rating) who wants to improve.');
    L.push(`The student plays ${d.color === 'w' ? 'White' : 'Black'} against a computer opponent${d.botId ? ` ("${d.botId}")` : ''}.`);
    L.push(`Moves so far: ${d.moves || '(none)'}`);
    if (d.review) {
      const r = d.review;
      L.push(`Position before the move discussed (FEN): ${r.fenBefore}`);
      L.push(`The student played ${H.mv(r.move)}, judged "${classLabel(r.cls, 'en')}". Winning chances: ${H.pct(r.winBefore)} before, ${H.pct(r.winAfter)} after.`);
      if (r.best) L.push(`Engine's best move instead: ${r.best}. Engine line: ${H.line(r.bestLine)}`);
      if (r.afterLine && r.afterLine.sans.length) L.push(`Engine line after the student's move (the opponent's best answer): ${H.line(r.afterLine)}`);
      L.push(`Position after the move (FEN): ${r.fenAfter}`);
    } else if (d.fen) {
      L.push(`Current position (FEN): ${d.fen}`);
    }
    L.push(`Coach's note: ${d.title}. ${d.summary}`);
    for (const p of d.points) L.push(`- ${p}`);
    if (d.drill) L.push(`Suggested habit: ${d.drill}`);
    L.push('');
    L.push('Task: explain this to the student in 4 to 6 short sentences of plain English. Say what the key idea is, why it matters, and how to spot it next time. Explain any chess word you use (for example "fork" or "pin"). End with one practical habit.');
    L.push('Important: only use the moves and engine lines given above. Do not invent other variations, and do not claim tactics that are not shown. If something is unclear from the data, say so instead of guessing.');
  }
  return fr ? finish(L.join('\n'), 'fr') : L.join('\n');
}
