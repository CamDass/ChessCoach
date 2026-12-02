// Compact opening book: common openings as UCI move sequences from the standard start position.
// Used by the coach for 'book' classification and for opening tips. Every line is checked for
// legality in tests/coach.test.js.

const RAW = [
  // Short family entries: they name the opening while the game is still in a shared trunk.
  { name: 'King\'s Pawn Opening', line: 'e2e4',
    idea: 'The pawn takes the center and opens lines for the queen and the light-squared bishop.' },
  { name: 'Open Game', line: 'e2e4 e7e5',
    idea: 'Both sides put a pawn in the center; quick development decides the fight.' },
  { name: 'King\'s Knight Opening', line: 'e2e4 e7e5 g1f3',
    idea: 'The knight develops with an attack on the e5 pawn.' },
  { name: 'King\'s Knight Opening', line: 'e2e4 e7e5 g1f3 b8c6',
    idea: 'Black defends e5 with a developing move: the most natural reply.' },
  { name: 'Italian Game', line: 'e2e4 e7e5 g1f3 b8c6 f1c4',
    idea: 'The bishop points at f7, the weakest square near Black\'s king.' },
  { name: 'Ruy Lopez', line: 'e2e4 e7e5 g1f3 b8c6 f1b5',
    idea: 'The bishop pressures the knight that defends e5.' },
  { name: 'Sicilian Defense', line: 'e2e4 c7c5',
    idea: 'Black fights for d4 from the side and gets an unbalanced game.' },
  { name: 'Sicilian Defense', line: 'e2e4 c7c5 g1f3',
    idea: 'White prepares d4 to open the center.' },
  { name: 'Open Sicilian', line: 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3',
    idea: 'White has more central space; Black has the half-open c-file.' },
  { name: 'French Defense', line: 'e2e4 e7e6 d2d4 d7d5',
    idea: 'Black challenges e4 with ...d5 after preparing it with ...e6.' },
  { name: 'Caro-Kann Defense', line: 'e2e4 c7c6 d2d4 d7d5',
    idea: 'Black challenges e4 with ...d5 after preparing it with ...c6.' },
  { name: 'Queen\'s Pawn Opening', line: 'd2d4',
    idea: 'The pawn takes the center and is already protected by the queen.' },
  { name: 'Queen\'s Pawn Game', line: 'd2d4 d7d5',
    idea: 'Both sides claim the center with the d-pawn.' },
  { name: 'Queen\'s Gambit', line: 'd2d4 d7d5 c2c4',
    idea: 'White offers the c-pawn to pull Black\'s d-pawn away from the center.' },
  { name: 'Indian Defense', line: 'd2d4 g8f6',
    idea: 'Black controls e4 with a piece instead of a pawn.' },
  { name: 'Indian Defense', line: 'd2d4 g8f6 c2c4',
    idea: 'White takes more space; Black chooses a setup (...g6, ...e6 or ...c5).' },
  { name: 'Indian Defense', line: 'd2d4 g8f6 c2c4 g7g6 b1c3',
    idea: 'Black will fianchetto the bishop to g7.' },
  { name: 'Indian Defense', line: 'd2d4 g8f6 c2c4 e7e6',
    idea: 'Black prepares ...d5 or ...Bb4.' },
  // 1.e4 e5
  { name: 'Italian Game', line: 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8',
    idea: 'Quick development, the bishop aims at f7, then a slow build-up with c3 and d3.' },
  { name: 'Italian Game: Evans Gambit', line: 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4',
    idea: 'White gives a pawn to gain time and build a big pawn center.' },
  { name: 'Two Knights Defense', line: 'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8e7 e1g1 e8g8',
    idea: 'Black develops fast and counterattacks the e4 pawn.' },
  { name: 'Two Knights Defense: Knight Attack', line: 'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5 c4b5 c7c6',
    idea: 'White attacks f7 early; Black gives a pawn for fast development.' },
  { name: 'Ruy Lopez', line: 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8',
    idea: 'The bishop pressures the knight that defends e5; White builds slowly for d4.' },
  { name: 'Ruy Lopez: Berlin Defense', line: 'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6 b5c6 d7c6 d4e5 d6f5',
    idea: 'Black accepts an early queen trade and a solid but passive position.' },
  { name: 'Ruy Lopez: Exchange Variation', line: 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1 f7f6',
    idea: 'White gives the bishop to damage Black\'s pawns and aims for a better endgame.' },
  { name: 'Scotch Game', line: 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5',
    idea: 'White opens the center at once with d4 and gets free piece play.' },
  { name: 'Four Knights Game', line: 'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8',
    idea: 'Both sides develop the knights first: simple, healthy development.' },
  { name: 'Petrov Defense', line: 'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5',
    idea: 'Black copies White and counterattacks e4; very solid and symmetrical.' },
  { name: 'Philidor Defense', line: 'e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7 f1c4 f8e7',
    idea: 'Black holds e5 with a pawn chain; solid but a bit cramped.' },
  { name: 'Vienna Game', line: 'e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4',
    idea: 'White develops the knight first and keeps the f-pawn push in reserve.' },
  { name: 'King\'s Gambit', line: 'e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4',
    idea: 'White gives a pawn to open the f-file and attack quickly.' },
  { name: 'Bishop\'s Opening', line: 'e2e4 e7e5 f1c4 g8f6 d2d3 c7c6 g1f3 d7d5',
    idea: 'The bishop targets f7 at once; White keeps options for the knights.' },
  { name: 'Center Game', line: 'e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3 g8f6',
    idea: 'White takes back with the queen early, but the queen gets chased.' },
  // Sicilian
  { name: 'Sicilian Defense: Najdorf', line: 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6',
    idea: 'Black fights for the center from the side and keeps the position flexible with ...a6.' },
  { name: 'Sicilian Defense: Dragon', line: 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7',
    idea: 'The bishop on g7 bites along the long diagonal toward White\'s queenside.' },
  { name: 'Sicilian Defense: Sveshnikov', line: 'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6',
    idea: 'Black grabs space with ...e5 and accepts a weak d6 pawn for active pieces.' },
  { name: 'Sicilian Defense: Taimanov', line: 'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7',
    idea: 'Flexible setup: small pawn moves first, pieces placed later.' },
  { name: 'Sicilian Defense: Kan', line: 'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6 f1d3',
    idea: 'Black keeps the pawns flexible and uses ...a6 to control b5.' },
  { name: 'Sicilian Defense: Alapin', line: 'e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3',
    idea: 'White prepares d4 with c3 to build a full pawn center.' },
  { name: 'Sicilian Defense: Closed', line: 'e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 d2d3 d7d6',
    idea: 'White avoids opening the center and plays for a kingside attack later.' },
  { name: 'Sicilian Defense: Smith-Morra Gambit', line: 'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 b8c6 g1f3 d7d6',
    idea: 'White gives a pawn for fast development and open lines.' },
  // Other 1.e4 defenses
  { name: 'French Defense: Advance', line: 'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6',
    idea: 'White grabs space; Black attacks the base of White\'s pawn chain with ...c5.' },
  { name: 'French Defense: Winawer', line: 'e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3',
    idea: 'Black pins the knight and gives the bishop to damage White\'s pawns.' },
  { name: 'French Defense: Exchange', line: 'e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3 g8f6',
    idea: 'Symmetrical pawns: simple development and a calm game.' },
  { name: 'French Defense: Tarrasch', line: 'e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7',
    idea: 'White keeps the c-pawn free and avoids the pin on c3.' },
  { name: 'Caro-Kann Defense: Classical', line: 'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6',
    idea: 'Black develops the light-squared bishop before playing ...e6: very solid.' },
  { name: 'Caro-Kann Defense: Advance', line: 'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6',
    idea: 'White grabs space; Black gets the bishop out first, then plays ...e6 and ...c5.' },
  { name: 'Scandinavian Defense', line: 'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8f5',
    idea: 'Black takes on d5 with the queen at once; White gains time by chasing it.' },
  { name: 'Pirc Defense', line: 'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7',
    idea: 'Black lets White build a center, then attacks it with pieces and pawn breaks.' },
  { name: 'Modern Defense', line: 'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 g1f3',
    idea: 'Black fianchettoes first and attacks the center later.' },
  { name: 'Alekhine Defense', line: 'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3',
    idea: 'Black invites White\'s pawns forward, hoping to attack them later.' },
  // 1.d4
  { name: 'Queen\'s Gambit Declined', line: 'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3',
    idea: 'Black holds the d5 pawn firmly with ...e6 and develops calmly.' },
  { name: 'Queen\'s Gambit Accepted', line: 'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5',
    idea: 'Black takes the c4 pawn for a while to free the game; White gets a nice center.' },
  { name: 'Slav Defense', line: 'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5',
    idea: 'Black supports d5 with the c-pawn and keeps the light bishop free.' },
  { name: 'Semi-Slav Defense', line: 'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7',
    idea: 'A very solid pawn triangle (c6, d5, e6) with pieces behind it.' },
  { name: 'London System', line: 'd2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 c7c5 c2c3 b8c6 b1d2',
    idea: 'White develops the dark bishop to f4 early and builds a solid pawn triangle.' },
  { name: 'London System vs ...Nf6', line: 'd2d4 g8f6 c1f4 d7d5 e2e3 c7c5 c2c3 b8c6 b1d2',
    idea: 'Same simple London setup: bishop f4, pawns e3/d4/c3, knights d2 and f3.' },
  { name: 'Trompowsky Attack', line: 'd2d4 g8f6 c1g5 e7e6 e2e4 h7h6 g5f6 d8f6',
    idea: 'White pins the knight at once and may trade the bishop for it.' },
  { name: 'Queen\'s Pawn Game', line: 'd2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5',
    idea: 'A calm, solid setup: develop and castle before starting any fight.' },
  { name: 'King\'s Indian Defense', line: 'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5',
    idea: 'Black allows a big center, then hits it with ...e5 and attacks on the kingside.' },
  { name: 'Grünfeld Defense', line: 'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7',
    idea: 'Black lets White build a center and then attacks it with pieces.' },
  { name: 'Nimzo-Indian Defense', line: 'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8',
    idea: 'The bishop pins the knight on c3 to control e4.' },
  { name: 'Queen\'s Indian Defense', line: 'd2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8b7',
    idea: 'Black controls e4 with a bishop on the long diagonal.' },
  { name: 'Catalan Opening', line: 'd2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3 e8g8 e1g1',
    idea: 'The bishop on g2 presses on the long diagonal toward Black\'s queenside.' },
  { name: 'Benoni Defense', line: 'd2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6',
    idea: 'Unbalanced pawns: White has central space, Black has queenside play.' },
  { name: 'Dutch Defense', line: 'd2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 f8e7',
    idea: 'Black controls e4 with the f-pawn and aims for kingside play.' },
  // Flank openings
  { name: 'English Opening', line: 'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3',
    idea: 'White controls d5 from the side, like a reversed Sicilian.' },
  { name: 'English Opening: Symmetrical', line: 'c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7',
    idea: 'Both sides fianchetto and fight for d4/d5 with pieces.' },
  { name: 'Réti Opening', line: 'g1f3 d7d5 c2c4 e7e6 g2g3 g8f6 f1g2',
    idea: 'White hits the center from the side instead of occupying it.' },
  { name: 'King\'s Indian Attack', line: 'g1f3 d7d5 g2g3 g8f6 f1g2 c7c5 e1g1 b8c6 d2d3',
    idea: 'A fixed setup: knight f3, bishop g2, castle, then d3 and e4.' },
  { name: 'Bird Opening', line: 'f2f4 d7d5 g1f3 g8f6 e2e3 g7g6',
    idea: 'White controls e5 with the f-pawn.' },
];

// French names (with grammatical gender, for "dans la/le/l'...") and ideas, keyed by the UCI line.
function frOf(o) {
  const x = FR_OPENINGS[o.line];
  if (!x) throw new Error(`Missing French text for opening ${o.name}`);
  return { name: x[0], gender: x[1], idea: x[2] };
}

const FR_OPENINGS = {
  'e2e4': ['Ouverture du pion roi', 'f', 'Le pion prend le centre et ouvre des lignes pour la dame et le fou de cases blanches.'],
  'e2e4 e7e5': ['Partie ouverte', 'f', 'Chaque camp place un pion au centre ; le développement rapide décide de la lutte.'],
  'e2e4 e7e5 g1f3': ['Ouverture du cavalier roi', 'f', 'Le cavalier se développe en attaquant le pion e5.'],
  'e2e4 e7e5 g1f3 b8c6': ['Ouverture du cavalier roi', 'f', 'Les Noirs défendent e5 en développant une pièce : la réponse la plus naturelle.'],
  'e2e4 e7e5 g1f3 b8c6 f1c4': ['Partie italienne', 'f', 'Le fou vise f7, la case la plus faible près du roi noir.'],
  'e2e4 e7e5 g1f3 b8c6 f1b5': ['Partie espagnole', 'f', 'Le fou met la pression sur le cavalier qui défend e5.'],
  'e2e4 c7c5': ['Défense sicilienne', 'f', 'Les Noirs contestent d4 par le côté et obtiennent une partie déséquilibrée.'],
  'e2e4 c7c5 g1f3': ['Défense sicilienne', 'f', 'Les Blancs préparent d4 pour ouvrir le centre.'],
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3': ['Sicilienne ouverte', 'f', 'Les Blancs ont plus d\'espace au centre ; les Noirs ont la colonne c semi-ouverte.'],
  'e2e4 e7e6 d2d4 d7d5': ['Défense française', 'f', 'Les Noirs contestent e4 avec ...d5 après l\'avoir préparé par ...e6.'],
  'e2e4 c7c6 d2d4 d7d5': ['Défense Caro-Kann', 'f', 'Les Noirs contestent e4 avec ...d5 après l\'avoir préparé par ...c6.'],
  'd2d4': ['Ouverture du pion dame', 'f', 'Le pion prend le centre et il est déjà protégé par la dame.'],
  'd2d4 d7d5': ['Partie du pion dame', 'f', 'Les deux camps occupent le centre avec le pion d.'],
  'd2d4 d7d5 c2c4': ['Gambit dame', 'm', 'Les Blancs offrent le pion c pour détourner le pion d noir du centre.'],
  'd2d4 g8f6': ['Défense indienne', 'f', 'Les Noirs contrôlent e4 avec une pièce plutôt qu\'avec un pion.'],
  'd2d4 g8f6 c2c4': ['Défense indienne', 'f', 'Les Blancs prennent plus d\'espace ; les Noirs choisissent leur schéma (...g6, ...e6 ou ...c5).'],
  'd2d4 g8f6 c2c4 g7g6 b1c3': ['Défense indienne', 'f', 'Les Noirs vont placer leur fou en fianchetto sur g7.'],
  'd2d4 g8f6 c2c4 e7e6': ['Défense indienne', 'f', 'Les Noirs préparent ...d5 ou ...Fb4.'],
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8': ['Partie italienne', 'f', 'Développement rapide, le fou vise f7, puis une construction lente avec c3 et d3.'],
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4': ['Gambit Evans', 'm', 'Les Blancs donnent un pion pour gagner du temps et bâtir un grand centre de pions.'],
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8e7 e1g1 e8g8': ['Défense des deux cavaliers', 'f', 'Les Noirs se développent vite et contre-attaquent le pion e4.'],
  'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5 c4b5 c7c6': ['Défense des deux cavaliers, attaque Cg5', 'f', 'Les Blancs attaquent f7 tôt ; les Noirs donnent un pion pour un développement rapide.'],
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8': ['Partie espagnole', 'f', 'Le fou presse le cavalier qui défend e5 ; les Blancs construisent lentement pour jouer d4.'],
  'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6 b5c6 d7c6 d4e5 d6f5': ['Partie espagnole, défense berlinoise', 'f', 'Les Noirs acceptent un échange rapide des dames et une position solide mais passive.'],
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1 f7f6': ['Partie espagnole, variante d\'échange', 'f', 'Les Blancs donnent le fou pour abîmer les pions noirs et visent une meilleure finale.'],
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5': ['Partie écossaise', 'f', 'Les Blancs ouvrent le centre tout de suite avec d4 et obtiennent un jeu de pièces libre.'],
  'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8': ['Partie des quatre cavaliers', 'f', 'Les deux camps sortent d\'abord les cavaliers : un développement simple et sain.'],
  'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5': ['Défense Petrov', 'f', 'Les Noirs copient les Blancs et contre-attaquent e4 ; très solide et symétrique.'],
  'e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7 f1c4 f8e7': ['Défense Philidor', 'f', 'Les Noirs tiennent e5 avec une chaîne de pions ; solide mais un peu à l\'étroit.'],
  'e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4': ['Partie viennoise', 'f', 'Les Blancs sortent d\'abord le cavalier et gardent la poussée du pion f en réserve.'],
  'e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4': ['Gambit du roi', 'm', 'Les Blancs donnent un pion pour ouvrir la colonne f et attaquer vite.'],
  'e2e4 e7e5 f1c4 g8f6 d2d3 c7c6 g1f3 d7d5': ['Ouverture du fou', 'f', 'Le fou vise f7 tout de suite ; les Blancs gardent des options pour les cavaliers.'],
  'e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3 g8f6': ['Partie du centre', 'f', 'Les Blancs reprennent tôt avec la dame, mais elle se fait chasser.'],
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6': ['Défense sicilienne, variante Najdorf', 'f', 'Les Noirs luttent pour le centre par le côté et gardent une position souple grâce à ...a6.'],
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7': ['Défense sicilienne, variante du dragon', 'f', 'Le fou en g7 mord sur la grande diagonale en direction de l\'aile dame blanche.'],
  'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6': ['Défense sicilienne, variante Svechnikov', 'f', 'Les Noirs prennent de l\'espace avec ...e5 et acceptent un pion d6 faible contre des pièces actives.'],
  'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7': ['Défense sicilienne, variante Taïmanov', 'f', 'Un schéma souple : d\'abord de petits coups de pions, les pièces se placent ensuite.'],
  'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6 f1d3': ['Défense sicilienne, variante Paulsen', 'f', 'Les Noirs gardent des pions souples et contrôlent b5 avec ...a6.'],
  'e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3': ['Défense sicilienne, variante Alapine', 'f', 'Les Blancs préparent d4 avec c3 pour construire un centre de pions complet.'],
  'e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 d2d3 d7d6': ['Défense sicilienne fermée', 'f', 'Les Blancs évitent d\'ouvrir le centre et préparent une attaque à l\'aile roi.'],
  'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 b8c6 g1f3 d7d6': ['Défense sicilienne, gambit Morra', 'f', 'Les Blancs donnent un pion pour un développement rapide et des lignes ouvertes.'],
  'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6': ['Défense française, variante d\'avance', 'f', 'Les Blancs prennent de l\'espace ; les Noirs attaquent la base de la chaîne de pions blanche avec ...c5.'],
  'e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3': ['Défense française, variante Winawer', 'f', 'Les Noirs clouent le cavalier et donnent le fou pour abîmer les pions blancs.'],
  'e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3 g8f6': ['Défense française, variante d\'échange', 'f', 'Des pions symétriques : un développement simple et une partie calme.'],
  'e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7': ['Défense française, variante Tarrasch', 'f', 'Les Blancs laissent le pion c libre et évitent le clouage en c3.'],
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6': ['Défense Caro-Kann, variante classique', 'f', 'Les Noirs sortent le fou de cases blanches avant de jouer ...e6 : très solide.'],
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6': ['Défense Caro-Kann, variante d\'avance', 'f', 'Les Blancs prennent de l\'espace ; les Noirs sortent d\'abord le fou, puis jouent ...e6 et ...c5.'],
  'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8f5': ['Défense scandinave', 'f', 'Les Noirs reprennent en d5 avec la dame tout de suite ; les Blancs gagnent du temps en la chassant.'],
  'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7': ['Défense Pirc', 'f', 'Les Noirs laissent les Blancs bâtir un centre, puis l\'attaquent avec les pièces et des ruptures de pions.'],
  'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 g1f3': ['Défense moderne', 'f', 'Les Noirs font d\'abord leur fianchetto et attaquent le centre plus tard.'],
  'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3': ['Défense Alekhine', 'f', 'Les Noirs invitent les pions blancs à avancer, pour les attaquer ensuite.'],
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3': ['Gambit dame refusé', 'm', 'Les Noirs tiennent fermement le pion d5 avec ...e6 et se développent calmement.'],
  'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5': ['Gambit dame accepté', 'm', 'Les Noirs prennent le pion c4 un moment pour libérer leur jeu ; les Blancs obtiennent un beau centre.'],
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5': ['Défense slave', 'f', 'Les Noirs soutiennent d5 avec le pion c et gardent leur fou de cases blanches libre.'],
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7': ['Défense semi-slave', 'f', 'Un triangle de pions très solide (c6, d5, e6) avec les pièces derrière.'],
  'd2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 c7c5 c2c3 b8c6 b1d2': ['Système de Londres', 'm', 'Les Blancs sortent tôt le fou de cases noires en f4 et bâtissent un triangle de pions solide.'],
  'd2d4 g8f6 c1f4 d7d5 e2e3 c7c5 c2c3 b8c6 b1d2': ['Système de Londres contre ...Cf6', 'm', 'Le même schéma simple : fou en f4, pions e3, d4 et c3, cavaliers en d2 et f3.'],
  'd2d4 g8f6 c1g5 e7e6 e2e4 h7h6 g5f6 d8f6': ['Attaque Trompowsky', 'f', 'Les Blancs clouent le cavalier tout de suite et peuvent échanger le fou contre lui.'],
  'd2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5': ['Partie du pion dame', 'f', 'Un schéma calme et solide : se développer et roquer avant de lancer la lutte.'],
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5': ['Défense est-indienne', 'f', 'Les Noirs laissent un grand centre aux Blancs, le frappent avec ...e5 puis attaquent à l\'aile roi.'],
  'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7': ['Défense Grünfeld', 'f', 'Les Noirs laissent les Blancs bâtir un centre, puis l\'attaquent avec leurs pièces.'],
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8': ['Défense nimzo-indienne', 'f', 'Le fou cloue le cavalier en c3 pour contrôler e4.'],
  'd2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8b7': ['Défense ouest-indienne', 'f', 'Les Noirs contrôlent e4 avec un fou sur la grande diagonale.'],
  'd2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3 e8g8 e1g1': ['Ouverture catalane', 'f', 'Le fou en g2 presse sur la grande diagonale en direction de l\'aile dame noire.'],
  'd2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6': ['Défense Benoni', 'f', 'Des pions déséquilibrés : les Blancs ont de l\'espace au centre, les Noirs du jeu à l\'aile dame.'],
  'd2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 f8e7': ['Défense hollandaise', 'f', 'Les Noirs contrôlent e4 avec le pion f et visent un jeu à l\'aile roi.'],
  'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3': ['Ouverture anglaise', 'f', 'Les Blancs contrôlent d5 par le côté, comme une sicilienne inversée.'],
  'c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7': ['Ouverture anglaise symétrique', 'f', 'Les deux camps font leur fianchetto et se disputent d4 et d5 avec les pièces.'],
  'g1f3 d7d5 c2c4 e7e6 g2g3 g8f6 f1g2': ['Ouverture Réti', 'f', 'Les Blancs frappent le centre par le côté au lieu de l\'occuper.'],
  'g1f3 d7d5 g2g3 g8f6 f1g2 c7c5 e1g1 b8c6 d2d3': ['Attaque est-indienne', 'f', 'Un schéma fixe : cavalier en f3, fou en g2, roque, puis d3 et e4.'],
  'f2f4 d7d5 g1f3 g8f6 e2e3 g7g6': ['Ouverture Bird', 'f', 'Les Blancs contrôlent e5 avec le pion f.'],
};

const NBSP = ' ';
for (const k of Object.keys(FR_OPENINGS)) FR_OPENINGS[k][2] = FR_OPENINGS[k][2].replace(/ ([;:!?])/g, `${NBSP}$1`);

function isPrefix(prefix, arr) {
  if (prefix.length > arr.length) return false;
  for (let i = 0; i < prefix.length; i++) if (prefix[i] !== arr[i]) return false;
  return true;
}

/** True if the whole move history (UCI) is still inside at least one book line. */
export function isBookHistory(historyUci) {
  if (!Array.isArray(historyUci) || historyUci.length === 0) return false;
  return OPENINGS.some((o) => isPrefix(historyUci, o.moves));
}

/**
 * Best-matching opening for a move history: the entry sharing the longest common prefix with it.
 * On a tie, an entry that ends exactly there (a family name) wins, otherwise the first in list order.
 * Returns { name, idea, moves, matched, inBook } (in French, plus gender 'm'|'f', when lang is 'fr') or null.
 */
export function findOpening(historyUci, lang = 'en') {
  if (!Array.isArray(historyUci) || historyUci.length === 0) return null;
  let best = null;
  for (const o of OPENINGS) {
    let k = 0;
    while (k < o.moves.length && k < historyUci.length && o.moves[k] === historyUci[k]) k++;
    if (k < 1) continue;
    const exact = k === o.moves.length;
    if (!best || k > best.matched || (k === best.matched && exact && !best.exact)) {
      best = lang === 'fr'
        ? { name: o.fr.name, idea: o.fr.idea, gender: o.fr.gender, moves: o.moves, matched: k, exact }
        : { name: o.name, idea: o.idea, moves: o.moves, matched: k, exact };
    }
  }
  if (!best) return null;
  const { exact, ...rest } = best;
  return { ...rest, inBook: isBookHistory(historyUci) };
}

export const OPENINGS = RAW.map((o) => ({ ...o, moves: o.line.split(' '), fr: frOf(o) }));
