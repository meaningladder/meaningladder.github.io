"""Compound links: which Wiktionary entries become a -> b steps."""
from build_compounds import CLOSED, HYPHEN, OPEN, build, is_flagged, is_form_of, read_list, split_closed, split_entry

VOCAB = {"patch", "work", "out", "side", "kick", "stand", "off", "coffee", "table", "car", "pet"}


def entry(word, *templates, tags=()):
    return {"word": word, "lang_code": "en", "etymology_templates": list(templates),
            "senses": [{"tags": list(tags)}]}


def test_closed_compounds_from_each_template_style():
    assert split_entry(entry("patchwork", {"name": "compound", "args": {"1": "en", "2": "patch", "3": "work"}}), VOCAB) == ("patch", "work", CLOSED)
    assert split_entry(entry("outside", {"name": "ety", "args": {"1": "en", "2": ":af", "3": "out", "4": "side"}}), VOCAB) == ("out", "side", CLOSED)
    assert split_entry(entry("standoff", {"name": "ety", "args": {"1": "en", "2": ":deverbal", "3": "stand off"}}), VOCAB) == ("stand", "off", CLOSED)


def test_open_and_hyphenated_headwords():
    assert split_entry(entry("coffee table"), VOCAB) == ("coffee", "table", OPEN)
    assert split_entry(entry("kick-off"), VOCAB) == ("kick", "off", HYPHEN)


def test_rejects_lookalikes_affixes_and_unknown_parts():
    assert split_entry(entry("carpet"), VOCAB) is None  # car + pet, but no compound etymology
    assert split_entry(entry("workness", {"name": "af", "args": {"1": "en", "2": "work", "3": "-ness"}}), VOCAB) is None
    assert split_entry(entry("Coffee table"), VOCAB) is None  # proper noun
    assert split_entry(entry("table manners"), VOCAB) is None  # manners isn't on the map
    assert split_entry(entry("patch-patch"), VOCAB) is None


def test_one_offensive_sense_flags_the_entry():
    e = entry("kickstand", tags=["offensive"])
    e["senses"].insert(0, {"tags": []})
    assert is_flagged(e)
    assert not is_flagged(entry("kickstand", tags=["slang"]))


def test_build_keeps_familiar_unflagged_links():
    found = {"patchwork": ("patch", "work", CLOSED), "coffee table": ("coffee", "table", OPEN),
             "kickstand": ("kick", "stand", CLOSED)}
    data = build(found, {"kickstand"}, {"patchwork": 0.8, "coffee table": 0.004}, min_freq=0.01)
    assert data["words"] == ["patch", "work"]
    assert data["next"] == [[0, 1, CLOSED, 0.8]]


def test_listed_compounds_split_only_one_way():
    vocab = VOCAB | {"ear", "ring", "pat", "chwork"}
    assert split_closed("earring", vocab) == ("ear", "ring", CLOSED)
    assert split_closed("patchwork", vocab) is None  # patch+work and pat+chwork: ambiguous
    assert split_closed("follow-up", vocab) is None
    assert read_list(["# header", "Earring", "night shift", "get away with", "coffee table"], vocab) == {
        "earring": ("ear", "ring", CLOSED), "coffee table": ("coffee", "table", OPEN)}


def test_inflected_forms_are_skipped():
    plural = entry("coffee tables")
    plural["senses"] = [{"form_of": [{"word": "coffee table"}], "tags": ["form-of", "plural"]}]
    assert is_form_of(plural)
    assert not is_form_of(entry("coffee table"))
