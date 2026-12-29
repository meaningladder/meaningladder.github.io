// Compound Ladder, the second daily game (#/compound): get from the start to the
// goal by any chain of real compounds (pumpkin -> patch -> work: "pumpkin patch",
// "patchwork"). Any length counts; no par is shown. Data: data/compounds_v1.json
// (versioned and cached forever by sw.js: a rebuilt graph must ship as _v2).
import { fnv1a32, mulberry32 } from "./seeded.js";
import { hintOrder } from "./logic.js";
import { getFile, savedCompound } from "./data.js";

const FAMILIAR = 0.5; // per million: the hidden planned route only uses links at least this common
const SEP = [" ", "-", ""]; // open, hyphen, closed (OPEN/HYPHEN/CLOSED in build_compounds.py)

export function makeGraph(data) {
  const out = data.words.map(() => new Map()); // a -> Map(b -> [form, freq])
  const back = data.words.map(() => []);
  for (const [a, b, form, f] of data.next) {
    out[a].set(b, [form, f]);
    back[b].push(a);
  }
  return { words: data.words, index: new Map(data.words.map((w, i) => [w, i])), out, back };
}

// Steps left to the goal from every word, over every link (any real compound counts).
export function distTo(g, goal) {
  const dist = new Array(g.words.length).fill(Infinity);
  dist[goal] = 0;
  const queue = [goal];
  for (let q = 0; q < queue.length; q++) {
    for (const a of g.back[queue[q]]) {
      if (dist[a] === Infinity) { dist[a] = dist[queue[q]] + 1; queue.push(a); }
    }
  }
  return dist;
}

// A start and a goal `par` familiar links apart.
export function pickPuzzle(g, par, rand = Math.random) {
  for (let tries = 0; tries < 2000; tries++) {
    const start = Math.floor(rand() * g.words.length);
    const seen = new Map([[start, 0]]);
    let frontier = [start];
    for (let d = 1; d <= par && frontier.length; d++) {
      const next = [];
      for (const a of frontier) {
        for (const [b, [, f]] of g.out[a]) if (f >= FAMILIAR && !seen.has(b)) { seen.set(b, d); next.push(b); }
      }
      frontier = next;
    }
    if (!frontier.length) continue;
    const goal = frontier[Math.floor(rand() * frontier.length)];
    const dist = distTo(g, goal);
    if (dist[start] === par) return { start, goal, par, dist };
  }
  return null;
}

// Everyone gets the same ladder on the same date: 3 to 5 familiar links apart.
export function dailyPuzzle(g, date) {
  const rand = mulberry32(fnv1a32(`compound:${date}`));
  return pickPuzzle(g, 3 + Math.floor(rand() * 3), rand);
}

// "ok" (a real compound that can still lead to the goal), "deadend" (real, but
// no route from it reaches the goal), "repeat", "nolink", "unknown".
export function judge(g, dist, path, word) {
  const b = g.index.get(word);
  if (b === undefined) return "unknown";
  if (path.includes(b)) return "repeat";
  if (!g.out[path.at(-1)].has(b)) return "nolink";
  return dist[b] === Infinity ? "deadend" : "ok";
}

export const joined = (g, a, b) => g.words[a] + SEP[g.out[a].get(b)[0]] + g.words[b];

// How close a word is, as a feeling rather than a count: [label, tone class, bar fill %].
export function warmth(d) {
  if (d === 0) return ["there", "tone-near", 100];
  const fill = Math.max(8, 100 - d * 18); // every step closer fills the bar more
  if (d === 1) return ["hot", "tone-near", fill];
  if (d === 2) return ["warm", "tone-mid", fill];
  if (d <= 4) return ["cool", "tone-far", fill];
  if (d < Infinity) return ["cold", "tone-cold", fill];
  return ["dead end", "tone-cold", 0];
}

// "warmer", "colder" or "no closer" for a move from distance a to distance b.
export const trend = (a, b) => (b < a ? "warmer" : b > a ? "colder" : "no closer");

// The most familiar ways one step closer.
export const nextSteps = (g, dist, cur) =>
  [...g.out[cur]].filter(([b]) => dist[b] === dist[cur] - 1).sort((x, y) => y[1][1] - x[1][1]).map(([b]) => b);

// Hints show letters, never the whole word: up to 3 a step, fewer for short words.
// The first letter is never shown, as in the meaning ladder.
export const maxHints = (word) => Math.min(3, word.length - 1);
export function hintMask(word, n) {
  const shown = new Set(hintOrder(word).slice(0, Math.min(n, maxHints(word))));
  return [...word].map((c, i) => (shown.has(i) ? c : "_")).join(" ");
}

// Spoiler-free share text: one square per compound, by how close it got to the goal, and no words.
const SQUARE = { hot: "🟩", warm: "🟨", there: "✅" };
export function shareText({ num, dists, gaveUp = false, url }) {
  if (gaveUp) return `Compound Ladder #${num}\nGave up\n${url}`;
  const n = dists.length;
  return `Compound Ladder #${num}\n${n} compound${n === 1 ? "" : "s"}\n${dists.map((d) => SQUARE[warmth(d)[0]] ?? "⬜").join("")}\n${url}`;
}

// ------------------------------------------------------------ page
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

let graph = null; // loaded once per visit

// Today's compound ladder, saved per date as words so a refresh keeps it.
// header(): the screen's top bar; live(): false once the user has navigated away;
// confirm(yes, no): asks before the ladder ends; num: the day's number;
// shareBtn(text, toast) and countdown(): the same share button and timer as the meaning ladder.
export async function playCompound(app, { date, num, store, header, live, confirm, shareBtn, countdown }) {
  try {
    if (!graph) {
      graph = makeGraph(await (await getFile("data/compounds_v1.json", { ms: 60000 })).json());
    }
  } catch (err) {
    console.error(err);
    if (live()) app.replaceChildren(header(), h("p", { class: "boot" }, "Couldn't load the compounds. Check your connection and reload."));
    return;
  }
  if (!live()) return;
  const g = graph;
  const key = `compound:${date}`;
  const saved = savedCompound(date);
  // Known only if every step is still a real compound on this word map.
  const at = (saved?.path ?? []).map((w) => g.index.get(w));
  const known = saved && g.index.has(saved.goal) && at.every((i, k) => i !== undefined && (k === 0 || g.out[at[k - 1]]?.has(i)));
  const p = known ? { start: g.index.get(saved.path[0]), goal: g.index.get(saved.goal) } : dailyPuzzle(g, date);
  if (!p) { app.replaceChildren(header(), h("p", { class: "boot" }, "No compound ladder today.")); return; }
  p.dist ??= distTo(g, p.goal);
  let path = known ? saved.path.map((w) => g.index.get(w)) : [p.start];
  let over = Boolean(known && saved.over), gaveUp = Boolean(known && saved.gaveUp), msg = "";
  let bad = false; // msg is a rejection: shown in the error colour, and the word stays selected
  let hints = known ? saved.hints : 0; // letters shown for the current step

  const save = () => store.set(key, { goal: g.words[p.goal], path: path.map((i) => g.words[i]), over, gaveUp, hints });
  // The word hints spell out: the most familiar step closer from here, or undefined at a dead end.
  const target = () => nextSteps(g, p.dist, path.at(-1))[0];

  function submit(word) {
    word = word.trim().toLowerCase();
    if (!word || over) return;
    const cur = path.at(-1);
    const verdict = judge(g, p.dist, path, word);
    bad = verdict !== "ok";
    if (verdict === "ok") {
      const b = g.index.get(word);
      path.push(b);
      hints = 0;
      msg = `✓ ${joined(g, cur, b)}: ${trend(p.dist[cur], p.dist[b])}`;
      if (b === p.goal) { over = true; msg = `You made it in ${path.length - 1} compounds.`; }
      save();
    } else if (verdict === "deadend") msg = `"${joined(g, cur, g.index.get(word))}" is real, but no route from "${word}" reaches the goal. Try another.`;
    else if (verdict === "repeat") msg = `"${word}" is already on your ladder.`;
    else if (verdict === "unknown") msg = `"${word}" isn't on the word map.`;
    else msg = `"${g.words[cur]} ${word}" isn't a compound we know.`;
    if (!bad) input.value = "";
    draw();
    if (bad) input.select();
    if (over) actions.firstElementChild.focus(); // the box that had focus is gone
  }

  function back() {
    if (path.length > 1) path.pop();
    hints = 0;
    msg = "";
    bad = false;
    input.value = "";
    save();
    draw();
  }

  // One more letter of a word one step closer; at most maxHints a step.
  function hint() {
    const b = target();
    bad = b === undefined;
    if (b === undefined) msg = "The goal can't be reached from here: go back.";
    else if (hints < maxHints(g.words[b])) { hints++; msg = ""; save(); }
    draw();
  }

  const askGiveUp = () => confirm(giveUp, () => input.focus());

  function giveUp() {
    over = true; gaveUp = true;
    while (path.at(-1) !== p.goal) path.push(nextSteps(g, p.dist, path.at(-1))[0]);
    msg = "Here's one way there.";
    bad = false;
    save();
    draw();
    actions.firstElementChild.focus();
  }

  function draw() {
    const cur = path.at(-1);
    const b = over ? undefined : target();
    const left = b === undefined ? 0 : maxHints(g.words[b]) - hints;
    if (over && !msg) msg = gaveUp ? "Here's one way there." : `You made it in ${path.length - 1} compounds.`;
    const rows = [h("li", { class: `bar${cur === p.goal ? " latest" : ""}` },
      h("span", {}, g.words[p.goal], h("span", { class: "tag" }, "goal")))];
    if (cur !== p.goal) rows.push(h("li", { class: "rung next" }, h("span", {}, "…")));
    for (let i = path.length - 1; i >= 0; i--) {
      if (path[i] === p.goal) continue;
      const [label, tone, fill] = warmth(p.dist[path[i]]);
      const row = h("li", { class: `bar passed ${tone}${i === path.length - 1 ? " latest" : ""}` },
        h("span", {}, g.words[path[i]],
          h("span", { class: "tag" }, i === 0 ? "start" : joined(g, path[i - 1], path[i]))),
        h("span", { class: "tag" }, label));
      row.style.setProperty("--fill", `${fill}%`); // CSSOM, so the page's CSP allows it
      rows.push(row);
    }
    hop.textContent = `${g.words[p.start]} to ${g.words[p.goal]} \u00b7 any route`;
    clue.hidden = form.hidden = over;
    if (!over) {
      clueWord.textContent = hints && b !== undefined ? `${g.words[cur]} + ${hintMask(g.words[b], hints)}` : `${g.words[cur]} ___`;
      input.placeholder = `${g.words[cur]} + …`;
    }
    ladder.replaceChildren(...rows);
    feedback.replaceChildren(...(msg ? [h("p", { class: bad ? "error" : "muted" }, msg)] : []));
    actions.replaceChildren(...[
      over || path.length < 2 ? null : h("button", { class: "btn btn-quiet", onClick: back }, "Back"),
      over ? null : h("button", { class: "btn btn-quiet", onClick: hint, disabled: b !== undefined && left < 1 },
        b === undefined ? "Hint" : `Hint (${left} left)`),
      over ? null : h("button", { class: "btn btn-quiet", onClick: askGiveUp }, "Give up"),
      over ? shareBtn(result, toast) : null,
      over ? h("a", { class: "btn btn-quiet", href: "#/" }, "Home") : null].filter(Boolean)); // replaceChildren would print null as text
    if (over) after.replaceChildren(toast, countdown());
    if (!over) input.focus();
  }

  // Built once and updated in place: a rejected word stays in the box to be fixed, a phone keeps its
  // keyboard open, and screen readers hear the feedback (a live region that is replaced is never read).
  const hop = h("p", { class: "status" });
  const clueWord = h("b", {});
  const clue = h("p", { class: "clue", "aria-live": "polite" }, h("span", { class: "clue-label" }, "Next word: "), clueWord);
  const ladder = h("ol", { class: "ladder", "aria-label": `Ladder from ${g.words[p.start]} up to ${g.words[p.goal]}` });
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  const input = h("input", { "aria-label": "Next word", autocomplete: "off", autocapitalize: "none", autocorrect: "off",
    spellcheck: "false", enterkeyhint: "go", maxlength: "30" });
  const form = h("form", { class: "guess", onSubmit: (e) => { e.preventDefault(); submit(input.value); } },
    h("div", { class: "field" }, input), h("button", { type: "submit", class: "btn go" }, "Go"));
  const actions = h("div", { class: "actions" });
  const toast = h("p", { class: "toast", role: "status" });
  const after = h("div", { class: "after" });
  const result = () => shareText({ num, gaveUp, dists: path.slice(1).map((i) => p.dist[i]),
    url: `${location.origin}${location.pathname}#/compound/${num}` });
  app.replaceChildren(header(), hop, clue, ladder, feedback, form, actions, after);
  draw();
}
