# Show-first Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell players why a word missed, how close each miss was, and show a recap of every finished ladder — without changing any rule, score or saved data.

**Architecture:** Pure logic in `js/logic.js` (new `why` on wrong guesses, `rankBand`, `missReason`, `finishedPath`, `recapSteps`, one shared helper for a rung's candidate words), rendering in `js/game.js` (`update`, `renderTried`, `renderWin`), styles in `style.css`. Two PRs on branch `show-first-feedback`: PR 1 = Tasks 1–2, PR 2 = Tasks 3–4.

**Tech Stack:** Vanilla ES modules, `node --test` (Node built-in runner), static GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-05-show-first-feedback-design.md`

## Global Constraints
- A wrong word still costs exactly one move; everything free today stays free. No change to `medalFor`, `pointsFor`, `shareSquares`, `shareText`, `saveResult`, storage schema 8.
- `r.misses` entries keep the shape `{ word, rank }`; `why` is never saved.
- No reply names or spells the planned word; the `form` reply never names the base word.
- Sister-game buttons on home (`game.js` ~341-346) are not touched.
- Reply copy, exact (WORD = the guess, CUR = current word, GOAL = `state.puzzle.goal`, all lowercase as stored):
  - form: `Right track — try another form of that word.`
  - far: `${WORD} is too far from ${CUR} in meaning.`
  - away: `${WORD} is close to ${CUR}, but doesn't lead toward ${GOAL}.`
  - clue: `${WORD} gets closer, but doesn't fit the clue.`
- Bands: rank ≤ 10 → `very close`; ≤ 40 → `close`; anything else (bigger number, `"?"`, `null`) → `far`.
- Recap: a step with no clean link shows `close in meaning`. Others line: `Also worked: a, b, c (N in all)`; none: `No other word worked here.`; at most 5 words listed.
- Run all JS tests with `node --test "tests/js/*.test.mjs"` from the repo root.

## Review Focus
1. Long words at 360 px wide: "photosynthesis is close to chlorophyll, but doesn't lead toward sunlight." must wrap inside the reserved two lines without moving the input — Task 2 manual check.
2. Screen readers: a miss is announced once (visible reason + "It costs one move."), not twice — Task 2 builds one element with the cost sentence in a `visually-hidden` span.
3. A guess that can't reach the goal (`dist === -1`) gets `away`, never "gets closer" — Task 1 test (`garage`).
4. The recap of a given-up game never lists a word already on the shown path — Task 3 test.
5. A saved in-progress game from before this change (misses with `rank: "?"`) loads and its chips render as `far` — Task 2 `rankBand("?")` test + reload check.

---

### Task 1: `why` on wrong guesses

**Files:**
- Modify: `js/logic.js:123-150` (`linkedGuess`), add one helper above it
- Test: `tests/js/missreasons.test.mjs` (new)

**Interfaces:**
- Produces: the wrong result of `linkedGuess(...)` becomes `{ ok: false, wrong: true, word, why }` with `why ∈ "form" | "far" | "away" | "clue"`. All other results unchanged.
- Produces: `export function rungCandidates(ladder, related, dist, cur, clue, wide, path) -> { near: number[], pool: number[], fits: string[] }` — `near` = `clue.kind === "link" && wide ? wide[cur] : ladder.neighbors[cur]`; `pool` = `near` filtered by `fitsClue` and not on `path`; `fits` = words of `pool` with `dist[v] === dist[cur] - 1`. `linkedGuess` uses it (no behaviour change).

- [ ] **Step 1: Write the failing tests** in `tests/js/missreasons.test.mjs`. Copy the tiny fixture from `tests/js/linked.test.mjs:43-64` and extend it locally: append words `trucker` and `garage` (no neighbors of their own), and push `I.garage` onto `nb[I.jeep]` (a neighbor of jeep that can't reach port). `g = linkedGame(tiny, puzzle)`:

```js
const why = (typed) => linkedGuess(tiny, related, g.dist, ["jeep"], typed, "port", I.truck, [], g.wide).why;
assert.equal(why("trucker"), "form");  // baseForms -> truck, which fits
assert.equal(why("tinker"), "far");    // real word, not a neighbor of jeep
assert.equal(why("ship"), "away");     // neighbor, 4 to go vs jeep's 3
assert.equal(why("garage"), "away");   // neighbor that can't reach port (dist -1)
assert.equal(why("tank"), "clue");     // neighbor, one closer, IsA the other way round
assert.equal(linkedGuess(tiny, related, g.dist, ["jeep"], "truck", "port", I.truck, [], g.wide).ok, true);
assert.equal(linkedGuess(tiny, related, g.dist, ["jeep"], "tinkr", "port", I.truck, [], g.wide).wrong, undefined);
```

- [ ] **Step 2: Run to verify they fail:** `node --test tests/js/missreasons.test.mjs` → FAIL (`why` is `undefined`).
- [ ] **Step 3: Implement.** Extract `rungCandidates` from the top of `linkedGuess`; at the final wrong return compute `why` in this order: `form` if any `baseForms(word)` is in `fits`; `far` if the guess's index is not in `near`; `clue` if `dist[v] >= 0 && dist[v] < dist[cur]`; otherwise `away`.
- [ ] **Step 4: Run all JS tests** → all PASS (existing `linked.test.mjs` proves no behaviour change).
- [ ] **Step 5: Commit:** `git add js/logic.js tests/js/missreasons.test.mjs && git commit -m "Say why a wrong word missed (logic)"`

### Task 2: Show reasons and bands; fix stale copy (closes PR 1)

**Files:**
- Modify: `js/logic.js` near `rankFill` (~312) — add `rankBand`, `missReason`
- Modify: `js/game.js` `submit` (~640-661: keep `res.why` alongside `missed`), `update` (~788: the miss line), `renderTried` (~741-756: band text)
- Modify: `style.css:306` (`.feedback` reserved height); add `.feedback .miss` and `.tband`
- Modify: `README.md:134`, `.github/workflows/heartbeat.yml:5` (comment only)
- Test: `tests/js/missreasons.test.mjs`

**Interfaces:**
- Consumes: `why` from Task 1.
- Produces: `export function rankBand(rank) -> "very close" | "close" | "far"`; `export function missReason(why, word, cur, goal) -> string` (copy from Global Constraints).

- [ ] **Step 1: Write the failing tests:**

```js
assert.deepEqual([1, 10, 11, 40, 41, "?", null].map(rankBand), ["very close", "very close", "close", "close", "far", "far", "far"]);
assert.equal(missReason("far", "tinker", "jeep", "port"), "tinker is too far from jeep in meaning.");
assert.equal(missReason("away", "ship", "jeep", "port"), "ship is close to jeep, but doesn't lead toward port.");
assert.equal(missReason("clue", "tank", "jeep", "port"), "tank gets closer, but doesn't fit the clue.");
assert.equal(missReason("form", "trucker", "jeep", "port"), "Right track — try another form of that word.");
```

- [ ] **Step 2: Run to verify they fail** → FAIL (not exported).
- [ ] **Step 3: Implement** `rankBand` and `missReason`. In `game.js`, on a miss render one `<p class="miss">` holding the reason plus a `visually-hidden` span " It costs one move." (replaces the hidden-only line). In `renderTried`, append `h("span", { class: "tband" }, " · " + rankBand(m.rank))` after the word and add the band to the chip's screen-reader text. CSS: `.feedback` min-height fits two lines plus today's padding; `.feedback .miss` padded like `.muted`, normal text colour; `.tband` muted, weight 400.
- [ ] **Step 4: Fix copy:** README line 134 → "checks at 09:37 UTC that tomorrow's puzzle is live."; heartbeat.yml line-5 comment → any one of tomorrow's files being served is enough. Workflow logic untouched.
- [ ] **Step 5: Run all JS tests** → PASS.
- [ ] **Step 6: Manual check:** `python -m http.server 8000` in the repo, open `http://localhost:8000/` at 360 px wide; play the daily; make each kind of miss you can find; the reply shows, the input doesn't move, chips read "word · band". Reload mid-game: old chips still render.
- [ ] **Step 7: Commit:** `git add js style.css README.md .github/workflows/heartbeat.yml tests/js && git commit -m "Show why a word missed and how close it was"` — PR 1 ends here.

### Task 3: `finishedPath` and `recapSteps`

**Files:**
- Modify: `js/logic.js` (both functions after `linkedHint`)
- Modify: `js/game.js:710-713` (`wayUp` body → `return finishedPath(game, state);`)
- Test: `tests/js/recap.test.mjs` (new)

**Interfaces:**
- Consumes: `rungCandidates` (Task 1), `plannedNext`, `rungClue`, `linkedRung`.
- Produces:
  - `export function finishedPath(game, state) -> string[]` — `state.path`, or when `state.status === "gaveUp"` the path completed rung by rung with each rung's planned word (today's `wayUp`).
  - `export function recapSteps(game, state, path) -> Array<{ from, to, link: string|null, others: string[], total: number, how: "first"|"tries"|"revealed"|"shown"|null }>` — one entry per step `path[k] → path[k+1]`. `link` = `rungClue(ladder, related, from, to).text` when its `kind === "link"`, else `null`. `others`/`total`: clue at `path[k]` recomputed via `plannedNext`, then `rungCandidates(..., path.slice(0, k + 1))`'s `fits` minus `to` and minus every word of `path`; `others` = first 5. `how`: step into the goal → `null` (and `others: []`, `total: 0`); given-up game and `k >= state.path.length - 1` → `"shown"`; else `state.rungs[k]?.revealed` → `"revealed"`; misses or hints → `"tries"`; else `"first"`.

- [ ] **Step 1: Write the failing tests** with the tiny fixture:
  - Won perfect game, path `["jeep","truck","tanker","port"]`, `rungs: []`: 3 steps; step 0 `link === "A broader word for jeep"`, `others` deep-equals `["van"]`, `total === 1`, `how === "first"`; step 1 `link === null`; step 2 `how === null`, `others.length === 0`.
  - Same path with `rungs[0] = { misses: [{ word: "ship", rank: "?" }], hints: 0 }` → step 0 `how === "tries"`; with `{ misses: [], hints: 6, revealed: true }` → `"revealed"`.
  - Given up at the start: `state = { ...linkedStart(puzzle), status: "gaveUp" }`; `finishedPath(g, state)` deep-equals `["jeep","truck","tanker","port"]`; steps 0–1 `how === "shown"`, step 2 `null`; no step's `others` contains a word of the path.
- [ ] **Step 2: Run to verify they fail** → FAIL (not exported).
- [ ] **Step 3: Implement** both functions and swap `wayUp`'s body.
- [ ] **Step 4: Run all JS tests** → PASS.
- [ ] **Step 5: Commit:** `git add js/logic.js js/game.js tests/js/recap.test.mjs && git commit -m "Recap data for a finished ladder"`

### Task 4: Recap on the end card (closes PR 2)

**Files:**
- Modify: `js/game.js:794-821` (`renderWin`), `style.css:443-446`

**Interfaces:**
- Consumes: `finishedPath`, `recapSteps` (Task 3).

- [ ] **Step 1: Implement.** In `renderWin`, replace the `reasons ? … : null` block with a recap shown for every finished game: heading `Your climb, step by step:` when won, `One way up, step by step:` when given up; an `<ol class="recap">` of rows. Each non-goal row is `<details><summary>${from} → ${to} · ${text}</summary>${others line}</details>`, where `text` = the AI reason when `reasons` exists and the path equals `puzzle.route`, else `link ?? "close in meaning"`. The goal step is a plain row with no body. Collapsed by default. Left-aligned, max-width 34ch like `.win .reasons`.
- [ ] **Step 2: Run all JS tests** → PASS (`syntax.test.mjs` parses game.js).
- [ ] **Step 3: Manual check** at 360 px: win today's daily → recap shows; rows open by tap and by keyboard (Enter/Space on the summary); give up an Unlimited ladder → "One way up" recap, no duplicates; an archive day with non-empty `reasons`, played on its route, still shows those reasons.
- [ ] **Step 4: Commit:** `git commit -am "Show a recap of every finished ladder"` — PR 2 ends here.
