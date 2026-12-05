# Show-first feedback: miss reasons, closeness bands, end-of-game recap

Date: 2026-12-05 · Branch: `show-first-feedback`
Research behind it: `~/research/meaning-ladder/raw/` (idea-review, skill-growth-research, drafts-2-4-review).

## Why
Players should get better at Meaning Ladder over time. Today a wrong word costs a move and the screen shows nothing but a chip in the "Not it:" list, and a win shows no route at all on seeded puzzles (the step-by-step list needs AI `reasons`, which seeded files have empty). Research (feedback content, worked examples after the attempt; WordleBot, Weaver, Connections "one away", Contexto bands) says players learn from *why* a move failed and from seeing other good routes *after* trying.

## Goals
1. Every wrong word says why it didn't count.
2. Each "Not it:" chip says how close it was in words, not only a bar.
3. Every finished ladder (won or given up, daily or Unlimited) ends with a recap of the path, the link behind each step, and the other words that would have worked.
4. Fix the one stale README line (and matching workflow comment) about three daily puzzles.

## Non-goals
- No rule, cost, score, medal, share-square or saved-data change. A wrong word still costs exactly one move; everything free today stays free.
- No new hints, no stats, no adaptive Unlimited (later phases).
- Sister-game buttons on the home page are **not touched** (user's call).
- No new data files, no backend, no new similarity model.

## Anti-goals (a failure even if it works)
- A miss reply that names or spells the answer, or hints at its letters (hints never show the first letter; replies must not either).
- Feedback that makes the layout jump on a phone.
- A recap that shows on a game still in progress.

## Constraints
- Static GitHub Pages; all data is already in the browser (`ladder.neighbors`, `game.wide`, `game.dist`, `ladder.related`).
- Logic lives in `js/logic.js` (pure, tested with `node --test tests/js/*.test.mjs`); rendering in `js/game.js`.
- Saved games (storage schema 8) must load unchanged. `r.misses` entries keep the shape `{ word, rank }`.

## Approaches considered
- **A. Show-first (chosen):** surface what the code already knows; no rules change. Two or three small PRs.
- B. Hint-first ("Warmer" hint before letters): changes costs and share squares — a rules change; better after A.
- C. Everything at once (A + B + stats + adaptive Unlimited): saved-data change and hard to tell which part helped.
User picked A, minus moving the sister-game buttons.

## Design

### 1. Miss reasons (`js/logic.js` `linkedGuess`, `js/game.js` `submit`/`update`)
Today `linkedGuess` returns `{ ok:false, wrong:true, word }`. Add `why`, decided in this order. `cur` = current word, `near` = the neighbor list the guess was judged against (`wide[cur]` on a link rung, `ladder.neighbors[cur]` on a letters rung — the same list `pool` is built from), `v` = the guess's index:

| `why` | Condition | Reply (shown; costs the move as today) |
|---|---|---|
| `form` | some base form of the guess (`baseForms`) is in `fits` | "Right track — try another form of that word." |
| `far` | `v` not in `near` | "WORD is too far from CUR in meaning." |
| `away` | `v` in `near`, `dist[v] >= dist[cur]` | "WORD is close to CUR, but doesn't lead toward GOAL." |
| `clue` | `v` in `near`, `dist[v] < dist[cur]`, doesn't fit the clue | "WORD gets closer, but doesn't fit the clue." |

Words in replies are shown the way the game already shows words (lowercase, as in "Already tried X."). `GOAL` is `state.puzzle.goal` (always visible). The `form` reply never names the base word.
`game.js` line ~788 currently writes a visually hidden sentence on a miss; make the reason a visible line in the same `feedback` slot, keeping the screen-reader text ("X is not it. It costs one move.") with the reason appended. The slot keeps a reserved height so a reply never shifts the input (check at 360 px wide with a long word, e.g. "photosynthesis").
`why` is not saved: the chip list is the lasting record.

### 2. Closeness band on chips (`js/logic.js` new `rankBand`, `js/game.js` `renderTried`)
`rankBand(rank)`: number ≤ 10 → "very close"; ≤ 40 → "close"; any other number, `"?"` or `null` → "far". (40 = the always-loaded head list; ranks beyond it only exist for legacy puzzles.) Show the band as small muted text inside each chip after the word ("kennel · close"), and add it to the chip's screen-reader text. Chip order and fill bar stay as they are.

### 3. End-of-game recap (`js/logic.js` new `recapSteps`, `js/game.js` `renderWin`)
Recapped path: `state.path` when won; `wayUp()` (game.js ~710, the player's words then the planned rest) when given up. `wayUp` moves into `logic.js` (or `recapSteps` takes the finished path as an argument) so it can be tested.
`recapSteps(game, state, path)` returns, for each step `path[k] → path[k+1]`:
- `from`, `to`
- `link`: the existing clue wording for that step if it has a clean link (`rungClue` / `linkClue` text), else `null` (shown as "close in meaning"). No new relation copy.
- `others`: other words that would have counted at that rung: recompute the rung's clue with `plannedNext` from `path[k]`, apply the same `pool`/`fits` filter `linkedGuess` uses, drop `to` and any word already on the path; first 5 in neighbor order, plus the total count.
- `how`: `"first"` (no misses, no hints on that rung), `"tries"` (misses or hints), `"revealed"`, or `"shown"` (a step after the player gave up) — matching `shareSquares`.
The step into the goal plays itself; show it without "others".
`renderWin` shows the recap under the medal line for every finished game. When the puzzle has AI `reasons` and the path equals the stored route, show those reasons as the step text instead of the clue text (today's AI-day behaviour kept). Each step row is a `<details>`: summary = "car → wheel · Part of the car"; body = "Also worked: tire, axle, … (7 in all)" or "No other word worked here." Collapsed by default.

### 4. Stale copy
`README.md` ~line 134: "checks at 09:37 UTC that tomorrow's three puzzles are live" → "that tomorrow's puzzle is live". Same in the header comment of `.github/workflows/heartbeat.yml` (~line 5). The workflow logic already accepts any one file; don't change it.

## Testing
- `tests/js`: `linkedGuess` returns each `why` on a fixture ladder (one case each), free replies and `ok` results unchanged. `rankBand` edges (10, 11, 40, 41, "?", null). `recapSteps` on a won path, a path with a revealed rung, and a given-up game; `others` never contains the played word or a word on the path.
- Manual: today's daily and one Unlimited ladder at 360 px; one miss of each kind; finish; open a recap row.

## PR order
1. Miss reasons + bands + stale copy (logic, UI, tests).
2. Recap.

## Calls made during review (builder's or Claude's, check these)
- A guess that can't reach the goal at all (`dist[v] === -1`) gets `away`, not `clue`.
- The recap replaces today's AI-reasons block in `renderWin`; on AI days whose path matches the stored route, the reasons become the step text.
- Screen readers hear the miss once: the visible reason and the hidden sentence are not both announced in full.
- The reply slot reserves two lines.
- The rung the player gave up on is `"shown"`; the step into the goal gets no badge.
- The `form` reply does tell the player that another form of their word counts. That is intended: it never names the word.

## Left to the builder
Exact CSS for band text and recap rows (reuse existing classes and tokens); copy tweaks under 60 characters that keep the meaning; whether `recapSteps` caches per rung.
