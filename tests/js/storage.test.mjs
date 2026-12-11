// Storage migrations (migrateStorage in js/data.js), against an in-memory
// localStorage so they run in Node.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};
const { migrateStorage, store } = await import("../../js/data.js");

beforeEach(() => mem.clear());

const game = (level) => ({
  kind: "daily", puzzle: { start: "ocean", goal: "computer", par: 4, level, source: "seeded" },
  path: ["ocean", "wave"], moves: 1, status: "playing",
});

for (const schema of [undefined, 2, 3, 4, 7]) {
  test(`schema ${schema ?? 1} -> 8: every save and result goes, preferences stay`, () => {
    if (schema) store.set("schema", schema);
    store.set("game:2026-11-15:easy", game("easy"));
    store.set("game:2026-11-10", game("hard"));          // pre-level key
    store.set("practice", game("medium"));               // pre-schema-3 key
    store.set("practice:hard", game("hard"));
    store.set("results", { "2026-11-15:easy": { status: "won", steps: 4, par: 4 } });
    store.set("seenHelp", true);
    store.set("rulesSeen", "2026-11-13");
    migrateStorage();
    assert.deepEqual(store.keys().sort(), ["rulesSeen", "schema", "seenHelp"]);
    assert.equal(store.get("schema"), 8);
  });
}

test("schema 8 wipes games and results once, keeps prefs", () => {
  store.set("schema", 7);
  store.set("game:2026-11-18:easy", game("easy"));
  store.set("practice:easy", game("easy"));
  store.set("results", { "2026-11-18:easy": { status: "won", steps: 4, par: 4 } });
  store.set("seenHelp", true);
  migrateStorage();
  assert.equal(store.get("game:2026-11-18:easy"), null);
  assert.equal(store.get("practice:easy"), null);
  assert.equal(store.get("results"), null);
  assert.equal(store.get("seenHelp"), true);
  assert.equal(store.get("schema"), 8);
  store.set("results", { "2026-12-03:easy": { status: "won", steps: 3, par: 3 } });
  migrateStorage();
  assert.ok(store.get("results")["2026-12-03:easy"]);
});

test("nothing stored: migration only sets the schema", () => {
  migrateStorage();
  assert.deepEqual(store.keys(), ["schema"]);
});

test("Unlimited saves go even for players already on schema 8; daily saves stay", () => {
  store.set("schema", 8);
  store.set("practice:easy", game("easy"));
  store.set("practice:hard", { kind: "practice" });
  store.set("game:2026-12-01:easy", game("easy"));
  store.set("compound:2026-12-10", { goal: "bow", path: ["rain"], over: false, gaveUp: false });
  migrateStorage();
  assert.deepEqual(store.keys().sort(), ["compound:2026-12-10", "game:2026-12-01:easy", "schema"]);
});

test("November is gone: its saves and results go, December's stay", () => {
  store.set("schema", 8);
  store.set("game:2026-11-30:hard", game("hard"));
  store.set("game:2026-12-01:easy", game("easy"));
  store.set("compound:2026-11-20", { goal: "bow", path: ["rain"], over: true, gaveUp: false });
  store.set("compound:2026-12-02", { goal: "bow", path: ["rain"], over: false, gaveUp: false });
  store.set("results", { "2026-11-30:hard": { status: "won" }, "2026-12-01:easy": { status: "won" } });
  migrateStorage();
  assert.deepEqual(store.keys().sort(), ["compound:2026-12-02", "game:2026-12-01:easy", "results", "schema"]);
  assert.deepEqual(Object.keys(store.get("results")), ["2026-12-01:easy"]);
});
