// Texts for the coach's Version 2 features (strategy step, move evaluation, offline chat answers,
// chat prompt), in English and French. Same conventions as coach-text.js.

import { helpers, finish, formatLine } from './coach-text.js';

const NBSP = ' ';

const FOCUS_TITLE = {
  en: {
    mate: 'There is a checkmate', defend: 'Defend first', 'save-piece': 'Something of yours is in danger',
    'win-material': 'Material is up for grabs', tactic: 'Look for a tactic', trade: 'Simplify', development: 'Develop your pieces',
    'king-safety': 'King safety', center: 'Fight for the center', attack: 'Go after the king', pawns: 'A pawn move matters',
    endgame: 'Endgame technique', 'improve-piece': 'Improve your worst piece', calculate: 'Calculate a forcing line',
  },
  fr: {
    mate: 'Il y a un mat', defend: 'Défends-toi d\'abord', 'save-piece': 'Une de tes pièces est en danger',
    'win-material': 'Du matériel est à prendre', tactic: 'Cherche une tactique', trade: 'Simplifie', development: 'Développe tes pièces',
    'king-safety': 'La sécurité du roi', center: 'Bats-toi pour le centre', attack: 'Attaque le roi', pawns: 'Un coup de pion compte ici',
    endgame: 'Technique de finale', 'improve-piece': 'Améliore ta plus mauvaise pièce', calculate: 'Calcule une suite forcée',
  },
};

const MOTIF = {
  en: { fork: 'a double attack (fork)', pin: 'a pin', skewer: 'a skewer', 'discovered-attack': 'a discovered attack' },
  fr: { fork: 'une double attaque (fourchette)', pin: 'un clouage', skewer: 'une enfilade', 'discovered-attack': 'une attaque à la découverte' },
};

const EN = {
  // ---------------- strategy (never names the move or its destination)
  'mate.advice': (p) => `You have a forced checkmate${p.n > 1 ? ` in ${p.n}` : ''}. The enemy king on ${p.king} has ${p.escapes === 0 ? 'no free square around it' : `only ${p.escapes} free square${p.escapes === 1 ? '' : 's'} around it`}. Look at every check first, even ones that give up material.`,
  'mate.q': ['Which squares can the enemy king still reach?', 'Which of my pieces can give check, and what does each check leave the king?', 'After my check, can the opponent block or capture the checking piece?'],
  'check.advice': () => 'You are in check. There are only three ways out: move the king, block the check, or capture the checking piece. Compare all three before choosing.',
  'check.q': ['Which squares can my king go to safely?', 'Can I put a piece between my king and the checker?', 'Can I capture the checking piece, and is it then safe?'],
  'threatMate.advice': (p) => `Careful: if it were your opponent's move, they would have a checkmate${p.n > 1 ? ` in ${p.n}` : ''}. Find their idea first, then stop it.`,
  'threatMate.q': ['Which enemy piece would give the mate, and how does it get to my king?', 'Which square near my king is weakest?', 'Can I cover that square, block the line, or give my king room?'],
  'threat.advice': (p, H) => `Your opponent has a threat: if it were their move, they could win about ${H.points(p.gain)}. Find out what their last move wants before following your own plan.`,
  'threat.q': ['What does the opponent\'s last move attack?', 'Which of my pieces is attacked more times than it is defended?', 'Can I deal with the threat with a move that also helps my position?'],
  'save.advice': (p, H) => `Your ${H.at(p.piece, p.sq)} is in danger: it is attacked ${H.times(p.a)} and ${p.d === 0 ? 'not defended at all' : `defended ${H.times(p.d)}`}. Save it first: move it to a safe square, protect it, or find something even stronger.`,
  'save.q': ['Which squares can it go to without being attacked?', 'Can I protect it with a cheaper piece?', 'Is there a check or capture that is even more important?'],
  'counter.advice': (p, H) => `Your ${H.at(p.piece, p.sq)} is attacked, but simply saving it is not the strongest idea here. Look for a forcing move that is worth more: a check, a capture or a bigger threat.`,
  'counter.q': ['What is my most forcing move (check, capture, threat)?', 'If my opponent takes my piece, what do I get in return?', 'Which of their pieces is weak right now?'],
  'win.advice': (p) => `One of your opponent's pieces is not defended enough${p.loose > 1 ? ` (in fact ${p.loose} enemy pieces are loose)` : ''}. Go through the enemy pieces one by one and count attackers and defenders.`,
  'win.q': ['Which enemy piece is attacked more times than it is defended?', 'If I capture, what can my opponent take back?', 'Am I sure my own pieces stay safe after the capture?'],
  'tactic.advice': (p, H) => `There is ${MOTIF.en[p.motif]} that wins material (about ${H.points(p.gain)}). ${p.targets ? `Look at the enemy ${p.targets}.` : 'Look at how the enemy pieces are placed.'} ${p.motifTip}`,
  'tactic.fork': 'Ask: which of my pieces could attack two of these at the same time?',
  'tactic.pin': 'Ask: which enemy pieces stand on the same line, one in front of a more valuable one?',
  'tactic.skewer': 'Ask: which valuable enemy piece has another piece behind it on the same line?',
  'tactic.discovered-attack': 'Ask: which of my pieces is hiding a bishop, rook or queen behind it?',
  'tactic.q': ['Which enemy pieces are loose or badly placed?', 'Which forcing move (check, capture, threat) creates two problems at once?', 'After my move, can my opponent answer both threats?'],
  'calc.advice': (p, H) => `A forcing sequence wins about ${H.points(p.gain)} ${p.mine <= 1 ? 'with your very next move' : `within your next ${p.mine} moves`}. It starts with checks, captures or threats: calculate the whole line before you play the first move.`,
  'calc.q': ['What are all my checks and captures here?', 'For each one, what is my opponent\'s best answer?', 'At the end of the line, who is ahead in material?'],
  'dev.advice': (p, H) => `You are still in the opening and ${p.pieces.length ? `your ${H.list(p.pieces.map((u) => H.at(u.type, u.square)))} ${p.pieces.length === 1 ? 'has' : 'have'} not moved yet` : 'development is not finished'}. Bring a new piece toward the center, ideally without losing time.`,
  'dev.q': ['Which piece has not moved yet?', 'Which square for it controls the center and is safe?', 'Am I close to castling?'],
  'castle.advice': (p) => `Your king is still on ${p.king} and ${p.open ? 'the center is opening up' : 'the center can open quickly'}. Getting it to safety is the priority now.`,
  'castle.q': ['Is my king safe where it stands?', 'Which side is safer for my king?', 'Are the squares between my king and a rook already free?'],
  'center.advice': () => 'The fight is about the center. Pawns and pieces on the four middle squares control the board and give your pieces room.',
  'center.q': ['Which of my pawns can claim the center?', 'Which center squares does my opponent control?', 'If I move this pawn, can it be attacked or exchanged?'],
  'attack.advice': (p) => `The enemy king on ${p.king} is the target. ${p.attackers === 0 ? 'Your pieces are still far from it, so count which ones can get there quickly.' : p.attackers === 1 ? 'One of your pieces is already close to it.' : `${p.attackers} of your pieces are already close to it.`} Look for checks and threats around it.`,
  'attack.q': ['How many of my pieces can join the attack?', 'Which squares around the enemy king are weak?', 'Which forcing move gives my opponent the least time?'],
  'trade.advice': (p, H) => `You are about ${H.points(p.diff)} ahead. Every even trade of pieces brings you closer to a winning endgame, and gives your opponent fewer chances.`,
  'trade.q': ['Which of my opponent\'s active pieces can I exchange?', 'After a trade, is my king still safe?', 'Can I trade without giving up my extra material?'],
  'pawns.advice': () => 'A pawn move is the key here. Pawn moves cannot be taken back, so think about what it opens and what it weakens.',
  'pawns.q': ['Which pawn move opens lines for my pieces?', 'Does it create a weak square or a passed pawn?', 'Is the pawn protected on its new square?'],
  'end.king.advice': (p) => `This is an endgame: your king on ${p.king} is a fighting piece now. Count how many moves each king needs to reach the pawns.`,
  'end.passer.advice': (p) => `This is an endgame and you have a passed pawn on ${p.sq}. Passed pawns win endgames when they are pushed and supported.`,
  'end.block.advice': (p) => `This is an endgame and your opponent has a dangerous passed pawn on ${p.sq}. Stopping it is the first job.`,
  'end.generic.advice': () => 'This is an endgame: activate your king, create or push passed pawns, and keep your rook active.',
  'end.q': ['Whose king reaches the important squares first?', 'Can a pawn become a queen, and how many moves does it need?', 'Which of my pieces is passive, and how can it become active?'],
  'improve.advice': (p, H) => `There is no tactic here. Find your least active piece: your ${H.at(p.piece, p.sq)} has only ${p.mob} safe move${p.mob === 1 ? '' : 's'}. A good plan is to give it a better square.`,
  'improve.generic': () => 'There is no tactic here. Improve your position: find the piece that does the least and give it a better job.',
  'improve.q': ['Which of my pieces does the least?', 'Which square would make it more active and still be safe?', 'What is my opponent planning, and does my move stop it?'],
  'only.q': 'Careful: most moves lose ground here. Which move keeps everything protected?',
  'generic.advice': () => 'Start with the forcing moves: look at every check, capture and threat, for you and for your opponent.',
  'noMoves.advice': () => 'There are no legal moves in this position: the game is over.',
  // ---------------- evaluateMove
  'eval.illegal': (p) => `"${p.move}" is not a legal move in this position.`,
  // ---------------- offline answers
  'ans.unknown': () => 'I cannot answer that one without the AI coach. I can answer: what should I do, what is the threat, why was my last move bad, is <move> good, who is winning, which opening is this, and how can I improve.',
  'ans.threat.none': () => 'Your opponent has no direct threat right now: nothing of yours can be won and there is no mate threat.',
  'ans.threat.mate': (p) => `Your opponent threatens checkmate${p.n > 1 ? ` in ${p.n}` : ''}. Defend your king first.`,
  'ans.threat.material': (p, H) => `If it were their move, your opponent could win about ${H.points(p.gain)}${p.piece ? `: your ${H.at(p.piece, p.sq)} is attacked ${H.times(p.a)} and ${p.d === 0 ? 'not defended at all' : `defended ${H.times(p.d)}`}` : ''}.`,
  'ans.threat.check': () => 'You are in check right now: you must answer it first.',
  'ans.last.none': () => 'I have not reviewed any of your moves yet.',
  'ans.last.good': (p, H) => `Your last move, ${H.mv(p.move)}, was fine (${p.label}). ${p.comment}`,
  'ans.last.bad': (p, H) => `Your last move, ${H.mv(p.move)}, was judged "${p.label}". ${p.comment}`,
  'ans.winning': (p, H) => (p.mate != null
    ? `${p.mate > 0 ? 'White' : 'Black'} has a forced checkmate (in ${Math.abs(p.mate)}).`
    : `${Math.abs(p.cp) < 50 ? 'The position is about equal' : `${p.cp > 0 ? 'White' : 'Black'} is better`} (engine: ${p.cp > 0 ? '+' : ''}${(p.cp / 100).toFixed(1)}). ${p.you} winning chances are about ${H.pct(p.win)}.`),
  'ans.you': (p) => (p.side === 'w' ? 'White\'s' : 'Black\'s'),
  'ans.opening': (p) => `This is the ${p.name}. ${p.idea}`,
  'ans.opening.none': () => 'I do not recognise this opening from my book.',
  'ans.improve': (p) => `${p.weak ? `So far your main weakness in this game is: ${p.weak.toLowerCase()}. ${p.step}` : 'Three habits make the biggest difference: before every move check your opponent\'s threats, look at all checks and captures, and solve a few tactics puzzles every day.'}`,
  'ans.best': (p, H) => `The engine's best move is ${H.san(p.san)}. ${p.text}`,
  'ans.eval': (p, H) => `${H.san(p.san)}: ${p.label}. ${p.text}`,
  'ans.eval.illegal': (p) => `"${p.move}" is not a legal move here.`,
};

const FR = {
  'mate.advice': (p) => `Tu as un mat forcé${p.n > 1 ? ` en ${p.n} coups` : ''}. Le roi adverse en ${p.king} n'a ${p.escapes === 0 ? 'aucune case libre autour de lui' : `que ${p.escapes} case${p.escapes === 1 ? '' : 's'} libre${p.escapes === 1 ? '' : 's'} autour de lui`}. Regarde d'abord tous les échecs, même ceux qui sacrifient du matériel.`,
  'mate.q': ['Sur quelles cases le roi adverse peut-il encore aller ?', 'Quelles pièces peuvent donner échec, et que laisse chaque échec au roi ?', 'Après mon échec, l\'adversaire peut-il s\'interposer ou prendre la pièce qui donne échec ?'],
  'check.advice': () => 'Tu es en échec. Il n\'y a que trois façons d\'en sortir : déplacer le roi, s\'interposer ou prendre la pièce qui donne échec. Compare les trois avant de choisir.',
  'check.q': ['Sur quelles cases mon roi peut-il aller sans danger ?', 'Puis-je placer une pièce entre mon roi et la pièce qui donne échec ?', 'Puis-je prendre la pièce qui donne échec, et ma pièce sera-t-elle en sécurité ensuite ?'],
  'threatMate.advice': (p) => `Attention : si c'était à ton adversaire de jouer, il aurait un mat${p.n > 1 ? ` en ${p.n} coups` : ''}. Trouve d'abord son idée, puis empêche-la.`,
  'threatMate.q': ['Quelle pièce adverse donnerait le mat, et comment arrive-t-elle jusqu\'à mon roi ?', 'Quelle case près de mon roi est la plus faible ?', 'Puis-je contrôler cette case, couper la ligne ou donner de l\'air à mon roi ?'],
  'threat.advice': (p, H) => `Ton adversaire a une menace : si c'était à lui de jouer, il pourrait gagner environ ${H.points(p.gain)}. Comprends ce que veut son dernier coup avant de suivre ton propre plan.`,
  'threat.q': ['Qu\'attaque le dernier coup de mon adversaire ?', 'Laquelle de mes pièces est plus attaquée que défendue ?', 'Puis-je parer la menace avec un coup qui améliore aussi ma position ?'],
  'save.advice': (p, H) => `${H.Ton(p.piece)} en ${p.sq} est en danger : ${H.il(p.piece)} est attaqué${H.e(p.piece)} ${H.times(p.a)} et ${p.d === 0 ? `n'est pas défendu${H.e(p.piece)}` : `défendu${H.e(p.piece)} ${H.times(p.d)}`}. Sauve-${H.lePron(p.piece)} d'abord : mets-${H.lePron(p.piece)} à l'abri, protège-${H.lePron(p.piece)}, ou trouve encore plus fort.`,
  'save.q': ['Sur quelles cases cette pièce peut-elle aller sans être attaquée ?', 'Puis-je protéger cette pièce avec une pièce moins chère ?', 'Y a-t-il un échec ou une prise encore plus important ?'],
  'counter.advice': (p, H) => `${H.Ton(p.piece)} en ${p.sq} est attaqué${H.e(p.piece)}, mais ${H.lePron(p.piece)} sauver simplement n'est pas la meilleure idée ici. Cherche un coup forçant qui vaut plus : un échec, une prise ou une menace plus grosse.`,
  'counter.q': ['Quel est mon coup le plus forçant (échec, prise, menace) ?', 'Si mon adversaire prend ma pièce, qu\'est-ce que je gagne en échange ?', 'Laquelle de ses pièces est faible en ce moment ?'],
  'win.advice': (p) => `Une pièce de ton adversaire n'est pas assez défendue${p.loose > 1 ? ` (en fait, ${p.loose} pièces adverses sont mal protégées)` : ''}. Passe les pièces adverses en revue une par une et compte les attaquants et les défenseurs.`,
  'win.q': ['Quelle pièce adverse est plus attaquée que défendue ?', 'Si je prends, que peut reprendre mon adversaire ?', 'Suis-je sûr que mes propres pièces restent en sécurité après la prise ?'],
  'tactic.advice': (p, H) => `Il y a ${MOTIF.fr[p.motif]} qui gagne du matériel (environ ${H.points(p.gain)}). ${p.targets ? `Regarde ${p.targets} adverses.` : 'Regarde comment les pièces adverses sont placées.'} ${p.motifTip}`,
  'tactic.fork': 'Demande-toi : laquelle de mes pièces pourrait attaquer deux de ces cibles à la fois ?',
  'tactic.pin': 'Demande-toi : quelles pièces adverses sont alignées, l\'une devant une pièce plus précieuse ?',
  'tactic.skewer': 'Demande-toi : quelle pièce adverse précieuse a une autre pièce derrière elle, sur la même ligne ?',
  'tactic.discovered-attack': 'Demande-toi : laquelle de mes pièces cache un fou, une tour ou une dame derrière elle ?',
  'tactic.q': ['Quelles pièces adverses sont mal protégées ou mal placées ?', 'Quel coup forçant (échec, prise, menace) crée deux problèmes à la fois ?', 'Après mon coup, mon adversaire peut-il parer les deux menaces ?'],
  'calc.advice': (p, H) => `Une suite forcée gagne environ ${H.points(p.gain)} ${p.mine <= 1 ? 'dès ton prochain coup' : `en ${p.mine} coups de ta part`}. Elle commence par des échecs, des prises ou des menaces : calcule toute la suite avant de jouer le premier coup.`,
  'calc.q': ['Quels sont tous mes échecs et toutes mes prises ici ?', 'Pour chacun, quelle est la meilleure réponse de mon adversaire ?', 'À la fin de la suite, qui a le plus de matériel ?'],
  'dev.advice': (p, H) => `Tu es encore dans l'ouverture et ${p.pieces.length ? `${H.list(p.pieces.map((u, i) => `${i === 0 ? H.ton(u.type) : H.ton(u.type)} en ${u.square}`))} ${p.pieces.length === 1 ? 'n\'a' : 'n\'ont'} pas encore bougé` : 'ton développement n\'est pas terminé'}. Amène une nouvelle pièce vers le centre, si possible sans perdre de temps.`,
  'dev.q': ['Quelle pièce n\'a pas encore joué ?', 'Quelle case pour elle contrôle le centre en restant sûre ?', 'Suis-je proche de roquer ?'],
  'castle.advice': (p) => `Ton roi est encore en ${p.king} et ${p.open ? 'le centre s\'ouvre' : 'le centre peut s\'ouvrir vite'}. Le mettre à l'abri est la priorité.`,
  'castle.q': ['Mon roi est-il en sécurité là où il est ?', 'De quel côté mon roi sera-t-il le plus à l\'abri ?', 'Les cases entre mon roi et une tour sont-elles déjà libres ?'],
  'center.advice': () => 'La lutte porte sur le centre. Les pions et les pièces sur les quatre cases centrales contrôlent l\'échiquier et donnent de la place à tes pièces.',
  'center.q': ['Lequel de mes pions peut occuper le centre ?', 'Quelles cases centrales mon adversaire contrôle-t-il ?', 'Si j\'avance ce pion, peut-il être attaqué ou échangé ?'],
  'attack.advice': (p) => `Le roi adverse en ${p.king} est la cible. ${p.attackers === 0 ? 'Tes pièces en sont encore loin : compte celles qui peuvent y arriver vite.' : p.attackers === 1 ? 'Une de tes pièces est déjà proche de lui.' : `${p.attackers} de tes pièces sont déjà proches de lui.`} Cherche les échecs et les menaces autour de lui.`,
  'attack.q': ['Combien de mes pièces peuvent rejoindre l\'attaque ?', 'Quelles cases autour du roi adverse sont faibles ?', 'Quel coup forçant laisse le moins de temps à mon adversaire ?'],
  'trade.advice': (p, H) => `Tu as environ ${H.points(p.diff)} d'avance. Chaque échange égal de pièces te rapproche d'une finale gagnante et laisse moins de chances à ton adversaire.`,
  'trade.q': ['Quelles pièces actives de mon adversaire puis-je échanger ?', 'Après un échange, mon roi reste-t-il en sécurité ?', 'Puis-je échanger sans rendre mon matériel en plus ?'],
  'pawns.advice': () => 'Un coup de pion est la clé ici. Un pion ne recule jamais : réfléchis à ce que le coup ouvre et à ce qu\'il affaiblit.',
  'pawns.q': ['Quel coup de pion ouvre des lignes pour mes pièces ?', 'Crée-t-il une case faible ou un pion passé ?', 'Le pion est-il protégé sur sa nouvelle case ?'],
  'end.king.advice': (p) => `C'est une finale : ton roi en ${p.king} devient une pièce de combat. Compte combien de coups il faut à chaque roi pour atteindre les pions.`,
  'end.passer.advice': (p) => `C'est une finale et tu as un pion passé en ${p.sq}. Les pions passés gagnent les finales quand on les pousse et qu'on les soutient.`,
  'end.block.advice': (p) => `C'est une finale et ton adversaire a un pion passé dangereux en ${p.sq}. L'arrêter est la première tâche.`,
  'end.generic.advice': () => 'C\'est une finale : active ton roi, crée ou pousse des pions passés, et garde ta tour active.',
  'end.q': ['Quel roi atteint les cases importantes en premier ?', 'Un pion peut-il aller à dame, et en combien de coups ?', 'Laquelle de mes pièces est passive, et comment l\'activer ?'],
  'improve.advice': (p, H) => `Il n'y a pas de tactique ici. Trouve ta pièce la moins active : ${H.ton(p.piece)} en ${p.sq} n'a que ${p.mob} coup${p.mob > 1 ? 's' : ''} sûr${p.mob > 1 ? 's' : ''}. Un bon plan est de lui trouver une meilleure case.`,
  'improve.generic': () => 'Il n\'y a pas de tactique ici. Améliore ta position : trouve la pièce qui en fait le moins et donne-lui un meilleur rôle.',
  'improve.q': ['Laquelle de mes pièces en fait le moins ?', 'Quelle case la rendrait plus active tout en restant sûre ?', 'Que prépare mon adversaire, et mon coup l\'en empêche-t-il ?'],
  'only.q': 'Attention : presque tous les coups perdent du terrain ici. Quel coup garde tout protégé ?',
  'generic.advice': () => 'Commence par les coups forçants : regarde chaque échec, chaque prise et chaque menace, pour toi et pour ton adversaire.',
  'noMoves.advice': () => 'Il n\'y a aucun coup légal dans cette position : la partie est terminée.',
  'eval.illegal': (p) => `« ${p.move} » n'est pas un coup légal dans cette position.`,
  'ans.unknown': () => 'Je ne peux pas répondre à cette question sans le coach IA. Je peux répondre à : que dois-je faire, quelle est la menace, pourquoi mon dernier coup était mauvais, est-ce que <coup> est bon, qui gagne, quelle est cette ouverture, et comment progresser.',
  'ans.threat.none': () => 'Ton adversaire n\'a pas de menace directe pour l\'instant : rien ne peut t\'être pris et il n\'y a pas de menace de mat.',
  'ans.threat.mate': (p) => `Ton adversaire menace de faire mat${p.n > 1 ? ` en ${p.n} coups` : ''}. Défends ton roi d'abord.`,
  'ans.threat.material': (p, H) => `Si c'était à lui de jouer, ton adversaire pourrait gagner environ ${H.points(p.gain)}${p.piece ? ` : ${H.ton(p.piece)} en ${p.sq} est attaqué${H.e(p.piece)} ${H.times(p.a)} et ${p.d === 0 ? `n'est pas défendu${H.e(p.piece)}` : `défendu${H.e(p.piece)} ${H.times(p.d)}`}` : ''}.`,
  'ans.threat.check': () => 'Tu es en échec : tu dois d\'abord y répondre.',
  'ans.last.none': () => 'Je n\'ai encore analysé aucun de tes coups.',
  'ans.last.good': (p, H) => `Ton dernier coup, ${H.mv(p.move)}, était correct (${p.label}). ${p.comment}`,
  'ans.last.bad': (p, H) => `Ton dernier coup, ${H.mv(p.move)}, a été jugé « ${p.label} ». ${p.comment}`,
  'ans.winning': (p, H) => (p.mate != null
    ? `Les ${p.mate > 0 ? 'Blancs' : 'Noirs'} ont un mat forcé (en ${Math.abs(p.mate)} coups).`
    : `${Math.abs(p.cp) < 50 ? 'La position est à peu près égale' : `Les ${p.cp > 0 ? 'Blancs' : 'Noirs'} sont mieux`} (moteur : ${p.cp > 0 ? '+' : ''}${(p.cp / 100).toFixed(1).replace('.', ',')}). Les chances de gain des ${p.you} sont d'environ ${H.pct(p.win)}.`),
  'ans.you': (p) => (p.side === 'w' ? 'Blancs' : 'Noirs'),
  'ans.opening': (p) => {
    const n = p.name.charAt(0).toLowerCase() + p.name.slice(1);
    const art = /^[aeiouyéèêàâîôûh]/i.test(n) ? 'l\'' : (p.gender === 'f' ? 'la ' : 'le ');
    return `C'est ${art}${n}. ${p.idea}`;
  },
  'ans.opening.none': () => 'Je ne reconnais pas cette ouverture dans mon répertoire.',
  'ans.improve': (p) => `${p.weak ? `Jusqu'ici, ta principale faiblesse dans cette partie est : ${p.weak.charAt(0).toLowerCase()}${p.weak.slice(1)}. ${p.step}` : 'Trois habitudes font la plus grande différence : avant chaque coup, vérifie les menaces de ton adversaire, regarde tous les échecs et toutes les prises, et résous quelques problèmes de tactique chaque jour.'}`,
  'ans.best': (p, H) => `Le meilleur coup du moteur est ${H.san(p.san)}. ${p.text}`,
  'ans.eval': (p, H) => `${H.san(p.san)} : ${p.label}. ${p.text}`,
  'ans.eval.illegal': (p) => `« ${p.move} » n'est pas un coup légal ici.`,
};

const DICT = { en: EN, fr: FR };

/** Render a V2 text key (function, string, or array with index v). */
export function t2(key, p = {}, lang = 'en', v = 0) {
  const l = lang === 'fr' ? 'fr' : 'en';
  let e = DICT[l][key] ?? EN[key];
  if (e == null) return '';
  if (Array.isArray(e)) e = e[v % e.length];
  const s = typeof e === 'function' ? e(p, helpers(l)) : String(e);
  return finish(s, l);
}
export function t2list(key, lang) {
  const l = lang === 'fr' ? 'fr' : 'en';
  const e = DICT[l][key] ?? EN[key];
  return (Array.isArray(e) ? e : [e]).map((x) => finish(String(x), l));
}
export function focusTitle(focus, lang) {
  return finish((FOCUS_TITLE[lang === 'fr' ? 'fr' : 'en'])[focus] || focus, lang === 'fr' ? 'fr' : 'en');
}
export function v2Keys(lang) { return Object.keys(DICT[lang === 'fr' ? 'fr' : 'en']); }
export function motifTargets(targets, lang) {
  const H = helpers(lang === 'fr' ? 'fr' : 'en');
  // names only (no squares): the squares are not the solution, but types are enough to guide
  const names = targets.map((x) => (lang === 'fr' ? H.le(x.type) : H.name(x.type)));
  return H.list(names);
}

/* ------------------------------------------------------------------ chat prompt */

export function chatPromptText(d, lang) {
  const fr = lang === 'fr';
  const H = helpers(fr ? 'fr' : 'en');
  const L = [];
  const facts = JSON.stringify(d.facts || {}, null, 0);
  const moves = d.historySan && d.historySan.length ? formatLine(d.startFen, d.historySan, fr ? 'fr' : 'en') : '';
  if (fr) {
    L.push('Tu es un coach d\'échecs bienveillant. Tu parles à un joueur débutant ou intermédiaire qui veut vraiment progresser. Tu le tutoies.');
    L.push(`Contexte${NBSP}: ${d.mode === 'puzzle' ? 'un problème d\'entraînement (le joueur doit trouver la suite lui-même)' : 'une partie contre un ordinateur'}. Le joueur a les ${d.playerColor === 'b' ? 'Noirs' : 'Blancs'}.`);
    if (moves) L.push(`Coups joués${NBSP}: ${moves}`);
    L.push(`Données du moteur sur la position actuelle (JSON)${NBSP}: ${facts}`);
    L.push('Règles :');
    L.push('- Réponds en français, brièvement (2 à 5 phrases), avec des mots simples. Explique les termes techniques.');
    L.push('- Pour tout coup ou toute variante concrète, utilise uniquement les données du moteur ci-dessus et les outils disponibles. N\'invente jamais de variante ni d\'évaluation.');
    L.push('- Enseigne la stratégie : quoi regarder, quelle question se poser. Ne donne pas le meilleur coup, sauf si le joueur le demande explicitement.');
    L.push(`- Écris les coups en notation française (R, D, T, F, C) et indique clairement quand tu n'es pas sûr.`);
    L.push(d.mode === 'puzzle' ? '- C\'est un problème : guide le joueur vers l\'idée sans révéler la solution.' : '- Si le joueur demande pourquoi un coup était mauvais, appuie-toi sur la variante du moteur.');
  } else {
    L.push('You are a friendly chess coach. You are talking to a beginner or intermediate player who really wants to improve.');
    L.push(`Context: ${d.mode === 'puzzle' ? 'a training puzzle (the player must find the line themselves)' : 'a game against a computer'}. The player has ${d.playerColor === 'b' ? 'Black' : 'White'}.`);
    if (moves) L.push(`Moves so far: ${moves}`);
    L.push(`Engine data about the current position (JSON): ${facts}`);
    L.push('Rules:');
    L.push('- Answer in English, briefly (2 to 5 sentences), in plain words. Explain any chess term.');
    L.push('- For any concrete move or line, use only the engine data above and the available tools. Never invent variations or evaluations.');
    L.push('- Teach strategy: what to look at, which question to ask yourself. Do not give away the best move unless the player explicitly asks for it.');
    L.push('- Say clearly when you are not sure.');
    L.push(d.mode === 'puzzle' ? '- This is a puzzle: guide the player toward the idea without revealing the solution.' : '- If the player asks why a move was bad, base the answer on the engine line.');
  }
  void H;
  return fr ? finish(L.join('\n'), 'fr') : L.join('\n');
}
