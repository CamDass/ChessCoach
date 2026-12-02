// Wires the engine, coach, storage, Claude and UI together.
// Modules are imported dynamically so that a loading error still shows a readable message.

const root = document.getElementById('app');

const FAILURE = {
  en: {
    title: 'Chess Coach could not start',
    help: 'Reload the page. If you run it on your computer, start it with start.bat or '
      + '"node server.js" instead of opening index.html directly.',
  },
  fr: {
    title: 'Chess Coach n’a pas pu démarrer',
    help: 'Recharge la page. Si tu lances l’application sur ton ordinateur, démarre-la avec start.bat ou '
      + '« node server.js » au lieu d’ouvrir directement index.html.',
  },
};

/** Saved language, else the browser's. Imports nothing: a failing module may be why we are here. */
function startupLang() {
  try {
    const saved = JSON.parse(localStorage.getItem('chess-coach:settings'))?.data?.lang;
    if (saved === 'en' || saved === 'fr') return saved;
  } catch {
    // Storage may be blocked or empty.
  }
  const first = navigator.languages?.[0] ?? navigator.language ?? '';
  return String(first).toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

async function start() {
  const [
    { EngineService },
    { BOTS },
    { Coach },
    { createStorage },
    { createClaude },
    { createGame },
    { createPuzzles },
    { createPuzzleData },
    { createAnalysis },
    { parseGames, toPgn },
    { parseChessComLink, fetchChessComGame, listRecentGames, gameFromEntry },
    { mountApp },
    { createNative },
  ] = await Promise.all([
    import('./engine.js'),
    import('./bots.js'),
    import('./coach.js'),
    import('./storage.js'),
    import('./claude.js'),
    import('./game.js'),
    import('./puzzles.js'),
    import('./puzzle-data.js'),
    import('./analysis.js'),
    import('./pgn.js'),
    import('./chesscom.js'),
    import('./ui/app.js'),
    import('./native.js'),
  ]);

  // The engine may report its status before the controller exists: keep the last one.
  let controller = null;
  let lastStatus = null;
  const engine = new EngineService({
    onStatus(status) {
      lastStatus = status;
      controller?.onEngineStatus(status);
    },
  });
  const storage = createStorage();
  const { frequency, lang, power } = storage.loadSettings();
  const native = createNative(engine, { power }); // wraps the engine; stays off without the local server
  // Both reviewers of a game search the same positions: the second finds most results ready.
  const searches = new Map();
  const analyse = (fen, options = {}) => {
    const key = `${String(fen).split(' ').slice(0, 4).join(' ')}|${options.multipv ?? 1}|${options.movetime ?? ''}|${options.depth ?? ''}`;
    if (!searches.has(key)) {
      const search = engine.analyse(fen, options);
      search.catch(() => searches.delete(key)); // an aborted or failed search is asked again
      searches.set(key, search);
      if (searches.size > 400) searches.delete(searches.keys().next().value);
    }
    return searches.get(key);
  };
  const coach = new Coach({ analyse, frequency, lang });
  const claude = createClaude(); // resolves in the background

  const puzzles = createPuzzles({ data: createPuzzleData(), engine, coach, storage, claude, lang });
  const analysis = createAnalysis({
    coach: new Coach({ analyse, lang }), // its own, so that reviewing a game never touches the one being played
    opponentCoach: new Coach({ analyse, lang }), // reviews the other side's moves
    storage,
    claude,
    lang,
    importer: { parseGames, toPgn, parseChessComLink, fetchChessComGame, listRecentGames, gameFromEntry },
    prefetch: (searches) => { // only worth it when several searches can run at once (native engine)
      if (native.status.state !== 'on') return;
      for (const { fen, multipv } of searches) analyse(fen, { multipv }).catch(() => {});
    },
    onMistake: () => puzzles.refresh(),
    onProfile: () => controller?.refreshProfile(),
  });
  controller = createGame({
    engine,
    coach,
    storage,
    claude,
    bots: BOTS,
    toPgn,
    onMistake: () => puzzles.refresh(),
  });
  if (lastStatus) controller.onEngineStatus(lastStatus);

  // Subscribed before the UI, so the other screens already speak the new language when it renders.
  let language = lang;
  controller.subscribe((state) => {
    if (state.settings.lang === language) return;
    language = state.settings.lang;
    puzzles.setLanguage(language);
    analysis.setLanguage(language);
  });

  controller.subscribe((state) => native.setPower(state.settings.power));

  // The engine's opinion on moves tried freely on a board (stateless, so any coach can give it).
  const explorerCoach = new Coach({ analyse, lang: language });
  controller.subscribe((state) => {
    if (explorerCoach.lang !== state.settings.lang) explorerCoach.setLanguage(state.settings.lang);
  });
  const evaluate = (fen, uci) => explorerCoach.evaluateMove(fen, uci);

  mountApp(root, controller, { bots: BOTS, puzzles, analysis, claude, evaluate, native });
}

function showFailure(error) {
  console.error(error);
  if (!root) return;
  const lang = startupLang();
  const box = document.createElement('div');
  box.lang = lang;
  box.setAttribute('role', 'alert');
  box.style.cssText = 'max-width:36rem;margin:3rem auto;padding:0 1.25rem;line-height:1.5';
  const title = document.createElement('h1');
  title.textContent = FAILURE[lang].title;
  const help = document.createElement('p');
  help.textContent = FAILURE[lang].help;
  const detail = document.createElement('pre');
  detail.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;opacity:.7';
  detail.textContent = String(error?.message ?? error);
  box.append(title, help, detail);
  root.replaceChildren(box);
}

start().catch(showFailure);
