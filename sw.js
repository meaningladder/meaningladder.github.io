// Service worker: makes repeat visits instant and the game playable offline.
//
// Two rules, chosen so a deploy can never get stuck behind an old cache:
//   data/*_vN.* (versioned, frozen: a change means a new N)  -> cache first
//   everything else (page, code, styles, config, puzzles)    -> network first,
//                                                               cache only as an offline fallback
// Only same-origin GET requests are touched.
const CACHE = "meaning-ladder-6"; // -6: compound ladder added (-5: clue-driven game, puzzles re-made (-4: night-climb theme removed, Nunito back))
// The app shell, saved at install. The page that registers the worker was
// fetched before the worker existed, so without this the very first visit
// could never reload offline. Still network-first: these only serve offline.
const SHELL = ["./", "style.css", "puzzle_config.json", "assets/fonts/nunito-latin-wght.woff2",
  "js/game.js", "js/data.js", "js/logic.js", "js/seeded.js", "js/icons.js", "js/compound.js"];
const PATIENCE_MS = 5000;
const VERSIONED = /\/data\/[a-z_]+_v\d+[a-z_]*\.(bin|json)$/;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    // Best effort: a missing file must not block the worker (the game works without it).
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map((url) => cache.add(url)));
    // Plus what a game needs to start, for the current data version.
    try {
      const { graphVersion: v, relations: r = v, rules = [], removedSteps, badLinks } = await (await fetch("puzzle_config.json")).json();
      // Each era's start/goal exclusion file too: loadLadder needs all of them.
      // They don't match VERSIONED, so they stay network-first like the config.
      const excludes = rules.map((e) => e.excludeCandidates).filter(Boolean);
      excludes.push(...[removedSteps, badLinks].filter(Boolean)); // the removed-words and removed-links files, network-first too
      await Promise.allSettled([`data/graph_v${v}_wide.json`, `data/graph_v${v}_wide_head.bin`,
        `data/candidates_v${v}.json`, `data/relations_v${r}.json`, `data/relations_v${r}.bin`,
        "data/compounds_v1.json", ...excludes].map((url) => cache.add(url)));
    } catch { /* offline during install: they get cached on first use instead */ }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(VERSIONED.test(url.pathname) ? cacheFirst(req) : networkFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  // A page load gets the cached shell whatever its ?query is.
  const saved = async () => (req.mode === "navigate"
    ? (await cache.match(req, { ignoreSearch: true })) ?? (await cache.match("./"))
    : await cache.match(req));
  // "no-cache": ask the server every time (a cheap 304 when nothing changed),
  // so a new deploy shows at once instead of after the browser's own cache expires.
  const fresh = fetch(req, { cache: "no-cache" }).then((res) => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  });
  try {
    // A signal too weak to answer in 5 seconds counts as offline, if there is a saved copy.
    return await Promise.race([fresh, new Promise((_, no) => setTimeout(() => no(new Error("too slow")), PATIENCE_MS))]);
  } catch {
    return (await saved()) ?? fresh;
  }
}
