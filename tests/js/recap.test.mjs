// The end-of-game recap: each step's link, the other words that would have
// worked, and how the rung was solved.
// Run: node --test "tests/js/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { finishedPath, linkedGame, linkedStart, recapSteps } from "../../js/logic.js";
import { relKey } from "../../js/seeded.js";

// The tiny map from linked.test.mjs: goal "port", route jeep, truck, tanker, port.
const words = ["jeep", "truck", "van", "tank", "ship", "tanker", "tinker", "barrel", "port", "trucks", "vans"];
const I = Object.fromEntries(words.map((w, i) => [w, i]));
const nb = words.map(() => []);
nb[I.jeep] = [I.truck, I.van, I.tank, I.ship];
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
const won = (rungs = []) => ({ ...linkedStart(puzzle), path: [...puzzle.route], status: "won", rungs });

test("a won ladder's recap: each step's link, the other words that worked, how it was solved", () => {
  const state = won();
  const steps = recapSteps(g, state, finishedPath(g, state));
  assert.equal(steps.length, 3);
  assert.deepEqual(steps.map((s) => [s.from, s.to]), [["jeep", "truck"], ["truck", "tanker"], ["tanker", "port"]]);
  assert.equal(steps[0].link, "A broader word for jeep");
  assert.deepEqual(steps[0].others, ["van"]);
  assert.equal(steps[0].total, 1);
  assert.equal(steps[0].how, "first");
  assert.equal(steps[1].link, null); // RelatedTo is not a clean link
  assert.equal(steps[2].how, null); // the goal plays itself
  assert.deepEqual(steps[2].others, []);
  assert.equal(steps[2].total, 0);
});

test("a rung with misses or hints is 'tries'; one a hint gave away is 'revealed'", () => {
  const tries = won([{ misses: [{ word: "ship", rank: "?" }], hints: 0 }]);
  assert.equal(recapSteps(g, tries, tries.path)[0].how, "tries");
  const shown = won([{ misses: [], hints: 4, revealed: true }]);
  assert.equal(recapSteps(g, shown, shown.path)[0].how, "revealed");
});

test("a given-up ladder is finished with the planned words, shown, and never repeats a path word", () => {
  const state = { ...linkedStart(puzzle), status: "gaveUp" };
  const path = finishedPath(g, state);
  assert.deepEqual(path, ["jeep", "truck", "tanker", "port"]);
  const steps = recapSteps(g, state, path);
  assert.deepEqual(steps.map((s) => s.how), ["shown", "shown", null]);
  for (const s of steps) for (const w of s.others) assert.ok(!path.includes(w), w);
});
