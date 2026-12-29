// Opens the real page in a pretend browser (jsdom) with a stand-in server that reads this folder, so nothing is sent
// anywhere. The scripts are copied to a fresh folder each time: a module remembers things (the config, the word map),
// and every test should start like a first visit.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

export const root = fileURLToPath(new URL("../../", import.meta.url));
const HTML = readFileSync(join(root, "index.html"), "utf8");
export const reply = (body, status = 200) => new Response(body, { status });
export const fromDisk = (path) => { try { return reply(readFileSync(join(root, path))); } catch { return reply("", 404); } };
export const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// Waits until check() is true. Real time: the word map takes a moment to read.
export async function until(check, what, ms = 8000) {
  for (const end = performance.now() + ms; performance.now() < end; await wait(10)) if (check()) return;
  throw new Error(`never happened: ${what}. The page says: ${document.getElementById("app").textContent.slice(0, 200)}`);
}

// storage: what the browser already holds, without the prefix. server(path) answers a download, or undefined for the real file.
export async function openPage({ hash = "", storage = {}, server = () => undefined, today = "2026-12-20" } = {}) {
  const dom = new JSDOM(HTML, { url: `https://stand-in.test/?today=${today}${hash}`, pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const { window } = dom;
  window.scrollTo = () => {};
  window.HTMLDialogElement.prototype.showModal = function open() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function close() { this.open = false; this.dispatchEvent(new window.Event("close")); };
  for (const [k, v] of Object.entries({ seenHelp: "true", schema: "8", ...storage })) window.localStorage.setItem(`meaning-ladder:${k}`, v);
  const calls = [];
  const globals = { window, document: window.document, location: window.location, localStorage: window.localStorage, Node: window.Node,
    fetch: async (url, init = {}) => {
      calls.push(String(url));
      const stopped = new Promise((_, no) => init.signal?.addEventListener("abort", () => no(init.signal.reason)));
      return Promise.race([Promise.resolve(server(String(url))).then((r) => r ?? fromDisk(String(url))), stopped]);
    } };
  const before = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const dir = mkdtempSync(join(tmpdir(), "page-"));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  cpSync(join(root, "js"), join(dir, "js"), { recursive: true });
  const timers = [];
  const { setInterval: realInterval, setTimeout: realTimeout } = globalThis;
  globalThis.setInterval = (...a) => { const t = realInterval(...a); timers.push(t); return t; };
  await import(pathToFileURL(join(dir, "js/game.js")).href);
  const app = window.document.getElementById("app");
  return { app, calls, window, text: () => app.textContent, stored: (k) => window.localStorage.getItem(`meaning-ladder:${k}`),
    async close() {
      timers.forEach(clearInterval);
      await wait(320); // the home screen warms the word map 0.3 s in: let it start before its folder goes
      Object.assign(globalThis, { setInterval: realInterval, setTimeout: realTimeout });
      for (const [k, d] of Object.entries(before)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k];
      rmSync(dir, { recursive: true, force: true });
      window.close();
    } };
}
