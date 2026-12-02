// Shared language helpers (English and French).

export const LANGS = ['en', 'fr'];

export function normalizeLang(value, fallback = 'en') {
  return LANGS.includes(value) ? value : fallback;
}

/** Language to use before the player has chosen one. */
export function detectLang(nav = globalThis.navigator) {
  const first = nav?.languages?.[0] ?? nav?.language ?? '';
  return String(first).toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

// French piece letters: Roi, Dame, Tour, Fou, Cavalier.
const FRENCH_PIECES = { K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' };

/**
 * Display form of one SAN move (or a space separated line of moves).
 * Stored data always keeps English SAN. Files a-h are lowercase, so only piece
 * letters are replaced; castling (O-O) is unchanged.
 */
export function localizeSan(san, lang) {
  if (san == null) return '';
  if (lang !== 'fr') return String(san);
  return String(san).replace(/[KQRBN]/g, (piece) => FRENCH_PIECES[piece]);
}
