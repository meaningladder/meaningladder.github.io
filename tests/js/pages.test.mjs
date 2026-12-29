// The real screens, opened the ways that broke them: bad saves, a bad connection, midnight, odd links.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { openPage, reply, until, wait } from "./page.mjs";

const DAY = "2026-12-20";
const visit = (name, options, check) => test(name, async () => {
  mock.method(console, "error", () => {});
  mock.method(console, "warn", () => {});
  const page = await openPage(options);
  try { await check(page); } finally { await page.close(); mock.restoreAll(); }
});
const hasText = (page, text) => until(() => page.text().includes(text), text);
const playing = (page) => until(() => document.querySelector("form.guess input") && !page.text().includes("Loading"), "a game to play");

visit("home opens", {}, (p) => hasText(p, "Daily ladder #50"));

for (const hash of ["", "#/game/50", "#/archive", "#/compound"]) {
  visit(`no connection on ${hash || "home"}: the screen says so`, { hash, server: () => reply("", 500) }, (p) => hasText(p, "Check your connection"));
}

let down = true;
visit("a first try that failed does not spoil the next one", { server: () => { if (down) return reply("", 500); } }, async (p) => {
  await hasText(p, "Check your connection");
  down = false;
  p.window.location.hash = "#/archive";
  await hasText(p, "Previous games");
  await until(() => p.app.querySelector(".day"), "past days");
});

let blips = 0;
visit("a blip on the day's puzzle still brings the puzzle everyone plays", {
  hash: "#/game/47", server: (url) => { if (url.startsWith("puzzles/") && !blips++) return reply("", 503); },
}, async (p) => {
  await playing(p);
  assert.equal(JSON.parse(p.stored("game:2026-12-17:easy")).puzzle.theme, "Bound for rails");
});

for (const bad of ["null", "7", "[]", '"x"', '{"2026-12-19:hard":null}', '{"2026-12-19:hard":{"status":"won"}}', '{"2026-12-19:hard":7}']) {
  visit(`damaged results (${bad}): home and past games still open`, { storage: { results: bad } }, async (p) => {
    await hasText(p, "Daily ladder #50");
    p.window.location.hash = "#/archive";
    await until(() => p.app.querySelector(".day"), "past days");
    assert.ok(!p.text().includes("NaN"));
  });
}

const start = { mode: "linked", puzzle: null, path: ["dog"], moves: 0, hints: 0, status: "playing", rungs: [] };
for (const bad of [start, { ...start, puzzle: { start: "dog", goal: "zzzzz", par: 3 } }, { ...start, puzzle: { start: "dog", goal: "cat", par: 3 }, rungs: null }, { ...start, puzzle: { start: "dog", goal: "cat", par: 3 }, path: [] }]) {
  visit(`a damaged game (${JSON.stringify(bad).slice(18, 75)}…) starts over`, { hash: "#/game/50", storage: { [`game:${DAY}:easy`]: JSON.stringify(bad) } }, playing);
}

for (const bad of ["7", "{}", '{"path":[]}', '{"path":[],"over":true}', '{"goal":"bow","path":["rain","tax"]}', '{"goal":"bow","over":true}']) {
  visit(`a damaged compound ladder (${bad}) starts over`, { storage: { [`compound:${DAY}`]: bad } }, async (p) => {
    await hasText(p, "Compound ladder");
    p.window.location.hash = "#/compound";
    await playing(p);
  });
}

test("no stored value can break the readers", async () => {
  const page = await openPage();
  try {
    const { savedResults, savedGame, savedCompound } = await import("../../js/data.js");
    const { computeStats } = await import("../../js/logic.js");
    const index = new Map([["dog", 0], ["cat", 1]]);
    const word = fc.oneof(fc.constantFrom("dog", "cat"), fc.jsonValue());
    const save = fc.record({ mode: fc.constant("linked"), puzzle: fc.oneof(fc.jsonValue(), fc.record({ start: word, goal: word, par: fc.oneof(fc.nat(9), fc.jsonValue()) })),
      path: fc.oneof(fc.array(word), fc.jsonValue()), moves: fc.jsonValue(), hints: fc.jsonValue(), status: fc.constantFrom("won", "playing", "x"), rungs: fc.jsonValue(), goal: word });
    const result = fc.dictionary(fc.constantFrom(`${DAY}:easy`, DAY, "x"), fc.oneof(fc.jsonValue(), fc.record({ status: fc.constantFrom("won", "gaveUp"), par: fc.jsonValue(), moves: fc.jsonValue() })));
    fc.assert(fc.property(fc.oneof(fc.jsonValue(), save, result), (v) => {
      for (const k of ["results", "game:x", `compound:${DAY}`]) localStorage.setItem(`meaning-ladder:${k}`, JSON.stringify(v));
      const stats = computeStats(savedResults(), DAY);
      assert.ok(Number.isFinite(stats.winPct) && !Number.isNaN(stats.avgOverPar));
      const g = savedGame("game:x", index);
      if (g) assert.ok(g.path.every((w) => index.has(w)) && index.has(g.puzzle.goal));
      const c = savedCompound(DAY);
      if (c) assert.ok(c.path.length > 0 && Number.isInteger(c.hints));
    }));
  } finally { await page.close(); }
});

for (const hash of ["#/game/99999999999", "#/compound/99999999999", "#/game/0", "#/game/99999", "#/nonsense"]) {
  visit(`an odd link (${hash}) never shows a broken date`, { hash }, async (p) => {
    await until(() => p.app.querySelector("h1") && !p.text().includes("Loading"), "a screen");
    assert.ok(!/Invalid|NaN|undefined/.test(p.text()), p.text());
  });
}

test("at midnight the finished screen says the new ladder is ready", async () => {
  mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 20, 23, 59, 58) });
  const word = JSON.stringify({ goal: "bow", path: ["rain", "bow"], over: true });
  const page = await openPage({ hash: "#/game/50", storage: { [`compound:${DAY}`]: word } });
  try {
    await playing(page);
    page.window.document.querySelector(".menu-wrap button").click();
    [...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent === "Give up").click();
    [...document.querySelectorAll("dialog button")].find((b) => b.textContent === "Give up").click();
    await hasText(page, "Next ladders in");
    mock.timers.setTime(new Date(2026, 11, 21, 0, 0, 3).getTime());
    await wait(1100);
    await hasText(page, "New ladders are ready!");
  } finally { await page.close(); mock.timers.reset(); }
});
