# Chess Coach
![logo](assets/icon-192.png)

Play Stockfish bots in the browser and get coached on your own moves: move reviews, two-step advice,
a chat with the coach, a game summary, a progress profile, puzzle training, and a full review of the
games you played elsewhere. Static HTML and ES modules, no build step, nothing to install.
The same files run locally and as a claude.ai Artifact. Available in English and French
(*disponible en français*).

By [Camille Dassonneville](https://camille.dassonneville.fr) · [GitHub](https://github.com/CamDass).
License: GPL-3.0-or-later (see [License](#license)).

## Run it

You need [Node.js](https://nodejs.org/).

- Windows: double-click `start.bat`. It starts the server and opens your browser.
- Any system: `node server.js`, then open <http://127.0.0.1:4173/>.
  Another port: set the `PORT` environment variable. `--open` opens the browser.

Stop the server with Ctrl+C. The server listens on this computer only. Opening `index.html` directly
from disk does not work.

Settings, the profile, the game in progress, your training positions, your puzzle progress, your
analysed games and your chess.com username are saved in the browser's local storage, on your device
only, so a reload resumes where you were.

## Coach

- **Advice** first explains what kind of thinking the position calls for, without naming a move. Ask
  again to see the move and why it works.
- **Chat**: ask about the position. In the published Artifact, Claude answers (on the viewer's own
  Claude usage, only when a message is sent) and checks moves with the engine. Locally, or if Claude
  is not allowed, the engine-based coach answers a set of common questions. "Ask Claude" on an advice
  card also needs the Artifact.

## Puzzles

Puzzles come from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (at least three
moves of yours each; mates are a minority).

- **Rated**: puzzles near your target rating (1200 at first, adjustable from 800 to 2800, or following
  your own puzzle rating). A puzzle counts once: at the first wrong move, when the move or solution is
  shown, or at a clean solve. Reading the strategy advice is free. Any checkmate is accepted.
- **Review**: failed puzzles come back after 1, 3, 7 and 21 days, and leave the queue after the last
  success. A solved puzzle is never offered again as a new one.
- **My mistakes**: positions from your own games where you made a mistake, blunder or miss. Any move
  the engine rates as good as the best one is accepted.

## Analyse a game

Give the coach a finished game:

- a **chess.com game link** (also inside a shared message), or
- the **game text (PGN)**, pasted or as a `.pgn`/`.txt` file. On chess.com: open the game, then
  Share, PGN, Copy. Plain move lists, in English or French notation, work too.

Choose which side you played, and the coach reviews every one of your moves: how the game went, the
key mistakes with the better move, time management when the clocks are known, the mistakes that keep
coming back, and what to work on. Your mistakes join the puzzles' "My mistakes". Each game counts once
in your progress; analysing it again replaces it. Deleting an analysed game also removes it from your
progress and its positions from the training. Up to 30 analyses are kept for reopening, about 20 when
the games are long, fewer if the browser's storage is full; your progress keeps counting them.

Chess.com links need the local app (`start.bat`), which asks chess.com for you. Without it, links
only work for finished games when your username is filled in and the browser may reach chess.com; in
the claude.ai Artifact outside requests are blocked, so paste the PGN there.

Games played here can be exported as PGN text.

## Languages

English and French. The first visit follows the browser's language; switch with EN / FR at any time,
including during or after a game. The choice is saved. Moves are stored in standard English notation
and displayed with French piece letters (R, D, T, F, C) in French. Engine error details stay in English.

## Bots

Ratings are rough estimates, not FIDE or online ratings.

| Bot | Level | Style |
|---|---|---|
| Pip | ~350 | Just learned how the pieces move |
| Mia | ~600 | Keen beginner, easily distracted |
| Leo | ~900 | Knows the basics, forgets them sometimes |
| Nora | ~1200 | Solid club newcomer |
| Viktor | ~1550 | Club player who likes to attack |
| Sofia | ~2000 | Expert with few weaknesses |
| Max | 3500+ | Full-strength Stockfish 19 (about 99 MB, loaded when first chosen; falls back to the lite engine) |

Pip to Nora pick from a shallow search with deliberate human-like mistakes; Viktor and Sofia use
Stockfish's strength limiter. Reviews and hints always use the lite engine at full strength.

## Structure

```
index.html, css/        page and styles
js/main.js              wiring
js/game.js              game controller and state
js/engine.js, bots.js   Stockfish workers and opponents
js/coach.js, openings.js  move reviews, advice, summaries
js/storage.js           local persistence
js/claude.js            optional "Ask Claude"
js/lang.js              shared language helpers
js/chat.js              two-step advice and the chat
js/analysis.js          review of imported games; pgn.js reads and writes them, chesscom.js fetches them
js/puzzles.js           puzzle controller; puzzle-data.js loads puzzles/
puzzles/                puzzle set, built by tools/build-puzzles.js from data-src/ (never served)
js/ui/                  rendering
engine/                 lite engine; engine/full/ holds the full network in chunks
engine-src/             original 99 MB engine, never served or published
tools/                  rebuild engine/full/ and puzzles/
vendor/                 chess.js and the piece sprite
server.js, start.bat    local server
tests/                  automated tests
SPEC.md                 interfaces between the modules
```

## Tests

```
node --test
```

## Credits and licenses

- Chess Coach: created by [Camille Dassonneville](https://camille.dassonneville.fr).
- Puzzles: [Lichess puzzle database](https://database.lichess.org/#puzzles), **CC0**.
- [Stockfish](https://github.com/official-stockfish/Stockfish), built for the web as
  [Stockfish.js](https://github.com/nmrugg/stockfish.js) by Chess.com, LLC: **GPL-3.0**.
  License text in `engine/Copying.txt`; the source code is available at the links above.
- [chess.js](https://github.com/jhlywa/chess.js) by Jeff Hlywa: **BSD-2-Clause**
  (`vendor/chess.js.LICENSE.txt`).
- Chess pieces: Wikimedia Commons "Standard" set by Cburnett and Rfc1394, modified by shaack for
  [cm-chessboard](https://github.com/shaack/cm-chessboard): **CC BY-SA 3.0**
  (see the header of `vendor/pieces/standard.svg`; cm-chessboard's MIT notice is in
  `vendor/pieces/LICENSE.txt`).

## Faster analysis on your computer (optional)

Run from `start.bat`, the app can use the Stockfish program installed on your computer instead of the
built-in web engine: all the processor's power at low priority, so analyses and the Max bot are much faster
(and the 99 MB download is not needed). Put the official Stockfish 19 `.exe` anywhere under `engine-native/`
(or set `CHESS_COACH_STOCKFISH`). The program is not part of this repository: download the
Windows build from <https://stockfishchess.org/download/>. Settings, **Engine**, shows what was found and lets you choose the
power: Auto (balanced, quiet on battery), Quiet (2 threads), Balanced (about a quarter of the threads),
Maximum (all but two). Stockfish uses the processor only; a graphics card would need another engine (Lc0).
`engine-native/` is never served by the app. Stockfish is GPL-3.0.

## Claude on your computer

When the app runs with `start.bat`, the coach can answer with Claude through the Claude Code installed on the
computer (your Claude plan is used). Settings shows whether it is connected, with the steps to connect it.
Claude's only tools are the app's Stockfish ones (`mcp-stockfish.js`): it cannot touch your files or run commands,
and none of your settings, instructions or memory are loaded. `CHESS_COACH_MODEL` changes the model (default `sonnet`).

## License

Chess Coach is released under the **GNU General Public License v3.0 or later** (`LICENSE`), because it
ships Stockfish (GPL-3.0). Third-party components keep their own licenses, listed in *Credits and licenses*.

Copyright (C) 2026 Camille Dassonneville
