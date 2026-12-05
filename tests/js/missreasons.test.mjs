// Why a wrong word missed, and how close it was.
// Run: node --test "tests/js/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bandLabel, linkedGame, linkedGuess, missReason, rankBand } from "../../js/logic.js";
import { relKey } from "../../js/seeded.js";

// The tiny map from linked.test.mjs (goal "port", route jeep, truck, tanker,
// port), plus "trucker" (a form of truck) and "garage" (a neighbor of jeep
// that can't reach port).
const words = ["jeep", "truck", "van", "tank", "ship", "tanker", "tinker", "barrel", "port", "trucks", "vans", "trucker", "garage"];
const I = Object.fromEntries(words.map((w, i) => [w, i]));
const nb = words.map(() => []);
nb[I.jeep] = [I.truck, I.van, I.tank, I.ship, I.garage];
nb[I.truck] = [I.tanker, I.tinker, I.barrel];
nb[I.van] = [I.tanker];
nb[I.tank] = [I.tanker];
nb[I.ship] = [I.jeep];
for (const w of ["tanker", "tinker", "barrel"]) nb[I[w]] = [I.port];
const related = new Map([
  [relKey(I.jeep, I.truck), { rel: "IsA", from: I.jeep }],
  [relKey(I.jeep, I.van), { rel: "IsA", from: I.jeep }],
  [relKey(I.jeep, I.tank), { rel: "IsA", from: I.tank }],
  [relKey(I.van, I.tanker), { rel: "AtLocation", from: I.tanker }],
  [relKey(I.truck, I.tanker), { rel: "RelatedTo", from: null }],
]);
const tiny = { words, index: new Map(words.map((w, i) => [w, i])), neighbors: nb, related };
const puzzle = { start: "jeep", goal: "port", par: 3, route: ["jeep", "truck", "tanker", "port"] };
const g = linkedGame(tiny, puzzle);
const guess = (typed) => linkedGuess(tiny, related, g.dist, ["jeep"], typed, "port", I.truck, [], g.wide);

test("a wrong word says why: another form, too far, wrong way, or not the clue", () => {
  assert.equal(guess("trucker").why, "form");
  assert.equal(guess("tinker").why, "far");
  assert.equal(guess("ship").why, "away");
  assert.equal(guess("tank").why, "clue");
});

test("a neighbor that can't reach the goal at all is 'away', never 'gets closer'", () => {
  assert.equal(guess("garage").why, "away");
});

test("accepted words and free replies are unchanged", () => {
  assert.equal(guess("truck").ok, true);
  assert.equal(guess("tinkr").wrong, undefined);
  assert.equal(guess("tinkr").why, undefined);
});

test("a miss's closeness band: very close to 10, close to 40, else far (old saves' \"?\" too)", () => {
  assert.deepEqual([1, 10, 11, 40, 41, "?", null].map(rankBand),
    ["very close", "very close", "close", "close", "far", "far", "far"]);
});

test("each reason reads as one plain sentence and never names the answer", () => {
  assert.equal(missReason("far", "tinker", "jeep", "port"), "tinker is too far from jeep in meaning.");
  assert.equal(missReason("away", "ship", "jeep", "port"), "ship is close to jeep, but doesn't lead toward port.");
  assert.equal(missReason("clue", "tank", "jeep", "port"), "tank gets closer, but doesn't fit the clue.");
  assert.equal(missReason("form", "trucker", "jeep", "port"), "Right track — try another form of that word.");
});

test("a chip names what its band measures: closeness to the answer, not to the current word", () => {
  assert.deepEqual([3, 30, "?"].map(bandLabel), ["answer: very close", "answer: close", "answer: far"]);
});

test("the reply slot's reserved height grows with the text size (rem-based, not px)", () => {
  const css = readFileSync(new URL("../../style.css", import.meta.url), "utf8");
  const rule = css.match(/\.feedback \{[^}]*\}/)[0];
  assert.match(rule, /min-height: calc\(2 \* 1\.45 \* var\(--fs-sm\) \+ 20px\)/);
});

test("a wide-list guess two or more rungs closer that misses the clue is 'clue'", () => {
  // barrel is in jeep's full list (so in wide[jeep] on this link rung) but not its
  // 10 closest, so dist still says jeep is 3 rungs up and barrel 1.
  const full = nb.map((l) => [...l]);
  full[I.jeep].push(I.barrel);
  const wideMap = { ...tiny, fullNeighbors: full };
  const gw = linkedGame(wideMap, puzzle);
  assert.equal(gw.dist[I.jeep] - gw.dist[I.barrel], 2);
  const res = linkedGuess(wideMap, related, gw.dist, ["jeep"], "barrel", "port", I.truck, [], gw.wide);
  assert.equal(res.why, "clue");
});
