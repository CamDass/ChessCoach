// Coach Version 3: full game report for played or imported games, state export/import,
// and mistake patterns across games. Installed on Coach.prototype by js/coach.js.

import { Chess } from '../vendor/chess.js';
import { findOpening, isBookHistory } from './openings.js';
import { classLabel, weaknessLabel, render, A, THEME_IDS } from './coach-text.js';
import { t3, whyText, bucketOf } from './coach-v3-text.js';
import { _internals as I } from './coach.js';

const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
const SERIOUS = new Set(['mistake', 'miss', 'blunder']);
const LOW_CLOCK = 30; // seconds: "time trouble" floor used in records and patterns

function hashId(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return 'g' + (h >>> 0).toString(36);
}
function playerResult(headers, playerColor) {
  const r = headers && headers.result;
  if (r === '1/2-1/2') return 'draw';
  if (r === '1-0') return playerColor === 'w' ? 'win' : 'loss';
  if (r === '0-1') return playerColor === 'b' ? 'win' : 'loss';
  return null;
}
function moveNo(ply) { return Math.ceil(ply / 2); }
function baseTime(headers, clocks, playerColor) {
  const tc = headers && headers.timeControl;
  const m = tc && String(tc).match(/^(\d+)(?:\+(\d+))?/);
  const first = clocks.find((c, i) => c != null && ((i + 1) % 2 === 1) === (playerColor === 'w'));
  const base = m ? Number(m[1]) : (first != null ? first : null);
  const inc = m && m[2] ? Number(m[2]) : 0;
  return { base, inc };
}

/* ------------------------------------------------------------------ patterns across games */

/** Mistakes that keep coming back, and progress, from GameRecords (oldest first or any order: sorted by date). */
export function gamePatterns(records, lang = 'en') {
  const recs = (Array.isArray(records) ? records : []).filter((r) => r && typeof r === 'object')
    .slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  const n = recs.length;
  if (n < 3) {
    return [{ key: 'need-more-games', title: t3('pt.needTitle', {}, lang), text: t3('pt.need', { n }, lang), games: n, of: n, trend: null }];
  }
  const last = recs.slice(-10);
  const of = last.length;
  const out = [];
  const half = Math.floor(of / 2);
  const trendOf = (has) => {
    if (of < 4) return null;
    const older = last.slice(0, half), newer = last.slice(half);
    const ro = older.filter(has).length / older.length, rn = newer.filter(has).length / newer.length;
    if (rn < ro - 0.15) return 'better';
    if (rn > ro + 0.15) return 'worse';
    return 'same';
  };
  const themesOf = (r) => new Set((Array.isArray(r.mistakes) ? r.mistakes : []).flatMap((m) => (Array.isArray(m && m.themes) ? m.themes : [])));
  for (const key of THEME_IDS) {
    const has = (r) => themesOf(r).has(key);
    const games = last.filter(has).length;
    if (games < 2) continue;
    const trend = trendOf(has);
    out.push({ key, title: weaknessLabel(key, lang), text: t3('pt.theme', { games, of }, lang) + (trend ? t3('pt.' + trend, {}, lang) : ''), games, of, trend });
  }
  const timeHas = (r) => (Array.isArray(r.mistakes) ? r.mistakes : []).some((m) => m && typeof m.clock === 'number' && m.clock < LOW_CLOCK);
  const tg = last.filter(timeHas).length;
  if (tg >= 2) {
    const trend = trendOf(timeHas);
    out.push({ key: 'time-trouble', title: t3('pt.timeTitle', {}, lang), text: t3('pt.time', { games: tg, of }, lang) + (trend ? t3('pt.' + trend, {}, lang) : ''), games: tg, of, trend });
  }
  out.sort((a, b) => b.games - a.games);
  // progress (needs two blocks of at least 3 games)
  const k = Math.min(5, Math.floor(n / 2));
  if (k >= 3) {
    const recent = recs.slice(-k), before = recs.slice(-2 * k, -k);
    const avg = (arr, f) => { const v = arr.map(f).filter((x) => typeof x === 'number' && Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
    const ar = avg(recent, (r) => r.accuracy), ab = avg(before, (r) => r.accuracy);
    if (ar != null && ab != null) {
      const trend = ar > ab + 3 ? 'better' : ar < ab - 3 ? 'worse' : 'same';
      out.push({ key: 'accuracy', title: t3('pt.accTitle', {}, lang), text: t3('pt.acc', { recent: ar, before: ab, k }, lang), games: 2 * k, of: 2 * k, trend });
    }
    const bl = (r) => (r.counts && typeof r.counts.blunder === 'number' ? r.counts.blunder : null);
    const br = avg(recent, bl), bb = avg(before, bl);
    if (br != null && bb != null) {
      const trend = br < bb - 0.3 ? 'better' : br > bb + 0.3 ? 'worse' : 'same';
      out.push({ key: 'blunders', title: t3('pt.blTitle', {}, lang), text: t3('pt.bl', { recent: br, before: bb, k }, lang), games: 2 * k, of: 2 * k, trend });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ install */

export function installV3(Coach) {
  Object.assign(Coach.prototype, {
    /** JSON-safe snapshot of everything needed to re-render reviews and advice later. */
    exportState() {
      const slimMoves = (ms) => (Array.isArray(ms) ? ms.map((m) => ({ color: m.color, from: m.from, to: m.to, piece: m.piece })) : []);
      const reviews = [...this.reviews.values()].sort((a, b) => a.ply - b.ply).map((r) => {
        const d = this._details.get(r.ply) || {};
        return {
          review: { ...r },
          detail: {
            fenBefore: d.fenBefore, fenAfter: d.fenAfter, commentAtoms: d.commentAtoms || [], afterSans: d.afterSans || [],
            bestLine: d.bestLine || [], history: d.history || [], pastMoves: slimMoves(d.pastMoves),
            badFacts: (d.badFacts || []).map((f) => ({ theme: f.theme, weight: f.weight, best: !!f.best, a: f.a })),
            goodFacts: (d.goodFacts || []).map((f) => ({ theme: f.theme, best: !!f.best, a: f.a })),
            sacrifice: d.sacrifice || null,
          },
        };
      });
      const advice = this.advice.map((a) => ({ id: a.id, spec: this._specs.get(a.id) || null, rendered: a }));
      return JSON.parse(JSON.stringify({
        version: 1, playerColor: this.playerColor, botId: this.botId, history: this._history, reviews, advice,
        openingDone: this._openingDone, recentKeys: this._recentKeys, adviceSeq: this._adviceSeq,
      }));
    },

    /** Restore a snapshot; returns { reviews, advice } rendered in the current language. Bad entries are skipped. */
    importState(data) {
      const ok = data && typeof data === 'object';
      this.reset({ playerColor: ok ? data.playerColor : 'w', botId: ok ? data.botId : null });
      if (!ok) return { reviews: [], advice: [] };
      const isStr = (x) => typeof x === 'string';
      for (const e of Array.isArray(data.reviews) ? data.reviews : []) {
        try {
          const r = e && e.review, d = e && e.detail;
          if (!r || !Number.isInteger(r.ply) || r.ply < 1 || !isStr(r.uci) || !isStr(r.san) || !isStr(r.classification)) continue;
          if (!d || !isStr(d.fenBefore) || !isStr(d.fenAfter)) continue;
          const detail = {
            fenBefore: d.fenBefore, fenAfter: d.fenAfter,
            commentAtoms: Array.isArray(d.commentAtoms) ? d.commentAtoms : [],
            afterSans: Array.isArray(d.afterSans) ? d.afterSans.filter(isStr) : [],
            bestLine: Array.isArray(d.bestLine) ? d.bestLine.filter(isStr) : [],
            history: Array.isArray(d.history) ? d.history.filter(isStr) : [],
            pastMoves: Array.isArray(d.pastMoves) ? d.pastMoves : [],
            badFacts: Array.isArray(d.badFacts) ? d.badFacts.filter((f) => f && f.a) : [],
            goodFacts: Array.isArray(d.goodFacts) ? d.goodFacts.filter((f) => f && f.a) : [],
            sacrifice: d.sacrifice || null,
          };
          const comment = detail.commentAtoms.length ? render(detail.commentAtoms, this.lang) : String(r.comment || '');
          this.reviews.set(r.ply, { ...r, themes: Array.isArray(r.themes) ? r.themes : [], label: classLabel(r.classification, this.lang), comment });
          this._details.set(r.ply, detail);
        } catch { /* skip bad entry */ }
      }
      this._history = Array.isArray(data.history) ? data.history.filter(isStr) : [];
      for (const e of Array.isArray(data.advice) ? data.advice : []) {
        try {
          if (!e || !isStr(e.id)) continue;
          if (e.spec && typeof e.spec === 'object' && Number.isInteger(e.spec.ply)) {
            this._specs.set(e.id, e.spec);
            this.advice.push(this._renderAdvice(e.id, e.spec));
          } else if (e.rendered && isStr(e.rendered.title)) {
            this.advice.push({ ...e.rendered, id: e.id });
          }
        } catch { /* skip */ }
      }
      this._openingDone = !!data.openingDone;
      this._recentKeys = Array.isArray(data.recentKeys) ? data.recentKeys.filter(isStr).slice(-3) : [];
      this._adviceSeq = Number.isInteger(data.adviceSeq) ? data.adviceSeq : this.advice.length;
      const last = this._lastAdvicePly();
      this._sinceAdvice = [...this.reviews.keys()].filter((k) => k > last).length;
      return { reviews: [...this.reviews.values()].sort((a, b) => a.ply - b.ply), advice: this.advice.slice() };
    },

    /** Full coach report of a finished game. No engine call; does not change the coach's state. */
    gameReport({ moves = [], playerColor = null, headers = null, clocks = [], past = [], source = null } = {}) {
      const lang = this.lang;
      const pc = playerColor === 'b' || playerColor === 'w' ? playerColor : this.playerColor;
      const uci = Array.isArray(moves) ? moves.filter((m) => typeof m === 'string') : [];
      const clk = Array.isArray(clocks) ? clocks : [];
      const clockAt = (ply) => (typeof clk[ply - 1] === 'number' && Number.isFinite(clk[ply - 1]) ? clk[ply - 1] : null);
      const revs = [...this.reviews.values()].filter((r) => r.color === pc && r.ply <= (uci.length || Infinity)).sort((a, b) => a.ply - b.ply);
      const det = (r) => this._details.get(r.ply) || {};
      const comment = (r) => { const d = det(r); return d.commentAtoms ? render(d.commentAtoms, lang) : r.comment; };

      // replay the game: SAN per ply, final position
      const game = new Chess();
      const sans = [];
      for (const u of uci) { const m = I.playUci(game, u); if (!m) break; sans.push(m.san); }
      const mvAt = (ply) => ({ n: moveNo(ply), c: ply % 2 === 1 ? 'w' : 'b', san: sans[ply - 1] || '' });
      let res = playerResult(headers, pc);
      if (!res && game.isCheckmate()) res = game.turn() === pc ? 'loss' : 'win';
      if (!res && game.isDraw()) res = 'draw';
      const winner = res === 'win' ? pc : res === 'loss' ? I.opp(pc) : res === 'draw' ? null : undefined;
      const summary = this.summary({ result: winner === undefined ? null : { winner, reason: null, text: '' } });

      // evaluation graph (White's view): before/after each player move
      const toWhite = (w) => (pc === 'w' ? w : 100 - w);
      const evals = [];
      for (const r of revs) {
        if (r.ply > 1) evals.push({ ply: r.ply - 1, win: Math.round(toWhite(r.winBefore) * 10) / 10 });
        evals.push({ ply: r.ply, win: Math.round(toWhite(r.winAfter) * 10) / 10 });
      }
      if (game.isCheckmate() && sans.length && !evals.some((e) => e.ply === sans.length)) evals.push({ ply: sans.length, win: game.turn() === 'w' ? 0 : 100 });
      evals.sort((a, b) => a.ply - b.ply);

      // opponent errors between two player moves
      const gifts = [];
      for (let i = 0; i < revs.length; i++) {
        const r = revs[i];
        const prev = revs[i - 1];
        if (!prev || prev.ply !== r.ply - 2) continue;
        const swing = r.winBefore - prev.winAfter;
        // a real gift: the opponent's move clearly changed the verdict, and the position became at least playable
        if (swing >= 15 && r.winBefore >= 35 && bucketOf(r.winBefore) > bucketOf(prev.winAfter)) {
          gifts.push({ ply: r.ply - 1, swing, answer: r, used: !(r.classification === 'miss' || (r.winBefore - r.winAfter) >= 10) });
        }
      }

      // opening
      let opening = null;
      const ob = findOpening(uci, lang);
      if (ob) {
        let left = null;
        for (let k = 1; k <= uci.length; k++) if (!isBookHistory(uci.slice(0, k))) { left = k; break; }
        const who = left ? ((left % 2 === 1) === (pc === 'w') ? 'you' : 'them') : null;
        opening = { name: ob.name, leftBookPly: left, text: t3('op.text', { name: ob.name, idea: ob.idea, left: left ? moveNo(left) : null, who }, lang) };
      }

      // time handling
      const { base, inc } = baseTime(headers, clk, pc);
      const lowLimit = base ? Math.max(LOW_CLOCK, Math.round(base * 0.1)) : LOW_CLOCK;
      const thinkAt = (ply) => {
        const now = clockAt(ply), before = clockAt(ply - 2);
        if (now == null) return null;
        if (before == null) return ply <= 2 && base != null ? Math.max(0, base - now + inc) : null;
        return Math.max(0, before - now + inc);
      };
      const hasClocks = revs.some((r) => clockAt(r.ply) != null);

      // key moments: the real errors, explained
      const errors = revs.filter((r) => SERIOUS.has(r.classification)).sort((a, b) => (b.winBefore - b.winAfter) - (a.winBefore - a.winAfter));
      const chosenErr = errors.slice(0, 4);
      const moments = [];
      for (const r of chosenErr) {
        const d = det(r);
        const top = (d.badFacts || []).slice().sort((a, b) => b.weight - a.weight);
        const theme = top.length ? top[0].theme : (r.themes || [])[0];
        let why = (theme && whyText(theme, lang)) || t3('km.unknownWhy', {}, lang);
        const c = clockAt(r.ply);
        if (c != null) {
          why += c < lowLimit ? t3('km.lowClock', { clock: c }, lang) : (base && c > base * 0.3 ? t3('km.plentyClock', { clock: c }, lang) : '');
          const th = thinkAt(r.ply);
          if (th != null && th >= 60) why += t3('km.longThink', { think: th }, lang);
        }
        const best = r.best && r.best.uci !== r.uci ? r.best : null;
        moments.push({
          ply: r.ply, kind: r.classification === 'inaccuracy' ? 'mistake' : r.classification,
          title: t3('km.title', { n: moveNo(r.ply), label: classLabel(r.classification, lang), move: mvAt(r.ply) }, lang),
          text: comment(r), why, better: best ? { uci: best.uci, san: best.san } : null,
          arrow: best ? { from: best.uci.slice(0, 2), to: best.uci.slice(2, 4) } : null, fenBefore: d.fenBefore || null,
        });
      }
      // opponent mistakes: punished (opportunity) or not already covered by a 'miss'
      for (const g of gifts.sort((a, b) => b.swing - a.swing).slice(0, 2)) {
        if (moments.some((m) => m.ply === g.answer.ply)) continue;
        const d = det(g.answer);
        moments.push({
          ply: g.ply, kind: g.used ? 'opportunity' : 'miss',
          title: t3('km.titleGift', { n: moveNo(g.ply), move: mvAt(g.ply) }, lang),
          text: t3(g.used ? 'km.giftUsed' : 'km.giftMissed', { move: mvAt(g.ply) }, lang) + (g.used ? '' : ` ${comment(g.answer)}`),
          why: t3('km.giftWhy', {}, lang),
          better: g.answer.best && g.answer.best.uci !== g.answer.uci ? { uci: g.answer.best.uci, san: g.answer.best.san } : null,
          arrow: g.answer.best ? { from: g.answer.best.uci.slice(0, 2), to: g.answer.best.uci.slice(2, 4) } : null,
          fenBefore: d.fenBefore || null,
        });
      }
      // A brilliant move is never left out; a "great" one only when there is room.
      const brilliant = revs.filter((r) => r.classification === 'brilliant');
      const great = revs.filter((r) => r.classification === 'great').slice(0, moments.length + brilliant.length >= 5 ? 0 : 1);
      for (const r of [...brilliant, ...great]) {
        const d = det(r);
        const shine = r.classification === 'brilliant';
        moments.push({ ply: r.ply, kind: shine ? 'brilliant' : 'good', title: t3('km.titleGood', { n: moveNo(r.ply), label: classLabel(r.classification, lang), move: mvAt(r.ply) }, lang),
          text: comment(r), why: t3(shine ? 'km.brilliantWhy' : 'km.goodWhy', {}, lang), better: null, arrow: { from: r.uci.slice(0, 2), to: r.uci.slice(2, 4) }, fenBefore: d.fenBefore || null });
      }
      moments.sort((a, b) => a.ply - b.ply);

      // headline
      const worst = errors[0];
      const bigGift = gifts.slice().sort((a, b) => b.swing - a.swing)[0];
      let headline = t3(res === 'win' ? 'h.win' : res === 'loss' ? 'h.loss' : res === 'draw' ? 'h.draw' : 'h.unknown', {}, lang);
      if (summary.accuracy != null && revs.length >= 3) headline += t3('h.acc', { acc: summary.accuracy }, lang);
      const worstLoss = worst ? worst.winBefore - worst.winAfter : 0;
      if (worst && worstLoss >= 20 && (!bigGift || worstLoss >= bigGift.swing || res !== 'win')) {
        headline += worst.classification === 'miss' ? t3('h.slipped', { n: moveNo(worst.ply) }, lang)
          : t3('h.byYou', { cls: worst.classification, n: moveNo(worst.ply), move: mvAt(worst.ply) }, lang);
      } else if (bigGift && bigGift.swing >= 20 && bigGift.used && res !== 'loss') {
        headline += t3('h.byThem', { n: moveNo(bigGift.ply) }, lang);
      } else if (revs.length >= 3 && worstLoss < 10 && res !== 'loss') {
        headline += t3('h.clean', {}, lang);
      } else if (res === 'loss' && revs.length >= 6) {
        headline += t3('h.gradual', {}, lang);
      }
      headline += t3('h.end', {}, lang);

      // story, phase by phase
      const story = [];
      if (revs.length < 4) story.push(t3('st.short', { n: revs.length }, lang));
      if (ob) story.push(t3('st.opening', { name: ob.name, gender: ob.gender, left: opening.leftBookPly ? moveNo(opening.leftBookPly) : null }, lang));
      for (const ph of ['opening', 'middlegame', 'endgame']) {
        const pr = revs.filter((r) => r.phase === ph);
        if (!pr.length) continue;
        const accs = pr.map((r) => r.accuracy);
        const acc = accs.reduce((s, x) => s + x, 0) / accs.length;
        const cause = pr.filter((r) => SERIOUS.has(r.classification)).sort((a, b) => (b.winBefore - b.winAfter) - (a.winBefore - a.winAfter))[0];
        story.push(t3('st.phase', { phase: ph, from: bucketOf(pr[0].winBefore), to: bucketOf(pr[pr.length - 1].winAfter), moves: pr.length, acc,
          cause: cause ? mvAt(cause.ply) : null, causeLabel: cause ? classLabel(cause.classification, lang) : '' }, lang));
        const lo = pr[0].ply - 1, hi = pr[pr.length - 1].ply;
        for (const g of gifts.filter((x) => x.ply >= lo && x.ply <= hi && x.swing >= 15).slice(0, 1)) {
          story.push(t3('st.gift', { n: moveNo(g.ply), move: mvAt(g.ply), used: g.used }, lang));
        }
      }
      if (game.isCheckmate()) story.push(game.turn() === pc ? t3('st.end.mated', {}, lang) : t3('st.end.mate', { you: true }, lang));
      else if (res) story.push(t3(/time/i.test(String(headers && headers.termination || '')) ? 'st.end.time' : 'st.end.result', { r: res }, lang));

      // time notes (only with clocks)
      const timeNotes = [];
      if (hasClocks) {
        const errs = revs.filter((r) => SERIOUS.has(r.classification) && clockAt(r.ply) != null);
        const low = errs.filter((r) => clockAt(r.ply) < lowLimit);
        const plenty = errs.filter((r) => clockAt(r.ply) >= lowLimit);
        if (errs.length && low.length === errs.length) timeNotes.push(t3('tn.lowErrors', { n: low.length, total: errs.length, limit: lowLimit }, lang));
        else if (errs.length && plenty.length === errs.length && base) timeNotes.push(t3('tn.plentyErrors', { total: errs.length, limit: lowLimit }, lang));
        else if (low.length && plenty.length) timeNotes.push(t3('tn.mixed', { low: low.length, plenty: plenty.length }, lang));
        const thinks = revs.map((r) => ({ r, th: thinkAt(r.ply) })).filter((x) => x.th != null);
        const longest = thinks.sort((a, b) => b.th - a.th)[0];
        if (longest && longest.th >= 60 && BAD.has(longest.r.classification)) {
          timeNotes.push(t3('tn.longThinkError', { think: longest.th, move: mvAt(longest.r.ply), label: classLabel(longest.r.classification, 'en'), cls: longest.r.classification }, lang));
        }
        const firstLow = revs.find((r) => clockAt(r.ply) != null && clockAt(r.ply) < lowLimit);
        if (firstLow && !low.length) timeNotes.push(t3('tn.timeTrouble', { limit: lowLimit, n: moveNo(firstLow.ply) }, lang));
        const openTh = revs.filter((r) => r.phase === 'opening').map((r) => thinkAt(r.ply)).filter((x) => x != null);
        if (!timeNotes.length && openTh.length >= 5 && base && openTh.reduce((s, x) => s + x, 0) / openTh.length <= base / 60) {
          const lastClock = clockAt(revs[revs.length - 1].ply);
          if (lastClock != null && lastClock > lowLimit) timeNotes.push(t3('tn.fastOpening', { avg: openTh.reduce((s, x) => s + x, 0) / openTh.length }, lang));
        }
      }

      // record (language independent)
      const date = (headers && typeof headers.date === 'string' && headers.date) || new Date().toISOString().slice(0, 10);
      const record = {
        id: hashId([uci.join(' '), headers && headers.white, headers && headers.black, headers && headers.date, headers && headers.link].join('|')),
        date, source: source || (headers ? 'import' : 'bot'), result: res, playerColor: pc,
        opponent: headers ? (pc === 'w' ? headers.black : headers.white) || null : this.botId,
        accuracy: summary.accuracy, acpl: summary.acpl, counts: summary.counts, weaknesses: summary.weaknessKeys, phases: summary.phases,
        opening: findOpening(uci, 'en') ? findOpening(uci, 'en').name : null,
        mistakes: revs.filter((r) => BAD.has(r.classification)).map((r) => ({ ply: r.ply, phase: r.phase, classification: r.classification,
          themes: (r.themes || []).filter((t) => THEME_IDS.includes(t)), cpLoss: r.cpLoss, clock: clockAt(r.ply) })),
      };

      // patterns: this game compared with the past
      const pastRecs = (Array.isArray(past) ? past : []).filter((r) => r && r.id !== record.id);
      const patterns = gamePatterns([...pastRecs, record], lang).map((p) => {
        if (!THEME_IDS.includes(p.key) && p.key !== 'time-trouble') return p;
        const here = record.mistakes.find((m) => (p.key === 'time-trouble' ? typeof m.clock === 'number' && m.clock < LOW_CLOCK : m.themes.includes(p.key)));
        return { ...p, text: p.text + (here ? t3('pt.again', { n: moveNo(here.ply) }, lang) : t3('pt.notThisGame', {}, lang)) };
      });

      // lessons: at most 3, from what cost the most in this game
      const cost = new Map();
      const lessonPool = revs.some((r) => SERIOUS.has(r.classification)) ? SERIOUS : BAD;
      for (const r of revs) {
        if (!lessonPool.has(r.classification)) continue;
        for (const t of new Set(r.themes || [])) if (THEME_IDS.includes(t)) {
          const e = cost.get(t) || { loss: 0, first: r };
          e.loss += r.winBefore - r.winAfter;
          cost.set(t, e);
        }
      }
      const lessons = [...cost.entries()].sort((a, b) => b[1].loss - a[1].loss).slice(0, 3).map(([t, e]) => ({
        title: weaknessLabel(t, lang),
        text: `${render(A('th', { id: t, f: 'lesson' }), lang)} ${t3('ls.instance', { move: mvAt(e.first.ply) }, lang)}`,
        drill: render(A('th', { id: t, f: 'drills' }), lang),
      }));
      const lowErrs = hasClocks ? revs.filter((r) => SERIOUS.has(r.classification) && clockAt(r.ply) != null && clockAt(r.ply) < lowLimit).length : 0;
      if (lessons.length < 3 && lowErrs >= 2) lessons.push({ title: t3('ls.timeTitle', {}, lang), text: t3('ls.timeText', { n: lowErrs }, lang), drill: t3('ls.timeDrill', {}, lang) });
      if (!lessons.length && worst && worst.best && worst.best.uci !== worst.uci) {
        const d = det(worst);
        lessons.push({ title: t3('ls.replayTitle', {}, lang),
          text: t3('ls.replayText', { move: mvAt(worst.ply), best: worst.best.san, line: { fen: d.fenAfter, sans: (d.afterSans || []).slice(0, 4) } }, lang),
          drill: render(A('stepReplay', { move: mvAt(worst.ply) }), lang) });
      }
      const missedGifts = gifts.filter((g) => !g.used);
      if (lessons.length < 3 && missedGifts.length && !cost.has('missed-chance')) {
        lessons.push({ title: t3('ls.giftTitle', {}, lang), text: t3('ls.giftText', { n: missedGifts.length, move: mvAt(missedGifts[0].ply) }, lang),
          drill: render(A('th', { id: 'missed-chance', f: 'drills' }), lang) });
      }

      return { summary, headline, story, opening, evals, keyMoments: moments, timeNotes, patterns, lessons, record };
    },
  });
}
