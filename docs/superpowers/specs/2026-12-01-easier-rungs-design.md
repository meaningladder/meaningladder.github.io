# Easier rungs: accept real answers, swap sideways, clean up clues

## Intent
Players told the user the game stops being fun once they need a hint, because
"I couldn't find the word that fits." Finding a word must stay the player's own
work: the user wants each rung to feel like an accomplishment, so no
multiple-choice. Make more of the words a person would naturally type count,
and make every clue read like plain English.

## What we measured (279 rungs of the dailies from 2026-11-01 to 2026-12-01)
- Today, only one word counts on 266 of 279 rungs (1.08 on average).
- The blocker is "must be one rung closer", not "closest 10 in meaning".
  Allowing the closest 30 while still requiring a step closer gives 1.12.
- Accepting words that fit a link clue from the closest 30 and are not farther
  from the goal: 218 rungs with one word, 1.53 on average. Of the 132 extra
  words, 117 sit at the same height, 9 climb one rung, and 6 would skip two.
- 188 rungs have a link clue and 91 have a letters clue.

## Goals
- A word that fits a link clue and is close in meaning counts, even if it
  doesn't get the player closer.
- Every clue sentence reads naturally for the words it is shown with.

## Non-goals
- Letters-clue rungs ("6 letters, starts with S") keep today's rule (closest 10,
  must get closer). Widening them lets nonsense like "saddle" through.
- No multiple choice, no change to par, medals, points or the hint rules.
- No puzzle re-generation.

## Anti-goals
- Gold must still mean finishing in par, so sideways moves cost a move.
- No accepted word may leave the player with no way to the goal.

## Approaches considered
- **A, the closest 30 but still must get closer:** measured +0.04 words per
  rung. Rejected because it does almost nothing.
- **B, free wrong guesses and stronger hints:** the player stays stuck. Rejected
  as the main fix.
- **C, more common words when generating puzzles:** only helps new days.
  Deferred.
- **A+ with swap (picked by the user):** below.

## Design

### Acceptance (link-clue rungs only), in `linkedGuess` (js/logic.js)
Candidates are the current word's closest 30 neighbors, two-way, with removed
words left out. The first 40 are already in the downloaded head file, so there
is no new download. A candidate `v` that fits the clue (same relation and
direction, `fitsClue`) is:
- **Climb:** `dist[v] === dist[cur] - 1` is a normal step. It plays like today.
- **Swap:** `dist[v] === dist[cur]`. The word replaces the current top word of
  the path, at the same rung. It costs one move. The rung's clue is now made
  from the new word, and that rung's misses and hints start fresh. The
  replaced word is kept in the rung record (`swappedFrom: [...]`) for the share
  grid and the feedback context. Swapping is allowed on the start rung too: the
  "start" tag moves to the new word, and `puzzle.start` stays as it was for
  stats and sharing.
- **Fits but not usable:** the word skips two or more rungs, is farther away,
  or has no route. It is **free** (no move) with the message "<word> fits the
  clue, but it won't get you up the ladder from here. Try another."

The top-10 rule is unchanged otherwise. Letters-clue rungs are unchanged. A
plural counts as its singular, as today.

### Feedback
- Swap note: "<word> counts! It's on the same rung as <old>, so you swap onto
  it. New clue below." (one move)
- Share grid: a rung that had a swap shows 🟨, like a rung with misses.
- The "Not it" chips for wrong words stay as they are.

### Clue cleanup (`LINK_CLUES` in js/logic.js)
1. Write a throwaway script that lists every link clue the published puzzles
   show (route steps with a clean link), grouped by relation and direction,
   with the real words.
2. Read the list. Rewrite every template that reads badly for its real words
   (suspects: HasSubevent, MotivatedByGoal, HasPrerequisite, Desires,
   CapableOf, ReceivesAction).
3. If a relation can't read naturally with any wording, stop using it for clues
   on both sides: take it out of `INFORMATIVE` in `js/seeded.js` and in its
   Python twin. Those steps then fall back to the letters clue. Past days with
   that relation show the letters clue from then on; this is accepted.
4. Show the user the before and after list for approval before it ships.

### How to Play
Rule 2 adds: "A word that fits the clue but isn't closer still counts: you
swap onto it, for one move."

## Constraints
- `js/seeded.js` and `scripts/ladder_core.py` are twins. Any `INFORMATIVE`
  change happens on both sides, and both test suites must pass.
- Saved games: path semantics stay "path[k] is the word on rung k", so
  existing saves load unchanged.

## Left to the builder
- How the swap animates (reuse the `enter` animation on the swapped rung).
- Where the swap and the fits-but-not-usable logic sits inside `linkedSubmit`.
