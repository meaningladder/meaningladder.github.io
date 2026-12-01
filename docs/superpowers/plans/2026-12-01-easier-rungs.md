# Easier Rungs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On link-clue rungs, accept clue-fitting words from the closest 30 (climb or swap sideways), and make every clue sentence read naturally.

**Architecture:** All acceptance logic lives in `linkedGuess` and `linkedSubmit` (`js/logic.js`), using a per-view list of the closest 30 two-way neighbors built from `ladder.fullNeighbors`. Swaps replace `path[k]` in place, so "path[k] is rung k" holds and saves stay valid. Clue wording lives in `LINK_CLUES` (`js/logic.js`).

**Tech Stack:** Vanilla ES modules, `node --test`; Python 3.12 with pytest (the project's `.venv`) only if `INFORMATIVE` changes.

**Spec:** `docs/superpowers/specs/2026-12-01-easier-rungs-design.md`

## Global Constraints

- Letters-clue rungs keep today's rule: closest 10, must be one rung closer.
- Wide list: closest 30, two-way (`twoWayNeighbors(fullNeighbors, 30)`), removed words dropped (`dropSteps`). Fall back to `ladder.neighbors` when `fullNeighbors` is missing (hand-made test maps).
- A swap costs exactly one move. A fits-but-unusable word costs nothing.
- Par, medals, points and hints are unchanged. No puzzle files change.
- `js/seeded.js` and `scripts/ladder_core.py` are twins: any `INFORMATIVE` change goes on both sides, and both suites must pass.
- No attribution lines in commits or PR text.

## Review Focus

- A swap on the start rung (k = 0): the ladder shows the new word with the "start" tag, and `puzzle.start` and the share label are unchanged.
- A swap after hints on that rung: hint letters reset to the new word's clue, `state.hints` and `moves` keep what was spent.
- Swapping back to a word already swapped away from: it is "already on the ladder" (free), with no loop.
- A plural of a swap word ("guitarists") counts as the swap, the same way plurals count for climbs.
- A saved game from before this change (no `swappedFrom`) loads and shares as before.

---

### Task 1: Accept climbs and swaps from the closest 30 on link rungs

**Files:**
- Modify: `js/logic.js` (`linkedGuess`, `linkedSubmit`, `linkedGame`, `shareSquares`)
- Test: `tests/js/linked.test.mjs`, `tests/js/logic.test.mjs`

**Interfaces:**
- Produces: `linkedGuess(...)` returns `{ ok: true, word, note?, swap?: true }`, or `{ ok: false, error, fits?: true }` (free), or `{ ok: false, wrong: true, word }`. Same parameters as today.
- Produces: `linkedSubmit` on a swap sets `state.path[k] = word`, sets `state.rungs[k] = { misses: [], hints: 0, swappedFrom: [...(old.swappedFrom ?? []), oldWord] }` and adds one move. It returns the `linkedGuess` result.
- Produces: `linkedGame(...)` also carries `wide: number[][]`, computed once per ladder view and cached on the view (`ladder.wide30 ??= ...`).
- Produces: `shareSquares` shows 🟨 for a rung whose record has a non-empty `swappedFrom`, unless it is ✅ or ⬜.

- [ ] **Step 1: Write the failing tests** in `tests/js/linked.test.mjs`. Extend the hand-made map with a `fullNeighbors` copy where jeep's row also has `suv` (IsA from jeep, the same relation and direction as jeep→truck, and its only neighbor `truck`, so it sits at the same height as jeep) and a word `boat` (IsA from jeep, distance 4). Test `"a clue-fitting word at the same height swaps in for one move"`:
  - `linkedSubmit(g, s, "suv")` returns `ok: true, swap: true`. Then `s.path` is `["suv"]`, `s.moves` is 1, `s.rungs[0].swappedFrom` is `["jeep"]`, and `linkedRung(g, s).cur` is suv's index.
  - `linkedSubmit(g, s, "jeep")` gives an `error` (already on the ladder) and `s.moves` stays 1.
  - `linkedSubmit(g, s, "boat")` gives `fits: true` with an error containing "fits the clue", and `s.moves` is unchanged.
  - A letters rung (truck's) does not accept a same-height word that fits its letters.
- [ ] **Step 2: Write the failing share test** in `tests/js/logic.test.mjs`: `shareSquares({ path: ["a","b","goal"], rungs: [{ misses: [], hints: 0, swappedFrom: ["x"] }], status: "won" })` gives `"🟨✅"`.
- [ ] **Step 3: Run** `node --test "tests/js/*.test.mjs"`. Expected: the new tests FAIL, and everything else passes.
- [ ] **Step 4: Implement** in `js/logic.js`. On a link clue, the candidates are `game.wide[cur]` (or `ladder.neighbors[cur]` when there is no wide list). Climb when `dist[v] === dist[cur] - 1`. Swap when `dist[v] === dist[cur]` and `v` isn't on the path. Any other fitting word in the wide list gives a free `fits` error: `` `${word} fits the clue, but it won't get you up the ladder from here. Try another.` `` Plurals resolve against the climb and swap lists with `pluralPair`. Pass `game.wide` through to `linkedGuess` as a new last parameter (default `null`).
- [ ] **Step 5: Run** `node --test "tests/js/*.test.mjs"`. Expected: all pass.
- [ ] **Step 6: Commit** `js/logic.js tests/js/linked.test.mjs tests/js/logic.test.mjs docs/superpowers/` with "Accept clue-fitting words from the closest 30; swap sideways".

### Task 2: Show swaps in the game screen

**Files:**
- Modify: `js/game.js` (`submit`, `rows`, `showHelp`)
- Test: `tests/js/syntax.test.mjs` (existing; it must still pass)

**Interfaces:**
- Consumes: `res.swap` and `res.fits` from Task 1, and `state.rungs[k].swappedFrom`.

- [ ] **Step 1: In `submit`**, when `res.swap` is set, set `note` to `` `${res.word} counts! It's on the same rung as ${old}, so you swap onto it. New clue below.` ``, where `old` is `state.path[k]` read before submitting. Set `justSolved = k - 1` so rung k animates, and clear the input. `res.fits` goes through the existing free `error` path.
- [ ] **Step 2: In `rows`**, the start row shows `state.path[0]` (the shown path) instead of `puzzle.start`.
- [ ] **Step 3: In `showHelp`**, rule 2 adds: " A word that fits the clue but isn't closer still counts: you swap onto it, for one move."
- [ ] **Step 4: Run** `node --test "tests/js/*.test.mjs"`. Expected: all pass. Then serve with `.venv/Scripts/python.exe -m http.server` and play today's ladder in a browser: type a same-height fitting word, check the note, the new clue, the move count and the start tag. Record what you saw.
- [ ] **Step 5: Commit** `js/game.js` with "Game screen: swap note, start rung shows the swapped word, How to play".

### Task 3: Clue cleanup

**Files:**
- Create (scratchpad, not committed): a script that lists every link clue shown by `puzzles/*.json` route steps (skipping the goal step), grouped by relation and direction, each with its real words.
- Modify: `LINK_CLUES` in `js/logic.js`. If a relation is dropped, also `INFORMATIVE` in `js/seeded.js` and its twin in `scripts/ladder_core.py`.
- Test: `tests/js/linkclue.test.mjs`

- [ ] **Step 1: Run the listing script** and save its output to the scratchpad as `clues-before.txt`.
- [ ] **Step 2: Draft rewrites** for every template that reads badly with its real words. Write `clues-after.txt` in the same format, using the proposed wordings.
- [ ] **STOP: show the user the before and after files and get approval** (the spec requires it). Apply only what they approve.
- [ ] **Step 3: Update the tests** in `tests/js/linkclue.test.mjs` to the approved wordings, run them, and watch them fail.
- [ ] **Step 4: Apply the approved `LINK_CLUES` changes.** If a relation is dropped, remove it from `INFORMATIVE` on both sides, then run `.venv/Scripts/python.exe -m pytest -q`. Expected: all pass, or only tests that pinned the dropped relation fail; update those to the new rule.
- [ ] **Step 5: Run** `node --test "tests/js/*.test.mjs"`. Expected: all pass.
- [ ] **Step 6: Commit** with "Clues read naturally: reworded link clues".
