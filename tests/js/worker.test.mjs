// The service worker (sw.js) with stand-in caches: is everything a game needs saved, and does a weak signal still open it?
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { fromDisk, openPage, reply, root, until } from "./page.mjs";

function startWorker(fetch) {
  const saved = new Map();
  const on = {};
  const key = (r) => (typeof r === "string" ? r : r.url).replace("https://stand-in.test/", "") || "./";
  const cache = { add: async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u); saved.set(key(u), r); },
    match: async (r) => saved.get(key(r)), put: async (r, res) => saved.set(key(r), res) };
  vm.runInNewContext(readFileSync(join(root, "sw.js"), "utf8"), { URL, console, setTimeout, Promise, Error, fetch,
    caches: { open: async () => cache, keys: async () => [] },
    self: { addEventListener: (t, fn) => { on[t] = fn; }, skipWaiting() {}, clients: { claim() {} }, location: { origin: "https://stand-in.test" } } });
  return { saved, install: () => new Promise((ok, no) => on.install({ waitUntil: (p) => p.then(ok, no) })),
    get: (path) => new Promise((ok, no) => on.fetch({ request: { method: "GET", url: `https://stand-in.test/${path}`, mode: "cors" }, respondWith: (p) => p.then(ok, no) })) };
}

test("everything the two games download is saved on the first visit", async () => {
  const worker = startWorker(async (u) => (u === "./" ? reply("home") : fromDisk(u)));
  await worker.install();
  const wanted = new Set();
  for (const [hash, ready] of [["#/game/50", "form.guess"], ["#/compound", "form.guess"]]) {
    const page = await openPage({ hash });
    await until(() => document.querySelector(ready), "a game to play");
    page.calls.forEach((u) => wanted.add(u));
    await page.close();
  }
  const missing = [...wanted].filter((u) => !u.startsWith("puzzles/") && !worker.saved.has(u)); // a day's puzzle is saved when it is played
  assert.deepEqual(missing, []);
});

test("every file the worker saves by name exists", () => {
  const shell = readFileSync(join(root, "sw.js"), "utf8").match(/const SHELL = \[([^\]]+)\]/)[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1));
  assert.ok(shell.length > 5);
  assert.deepEqual(shell.filter((f) => f !== "./" && !existsSync(join(root, f))), []);
});

test("a signal too weak to answer opens the saved copy", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let hang = false;
    const worker = startWorker((u) => (hang ? new Promise(() => {}) : Promise.resolve(u === "./" ? reply("home") : fromDisk(u))));
    await worker.install();
    hang = true;
    const got = worker.get("style.css");
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(5001);
    assert.equal((await Promise.race([got, new Promise((r) => setImmediate(() => setImmediate(() => r({ status: "still waiting" }))))])).status, 200);
  } finally { mock.timers.reset(); }
});
