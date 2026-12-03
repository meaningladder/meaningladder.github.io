"""Unit tests for ladder_core: BFS, seeded randomness, dates, validation."""
import json
from datetime import date
from pathlib import Path

import pytest

from ladder_core import (
    ROOT,
    Ladder,
    LEVELS,
    level_band,
    seed_base,
    bfs_route_stats,
    bfs_routes,
    fnv1a32,
    game_number,
    load_config,
    load_ladder,
    mulberry32,
    seeded_sample,
    validate_pair,
)

FIXTURE = Path(__file__).parent / "fixtures" / "seeded_vectors.json"

# A tiny hand-made directed graph:
#
#   a -> b -> d -> e        a -> c -> d  (two shortest routes a..d)
#   e -> a                  f is a dead end nobody points to: f -> a
#
TINY_WORDS = ["a", "b", "c", "d", "e", "f"]
TINY_NEIGHBORS = [[1, 2], [3], [3], [4], [0], [0]]
A, B, C, D, E, F = range(6)


def tiny_ladder(**band_overrides) -> Ladder:
    config = {"minPar": 3, "maxPar": 6, "graphVersion": 0, "bands": {}}
    return Ladder(words=TINY_WORDS, index={w: i for i, w in enumerate(TINY_WORDS)},
                  neighbors=TINY_NEIGHBORS, candidates=sorted(TINY_WORDS),
                  candidate_set=set(TINY_WORDS) - {"c"}, config=config)


# ---------------------------------------------------------------- BFS
def test_bfs_distance_and_routes():
    assert bfs_routes(TINY_NEIGHBORS, A, B) == (1, 1)
    assert bfs_routes(TINY_NEIGHBORS, A, D) == (2, 2)  # via b or via c
    assert bfs_routes(TINY_NEIGHBORS, A, E) == (3, 2)
    assert bfs_routes(TINY_NEIGHBORS, A, A) == (0, 1)


def test_closer_first_moves():
    """Both of a's first moves (b, c) begin a shortest route to d and to e."""
    assert bfs_route_stats(TINY_NEIGHBORS, A, D) == (2, 2, 2)
    assert bfs_route_stats(TINY_NEIGHBORS, A, E) == (3, 2, 2)
    assert bfs_route_stats(TINY_NEIGHBORS, A, B) == (1, 1, 1)  # only b itself
    assert bfs_route_stats(TINY_NEIGHBORS, B, A) == (3, 1, 1)
    assert bfs_route_stats(TINY_NEIGHBORS, A, F) == (None, 0, 0)
    # A shortcut a -> d makes d's ripple-2 routes irrelevant: only one first move helps.
    assert bfs_route_stats([[1, 2, 3], [3], [3], [4], [0], [0]], A, E) == (2, 1, 1)


def test_bfs_unreachable():
    assert bfs_routes(TINY_NEIGHBORS, A, F) == (None, 0)  # nothing points to f


def test_bfs_is_directed():
    """Pitfall #1: a -> b is one step, but b -> a needs the long way round."""
    assert bfs_routes(TINY_NEIGHBORS, A, B)[0] == 1
    assert bfs_routes(TINY_NEIGHBORS, B, A)[0] == 3  # b -> d -> e -> a


# ---------------------------------------------------------------- seeded randomness
def test_fnv1a_standard_vectors():
    assert fnv1a32("") == 0x811C9DC5
    assert fnv1a32("a") == 0xE40C292C
    assert fnv1a32("foobar") == 0xBF9CF968


def test_mulberry32_is_deterministic_and_in_range():
    r1, r2 = mulberry32(42), mulberry32(42)
    xs = [r1() for _ in range(1000)]
    assert xs == [r2() for _ in range(1000)]
    assert all(0 <= x < 1 for x in xs)
    assert xs[:5] != [mulberry32(43)() for _ in range(5)]


def test_python_matches_golden_fixture():
    """If this fails after editing candidates/graph, seeded puzzles changed
    (pitfall #4). Regenerate with scripts/make_fixtures.py on purpose."""
    fx = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for text, h in fx["fnv1a32"].items():
        assert fnv1a32(text) == h
    for seed, values in fx["mulberry32"].items():
        r = mulberry32(int(seed))
        assert [r() for _ in values] == values


def test_seeded_sample_deterministic():
    items = [f"w{i}" for i in range(100)]
    s1 = seeded_sample(items, 10, "sample#2026-11-12")
    assert s1 == seeded_sample(items, 10, "sample#2026-11-12")
    assert len(set(s1)) == 10
    assert s1 != seeded_sample(items, 10, "sample#2026-11-13")


# ---------------------------------------------------------------- dates
def test_game_number():
    launch = date(2026, 11, 12)
    assert game_number(date(2026, 11, 12), launch) == 1
    assert game_number(date(2026, 11, 13), launch) == 2
    # Across the US DST change (2027-03-14) and a leap day: still whole days.
    assert game_number(date(2027, 3, 15), launch) == 124
    assert game_number(date(2028, 3, 1), launch) == 476
    with pytest.raises(ValueError):
        game_number(date(2026, 11, 11), launch)


def test_levels_cover_easy_medium_hard():
    from ladder_core import rules_for

    cfg = load_config()
    assert LEVELS == ("easy", "medium", "hard")
    # One set of rules for every day since 2026-11-16 (Nov 1-12 used to be
    # top 100 with par 3/3/4): open top-10 ladders, Easy 3, Medium 4, Hard 5.
    assert len(cfg["rules"]) == 1
    for day in ("2026-11-01", "2026-11-12", "2026-11-13", None):
        assert [level_band(lv, rules_for(cfg, day))["par"] for lv in LEVELS] == [3, 4, 5]
    easy = level_band("easy", rules_for(cfg, "2026-11-12"))
    assert easy["level"] == "easy" and easy["label"] == "Easy"
    assert seed_base("2026-11-12", "hard") == "2026-11-12:hard"


def test_rules_eras_pick_by_date():
    from ladder_core import rules_for

    cfg = load_config()
    assert cfg["rules"][0]["from"] == cfg["launchDate"]  # every date has rules
    assert [e["from"] for e in cfg["rules"]] == sorted(e["from"] for e in cfg["rules"])
    # Since 2026-11-16 every day plays top 10 both ways (Nov 1-12 were top 100).
    assert rules_for(cfg, "2026-11-01")["stepLimit"] == 10
    assert rules_for(cfg, "2026-11-12")["stepLimit"] == 10
    assert rules_for(cfg, "2026-11-13")["stepLimit"] == 10
    assert rules_for(cfg, "2030-01-01")["stepLimit"] == 10
    assert rules_for(cfg, None)["stepLimit"] == 10  # Unlimited: newest rules
    assert rules_for(cfg, "2026-11-13")["twoWay"] is True
    assert rules_for(cfg, "2026-11-12")["twoWay"] is True
    # Every word now has 10+ links in both ways, so the thin-goal rule is gone.
    assert "minGoalInDegree" not in rules_for(cfg, "2026-11-13")
    merged = rules_for(cfg, "2026-11-13")
    assert "rules" not in merged and merged["launchDate"] == cfg["launchDate"]


# ---------------------------------------------------------------- validation
@pytest.mark.parametrize("start, goal, reason_part", [
    ("a", "a", "same word"),
    ("a", "zzz", "not in the word graph"),
    ("a", "c", "not an allowed start/goal"),  # c is in the graph, not a candidate
    ("a", "f", "no path"),
    ("a", "b", "par 1 is outside"),
    ("a", "e", "recent"),
])
def test_validator_rejects_bad_pairs(start, goal, reason_part):
    v = validate_pair(tiny_ladder(), start, goal, recent={"e"} if goal == "e" else set())
    assert not v.ok
    assert reason_part in v.reason


def test_validator_accepts_and_checks_band():
    lad = tiny_ladder()
    assert validate_pair(lad, "a", "e").ok  # par 3, 2 routes
    band = {"par": 3, "minRoutes": 1, "maxRoutes": 1}
    v = validate_pair(lad, "a", "e", band)
    assert not v.ok and "routes" in v.reason
    assert not validate_pair(lad, "a", "e", {**band, "par": 4}).ok


def test_in_degrees_and_min_goal_in_degree():
    from ladder_core import in_degrees

    lad = tiny_ladder()
    assert in_degrees(lad) == [2, 1, 1, 2, 1, 0]  # a <- e, f; d <- b, c; ...
    assert validate_pair(lad, "a", "e").ok  # no minGoalInDegree: no check (old eras)
    lad.config["minGoalInDegree"] = 2
    v = validate_pair(lad, "a", "e")  # only d steps to e
    assert not v.ok and "only 1 words step to 'e'" in v.reason
    lad.config["minGoalInDegree"] = 1
    assert validate_pair(lad, "a", "e").ok


def test_shortest_route_and_incoming_words():
    from ladder_core import incoming_words, shortest_route

    assert shortest_route(TINY_NEIGHBORS, A, E) == [A, B, D, E]  # b is a's closer neighbor
    assert shortest_route(TINY_NEIGHBORS, A, A) == [A]
    assert shortest_route(TINY_NEIGHBORS, A, F) is None
    assert incoming_words(tiny_ladder(), ["d", "a", "f"]) == {"d": ["b", "c"], "a": ["e", "f"],
                                                               "f": []}
    assert incoming_words(tiny_ladder(), ["d"], limit=1) == {"d": ["b"]}


def test_validator_checks_closer_first_moves():
    lad = tiny_ladder()
    band = {"par": 3, "minRoutes": 1, "maxRoutes": 9}
    v = validate_pair(lad, "a", "e", {**band, "minCloserFirstMoves": 2})
    assert v.ok and v.closer == 2
    v = validate_pair(lad, "a", "e", {**band, "minCloserFirstMoves": 3})
    assert not v.ok and "first moves" in v.reason
    assert not validate_pair(lad, "a", "e", {**band, "maxCloserFirstMoves": 1}).ok
    assert validate_pair(lad, "a", "e", band).ok  # no limit set: old eras unaffected


def test_closer_bands_refuse_wide_step_limits(ladder):
    """JS tracks first moves in 32-bit masks; Python must refuse what JS can't count."""
    from ladder_core import ladder_view
    old = ladder_view(ladder, {**ladder.at("2026-11-12").config, "stepLimit": 100, "twoWay": False})
    with pytest.raises(ValueError):
        validate_pair(old, "door", "kidney", {**level_band("hard", old.config),
                                              "minCloserFirstMoves": 1})


# ---------------------------------------------------------------- real data
# The live open-ladder rules from 2026-11-13 (top 10, links both ways, par
# 3/4/5). The open-ladder tests below run on them.
OPEN_TOP10 = {
    "from": "2026-11-13", "stepLimit": 10, "twoWay": True,
    "excludeCandidates": "data/candidates_exclude_2026-11-13.json", "minPar": 3, "maxPar": 7,
    "levels": {
        "easy": {"label": "Easy", "par": 3, "minRoutes": 1, "maxRoutes": 100000,
                 "minCloserFirstMoves": 3},
        "medium": {"label": "Medium", "par": 4, "minRoutes": 1, "maxRoutes": 100000,
                   "minCloserFirstMoves": 3},
        "hard": {"label": "Hard", "par": 5, "minRoutes": 1, "maxRoutes": 100000},
    },
}


@pytest.fixture(scope="module")
def ladder():
    # Open top-10 two-way rules.
    from ladder_core import ladder_view

    base = load_ladder()
    return ladder_view(base, {**base.at("2026-11-12").config, **OPEN_TOP10})


def test_ladder_view_cuts_neighbor_lists(ladder):
    from ladder_core import ladder_view

    old = ladder_view(ladder, {**ladder.config, "stepLimit": 100, "twoWay": False})  # the retired top 100
    new = ladder  # top 10 both ways
    top20 = ladder_view(ladder, {**new.config, "stepLimit": 20, "twoWay": False})
    i = ladder.index["door"]
    assert len(old.neighbors[i]) == 100 and len(top20.neighbors[i]) == 20
    assert top20.neighbors[i] == old.neighbors[i][:20]  # lists are sorted: first 20 = top 20
    assert new.full_neighbors[i] == old.neighbors[i]
    # Two-way: own top 10 first, then words that list door in their top 10.
    assert new.neighbors[i][:10] == old.neighbors[i][:10] and len(new.neighbors[i]) >= 10
    assert all(i in new.neighbors[v] for v in new.neighbors[i])  # undirected
    # The same pair under each rule: top 100 par 4, top 20 one-way par 6,
    # top 10 both ways par 5 (after playtests asked for longer ladders).
    k = ladder.index["kidney"]
    assert bfs_routes(old.neighbors, i, k)[0] == 4
    assert bfs_routes(top20.neighbors, i, k)[0] == 6
    assert bfs_routes(new.neighbors, i, k)[0] == 5


def test_excluded_and_removed_words_leave_the_start_goal_pool(ladder):
    """Names and abstract words (the exclusion file) and removed obscure words
    are never a start or goal, on any day; they stay on the map otherwise."""
    from ladder_core import excluded_words

    view = ladder.at("2026-11-12")
    path = view.config["excludeCandidates"]
    excluded = excluded_words(json.loads((ROOT / path).read_text(encoding="utf-8")))
    assert view.candidates == [w for w in ladder.all_candidates
                               if w not in excluded and w not in ladder.removed]  # order kept
    for w in ("billy", "batman", "ayatollah", "behind", "wing", "jam", "afghan"):
        assert w not in view.candidate_set
    assert "wing" in view.index and view.neighbors[view.index["wing"]]  # still a legal step
    v = validate_pair(view, "billy", "volcano")
    assert not v.ok and "not an allowed start/goal" in v.reason
    assert ladder.at(None).candidates == view.candidates == ladder.at("2026-11-20").candidates


def test_era_exclusion_file_is_up_to_date():
    """data/candidates_exclude_2026-11-13.json is generated: hand edits to it,
    or to the .txt / names list without a rebuild, would drift apart."""
    from build_era_exclude import ERA, build, render

    obj = build()
    out = ROOT / "data" / f"candidates_exclude_{ERA}.json"
    assert out.read_text(encoding="utf-8") == render(obj)
    words = [w for ws in obj["categories"].values() for w in ws]
    assert len(words) == len(set(words))  # one category per word
    assert {"billy", "bobby", "ben", "amir"} <= set(obj["categories"]["name_neighbors"])


def test_seeded_linked_puzzle_same_seed_same_puzzle(ladder):
    from ladder_core import guide_route, rel_key, seeded_linked_puzzle

    ladder = ladder.at(None)  # the live rules: at least 2 clean link clues
    band = level_band("medium", ladder.config)
    first = seeded_linked_puzzle(ladder, seed_base("2026-11-17", "medium"), band)
    assert first == seeded_linked_puzzle(ladder, seed_base("2026-11-17", "medium"), band)
    assert first["par"] == band["par"] and band["minLinkedSteps"] == 2
    # Each level of a day is an independent puzzle.
    hard = seeded_linked_puzzle(ladder, seed_base("2026-11-17", "hard"), level_band("hard", ladder.config))
    assert (hard["start"], hard["goal"]) != (first["start"], first["goal"]) and hard["par"] == 5
    for p, lv in ((first, "medium"), (hard, "hard")):
        v = validate_pair(ladder, p["start"], p["goal"], level_band(lv, ladder.config))
        assert v.ok and (v.par, v.routes) == (p["par"], p["routes"])
        # The route a puzzle file stores shows at least 2 link clues (the
        # last step plays itself, so it doesn't count).
        route = guide_route(ladder.neighbors, ladder.linked, ladder.index[p["start"]], ladder.index[p["goal"]])
        assert len(route) == p["par"] + 1
        clean = sum(ladder.related.get(rel_key(a, b), ("RelatedTo",))[0] != "RelatedTo" for a, b in zip(route, route[1:-1]))
        assert clean >= level_band(lv, ladder.config)["minLinkedSteps"]


def test_seeded_linked_puzzle_fails_loudly(ladder, monkeypatch):
    import ladder_core
    from ladder_core import seeded_linked_puzzle

    monkeypatch.setattr(ladder_core, "LINKED_GIVE_UP", 3)  # 300 full BFS runs take ~45 s
    with pytest.raises(RuntimeError, match="no linked puzzle"):
        seeded_linked_puzzle(ladder, "x", {**level_band("hard", ladder.config), "par": 9})


def test_seeded_puzzles_match_fixture(ladder):
    from ladder_core import seeded_linked_puzzle

    fx = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for p in fx["puzzles"][:3]:  # the full list runs in the JS test
        dated = ladder.at(p["date"])
        got = seeded_linked_puzzle(dated, seed_base(p["date"], p["level"]), level_band(p["level"], dated.config))
        assert got == {k: p[k] for k in ("start", "goal", "par", "routes")}


def test_validate_pair_counts_only_informative_links(ladder):
    """abbey -> priest is par 3 with ConceptNet links on both shown steps of
    some shortest route (the third plays itself), but one is RelatedTo,
    which a clue can't explain."""
    from ladder_core import bfs_all, linked_from, linked_steps

    ladder = ladder.at(None)
    s, g = ladder.index["abbey"], ladder.index["priest"]
    dist = bfs_all(ladder.neighbors, s)[0]
    assert dist[g] == 3 and linked_from(ladder.neighbors, ladder.related, s, dist)[g] == 2
    assert linked_steps(ladder.neighbors, ladder.linked, s, g, 3) == 1
    easy = level_band("easy", ladder.config)
    v = validate_pair(ladder, "abbey", "priest", {**easy, "minLinkedSteps": 2})
    assert not v.ok and "1 linked steps" in v.reason
    assert validate_pair(ladder, "abbey", "priest", {**easy, "minLinkedSteps": 1}).ok


def test_a_link_on_the_goal_step_does_not_count():
    """The goal plays itself, so its step's clue is never shown. Two-way
    s-a-b-g and s-c-d-g (par 3): s-a and b-g are clean links on the first
    route, c-d on the second, so a player sees at most 1 link clue."""
    from ladder_core import bfs_all, guide_route, linked_from, linked_steps, rel_key, seeded_linked_puzzle

    words = ["s", "a", "b", "c", "d", "g"]
    S, A, B, C, D, G = range(6)
    nb = [[A, C], [S, B], [A, G], [S, D], [C, G], [B, D]]
    linked = frozenset({rel_key(S, A), rel_key(B, G), rel_key(C, D)})
    lad = Ladder(words=words, index={w: i for i, w in enumerate(words)}, neighbors=nb,
                 candidates=["g", "s"], candidate_set={"s", "g"},
                 config={"minPar": 3, "maxPar": 3, "twoWay": True}, linked=linked)
    assert linked_steps(nb, linked, S, G, 3) == 1
    assert linked_from(nb, linked, S, bfs_all(nb, S)[0])[G] == 1
    band = {"par": 3, "minRoutes": 1, "maxRoutes": 10, "minLinkedSteps": 2}
    v = validate_pair(lad, "s", "g", band)
    assert not v.ok and "1 linked steps" in v.reason
    assert validate_pair(lad, "s", "g", {**band, "minLinkedSteps": 1}).ok
    with pytest.raises(RuntimeError, match="no linked puzzle"):
        seeded_linked_puzzle(lad, "x", band)
    # Route choice ignores the hidden link too: both routes show 1 clue, so
    # the tie goes to the more similar first neighbor either way.
    assert guide_route(nb, linked, S, G) == [S, A, B, G]
    assert guide_route([[C, A], *nb[1:]], linked, S, G) == [S, C, D, G]


def test_fixture_puzzles_show_enough_link_clues(ladder):
    """Every picked fixture puzzle's stored route (guide_route, as a puzzle
    file stores it) shows at least minLinkedSteps link clues on the rungs a
    player sees: every step but the last."""
    from ladder_core import guide_route, rel_key

    fx = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for p in fx["puzzles"]:
        dated = ladder.at(p["date"])
        ix = dated.index
        route = guide_route(dated.neighbors, dated.linked, ix[p["start"]], ix[p["goal"]])
        assert len(route) == p["par"] + 1
        shown = sum(rel_key(a, b) in dated.linked for a, b in zip(route[:-2], route[1:-1]))
        assert shown >= level_band(p["level"], dated.config)["minLinkedSteps"], p


def test_bfs_all_matches_pairwise_bfs():
    from ladder_core import bfs_all

    dist, routes, closer = bfs_all(TINY_NEIGHBORS, A)
    for goal in range(len(TINY_WORDS)):
        if goal == A:
            continue
        par, n, c = bfs_route_stats(TINY_NEIGHBORS, A, goal)
        assert dist[goal] == (-1 if par is None else par)
        assert (routes[goal], closer[goal]) == (n, c)


def _dist_to(neighbors, goal):
    """Plain BFS on the reversed graph: every word's distance TO `goal`."""
    rev = [[] for _ in neighbors]
    for u, row in enumerate(neighbors):
        for v in row:
            rev[v].append(u)
    dist = {goal: 0}
    frontier = [goal]
    while frontier:
        nxt = []
        for v in frontier:
            for u in rev[v]:
                if u not in dist:
                    dist[u] = dist[v] + 1
                    nxt.append(u)
        frontier = nxt
    return dist


def test_closer_first_moves_match_the_definition(ladder):
    """closer = how many of the start's legal steps sit at distance par-1 from the goal."""
    from ladder_core import closer_first_moves, ladder_view

    # The bit-mask count (one-way eras, at most 31 first moves): top 20 one-way.
    nb = ladder_view(ladder, {**ladder.config, "stepLimit": 20, "twoWay": False}).neighbors
    for s, g in [("cafe", "fuel"), ("grocery", "silicon"), ("jam", "key"),
                 ("novelist", "butterfly"), ("door", "kidney")]:
        par, _, closer = bfs_route_stats(nb, ladder.index[s], ladder.index[g])
        to_goal = _dist_to(nb, ladder.index[g])
        assert closer == sum(1 for v in nb[ladder.index[s]] if to_goal.get(v) == par - 1), (s, g)
    # The measured complaint: live Easy puzzles had a single good first move.
    assert bfs_route_stats(nb, ladder.index["cafe"], ladder.index["fuel"])[2] == 1
    # Two-way eras count with one BFS from the goal; same definition.
    two = ladder.neighbors
    for s, g in [("champ", "dress"), ("cafe", "fuel"), ("door", "kidney")]:
        par = bfs_route_stats(two, ladder.index[s], ladder.index[g])[0]
        to_goal = _dist_to(two, ladder.index[g])
        assert closer_first_moves(two, ladder.index[s], ladder.index[g], par) == \
            sum(1 for v in two[ladder.index[s]] if to_goal.get(v) == par - 1), (s, g)


def test_newest_levels_are_ordered_by_difficulty(ladder):
    """Easy < Medium < Hard: par never drops, and at equal par the harder level
    has fewer first moves that get closer (its bands must not overlap)."""
    bands = [level_band(lv, ladder.config) for lv in LEVELS]
    for easier, harder in zip(bands, bands[1:]):
        assert easier["par"] <= harder["par"]
        if easier["par"] == harder["par"]:
            assert harder["maxCloserFirstMoves"] < easier["minCloserFirstMoves"]
    for band in bands:
        assert band.get("minCloserFirstMoves", 1) >= 1  # every level has a good first move


def test_shortlist_pairs_all_fit_the_band(ladder):
    """Par-4 days are where blind AI guesses failed; the shortlist must always fit."""
    from ladder_core import shortlist

    band = level_band("hard", ladder.config)
    pairs = shortlist(ladder, "2026-11-14", band, recent={"bee"})
    assert len(pairs) >= 5
    assert pairs == shortlist(ladder, "2026-11-14", band, recent={"bee"})  # deterministic
    for start, goal, routes in pairs:
        assert "bee" not in (start, goal)
        v = validate_pair(ladder, start, goal, band)
        assert v.ok and v.routes == routes


def test_goals_few_words_step_to_are_rejected(ladder):
    """anchor (Nov 14 Hard) was only reachable via TV presenters, butterfly
    (Nov 13 Hard) via moths and swim strokes: unfair under the top-20 rules."""
    from ladder_core import in_degrees

    from ladder_core import ladder_view

    # The rule itself, on the one-way top-20 lists where it was needed (the
    # two-way era drops it: every word has 40+ links in).
    new = ladder_view(ladder, {**ladder.config, "stepLimit": 20,
                               "twoWay": False, "minGoalInDegree": 12})
    old = ladder.at("2026-11-12")
    for goal in ("anchor", "butterfly"):
        assert in_degrees(new)[new.index[goal]] < new.config["minGoalInDegree"]
        # "ocean" is an allowed start in both eras ("wing" is excluded from Nov 13 on).
        v = validate_pair(new, "ocean", goal)
        assert not v.ok and "words step to" in v.reason
        assert "words step to" not in validate_pair(old, "ocean", goal).reason
    # The cached count follows the view: top-100 lists give far more links in.
    assert in_degrees(old)[old.index["anchor"]] > in_degrees(new)[new.index["anchor"]]


# ---------------------------------------------------------------- ConceptNet relations
def test_relations_file_is_consistent(ladder):
    """Every related pair is a GloVe top-40 neighbor pair (the only pairs that
    can ever be steps), and the file matches the hash in its header."""
    import hashlib
    from ladder_core import REL_KEY

    head = json.loads((ROOT / "data" / "relations_v2.json").read_text(encoding="utf-8"))
    blob = (ROOT / "data" / "relations_v2.bin").read_bytes()
    assert hashlib.sha256(blob).hexdigest() == head["sha256"]
    bad = json.loads((ROOT / "data" / "bad_links.json").read_text(encoding="utf-8"))["pairs"]
    # every listed bad pair is a real link, dropped at load
    assert head["license"] == "CC BY-SA 4.0" and len(ladder.related) == head["count"] - len(bad)
    full = ladder.full_neighbors
    for key in list(ladder.related)[:3000]:
        u, v = divmod(key, REL_KEY)
        assert u < v and (v in full[u][:40] or u in full[v][:40])


def _read_relations(n):
    import numpy as np
    head = json.loads((ROOT / "data" / f"relations_v{n}.json").read_text(encoding="utf-8"))
    blob = (ROOT / "data" / f"relations_v{n}.bin").read_bytes()
    c = head["count"]
    pairs = np.frombuffer(blob, "<u2", 2 * c).reshape(-1, 2)
    labels = np.frombuffer(blob, "u1", c, 4 * c)
    dirs = np.frombuffer(blob, "u1", c, 5 * c) if head.get("layout") == "directed" else None
    return head, blob, pairs, labels, dirs


def test_relations_v2_is_a_filtered_subset_of_v1():
    import hashlib
    h1, blob1, p1, _, _ = _read_relations(1)
    h2, blob, p2, l2, d2 = _read_relations(2)
    assert hashlib.sha256(blob1).hexdigest() == h1["sha256"]  # v1 is frozen
    assert h1.get("layout") is None and "informativeFilter" not in h1
    assert h2["layout"] == "directed" and len(blob) == 6 * h2["count"]
    assert h2["informativeFilter"] == "curated source, 2+ sources, or weight >= 2"
    assert hashlib.sha256(blob).hexdigest() == h2["sha256"]
    assert h2["relations"] == h1["relations"]
    assert set(map(tuple, p2.tolist())) <= set(map(tuple, p1.tolist())) and set(d2.tolist()) <= {0, 1, 2}
    rels = h2["relations"]
    sym = {"Synonym", "SimilarTo", "LocatedNear", "RelatedTo"}
    assert all(d == 2 for r, d in zip(l2, d2) if rels[r] in sym)


def test_relations_v2_drops_weak_informative_links(ladder):
    from ladder_core import INFORMATIVE, load_relations, rel_key
    got = load_relations(ROOT, 2)

    def rel(a, b):
        hit = got.get(rel_key(ladder.index[a], ladder.index[b]))
        return hit and hit[0]
    for a, b in [("finger", "toe"), ("use", "tool"), ("mouth", "river"), ("finger", "nose"), ("road", "bridge")]:
        assert rel(a, b) not in INFORMATIVE, (a, b)
    assert rel("leaf", "tree") == "PartOf" and rel("golfer", "athlete") == "IsA"
    for a, b in [("toe", "foot"), ("cargo", "ship"), ("tongue", "mouth"), ("oak", "tree"),
                 ("auto", "car"), ("actor", "movie")]:
        assert rel(a, b) in INFORMATIVE, (a, b)


def test_relations_v2_direction_on_real_asymmetric_pairs(ladder):
    """The edge starts at the first word (toe is PART OF foot), whichever
    of the two has the smaller index. Missing pair = fail, not skip."""
    head, _, pairs, labels, dirs = _read_relations(2)
    where = {(int(a), int(b)): i for i, (a, b) in enumerate(pairs.tolist())}
    for first, second, rel in [("toe", "foot", "PartOf"), ("leaf", "tree", "PartOf"),
                               ("golfer", "athlete", "IsA"), ("cargo", "ship", "AtLocation")]:
        f, t = ladder.index[first], ladder.index[second]
        u, v = sorted((f, t))
        i = where[(u, v)]  # KeyError if the filter lost the pair
        assert head["relations"][labels[i]] == rel, (first, second)
        assert dirs[i] == (0 if u == f else 1), (first, second)


def test_guide_route_keeps_par_and_prefers_relations(ladder):
    """The shown route is a real shortest route (par kept, every step legal)
    with as many relation steps as any shortest route shows (all but the last)."""
    from ladder_core import bfs_all, guide_route, linked_from, linked_steps, rel_key

    nb, rel, ix = ladder.neighbors, ladder.related, ladder.index
    for s, g in [("cafe", "fuel"), ("champ", "dress"), ("lunch", "sedan"), ("chest", "stream")]:
        par = bfs_routes(nb, ix[s], ix[g])[0]
        route = guide_route(nb, rel, ix[s], ix[g])
        assert len(route) - 1 == par and route[0] == ix[s] and route[-1] == ix[g]
        assert all(route[k + 1] in nb[route[k]] for k in range(par))
        linked = sum(rel_key(route[k], route[k + 1]) in rel for k in range(par - 1))
        assert linked == linked_steps(nb, rel, ix[s], ix[g], par)
        # The all-goals version used by the shortlist agrees.
        dist = bfs_all(nb, ix[s])[0]
        assert linked_from(nb, rel, ix[s], dist)[ix[g]] == linked
    # cafe -> fuel: 3 of the 4 steps a player sees are real relations.
    assert linked_steps(nb, rel, ix["cafe"], ix["fuel"], 5) == 3


def test_nov_13_and_14_puzzles_play_under_the_live_rules(ladder):
    """Nov 13 and 14's open-ladder files were made under OPEN_TOP10, which is
    the live era from Nov 13: same legal steps and start/goal pool."""
    for d in ("2026-11-13", "2026-11-14"):
        dated = ladder.at(d)
        assert (dated.config["stepLimit"], dated.config["twoWay"]) == (10, True)
        assert dated.neighbors == ladder.neighbors
        assert dated.candidates == ladder.candidates
    for path in sorted((ROOT / "puzzles").glob("2026-11-1[34]-*.json")):
        p = json.loads(path.read_text(encoding="utf-8"))
        assert "mode" not in p and (p["stepLimit"], p["twoWay"]) == (10, True), path.name
        v = validate_pair(ladder, p["start"], p["goal"], level_band(p["level"], ladder.config))
        assert v.ok and v.par == p["par"], path.name


def test_load_relations_v2_roundtrips_pairs():
    from ladder_core import INFORMATIVE, load_relations, rel_key
    head, _, pairs, labels, dirs = _read_relations(2)
    got = load_relations(ROOT, 2)
    assert len(got) == head["count"] and "RelatedTo" not in INFORMATIVE
    for i in (0, len(pairs) // 2, len(pairs) - 1):
        u, w = int(pairs[i][0]), int(pairs[i][1])
        assert got[rel_key(u, w)] == (head["relations"][labels[i]], None if dirs[i] == 2 else (u, w)[dirs[i]])


def test_daily_levels_rotate_from_one_level_from():
    from ladder_core import ROOT, daily_levels
    cfg = json.loads((ROOT / "puzzle_config.json").read_text())
    assert daily_levels(cfg, "2026-12-01") == ["easy", "medium", "hard"]
    assert [daily_levels(cfg, d) for d in ("2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05")] == [
        ["easy"], ["medium"], ["hard"], ["easy"]]
    assert daily_levels({}, "2030-01-01") == ["easy", "medium", "hard"]


def test_drop_links_and_the_real_bad_links_file():
    from ladder_core import drop_links, load_ladder, rel_key
    index = {"coat": 0, "wool": 1, "dog": 2, "cat": 3}
    related = {rel_key(0, 1): ("IsA", 1), rel_key(2, 3): ("IsA", 2)}
    assert list(drop_links(related, index, [["wool", "coat"], ["nope", "dog"]])) == [rel_key(2, 3)]
    lad = load_ladder()
    assert rel_key(lad.index["coat"], lad.index["wool"]) not in lad.related
    assert rel_key(lad.index["coffee"], lad.index["chocolate"]) not in lad.related


def test_unclear_relations_are_not_informative():
    from ladder_core import INFORMATIVE
    assert not INFORMATIVE & {"HasSubevent", "ReceivesAction", "MotivatedByGoal", "HasPrerequisite", "Desires"}
