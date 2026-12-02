# Chess Coach: build contract

A browser app where the user plays Stockfish bots and gets coached. Static HTML + ES modules, no framework,
no build step, no runtime dependencies besides what is in `vendor/` and `engine/`. **No sound. UI text in English.**

## Ownership (edit ONLY your files)

| Agent | Files |
|---|---|
| engine | `js/engine.js`, `js/bots.js`, `tools/*`, `engine/**`, `tests/engine*` |
| coach | `js/coach.js`, `js/openings.js`, `tests/coach*` |
| frontend | `index.html`, `css/**`, `js/ui/**`, `tests/ui*` |
| features-backend | `js/main.js`, `js/game.js`, `js/storage.js`, `js/claude.js`, `server.js`, `start.bat`, `README.md`, `tests/game*` |

`vendor/`, `engine-src/` (99 MB original engine, never published), `package.json` and this file are fixed.
Do not download anything or install packages; everything approved is already on disk.

## Hosting constraints (the app is published as a claude.ai Artifact AND run locally)

- Only relative URLs, no leading slash. ES modules loaded relatively. No external scripts, images or fetches.
  Google Fonts stylesheets are the only allowed external resource.
- Artifact files: each text file <= 16 MB, each binary file <= 15 MB, only standard web media types
  (.js .css .html .svg .json .txt .wasm ...). Total about 120 MB over several publishes is fine.
- No SharedArrayBuffer (no cross-origin isolation): single-threaded engine only.
- Web Workers work from own files or `blob:` URLs. No service workers. `alert/confirm/prompt` are no-ops. Downloads are blocked.
- localStorage may throw: always try/catch.
- `index.html` has NO doctype/html/head/body tags (the host adds them; `server.js` adds the same skeleton locally):
  `<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>` + file + `</body></html>`
- Page works at 400 px width with no horizontal page scroll; light and dark theme
  (`prefers-color-scheme` plus `:root[data-theme="dark"|"light"]` override).

## Conventions
Moves are UCI strings (`e2e4`, `e7e8q`). Squares `a1`..`h8`. Colors `'w'|'b'`. `ply` is 1-based (White's first move = 1).
Rules library: `import { Chess } from '../vendor/chess.js'` (chess.js 1.4.0; `.move()` throws on illegal moves). Standard start position only.

## js/engine.js
```js
export class EngineService {
  constructor({ onStatus } = {})   // onStatus({variant:'lite'|'full', status:'loading'|'ready'|'error', progress:0..1, message:string})
  load(variant = 'lite')           // Promise<void>, idempotent; a failed load may be retried
  analyse(fen, { movetime = 700, depth, multipv = 1 } = {}) // Promise<Analysis>; always full strength, lite engine
  botMove(fen, botId)              // Promise<{ move: string|null, variant: 'lite'|'full', fallback: boolean }>
  cancel()                         // aborts everything pending: those promises reject with error.name === 'AbortError'
  destroy()
}
// Analysis = { fen, depth, bestMove: string|null, lines: [{ multipv, move, pv: string[], cp: number|null, mate: number|null, depth }] }
// lines sorted by multipv. cp / mate are from the SIDE TO MOVE. No legal moves: bestMove null, lines [].
```
Calls may overlap; the service queues them per engine instance. `botMove` loads what it needs itself.

## js/bots.js
```js
export const BOTS = [{ id, name, elo, tagline, description, color /* avatar hex */, initial, variant: 'lite'|'full', ...engine params }]
export function getBot(id)
```
Ordered weakest to strongest, ids: `pip, mia, leo, nora, viktor, sofia, max`. `max` = strongest Stockfish 19, `variant:'full'`
(falls back to lite at full strength if the big network cannot load).

## js/coach.js
```js
export class Coach {
  constructor({ analyse, frequency = 'auto' })   // analyse(fen, opts) -> Promise<Analysis>
  reset({ playerColor, botId })
  setFrequency(v)                 // 'auto' | 3 | 5 | 10  (player moves between check-ins)
  reviewMove({ fenBefore, uci, historyUci })     // Promise<MoveReview>; historyUci = all moves from the start, including this one. Used for the PLAYER's moves.
  nextAdvice()                    // Advice|null; called once after each reviewMove resolves
  hint(fen)                       // Promise<{ from, to, uci, san, text }>
  removeFromPly(ply)              // undo: forget reviews/advice at ply >= this
  summary({ result })             // GameSummary
  buildPrompt(advice)             // string prompt asking an LLM for a deeper, beginner-friendly explanation of that Advice
}
// MoveReview = { ply, moveNumber, color, uci, san,
//   classification: 'brilliant'|'great'|'best'|'excellent'|'good'|'book'|'forced'|'inaccuracy'|'mistake'|'miss'|'blunder',
//   label, cpLoss, winBefore, winAfter /* 0..100, mover's view */, accuracy /* 0..100 */,
//   evalWhite: { cp: number|null, mate: number|null } /* after the move, White's view */,
//   best: { uci, san }|null, bestLine: string[] /* SAN */, reply: { uci, san }|null /* opponent's best answer */,
//   comment: string, themes: string[] }
// A checkmating move: evalWhite { cp: null, mate: 0 } and winAfter 100.
// Advice = { id, ply, kind, severity: 'good'|'info'|'warning'|'critical', title, summary, points: string[], drill: string,
//   fen: string|null, arrow: { from, to }|null }
// GameSummary = { accuracy: number|null, acpl: number|null, counts: {[classification]: n}, estimatedElo: number|null,
//   phases: { opening: number|null, middlegame: number|null, endgame: number|null },
//   strengths: string[], weaknesses: string[], nextSteps: string[], suggestedBotId: string|null,
//   keyMoment: { ply, text }|null }
// result passed to summary = { winner: 'w'|'b'|null, reason, text }
```

## js/game.js (controller) and state
```js
export function createGame({ engine, coach, storage, claude })   // returns controller
controller.getState(); controller.subscribe(fn) /* fn(state) on every change; returns unsubscribe; the state object is a fresh snapshot (top-level) */
controller.newGame({ botId, color /* 'w'|'b'|'random' */ })
controller.move({ from, to, promotion })  // boolean
controller.undo(); controller.requestHint(); controller.resign(); controller.flip()
controller.goTo(ply)            // 0 = start position, null = back to live
controller.openSetup()          // status 'setup' (choose a new opponent)
controller.setSettings(patch); controller.dismissAdvice(id); controller.askClaude(adviceId); controller.retryEngine(); controller.resetProfile()
```
```js
state = {
  status: 'setup'|'playing'|'over',
  botId, playerColor, orientation,
  fen, turn,                       // live position
  viewPly: null|number, displayFen,
  moves: [{ ply, san, uci, from, to, color, fenAfter, review: MoveReview|null }],
  lastMove: {from,to}|null,        // of the displayed position
  checkSquare: string|null,        // of the displayed position
  legal: { [from]: [{ to, promotion: boolean }] },   // empty unless the player may move now (live view, own turn)
  captured: { w: string[], b: string[] },  // captured pieces BY THE COLOR OF THE PIECE, letters p n b r q, displayed position
  material: number,                // white minus black, in pawns, displayed position
  evaluation: { cp, mate }|null,   // White's view, displayed position
  botThinking: boolean, reviewing: boolean,
  engine: { variant, status, progress, message },
  hint: {from,to,uci,san,text}|null, hintLoading: boolean,
  result: { winner, reason, text }|null,
  advice: Advice[],                // oldest first
  summary: GameSummary|null,       // set when the game is over (after reviews finish)
  settings: { frequency: 'auto'|3|5|10, evalBar: true, moveBadges: true, theme: 'system'|'light'|'dark', boardTheme: 'green'|'blue'|'wood'|'graphite' },
  profile: { games, wins, losses, draws, history: [{ date /* ISO */, botId, result: 'win'|'loss'|'draw', accuracy, counts, weaknesses: string[] }] },
  claude: { available: boolean, loadingId: string|null, answers: { [adviceId]: string }, error: string|null },
  notice: string|null
}
```

## js/ui/app.js
```js
export function mountApp(rootElement, controller, { bots })   // renders everything from state and calls controller methods
```

## js/main.js (features-backend) wires: EngineService, BOTS, Coach, createStorage, createClaude, createGame, mountApp into `#app`.
`index.html` contains: `<title>Chess Coach</title>`, `<meta name="claude:viewport-fit-sides" content="cover">`,
the stylesheet link(s), `<div id="app"></div>`, `<script type="module" src="js/main.js"></script>`.

## Languages (English and French)

The app is available in `'en'` and `'fr'`. This replaces "UI text in English" above. Shared helpers, already written
and fixed: `js/lang.js` (`LANGS`, `normalizeLang`, `detectLang`, `localizeSan(san, lang)`).

- **Setting:** `state.settings.lang: 'en'|'fr'`. Default `detectLang()` for new and previously saved profiles without it.
  Changed with `controller.setSettings({ lang })`, at any time, including mid-game and after a game. It is persisted.
- **Data stays canonical:** UCI and English SAN in every data field (`san`, `best.san`, `bestLine`, `reply.san`, hint `san`),
  classification ids, severities, reason ids, bot ids. Whoever displays SAN calls `localizeSan`. Sentences generated by the
  coach already contain localized SAN (call `localizeSan` once, only on move text, never on whole sentences).
- **French quality:** natural French as spoken by chess players (échec et mat, fourchette, clouage, enfilade, attaque à la
  découverte, roquer, gaffe, erreur, imprécision, coup théorique, pièce en prise), correct accents, grammar and agreement
  (le fou / la tour / la dame...), address the player with "tu". English output must not change in meaning.
- **coach:** `new Coach({ analyse, frequency, lang = 'en' })`.
  `coach.setLanguage(lang)` returns `Promise<{ reviews: MoveReview[], advice: Advice[] }>`: everything the coach currently
  holds, re-rendered in the new language, same ply and advice ids, same classifications and numbers, without new engine
  searches (use the analysis cache; keep what is needed to re-render). It must be safe with `reviewMove` calls in flight,
  with repeated quick switches and with `removeFromPly`/`reset` happening meanwhile. `hint`, `summary`, `buildPrompt`,
  openings names and ideas, `label`, `eloNote` all follow the current language. `buildPrompt` asks for the answer in that language.
  `GameSummary.weaknessKeys: string[]` (stable ids matching `weaknesses`), and `export function weaknessLabel(key, lang)`
  which returns the input unchanged when it is not a known key.
- **features-backend:** passes the saved language to the coach at startup; on change calls `coach.setLanguage`, replaces the
  reviews on `moves` and the `advice` list (dismissed advice stays dismissed), recomputes `summary` if the game is over
  (without counting the game again), clears or re-renders `hint`, `claude.answers` and `claude.error`. `result.text`,
  `notice` and Claude error messages follow the language. `profile.history[].weaknesses` stores `weaknessKeys`
  (old saved English sentences remain as they are). The startup failure message in `main.js` is localized. `README.md` mentions French.
- **frontend:** every visible and aria string in both languages, bot taglines/descriptions translated (by bot id; `js/bots.js`
  is unchanged), engine status text composed from `status`/`variant`/`progress` (the engine's `message` is English: show it only
  as technical detail), `weaknessLabel(w, lang)` on the Progress screen, localized dates and decimal separators, move letters
  via `localizeSan`, `<html lang>` updated. A visible EN / FR switch (setup screen or rail, plus Settings) that re-renders the
  whole UI at once without reload. French is longer: check nothing is clipped at 360 px.

## Version 2: two-step advice, chat with the coach, puzzle training

Goal in the user's words: "coach to the best strategy" without giving the move away, answer questions about the game,
and a puzzle tab that is not easy, starts at 1200 Elo (adjustable), has problems at least 3-4 moves long that need not
end in mate, to get "a better vision of the game". **Priority: what truly makes someone better at chess.**
Everything new exists in English and French.

### Ownership additions
engine: `js/puzzle-data.js`, `tools/build-puzzles.js`, `puzzles/**`, `tests/puzzle-data*`.
features-backend: `js/puzzles.js`, `js/chat.js`, `tests/puzzles*`, `tests/chat*` (and `server.js` must also serve `puzzles/`).
`data-src/` (the 310 MB Lichess dump, CC0, untrusted data) is read only by `tools/build-puzzles.js`; never served or published.

### Puzzle data (engine)
`puzzles/index.json`: `{ version: 1, source, total, buckets: [{ min, max, file, count }] }`, 100-point buckets 800..2799.
Bucket file: JSON array, one record per line: `[id, fen, "uci uci ...", rating, "theme theme ..."]`. Lichess convention:
`fen` is before the opponent's setup move `moves[0]`; the player plays the odd indices; the line ends on a player move.
Every record has at least 3 player moves. Mate is not required and mate puzzles are a small minority.
```js
export function createPuzzleData({ fetchJson } = {})   // default: fetch relative to import.meta.url
// .loadIndex()                                  -> Promise<index>
// .pick({ rating, theme = null, exclude /* Set of ids */, random }) -> Promise<Puzzle|null>  // near the rating, widens if needed
// .byId(id, rating)                             -> Promise<Puzzle|null>
// .themes()                                     -> Promise<string[]>  // trainable themes present in the data
// Puzzle = { id, fen, moves: string[], rating, themes: string[] }
```

### Coach additions (coach). All are stateless regarding the game, follow the current language, and reject on AbortError.
```js
coach.strategy(fen)  // Promise<{ focus, title, advice, questions: string[] }>
//   focus: 'mate'|'defend'|'save-piece'|'win-material'|'tactic'|'trade'|'development'|'king-safety'|'center'|
//          'attack'|'pawns'|'endgame'|'improve-piece'|'calculate'
//   What kind of thinking the position calls for, and how to find the move. MUST NOT reveal the best move: no SAN,
//   no destination square, nothing that names the solution. Truthful (computed from the position and engine lines).
coach.hint(fen)      // unchanged shape; the second step: names the move and says WHY it works (with the line)
coach.evaluateMove(fen, move /* UCI, English or French SAN */)
//   Promise<{ legal, uci, san, verdict /* classification */, evalWhite, bestSan, replySan, line: string[] /* SAN */,
//             reply: {uci,san}|null, text }>     // used for wrong puzzle moves and "what if I play ...?"
coach.positionFacts(fen)  // Promise<plain JSON data: side to move, material, check, threats, hanging pieces, eval, top lines>
coach.buildChatPrompt({ facts, historySan, playerColor, mode /* 'game'|'puzzle' */ })  // string: standing instructions
//   Claude is a chess coach; answers briefly in the current language; uses only engine data and the tools for concrete
//   moves; teaches strategy and does not give away the best move unless the player explicitly asks for it.
coach.answerQuestion(question, { fen, historySan, playerColor, mode, lastReview })  // Promise<{ text }>
//   answer WITHOUT an LLM (used locally or when Claude is unavailable): recognise common questions in EN and FR
//   (what should I do, what is the threat, why was my last move bad, is <move> good, who is winning, which opening,
//   how do I improve), answer truthfully from engine data, and say plainly when it cannot answer that one.
```

### Game controller additions (features-backend)
- `controller.requestAdvice()`: 1st call for a position -> `state.assist = { stage: 1, strategy, hint: null, loading }`;
  2nd call -> `stage: 2`, `hint` filled (also mirrored in `state.hint`, which draws the arrow). Resets to
  `{ stage: 0, strategy: null, hint: null, loading: false }` whenever the live position changes or language changes.
  `requestHint` stays as an alias.
- `state.chat = { messages: [{ id, role: 'user'|'coach', text, source: 'claude'|'engine', pending, error }], busy, claude: boolean }`;
  `controller.askCoach(text)`, `controller.stopCoach()`, `controller.clearChat()`. `js/chat.js` implements this for both
  controllers. With Claude: `sample(turns, { cache: false, onText, signal, tools })`, tools backed by `coach.evaluateMove` and
  `coach.positionFacts` (check `sample.limits().tools`, work without tools otherwise); only on a user send. Without Claude, or
  when it is declined or fails permanently: `coach.answerQuestion`. Each question is bound to the position at send time.
- Player moves reviewed as `mistake`, `blunder` or `miss` are saved as personal training positions (position before the move,
  move played, best move and line), deduplicated, capped.

### Puzzle controller (features-backend), `createPuzzles({ data, engine, coach, storage, claude, lang })`
```js
getState(); subscribe(fn)
open()                       // load a puzzle if none is active
next(); retry(); move({ from, to, promotion })   // boolean
requestAdvice()              // same two steps as in a game
showSolution(); solutionStep(delta)
setTargetRating(n /* 800..2800, step 50 */); setAutoRating(bool); setMode('rated'|'review'|'mistakes'); setTheme(theme|null)
askCoach(text); stopCoach(); clearChat(); resetStats(); setLanguage(lang)
state = {
  status: 'idle'|'loading'|'opponent'|'solving'|'checking'|'solved'|'failed'|'empty'|'error',
  mode, themeFilter, themes: string[],
  puzzle: { key, source: 'lichess'|'mistake', rating: number|null, themes: string[] /* EMPTY until solved or failed */,
            playerColor, info: string|null } | null,
  fen, orientation, lastMove, checkSquare, legal,      // same shapes as the game state
  progress: { done, total },                            // player moves
  missed: boolean,                                      // a wrong move or the arrow was used: counts as failed
  feedback: { kind: 'good'|'wrong'|'solved'|'info', text, refutation: { from, to, san }|null } | null,
  assist, chat,                                         // shapes as above
  solution: { index, line: [{ uci, san }] } | null,
  rating: { user, target, auto, delta: number|null },   // user and target start at 1200; auto starts true
  stats: { attempted, solved, streak, bestStreak, byTheme: [{ theme, attempted, solved }], history: [{ date, key, rating, result, delta }] },
  review: { due, total }, mistakes: { count },
  error: string|null
}
```
Rules: Elo-style rating update, scored once per rated puzzle at the first wrong move / arrow use / clean solve (the strategy
step is allowed). Any move that gives checkmate is accepted. A wrong move is shown with the refutation from
`coach.evaluateMove`, then taken back so the player can retry. Failed puzzles come back by spaced repetition
(1, 3, 7, 21 days; leaves the queue after the last success). `mistakes` mode trains the saved positions from the player's own
games (accept moves the engine judges as good as the best one). Never repeat a solved puzzle. Persist everything.
`main.js` builds it, passes `{ bots, puzzles }` to `mountApp`, and keeps its language in step with the game settings.

### Frontend additions
- Advice button (replaces Hint): "Advice" shows the strategy card (title, advice, guiding questions); the button then reads
  "Show move", which reveals the move text and the arrow.
- Chat in the coach tab and in the puzzle tab: message list, input (Enter sends), suggestion chips, thinking state, Stop,
  a small label saying whether Claude or the engine answered. textContent only. Must be very usable on a phone with the keyboard open.
- New "Puzzles" / "Problèmes" tab in the rail and bottom bar: board, whose turn, "move 2 of 4" progress, target Elo control
  (slider plus steppers, auto toggle), own puzzle rating with delta, modes Rated / Review (due count) / My mistakes, theme
  filter, feedback, retry, solution playback, next; stats with streak, history and weakest themes with a "train this" action.
  Themes of the current puzzle stay hidden until it is over. Encourage calculating the whole line before moving.
  `mountApp(root, controller, { bots, puzzles })`.

## Version 3: bring in a game, full coach review, export

User need: after a game (usually on chess.com) hand it to the app, either as a **chess.com link** or as the **game text /
file with every move** (PGN). The coach reviews the whole game, says where the player went wrong, and the mistakes are
tracked over time. Games played in the app must be exportable as text. Later the app becomes a web app on the iPhone home
screen fed by an Apple Shortcut (NOT part of this version; just keep the import code reusable for it). EN and FR.

### Ownership for this version
engine ("import"): `js/pgn.js`, `js/chesscom.js`, `server.js` (taken over for this version), `tests/pgn*`, `tests/chesscom*`,
`tests/game-server.test.js`. coach: its files. features-backend: `js/analysis.js`, `js/game.js`, `js/storage.js`,
`js/chat.js`, `js/main.js`, `README.md`, `tests/analysis*`, `tests/game*` (not game-server). frontend: its files.

### js/pgn.js (engine)
```js
export function parseGames(text)   // { games: ImportedGame[], errors: [{ index, code, detail }] }  never throws
export function toPgn(game)        // game: ImportedGame (headers may be partial) -> PGN text, standard tags, wrapped lines
// ImportedGame = { id /* stable hash of moves + players + date + link */,
//   headers: { white, black, whiteElo, blackElo, result: '1-0'|'0-1'|'1/2-1/2'|'*', date /* 'yyyy-mm-dd'|null */,
//              event, site, link, timeControl, termination, eco },       // missing -> null
//   moves: string[] /* UCI */, san: string[] /* English SAN */, clocks: (number|null)[] /* seconds left after each ply */ }
// error codes: 'empty'|'no-moves'|'illegal-move' (detail: { moveNumber, color, text })|'variant'|'custom-start'|'too-large'
```
Accepts: full PGN (comments, `%clk`, variations ignored, NAGs, several games per file), bare move text with or without
numbers, French piece letters (R D T F C), UCI move lists. Standard chess from the normal start position only.

### js/chesscom.js (engine) and the local proxy
```js
export function parseChessComLink(text)  // finds a game link inside any shared text -> { kind: 'live'|'daily'|null, id, url } | null
export function decodeMoveList(tcn)      // chess.com compact move list -> UCI[]
export async function fetchChessComGame(link /* parsed */, { fetchFn, username, proxyBase, signal, now } = {})  // -> ImportedGame
// rejects with error.code: 'unsupported-link'|'not-found'|'blocked' (chess.com cannot be reached from here)|
//   'need-username' (no proxy: the official API needs the player's username)|'variant'|'in-progress'|'failed'; AbortError on abort
```
Order: 1) same-origin proxy `api/chesscom?kind=live|daily&id=<digits>` (server.js fetches
`https://www.chess.com/callback/<kind>/game/<id>`, an unofficial address, and returns its JSON); 2) the official public API
`https://api.chess.com/pub/player/<username>/games/<yyyy>/<mm>` (CORS allowed), newest months first, bounded, matching the
game URL; 3) otherwise the right error. Inside the claude.ai artifact every outside request is blocked: that must surface
as 'blocked' quickly, never hang. The proxy accepts digits only, one fixed host, with a timeout and size limit.

### Coach additions (coach)
```js
coach.exportState()          // JSON-safe snapshot of reviews/advice
coach.importState(data)      // restores it, returns { reviews, advice } rendered in the current language; tolerates bad data
coach.gameReport({ moves /* UCI, all plies */, playerColor, headers, clocks, past /* GameRecord[] */ })
//   call after reviewMove() has run for every move of playerColor; no engine call; pure with respect to coach state.
// GameReport = { summary: GameSummary, headline: string, story: string[] /* how the game went, phase by phase, in order */,
//   opening: { name, leftBookPly, text }|null,
//   evals: [{ ply, win /* 0..100 White's view */ }],                       // for the graph
//   keyMoments: [{ ply, kind: 'mistake'|'blunder'|'miss'|'opportunity'|'good', title, text, why, better: { uci, san }|null,
//                  arrow: {from,to}|null, fenBefore }],                      // chronological; the real errors, explained
//   timeNotes: string[],                                                    // only when clocks exist and say something
//   patterns: Pattern[],      // this game compared with `past`: mistakes that keep coming back, and progress
//   lessons: [{ title, text, drill }],  // at most 3, the most valuable
//   record: GameRecord }
export function gamePatterns(records, lang)   // -> Pattern[] = { key, title, text, games, of, trend: 'better'|'worse'|'same'|null }
// GameRecord = { id, date, source: 'bot'|'import', result: 'win'|'loss'|'draw'|null, playerColor, opponent, accuracy, acpl,
//   counts, weaknesses: string[] /* weaknessKeys */, phases, opening /* stable id or name */,
//   mistakes: [{ ply, phase, classification, themes: string[] /* stable ids */, cpLoss, clock }] }   // language independent
```
Never claim a pattern the records do not support (say that more games are needed instead).

### Analysis controller (features-backend), `createAnalysis({ coach /* its OWN Coach instance */, storage, claude, lang, importer })`
`importer = { parseGames, toPgn, parseChessComLink, fetchChessComGame }` (injected; main.js passes the real ones).
```js
getState(); subscribe(fn)
importText(text)        // auto-detects a chess.com link or game text
importFile(text, name)
chooseGame(index)       // when a file holds several games
analyze({ playerColor })
cancel(); reset()       // reset = back to the import screen
goTo(ply /* 0 = start, null = end */); openSaved(id); deleteSaved(id)
setUsername(name); exportPgn(id /* optional: current */)   // string
askCoach(text); stopCoach(); clearChat(); setLanguage(lang)
state = {
  status: 'idle'|'importing'|'choose'|'ready' /* pick your side, then analyze */|'analyzing'|'done'|'error',
  error: { code, message } | null,                       // message localized; codes from pgn / chesscom plus 'engine'
  candidates: [{ index, headers, plies }],
  game: ImportedGame | null, playerColor: 'w'|'b'|null, guessedColor: 'w'|'b'|null /* from the username */,
  progress: { done, total },
  moves: [{ ply, san, uci, color, fenAfter, review: MoveReview|null, clock }],
  report: GameReport | null,
  viewPly, fen, lastMove, checkSquare, orientation, evaluation /* {cp,mate}|null */,
  chat,                                                   // same shape as in games, about the displayed position
  library: [{ id, headers, playerColor, accuracy, result, analyzedAt }],  // newest first
  username: string
}
```
Analysis shows moves and reviews as they arrive, survives `engine.cancel()` from the other screens, ignores stale results,
and saves finished analyses (reopen without re-analysis through `coach.importState`; capped, storage quota safe). Each
analysed game counts ONCE (by id, re-analysis replaces) in `profile.history` with `source: 'import'`, `opponent`,
`record` (GameRecord); bot games also store `source: 'bot'` and a record. Its mistake/blunder/miss positions join the saved
training positions used by the puzzle "mistakes" mode (`onMistake`/refresh). A chess.com username is saved on this device only.
Game controller: `controller.exportPgn()` returns the current game as PGN text (also after it is over; '' without moves).
main.js passes `{ bots, puzzles, analysis }` to `mountApp` and keeps languages in step.

### Frontend
- New "Analyze" / "Analyse" view (rail and bottom bar). Import: one box for "chess.com link or game text", a file button
  (.pgn/.txt) and drag and drop, short instructions for copying the PGN on chess.com (Share, PGN, Copy), optional
  chess.com username (explain: used to find your games and which side you played). Errors say what to do next; for
  'blocked' explain that this page cannot reach chess.com and to paste the PGN instead (links work when the app runs on a
  computer with start.bat); 'need-username' focuses the username field.
- Several games: a list. Side choice preselected from `guessedColor`. Progress with cancel.
- Review: board with eval bar, arrows, badges, move list, arrow keys and nav buttons, clickable eval graph (SVG), the
  coach report (headline, story, accuracy and counts, key moments that jump to the position and show the better move,
  time notes, patterns, lessons), chat, "Train these mistakes" (puzzles tab, mistakes mode), Export, library of analyzed
  games with delete (in-page confirmation). Reuse existing components; textContent only.
- Export (games and analyzed games): sheet with the PGN text (selectable), "Copy" (`navigator.clipboard.writeText` in the
  click, fallback select), "Save file" `chess-coach-<date>.txt`: in the artifact `const d = await claude.use('downloads')`,
  `d.save({ filename, data })` from the click (hide on failure codes meaning unavailable; `declined` is silent); outside
  the artifact a Blob link. (`.pgn` is not an allowed extension there.)
- Progress screen: handle imported games (no bot: show opponent), and a "Mistakes that come back" section from
  `gamePatterns(records, lang)` (coach.js) built from `profile.history[].record`.

## Pieces
`vendor/pieces/standard.svg` is an SVG sprite (CC BY-SA 3.0, cm-chessboard). Fetch its text once, inject it hidden into the DOM,
then draw pieces with `<use href="#id">` (read the file for the ids). Credit it, and Stockfish (GPL-3.0, github.com/nmrugg/stockfish.js), in an About section.
