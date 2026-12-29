// Meaning Ladder: screens, routing and events.
//
// Routes live in the URL hash so the static site needs no server:
//   #/            home
//   #/game/12         daily game #12 (one ladder a day since oneLevelFrom)
//   #/game/12/2       ladder 2 of an early three-ladder day (old .../easy|medium|hard links redirect)
//   #/archive     previous games
//   #/compound        today's compound ladder (the second daily game)
//   #/compound/12     day #12's compound ladder
// For testing: ?today=YYYY-MM-DD pretends it's that date (local view only).

import { FIRST_DAY, ladderFor, loadConfig, loadDailyPuzzle, loadLadder, migrateStorage, readyFor, savedCompound, savedGame, savedResults, store } from "./data.js";
import {
  addDays, computeStats, localDateStr, rankFill, stairStep, triedOrder, medalFor, pointsFor, resultPoints, shareSquares, shareText,
  classicLabel, isClassicDay, newestEra, playedDates, rulesNoticeDue, rulesNoticeText, betterMedal, resultMedal, scoreOf,
  finishedPath, linkedGame, recapSteps, linkedHint, linkedRung, linkedStart, linkedSubmit, bandLabel, missReason, rankBand, shownLetters,
} from "./logic.js";
import { ICONS as PHOSPHOR } from "./icons.js";
import { playCompound } from "./compound.js";
import { chainRank, dailyLevels, gameNumber, rulesFor } from "./seeded.js";

const app = document.getElementById("app");

const debugToday = new URLSearchParams(location.search).get("today");
const today = () => (/^\d{4}-\d{2}-\d{2}$/.test(debugToday ?? "") ? debugToday : localDateStr());

// ------------------------------------------------------------ tiny DOM helper
// h("p", { class: "x", onClick: fn }, "text", childNode) -> <p class="x">text…</p>
// Builds real nodes (never innerHTML), so no text can be interpreted as HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// The logo is the one custom mark (a plain geometric ladder in our palette).
// Every UI glyph comes from the Phosphor icon library (js/icons.js).
const LOGO = '<svg viewBox="0 0 52 52" aria-hidden="true"><rect width="52" height="52" rx="14" fill="var(--accent)"/><path d="M17 42V10M35 42V10" stroke="var(--accent-text)" stroke-width="3.5" stroke-linecap="round"/><path d="M17 34h18" stroke="var(--far)" stroke-width="4" stroke-linecap="round"/><path d="M17 26h18" stroke="var(--mid)" stroke-width="4" stroke-linecap="round"/><path d="M17 18h18" stroke="var(--near)" stroke-width="4" stroke-linecap="round"/></svg>';
function icon(name, cls) {
  const tpl = document.createElement("template");
  tpl.innerHTML = name === "logo" ? LOGO : PHOSPHOR[name]; // constant markup, never user text
  const svg = tpl.content.firstElementChild;
  if (cls) svg.setAttribute("class", cls);
  return svg;
}

// Medal badge: a Phosphor glyph on a tinted disc. Emoji medals look different
// on every OS (and sometimes not at all), so the UI draws its own.
function medalBadge(medalId, size = "lg") {
  const glyph = { finished: "flag-checkered", gaveUp: "compass" }[medalId] ?? "medal";
  return h("span", { class: `medal-badge medal-${medalId} size-${size}`, "aria-hidden": "true" }, icon(glyph));
}

// ------------------------------------------------------------ dates
const fmt = (dateStr, opts) => {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
};
const longDate = (s) => fmt(s, { weekday: "long", month: "long", day: "numeric" });
const shortDate = (s) => fmt(s, { weekday: "short", month: "short", day: "numeric" });

function gameNumberOrNull(dateStr, config) {
  try { return gameNumber(dateStr, config.launchDate); } catch { return null; }
}
const dateOfGame = (n, config) => addDays(config.launchDate, n - 1);

// ------------------------------------------------------------ saved results
// Players never see a difficulty: early three-ladder days name ladders by position.
const ladderName = (levels, lv) => `Ladder ${levels.indexOf(lv) + 1}`;
const gameHref = (n, levels, lv) => (levels.length < 2 ? `#/game/${n}` : `#/game/${n}/${levels.indexOf(lv) + 1}`);
const OTHER_GAME = "https://pasapas.vercel.app/";
const WORDTOMIND = "https://wordtomind.vercel.app/";
const FLOODLIGHT = "https://floodlight-trivia.vercel.app/";
const resultKey = (date, level) => `${date}:${level}`;
const getResults = savedResults;
function saveResult(date, state) {
  const results = getResults();
  results[resultKey(date, state.puzzle.level)] = {
    status: state.status, steps: state.path.length - 1, par: state.puzzle.par,
    moves: state.moves, hints: state.hints, playedOn: today(),
    // Lets a ladder started before midnight and solved after it still count
    // for its own day's streak (see countsForStreak in logic.js).
    startedOn: state.startedOn ?? null,
  };
  store.set("results", results);
}

// One entry per daily level of a day: its saved result and whether it's in progress.
function dayLevels(config, date, results) {
  return dailyLevels(config, date).map((level) => {
    const r = results[resultKey(date, level)];
    return { level, r, inProgress: !r && Boolean(store.get(`game:${date}:${level}`)) };
  });
}

// The best medal earned on any level that day, or null. Compares medals, not
// moves over par: a capped gold-pace solve is only silver.
function bestMedal(levels) {
  const wins = levels.filter((x) => x.r?.status === "won");
  if (!wins.length) return null;
  return wins.map((x) => resultMedal(x.r)).reduce(betterMedal);
}

// The first level of a day that isn't finished yet (where a plain #/game/N goes).
function nextLevel(config, date, results, after = null) {
  const levels = dailyLevels(config, date);
  const order = after ? [...levels.slice(levels.indexOf(after) + 1), ...levels] : levels;
  return order.find((lv) => lv !== after && !results[resultKey(date, lv)]) ?? null;
}

// ------------------------------------------------------------ dialogs
function openDialog(title, body, actions = [["Close", null]]) {
  const dlg = h("dialog", { "aria-labelledby": "dlg-title" },
    // Focus the title, not the first button: showModal() would otherwise
    // focus Close and scroll a long dialog to its bottom.
    h("h2", { id: "dlg-title", tabindex: "-1", autofocus: true }, title),
    body,
    // An action's optional 4th item is a check: false keeps the dialog open.
    h("div", { class: "dialog-actions" }, actions.map(([label, fn, primary, check]) =>
      h("button", {
        class: primary ? "btn" : "btn btn-quiet",
        onClick: () => { if (check && !check()) return; dlg.close(); fn?.(); },
      }, label))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  dlg.scrollTop = 0;
  return dlg;
}

// How to play.
function showHelp() {
  store.set("seenHelp", true);
  // Four rules, nothing else: players who read a long list still got lost.
  openDialog("How to play", h("div", {},
    h("ol", { class: "rules" },
      h("li", {}, "Get from the ", h("b", {}, "start"), " word to the ", h("b", {}, "goal"), ", one rung at a time."),
      h("li", {}, "Each rung shows a ", h("b", {}, "clue"), " for the next word, like “A kind of dog” or “5 letters, starts with T”. A word counts if it fits the clue and gets you one rung closer to the goal. Its plural counts too."),
      h("li", {}, "A wrong word costs a ", h("b", {}, "move"), ". Typos and repeats are free."),
      h("li", {}, "A ", h("b", {}, "hint"), " shows a letter of the next word (never the first) for one move; the last hint plays the word. Every word and hint is a move: finish in ",
        h("b", {}, "par"), " for gold.")),
    h("p", { class: "sub example-caption" }, "Example: after dog, the clue says “Dog is a kind of this”. “cat”? Not it, one move. “animal”: yes."),
    h("p", { class: "sub example-caption" }, "A new ladder every day."))
  );
}

// The one pop-up on load. Newcomers get How to play (it already teaches
// today's rules, so the "New rules" notice is marked seen for them).
// Returning players who played under an older era get a one-time notice
// when a new era starts. Never both: two stacked dialogs on load is noise.
async function showIntro() {
  const newcomer = !store.get("seenHelp");
  if (newcomer) showHelp();
  let config;
  try { config = await loadConfig(); } catch { return; }
  const newest = newestEra(config);
  if (!newest) return;
  const seenKey = `seenRules:${newest.from}`;
  if (newcomer) {
    // Only once the era has begun: a player who starts the day before the
    // change still learns the old rules first and needs the notice later.
    if (today() >= newest.from) store.set(seenKey, true);
    return;
  }
  const dates = playedDates(getResults(), store.keys("game:"));
  if (!rulesNoticeDue(config, today(), dates, store.get(seenKey))) return;
  store.set(seenKey, true);
  const day = (s) => fmt(s, { month: "long", day: "numeric" });
  openDialog("New rules", h("p", {}, rulesNoticeText(config, day)), [["Got it", null, true]]);
}

// Both games ask first: giving up ends the day's ladder and can't be undone.
function confirmGiveUp(yes, no) {
  openDialog("Give up?", h("p", {}, "We'll show you a way up. This ends the ladder."),
    [["Keep playing", no], ["Give up", yes, true]]);
}

function showStats() {
  openDialog("Statistics", h("div", {}, statsRow(computeStats(getResults(), today()))));
}

function statsRow(s) {
  const stat = (value, label) => h("div", { class: "stat" }, h("b", {}, value), h("span", {}, label));
  return h("div", { class: "stats-row" },
    stat(s.played, "Played"),
    stat(`${s.winPct}%`, "Win %"),
    stat(s.currentStreak, "Streak"),
    stat(s.avgOverPar == null ? "-" : `+${s.avgOverPar.toFixed(1)}`, "Avg over par"));
}

// ------------------------------------------------------------ router
let routeToken = 0;          // bumps on every navigation; stale async work checks it
let cleanups = [];           // timers etc. owned by the current screen

async function route() {
  const token = ++routeToken;
  cleanups.forEach((fn) => fn());
  cleanups = [];
  document.querySelectorAll("dialog").forEach((d) => d.close());
  // Whatever goes wrong while a screen opens ends in words, never in an endless "Loading".
  try {
    await openScreen(location.hash || "#/");
  } catch (err) {
    console.error(err);
    if (token === routeToken) render(topbar("meaning ladder"),
      h("p", { class: "boot" }, "Couldn't load this screen. Check your connection and reload."));
  }
}

function openScreen(hash) {
  let m; // game numbers have at most 5 digits: a longer one has no date and would show "Invalid Date"
  if ((m = hash.match(/^#\/game\/(\d{1,5})\/([1-3]|easy|medium|hard)$/))) return showGame(Number(m[1]), m[2]);
  if ((m = hash.match(/^#\/game\/(\d{1,5})$/))) return openDay(Number(m[1]));
  if (hash === "#/archive") return showArchive();
  if (hash.startsWith("#/practice")) return location.replace("#/"); // old Unlimited links
  if ((m = hash.match(/^#\/compound(?:\/(\d{1,5}))?$/))) return showCompound(m[1] && Number(m[1]));
  return showHome();
}

// A plain day link (old shares, the calendar) opens the first unfinished level.
// A one-ladder day opens in place, so the URL doesn't name its level.
async function openDay(n) {
  const config = await loadConfig();
  const date = dateOfGame(n, config);
  const levels = dailyLevels(config, date);
  if (levels.length === 1) return showGame(n, levels[0]);
  location.replace(gameHref(n, levels, nextLevel(config, date, getResults()) ?? levels[0]));
}

function render(...nodes) {
  app.replaceChildren(...nodes.filter(Boolean)); // skip optional parts (null/false)
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------ archive days
// One past day: its date, then both games side by side, each with its status.
function archiveDay(date, config, results) {
  const num = gameNumber(date, config.launchDate);
  const levels = dayLevels(config, date, results);
  const solved = levels.filter((x) => x.r?.status === "won").length;
  const medal = bestMedal(levels);
  const one = levels.length === 1 ? levels[0] : null;
  const mSub = medal && one ? medal.label : levels.length > 1 && solved ? `${solved} of ${levels.length} solved`
    : levels.some((x) => x.r) ? "Gave up" : levels.some((x) => x.inProgress) ? "In progress" : "Play";
  const cs = compoundStatus(date);
  const classic = classicLabel(config, date);
  const game = (cls, href, name, sub, badge) => h("a", { class: `level-btn${cls ? " solved" : ""}`, href,
    "aria-label": `${name}, ${longDate(date)}${classic ? `, ${classic}` : ""}: ${sub}` },
    h("b", {}, name), h("span", { class: "with-badge" }, badge, sub));
  return h("li", { class: "day" },
    h("p", { class: "day-date" }, h("b", {}, `#${num}`), ` ${shortDate(date)}`),
    h("div", { class: "levels two" },
      game(solved, `#/game/${num}`, "Meaning", mSub, medal ? medalBadge(medal.id, "xs") : null),
      game(cs.solved, `#/compound/${num}`, "Compound", cs.cta === "Play" ? "Play" : cs.sub.replace("Solved in ", ""), null)));
}

// ------------------------------------------------------------ home screen
// Today's one ladder as a full-width row: its status on the left, the action on
// the right.
function todayRow(n, { r, inProgress }) {
  const medal = r?.status === "won" ? resultMedal(r) : null;
  const name = "Meaning ladder";
  const sub = medal ? `${scoreOf(r)} moves · ${resultPoints(r)} pts` : r ? "Gave up" : inProgress ? "In progress" : "Each step is close in meaning";
  const action = medal ? h("span", { class: "with-badge" }, medalBadge(medal.id, "xs"), medal.label)
    : h("span", { class: `cta${r ? " quiet" : ""}` }, r ? "See route" : inProgress ? "Resume" : "Play");
  return h("a", { class: `today-btn${medal ? " solved" : ""}`, href: `#/game/${n}`,
    "aria-label": `${name}: ${medal ? `solved, ${medal.label}, ${sub}` : r ? "gave up, see the route" : inProgress ? "resume" : "play"}` },
    h("span", { class: "today-text" }, h("b", {}, name), h("span", {}, sub)), action);
}

const newTab = () => h("span", { class: "visually-hidden" }, " (opens in a new tab)");

async function showHome() {
  document.title = "Meaning Ladder";
  const token = routeToken;
  const config = await loadConfig();
  if (token !== routeToken) return;

  const t = today();
  const n = gameNumberOrNull(t, config);
  const results = getResults();
  // A button per daily level today (one since oneLevelFrom): each shows its own status.
  const todayLevels = n && dayLevels(config, t, results);
  const levelButtons = n && (todayLevels.length === 1 ? todayRow(n, todayLevels[0]) : h("div", { class: "levels", role: "group",
    "aria-label": todayLevels.length > 1 ? "Today's ladders" : "Today's ladder" },
    todayLevels.map(({ level, r, inProgress }) => {
      const medal = r?.status === "won" ? resultMedal(r) : null;
      const status = medal ? `${scoreOf(r)} moves · ${resultPoints(r)} pts` : r?.status === "gaveUp" ? "Gave up" : inProgress ? "Resume" : "Play";
      const name = ladderName(todayLevels.map((x) => x.level), level);
      return h("a", { class: `level-btn${medal ? " solved" : ""}`, href: gameHref(n, todayLevels.map((x) => x.level), level),
        "aria-label": `${name} ladder: ${medal ? `solved, ${medal.label}` : status}` },
        h("b", {}, name),
        h("span", { class: "with-badge" }, medal ? medalBadge(medal.id, "xs") : null, status));
    })));

  // The day's second game: pick either, or play both.
  const cs = compoundStatus(t);
  const compoundRow = n && h("a", { class: `today-btn${cs.solved ? " solved" : ""}`, href: "#/compound",
    "aria-label": `Today's compound ladder: ${cs.sub}` },
    h("span", { class: "today-text" }, h("b", {}, "Compound ladder"),
      h("span", {}, cs.sub === "Not started" ? "Each step joins two words, like patchwork" : cs.sub)),
    h("span", { class: `cta${cs.over ? " quiet" : ""}` }, cs.cta));

  const daily = h("section", { class: "card daily-card", "aria-labelledby": "daily-title" },
    h("div", { class: "card-row" },
      h("div", {},
        h("h2", { id: "daily-title" }, n ? `Daily ladder #${n}` : "Daily ladder"),
        h("p", { class: "sub" }, longDate(t))),
      ),
    !n && h("p", { class: "note" },
      `Game #1 arrives on ${longDate(config.launchDate)}.`),
    levelButtons,
    compoundRow);

  render(
    h("header", { class: "home-head" },
      icon("logo", "logo"),
      h("h1", {}, "meaning ladder"),
      h("p", { class: "tagline" }, "Climb from one word to another")),
    daily,
    h("a", { class: "btn btn-quiet btn-wide home-archive", href: "#/archive" }, "Previous games"),
    // Our other daily word game, black and orange so it stands out.
    h("a", { class: "btn btn-wide other-game-link", href: OTHER_GAME, target: "_blank", rel: "noopener" },
      "Play pasApas, our other word game", newTab()),
    // Our third game: a quiet button, so pasApas stays the one that stands out.
    h("a", { class: "btn btn-quiet btn-wide other-game-quiet", href: WORDTOMIND, target: "_blank", rel: "noopener" },
      "Play wordToMind, our daily word race", newTab()),
    h("a", { class: "btn btn-quiet btn-wide other-game-quiet", href: FLOODLIGHT, target: "_blank", rel: "noopener" },
      "Play Floodlight, our daily hot seat", newTab()),
    h("footer", { class: "home-foot" },
      h("button", { class: "link-btn", onClick: () => showHelp() }, "How to play"),
      h("button", { class: "link-btn", onClick: showStats }, "Statistics")),
    // Plain words for people (and search engines) who don't know the game yet.
    h("p", { class: "about" }, "Meaning Ladder is a free daily word puzzle. ",
      "Climb from the start word to the goal one step at a time, each word close in meaning to the last. ",
      "There is a new ladder every day, and you can play past days any time."),
    // ConceptNet's license (CC BY-SA 4.0) asks for credit wherever it's used.
    h("p", { class: "credits" }, "Word links from ",
      h("a", { href: "https://conceptnet.io", rel: "noopener" }, "ConceptNet 5.7"), ", CC BY-SA 4.0."));

  showIntro();                                      // the only pop-up on load
  setTimeout(() => loadLadder().catch(() => {}), 300); // warm the 0.8 MB word map
}

// ------------------------------------------------------------ archive screen
async function showArchive() {
  document.title = "Previous games \u00b7 Meaning Ladder";
  const token = routeToken;
  const config = await loadConfig();
  if (token !== routeToken) return;
  const t = today();
  const results = getResults();
  if (gameNumberOrNull(t, config) === null) {
    render(topbar("Previous games"),
      h("p", { class: "boot" }, `No games yet. Game #1 is on ${longDate(config.launchDate)}.`));
    return;
  }

  // Past days, newest first, grouped by month; today lives on the home screen.
  const months = [];
  for (let d = addDays(t, -1); d >= config.launchDate && d >= FIRST_DAY; d = addDays(d, -1)) {
    const month = fmt(d, { month: "long", year: "numeric" });
    if (months.at(-1)?.month !== month) months.push({ month, days: [] });
    months.at(-1).days.push(archiveDay(d, config, results));
  }
  if (!months.length) {
    render(topbar("Previous games"), h("p", { class: "boot" }, "No past games yet: today's are on the home screen."));
    return;
  }
  // Once a new era starts, older days still play by their own rules; say so
  // up front so a top-100 archive day doesn't feel like a bug.
  const newest = newestEra(config);
  const before = newest && addDays(newest.from, -1);
  const classicNote = newest && t >= newest.from && isClassicDay(config, FIRST_DAY) && h("p", { class: "archive-note" },
    `Games before ${fmt(newest.from, { month: "long", day: "numeric" })} use classic rules: `
    + `each step may be any of the previous word's ${rulesFor(config, before).stepLimit} closest words.`);
  render(topbar("Previous games"), classicNote, ...months.map(({ month, days }) =>
    h("section", { class: "month", "aria-label": month }, h("h2", {}, month), h("ol", { class: "days" }, days))));
}

// #/compound is today's; #/compound/N is day N's, numbered like the daily ladder.
async function showCompound(n) {
  const token = routeToken;
  const config = await loadConfig();
  if (token !== routeToken) return;
  const date = n ? dateOfGame(n, config) : today();
  const num = gameNumberOrNull(date, config);
  const header = () => topbar(num && date !== today() ? `compound #${num}` : "compound ladder");
  document.title = `Compound ladder${num ? ` #${num}` : ""} \u00b7 Meaning Ladder`;
  if (date < FIRST_DAY) return location.replace("#/"); // November's games are gone
  if (date > today() || !num) {
    render(header(), h("p", { class: "boot" }, `That compound ladder isn't out yet.`));
    return;
  }
  render(header(), skeleton());
  await playCompound(app, { date, num, store, header, live: () => token === routeToken, confirm: confirmGiveUp, shareBtn, countdown: makeCountdown() });
}

// A day's compound ladder as a row: status text and the action.
function compoundStatus(date) {
  const c = savedCompound(date);
  const solved = Boolean(c?.over && !c.gaveUp);
  const sub = c?.over ? (c.gaveUp ? "Gave up" : `Solved in ${c.path.length - 1} compounds`) : c?.path?.length > 1 ? "In progress" : "Not started";
  return { solved, over: Boolean(c?.over), sub, cta: c?.over ? "See route" : c?.path?.length > 1 ? "Resume" : "Play" };
}

function topbar(title, menu = null) {
  return h("header", { class: "topbar" },
    h("a", { class: "icon-btn", href: "#/", "aria-label": "Back to home" }, icon("arrow-left")),
    h("h1", {}, title),
    menu ?? h("span"));
}

// ------------------------------------------------------------ game screen
// state.rungs[k] holds rung k's wrong words and hints (see linkedStart).
// startedOn: the day it was opened, so finishing it after midnight still
// counts for the streak of the day it belongs to.
const newState = (puzzle) => ({ ...linkedStart(puzzle), startedOn: today() });

// Placeholder shaped like the game screen, shown while the 4.7 MB map downloads.
function skeleton() {
  return h("div", { class: "skeleton", role: "status" },
    h("span", { class: "visually-hidden" }, "Loading the word map"),
    h("div", { class: "sk sk-line" }),
    h("div", { class: "sk sk-pills" }),
    h("div", { class: "sk sk-input" }),
    [62, 44, 30].map((w) => h("div", { class: "sk sk-bar", style: `--w:${w}%` })),
    h("p", { class: "sk-note", "aria-hidden": "true" }, "Loading the word map"));
}

async function showGame(n, level) {
  const token = routeToken;
  render(topbar("meaning ladder"), skeleton());

  let ladder;
  try {
    ladder = await loadLadder();
  } catch (err) {
    console.error(err);
    if (token === routeToken) render(topbar("meaning ladder"),
      h("p", { class: "boot" }, "Couldn't load the word map. Check your connection and reload."));
    return;
  }
  if (token !== routeToken) return;
  const { config } = ladder;

  const date = dateOfGame(n, config);
  if (date < FIRST_DAY) return location.replace("#/"); // November's games are gone
  if (n < 1 || date > today()) {
    render(topbar("meaning ladder"), h("p", { class: "boot" }, `That game isn't out yet. It unlocks on ${longDate(date)}.`));
    return;
  }
  // The URL never names a difficulty: old .../hard links and position numbers both
  // land on the canonical #/game/N (or #/game/N/2 on a three-ladder day).
  const levels = dailyLevels(config, date);
  if (/^\d$/.test(level)) level = levels[level - 1];
  if (!levels.includes(level)) level = levels[0];
  if (location.hash !== gameHref(n, levels, level)) return location.replace(gameHref(n, levels, level));
  const saveKey = `game:${date}:${level}`;
  // A saved game keeps its own puzzle, so a refresh can never swap it.
  let state = savedGame(saveKey, ladder.index);
  try {
    if (!state) { // none yet, a damaged one, or a save from the old rules
      state = newState(await loadDailyPuzzle(ladder, date, level));
    }
    await readyFor(ladder, state.puzzle); // top-100-era games wait for the rest of the word map
  } catch (err) {
    console.error(err);
    if (token === routeToken) render(topbar("meaning ladder"),
      h("p", { class: "boot" }, "Couldn't load the word map. Check your connection and reload."));
    return;
  }
  if (token !== routeToken) return;
  gameView(ladderFor(ladder, state.puzzle), state, saveKey, date); // that puzzle's rules
}

// ------------------------------------------------------------ shared game-screen parts

// The game menu (three dots). items: [label, fn, enabled()]; `enabled` is
// read each time the menu opens. Its document listeners end with the screen.
function gameMenu(items) {
  const menuBtn = h("button", { class: "icon-btn", "aria-label": "Menu", "aria-haspopup": "true",
    "aria-expanded": "false", "aria-controls": "game-menu" }, icon("dots-three"));
  const menu = h("div", { class: "menu", id: "game-menu", role: "menu", hidden: true });
  const wrap = h("div", { class: "menu-wrap" }, menuBtn, menu);
  function openMenu(open) {
    menu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      menu.replaceChildren(...items.map(([text, fn, enabled]) =>
        h("button", { role: "menuitem", disabled: !enabled(), onClick: () => { openMenu(false); fn(); } }, text)));
      menu.querySelector("button:not(:disabled)")?.focus();
    }
  }
  menuBtn.addEventListener("click", () => openMenu(menu.hidden));
  // role="menu" promises arrow keys to screen-reader and keyboard players.
  menu.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...menu.querySelectorAll("button:not(:disabled)")];
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  });
  const onDocClick = (e) => { if (!wrap.contains(e.target)) openMenu(false); };
  const onKey = (e) => { if (e.key === "Escape" && !menu.hidden) { openMenu(false); menuBtn.focus(); } };
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKey);
  cleanups.push(() => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onKey);
  });
  return wrap;
}

// Ladder 1 | 2 | 3 on early three-ladder days; solved ones carry their medal. Rebuilt on
// every update, so a medal appears the moment you win. Hidden for one level.
function renderLevelSwitcher(el, { date, level, levels, href }) {
  const results = getResults();
  el.hidden = levels.length < 2;
  el.replaceChildren(...levels.map((lv) => {
    const r = results[resultKey(date, lv)];
    const medal = r?.status === "won" ? resultMedal(r) : null;
    return h("a", { class: `level-btn${lv === level ? " current" : ""}`, href: href(lv),
      "aria-current": lv === level ? "page" : null,
      "aria-label": `${ladderName(levels, lv)}${medal ? `, solved, ${medal.label}` : ""}` },
      medal ? medalBadge(medal.id, "xs") : null, ladderName(levels, lv));
  }));
}

// "Next ladders in hh:mm:ss". Returns a function that builds a fresh line;
// each call stops the previous timer (the result card is rebuilt on every
// update), and leaving the screen stops the last one.
function makeCountdown() {
  let timer = null;
  cleanups.push(() => clearInterval(timer));
  return () => {
    const el = h("p", { class: "countdown", role: "timer", "aria-live": "off" }); // inside a live region: without "off" it is read out every second
    // Real clock on purpose (even with ?today=). The next local midnight is fixed once: worked out again on every
    // tick, it would always be a day away and never arrive.
    const start = new Date();
    const midnight = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    const tick = () => {
      const ms = midnight - new Date();
      if (ms <= 0) { el.replaceChildren("New ladders are ready! ", h("a", { href: "#/" }, "Play them")); return; }
      const sec = Math.floor(ms / 1000);
      const pad = (x) => String(x).padStart(2, "0");
      el.replaceChildren("Next ladders in ", h("b", {}, `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`));
    };
    tick();
    clearInterval(timer); // never stack two timers
    timer = setInterval(tick, 1000);
    return el;
  };
}

// Copy a result to the clipboard, or show it in a selectable box: the
// Clipboard API needs HTTPS plus permission.
async function copyShare(text, toast) {
  try {
    await navigator.clipboard.writeText(text);
    toast.textContent = "Copied to clipboard!";
  } catch {
    const box = h("textarea", { rows: "3", readonly: true, class: "share-box", "aria-label": "Result to copy" }, text);
    toast.replaceChildren("Copy this:", box);
    box.select();
  }
}

// text(): built on the click, so it always tells the final result.
const shareBtn = (text, toast) =>
  h("button", { class: "btn", onClick: () => copyShare(text(), toast) }, icon("share-network", "btn-icon"), "Share result");

// ------------------------------------------------------------ the game
// Each rung shows a clue for the next word (see
// linkedSubmit in logic.js). Any word that fits it and is one rung closer
// counts; wrong real words go to the Tried list, ranked by chainRank.
function gameView(ladder, state, saveKey, date) {
  const { puzzle } = state;
  // The graph is the source of truth: if a puzzle file's par disagrees with
  // the real shortest path, trust the BFS (and say so in the console).
  let game = linkedGame(ladder, puzzle);
  const truePar = game.dist[ladder.index.get(puzzle.start)];
  if (truePar > 0 && truePar !== puzzle.par) {
    console.warn(`Puzzle file says par ${puzzle.par}, but the shortest path is ${truePar}.`);
    puzzle.par = truePar;
    game = linkedGame(ladder, puzzle);
  }
  // The game number always comes from the date and the current launch date,
  // never from a saved copy (saves made before a launch-date change are stale).
  puzzle.gameNumber = gameNumber(date, ladder.config.launchDate);
  const level = puzzle.level ?? "medium";
  const label = `#${puzzle.gameNumber}`;
  const levelHref = (lv) => gameHref(puzzle.gameNumber, dailyLevels(ladder.config, date), lv);
  // A daily file's route can come with a reason per step (AI-checked).
  const reasons = game.route && Array.isArray(puzzle.reasons) && puzzle.reasons.length === puzzle.par
    ? puzzle.reasons.map(String) : null;

  let error = null;      // a free rejection (typo, unknown word, repeat)
  let note = null;       // "Counted as truck."
  let missed = null;     // the wrong word just tried and why: { word, text }
  let justMissed = false;
  let justSolved = -1;   // rung to animate once
  const countdown = makeCountdown();
  const save = () => store.set(saveKey, state);
  if (state.status === "playing") save();
  const rungNow = () => state.path.length - 1;

  const status = h("p", { class: "status" });
  // The clue is read out when it changes; focus stays in the input.
  const clue = h("p", { class: "clue", "aria-live": "polite" });
  const switcher = h("nav", { class: "levels compact", "aria-label": "Ladders" });
  const input = h("input", { id: "guess", type: "text", autocomplete: "off", autocapitalize: "none",
    autocorrect: "off", spellcheck: "false", enterkeyhint: "go", maxlength: "30" });
  const form = h("form", { class: "guess", onSubmit: (e) => { e.preventDefault(); submit(); } },
    h("label", { for: "guess", class: "visually-hidden" }, "Next word"), h("span", { class: "field" }, input),
    h("button", { type: "submit", class: "btn go" }, "Go"));
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  const tried = h("section", { class: "tried", hidden: true, "aria-label": "Wrong words for this rung" });
  const win = h("section", { class: "card win", hidden: true, "aria-live": "polite" });
  const ladderEl = h("ol", { class: "ladder", "aria-label": `Ladder from ${puzzle.start} up to ${puzzle.goal}` });
  const hintBtn = h("button", { class: "btn btn-quiet", onClick: hint, }, "Hint (costs 1 move)");
  const actions = h("div", { class: "actions" }, hintBtn);

  const menuWrap = gameMenu([
    ["Hint", hint, () => state.status === "playing"],
    ["Give up", askGiveUp, () => state.status === "playing"],
    ["How to play", showHelp, () => true],
    ["Statistics", showStats, () => true],
    ["Previous games", () => { location.hash = "#/archive"; }, () => true],
  ]);

  render(topbar(`Game ${puzzle.gameNumber}`, menuWrap),
    switcher, status, clue, win, ladderEl, feedback, form, tried, actions); // chips under the input: a miss never moves it

  // ---- actions
  function submit() {
    if (state.status !== "playing") return;
    const k = rungNow();
    const { planned } = linkedRung(game, state);
    const res = linkedSubmit(game, state, input.value);
    error = note = missed = null;
    if (res.ok) {
      note = res.note ?? null;
      justSolved = k;
      input.value = "";
    } else if (res.wrong) {
      state.rungs[k].misses.at(-1).rank = chainRank(ladder, planned, ladder.index.get(res.word)) ?? "?";
      missed = { word: res.word, text: missReason(res.why, res.word, state.path.at(-1), puzzle.goal) };
      justMissed = true;
      input.select();
    } else {
      error = res.error; // free: no move
      input.select();
    }
    after();
  }

  function hint() {
    if (state.status !== "playing") return;
    const k = rungNow();
    linkedHint(game, state);
    if (rungNow() > k) justSolved = k;
    error = note = missed = null;
    after();
    input.focus();
  }

  function after() {
    if (state.status === "won") saveResult(date, state);
    save();
    update();
  }

  function askGiveUp() {
    confirmGiveUp(() => {
      state.status = "gaveUp";
      saveResult(date, state);
      save();
      update();
    }, () => input.focus());
  }

  // ---- rendering
  const srOnly = (text) => h("span", { class: "visually-hidden" }, text);
  // Climbed rungs form a staircase: color and fill grow with height.
  const stair = (el, rung) => {
    const step = stairStep(rung, puzzle.par);
    el.classList.add("stair");
    el.style.setProperty("--stair-hue", step.hue);
    el.style.setProperty("--fill", `${step.fill}%`);
    return el;
  };

  // After giving up: the rest of the way from the last word, planned rung by rung.
  const wayUp = () => finishedPath(game, state);

  // Rows top (goal) to bottom (start). Path word k sits on rung k.
  function rows() {
    const playing = state.status === "playing";
    const cur = rungNow();
    const shown = playing ? state.path : wayUp();
    const out = [stair(h("li", { class: `bar${state.status === "won" ? " latest" : " goal-slot"}` },
      srOnly(`Rung ${puzzle.par}, the goal: `), h("span", {}, puzzle.goal, h("span", { class: "tag" }, "goal"))), puzzle.par)];
    for (let k = puzzle.par - 1; k >= 1; k--) {
      if (k <= cur || !playing) {
        const solved = k <= cur;
        out.push(stair(h("li", { class: `bar${solved ? " passed" : " ghost-word"}${justSolved === k - 1 ? " enter" : ""}` },
          srOnly(`Rung ${k}${solved ? "" : ", not found"}: `),
          h("span", {}, shown[k], solved ? null : h("span", { class: "tag" }, "answer"))), k));
        continue;
      }
      const next = k === cur + 1;
      out.push(h("li", { class: `rung${next ? " next" : ""}`, "aria-current": next ? "step" : null },
        srOnly(`Rung ${k}${next ? ", your next word" : ""}: `), h("span", { "aria-hidden": "true" }, "?")));
    }
    out.push(stair(h("li", { class: "bar passed" }, srOnly("Rung 0, the start: "),
      h("span", {}, puzzle.start, h("span", { class: "tag" }, "start"))), 0));
    justSolved = -1;
    return out;
  }

  function renderTried(k, playing) {
    const r = playing ? state.rungs[k] : null;
    tried.hidden = !r?.misses.length;
    if (tried.hidden) return;
    const latest = r.misses[r.misses.length - 1];
    tried.replaceChildren(
      h("span", { class: "tried-head" }, "Not it:"),
      h("ol", { class: "tchips" }, triedOrder(r.misses).map((m) => {
        const known = typeof m.rank === "number";
        return h("li", {
          class: `tchip${m === latest ? " latest" : ""}${m === latest && justMissed ? " enter" : ""}`,
          style: `--fill:${known ? rankFill(m.rank) : 0}%` }, m.word,
          h("span", { class: "tband", "aria-hidden": "true" }, ` · ${bandLabel(m.rank)}`),
          srOnly(`, ${rankBand(m.rank)}: ${known ? `#${m.rank} closest to the answer` : "not among the answer's closest words"}`));
      })));
    justMissed = false;
  }

  let clueShown = null; // rung, text and letters last drawn: redrawing re-announces the live region
  function renderClue(playing) {
    clue.hidden = !playing;
    if (!playing) return;
    const { k, clue: c, r } = linkedRung(game, state);
    const letters = r.hints ? shownLetters(game, state) : null;
    const key = `${k}|${c.text}|${letters?.join("")}`;
    if (key === clueShown) return;
    clueShown = key;
    clue.replaceChildren(h("span", { class: "clue-label" }, "Next word: "), h("b", {}, c.text),
      h("span", { class: "clue-letters", hidden: !letters },
        letters && [srOnly(", letters so far: "),
          h("span", { "aria-hidden": "true" }, letters.join(" ")),
          srOnly(letters.map((x) => (x === "_" ? "blank" : x)).join(" "))]));
  }

  function update() {
    const playing = state.status === "playing";
    const k = rungNow();
    status.textContent = `Par ${puzzle.par} · Moves ${state.moves}`;
    document.title = `#${puzzle.gameNumber} · Meaning Ladder`;
    form.hidden = feedback.hidden = actions.hidden = !playing;
    renderLevelSwitcher(switcher, { date, level, levels: dailyLevels(ladder.config, date), href: levelHref });
    renderClue(playing);
    ladderEl.replaceChildren(...rows());
    renderTried(k, playing);
    if (playing) {
      input.placeholder = `Word after ${state.path[k]}`;
      if (error) feedback.replaceChildren(h("p", { class: "error" }, error));
      else if (note) feedback.replaceChildren(h("p", { class: "muted" }, note));
      else if (missed) feedback.replaceChildren(h("p", { class: "miss" }, missed.text, srOnly(" It costs one move.")));
      else feedback.replaceChildren(); // the clue and the box already say what is wanted
    }
    renderWin();
  }

  function renderWin() {
    win.hidden = state.status === "playing";
    if (win.hidden) return;
    const won = state.status === "won";
    const moves = state.moves;
    const medal = won ? medalFor(moves, puzzle.par) : null;
    const toast = h("p", { class: "toast", role: "status" });
    const next = nextLevel(ladder.config, date, getResults(), level);
    win.replaceChildren(...[ // .filter(Boolean): replaceChildren(null) would print "null"
      medalBadge(won ? medal.id : "gaveUp", "lg"),
      h("h2", {}, won ? (medal.id === "finished" ? "You made it!" : `${medal.label}!`) : "Here's one way up"),
      h("p", { class: "result" }, won
        ? `${moves} move${moves === 1 ? "" : "s"}, par ${puzzle.par} · ${pointsFor(moves, puzzle.par)} pts`
        : `Par was ${puzzle.par}.`),
      won && note ? h("p", { class: "muted" }, note) : null,
      recap(won),
      puzzle.theme ? h("p", { class: "muted" }, `Today's theme: ${puzzle.theme}`) : null,
      h("div", { class: "btn-row" },
        h("button", { class: "btn", onClick: () => share(toast) }, icon("share-network", "btn-icon"), "Share result"),
        next ? h("a", { class: "btn btn-quiet", href: levelHref(next) }, `Play ${ladderName(dailyLevels(ladder.config, date), next)}`)
          : h("a", { class: "btn btn-quiet", href: "#/" }, "Home")),
      toast,
      countdown(),
    ].filter(Boolean));
  }

  // Every finished ladder: each step with its link (or the day's AI reason when
  // the path is the stored route), and, tapped open, the other words that worked.
  const HOW_TAG = { first: "first try", tries: "after tries", revealed: "revealed", shown: "shown" };
  function recap(won) {
    const path = finishedPath(game, state);
    const ai = reasons && path.length === puzzle.route.length && path.every((w, i) => w === puzzle.route[i]) ? reasons : null;
    return h("div", { class: "route" }, h("p", {}, won ? "Your climb, step by step:" : "One way up, step by step:"),
      h("ol", { class: "recap" }, recapSteps(game, state, path).map((s, k) => {
        const head = [h("b", {}, `${s.from} → ${s.to}`), ` · ${ai?.[k] ?? s.link ?? "close in meaning"}`,
          s.how && h("span", { class: "tband" }, ` · ${HOW_TAG[s.how]}`)];
        if (s.how === null) return h("li", {}, ...head);
        return h("li", {}, h("details", {}, h("summary", {}, ...head),
          h("p", { class: "muted" }, s.total ? `Also worked: ${s.others.join(", ")} (${s.total} in all)` : "No other word worked here.")));
      })));
  }

  async function share(toast) {
    const text = shareText({
      label, moves: state.moves, par: puzzle.par, gaveUp: state.status === "gaveUp",
      squares: shareSquares(state),
      url: location.origin + location.pathname,
    });
    await copyShare(text, toast);
  }

  update();
  if (state.status === "playing") input.focus();
  // First visit straight to a game (a shared link): explain the rules once,
  // same as the home screen does (or announce new rules to a returning player).
  showIntro();
}

// ------------------------------------------------------------ start
migrateStorage(); // one-time move of pre-levels saves to the per-level format
window.addEventListener("hashchange", route);
// A phone that slept through midnight still shows yesterday: redraw the home screen for the new day.
let drawnOn = today();
function redrawForNewDay() {
  if (document.hidden || today() === drawnOn) return;
  drawnOn = today();
  if (["", "#/"].includes(location.hash)) route();
}
document.addEventListener("visibilitychange", redrawForNewDay);
setInterval(redrawForNewDay, 30000); // a screen that never went dark gets no visibilitychange
route();

// Offline play and instant repeat visits (sw.js). Pages is always https;
// localhost counts as secure too. A failure here never affects the game.
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("Service worker not registered.", err));
  });
}
