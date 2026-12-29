import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeGraph, dailyPuzzle, distTo, pickPuzzle, judge, joined, nextSteps, warmth, trend, hintMask, maxHints, shareText } from "../../js/compound.js";

// pumpkin -> patch -> work -> out. patch -> kit -> work is a detour that still
// arrives; patch -> up is real but leads nowhere.
const g = makeGraph({
  words: ["kit", "out", "patch", "pumpkin", "up", "work"],
  next: [[3, 2, 0, 1.2], [2, 5, 2, 0.8], [5, 1, 0, 3], [2, 4, 0, 0.9], [2, 0, 0, 0.6], [0, 5, 0, 0.6]],
});
const [KIT, OUT, PATCH, PUMPKIN, UP, WORK] = [0, 1, 2, 3, 4, 5];
const dist = distTo(g, OUT);

test("distance counts steps to the goal along compounds", () => {
  assert.deepEqual(dist, [2, 0, 2, 3, Infinity, 1]);
});

test("any compound that can still reach the goal is a move", () => {
  assert.equal(judge(g, dist, [PUMPKIN, PATCH], "work"), "ok");
  assert.equal(judge(g, dist, [PUMPKIN, PATCH], "kit"), "ok"); // a detour is allowed
  assert.equal(judge(g, dist, [PUMPKIN, PATCH], "up"), "deadend"); // real, but no way on to the goal
  assert.equal(judge(g, dist, [PUMPKIN], "work"), "nolink");
  assert.equal(judge(g, dist, [PUMPKIN, PATCH], "zzz"), "unknown");
  assert.equal(judge(g, dist, [PATCH, WORK], "patch"), "repeat");
});

test("compounds join the way they are written", () => {
  assert.equal(joined(g, PATCH, WORK), "patchwork");
  assert.equal(joined(g, WORK, OUT), "work out");
  assert.deepEqual(nextSteps(g, distTo(g, OUT), PATCH), [WORK]);
});

test("warmth names closeness without counting steps", () => {
  assert.deepEqual([1, 2, 3, 9, Infinity].map((d) => warmth(d)[0]), ["hot", "warm", "cool", "cold", "dead end"]);
  assert.equal(trend(3, 2), "warmer");
  assert.equal(trend(2, 3), "colder");
  assert.equal(trend(2, 2), "no closer");
});

test("a picked puzzle is exactly par steps", () => {
  const p = pickPuzzle(g, 3, () => 0.5); // start = pumpkin
  assert.equal(p.start, PUMPKIN);
  assert.equal(p.goal, OUT);
  assert.equal(p.dist[p.start], 3);
});

test("dailyPuzzle: same ladder all day, a ladder every day of the year", () => {
  const real = makeGraph(JSON.parse(readFileSync(new URL("../../data/compounds_v1.json", import.meta.url))));
  const a = dailyPuzzle(real, "2026-12-10"), b = dailyPuzzle(real, "2026-12-10");
  assert.deepEqual([a.start, a.goal], [b.start, b.goal]);
  for (let d = 0; d < 365; d++) {
    const p = dailyPuzzle(real, new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10));
    assert.equal(p.dist[p.start], p.par);
  }
});

test("hints show one more letter each, at most 3, never the first or the whole word", () => {
  const masks = [1, 2, 3, 4].map((n) => hintMask("patch", n));
  const shown = (m) => m.split(" ").filter((c) => c !== "_").length;
  assert.deepEqual(masks.map(shown), [1, 2, 3, 3]); // a 4th hint shows nothing new
  assert.ok(masks.every((m) => m.startsWith("_")));
  assert.ok(masks[1].split(" ").every((c, i) => c === "_" || c === masks[2].split(" ")[i])); // letters stay put
  assert.equal(maxHints("patch"), 3);
  assert.equal(maxHints("up"), 1); // "_ p": the word is never spelled out
});

test("the share text shows one square per compound and never a word", () => {
  const url = "https://meaningladder.github.io/#/compound/59";
  const dists = [PATCH, WORK, OUT].map((i) => dist[i]);
  assert.equal(shareText({ num: 59, dists, url }), `Compound Ladder #59\n3 compounds\n🟨🟩✅\n${url}`);
  assert.equal(shareText({ num: 59, dists: [4, 0], url }), `Compound Ladder #59\n2 compounds\n⬜✅\n${url}`);
  assert.equal(shareText({ num: 59, dists, gaveUp: true, url }), `Compound Ladder #59\nGave up\n${url}`);
});
