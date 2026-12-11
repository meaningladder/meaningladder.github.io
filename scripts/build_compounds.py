"""Build data/compounds_v1.json: directed compound links for compound ladders.

A step a -> b is legal when "a b", "a-b" or "ab" is a real English compound or
phrase (pumpkin patch, patchwork, work out). Two sources, both at build time:

* English Wiktionary via kaikki.org (CC BY-SA 4.0): is it a real compound?
  Closed words count when an etymology template splits them into exactly two
  parts that join back to the word (patch + work = patchwork). Open and hyphenated
  ones count when the headword is two tokens (coffee table, work-out).
* data/sources/compound_words_proofreadingservices.txt: everyday compounds that
  count as real and familiar even when Wiktionary doesn't split them.
* Is it familiar? Closed words (patchwork) use wordfreq, offline. Open and
  hyphenated ones ask Datamuse (free, no key until 2027-02-01): `md=f` gives the
  phrase's frequency per million in Google Books Ngrams. Answers are cached in
  scripts/cache/datamuse.json, so a rebuild makes no calls.

Both parts must be words on the map (graph_v1 words, already filtered) or a
particle. An entry is dropped whole if any sense of it is tagged offensive.

Usage:
  python scripts/build_compounds.py --kaikki PATH/English.jsonl.gz [--min-freq 0.01] [--max-rank 10000] [--report]
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "scripts" / "cache" / "datamuse.json"
OUT = ROOT / "data" / "compounds_v1.json"
# A hand-made list of everyday compounds: each one counts as real and familiar.
LIST = ROOT / "data" / "sources" / "compound_words_proofreadingservices.txt"
LISTED_FREQ = 1.0  # per million; the game plans its hidden routes on links >= 0.5

# Short words the map drops as stopwords, but compounds need (work out, standoff).
PARTICLES = frozenset({"out", "off", "up", "down", "over", "back", "in", "on", "under", "through"})
COMPOUND_TEMPLATES = frozenset({"compound", "com", "affix", "af", "ety"})
# One flagged sense rejects the whole word: "keep it if any sense is clean" let slurs through.
BAD_TAGS = frozenset({"offensive", "vulgar", "derogatory", "slur", "pejorative", "ethnic"})
OPEN, HYPHEN, CLOSED = 0, 1, 2  # how the two parts are written


def split_entry(entry: dict, vocab: set[str]) -> tuple[str, str, int] | None:
    """(a, b, form) when this Wiktionary entry is a two-part compound of vocab words."""
    word = entry.get("word", "")
    if not word or word != word.lower():
        return None  # proper nouns and acronyms
    for sep, form in ((" ", OPEN), ("-", HYPHEN)):
        parts = word.split(sep)
        if len(parts) == 2:
            a, b = parts
            return (a, b, form) if a != b and a in vocab and b in vocab else None
    if not word.isalpha():
        return None
    for t in entry.get("etymology_templates") or []:
        if t.get("name") not in COMPOUND_TEMPLATES:
            continue
        args = t.get("args") or {}
        # Positional parts after the language; "ety" puts a ":af"-style kind first.
        parts = [args[k].strip().lower() for k in sorted((k for k in args if k.isdigit() and k != "1"), key=int)]
        parts = [p for p in parts if p and not p.startswith(":")]
        if len(parts) == 1 and parts[0].count(" ") == 1:
            parts = parts[0].split()  # standoff <- the phrasal verb "stand off"
        # Exactly two parts that join back to the word (no affixes like "-ness").
        if len(parts) == 2:
            a, b = parts
            if a + b == word and a != b and a in vocab and b in vocab:
                return a, b, CLOSED
    return None


def split_closed(word: str, vocab: set[str]) -> tuple[str, str, int] | None:
    """The one cut of a closed word into two vocab words (earring = ear + ring);
    None when there's no cut or more than one."""
    if not word.isalpha():
        return None
    cuts = [(word[:i], word[i:]) for i in range(2, len(word) - 1) if word[:i] in vocab and word[i:] in vocab]
    return (*cuts[0], CLOSED) if len(cuts) == 1 else None


def read_list(lines: list[str], vocab: set[str]) -> dict:
    """{compound text: (a, b, form)} for the listed two-part compounds of vocab words."""
    found = {}
    for line in lines:
        word = line.strip().lower()
        if word and not word.startswith("#"):
            hit = split_entry({"word": word}, vocab) or split_closed(word, vocab)
            if hit:
                found[word] = hit
    return found


def closed_freq(text: str) -> float:
    """Frequency per million of a one-word compound, offline (wordfreq's zipf is log10 per billion)."""
    from wordfreq import zipf_frequency  # build-time only, so CI's tests don't need it
    z = zipf_frequency(text, "en")
    return 10 ** (z - 3) if z else 0.0


def is_form_of(entry: dict) -> bool:
    """Only plurals/tenses of another entry (stock horses, taken leave): the base entry counts."""
    senses = entry.get("senses") or []
    return bool(senses) and all(s.get("form_of") or "form-of" in (s.get("tags") or []) for s in senses)


def is_flagged(entry: dict) -> bool:
    return any(BAD_TAGS & set(s.get("tags") or []) for s in entry.get("senses") or [])


def read_kaikki(path: Path, vocab: set[str]) -> tuple[dict, set[str]]:
    """{compound text: (a, b, form)} plus every compound text with a flagged sense."""
    found, flagged = {}, set()
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as f:
        for line in f:
            entry = json.loads(line)
            if entry.get("lang_code") != "en":
                continue
            hit = None if is_form_of(entry) else split_entry(entry, vocab)
            if hit:
                found.setdefault(entry["word"], hit)
            if is_flagged(entry):
                flagged.add(entry.get("word", ""))
    return found, flagged


class Blocked(Exception):
    """Datamuse refused us (403/429): stop, keep the cache, resume later."""


def datamuse_freq(text: str) -> float:
    """Frequency per million of an exact word or phrase (0 if Datamuse doesn't know it)."""
    url = "https://api.datamuse.com/words?" + urllib.parse.urlencode({"sp": text, "md": "f", "max": 1})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=30) as res:
                rows = json.load(res)
            break
        except urllib.error.HTTPError as err:
            if err.code in (403, 429):
                raise Blocked(f"HTTP {err.code} on {text!r}") from err
            time.sleep(2 ** attempt)
        except OSError:
            time.sleep(2 ** attempt)
    else:
        raise RuntimeError(f"Datamuse kept failing for {text!r}")
    if not rows or rows[0].get("word") != text:
        return 0.0
    tag = next((t for t in rows[0].get("tags", []) if t.startswith("f:")), "f:0")
    return float(tag[2:])


def familiarity(texts: list[str], delay: float) -> dict[str, float] | None:
    """Ask Datamuse one at a time, `delay` seconds apart: 6 at once got us blocked
    after 8,000. Returns None (cache kept) if blocked or not finished."""
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    todo = [t for t in texts if t not in cache]
    print(f"Datamuse: {len(texts) - len(todo):,} cached, {len(todo):,} to ask", file=sys.stderr)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    try:
        for n, t in enumerate(todo, 1):
            cache[t] = datamuse_freq(t)
            if n % 500 == 0:  # keep progress if the run stops
                CACHE.write_text(json.dumps(cache), encoding="utf-8")
                print(f"  {n:,}/{len(todo):,}", file=sys.stderr, flush=True)
            time.sleep(delay)
    except Blocked as err:
        print(f"Blocked by Datamuse ({err}). Progress saved; run again later.", file=sys.stderr)
        return None
    finally:
        CACHE.write_text(json.dumps(cache), encoding="utf-8")
    return cache


def build(found: dict, flagged: set[str], freq: dict[str, float], min_freq: float) -> dict:
    kept = sorted((freq[t], t, *found[t]) for t in found if t not in flagged and freq.get(t, 0) >= min_freq)
    words = sorted({x for _, _, a, b, _ in kept for x in (a, b)})
    index = {w: i for i, w in enumerate(words)}
    # One link per ordered pair; sorted by frequency, so the most familiar spelling wins.
    links = {}
    for f, _, a, b, form in kept:
        links[(index[a], index[b])] = [index[a], index[b], form, round(f, 4)]
    return {
        "version": 1,
        "source": "English Wiktionary via kaikki.org (CC BY-SA 4.0) and the proofreadingservices.com compound list; "
                  "familiarity from wordfreq and the Datamuse API",
        "minFreq": min_freq,
        "words": words,
        "next": sorted(links.values()),
    }


def report(found: dict, flagged: set[str], freq: dict[str, float], min_freq: float) -> None:
    import random
    rng = random.Random(1)
    ok = lambda t: t not in flagged and freq.get(t, 0) >= min_freq
    buckets = {
        "kept closed": [t for t in found if ok(t) and found[t][2] == CLOSED],
        "kept open/hyphen": [t for t in found if ok(t) and found[t][2] != CLOSED],
        "dropped unfamiliar": [t for t in found if t not in flagged and not ok(t)],
        "dropped offensive": [t for t in found if t in flagged],
    }
    for name, items in buckets.items():
        sample = rng.sample(sorted(items), min(20, len(items)))
        print(f"\n{name} ({len(items):,}):", ", ".join(f"{t} [{freq.get(t, 0):.3f}]" for t in sample))


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--kaikki", type=Path, required=True, help="kaikki.org English JSONL(.gz)")
    ap.add_argument("--min-freq", type=float, default=0.01, help="per million, Datamuse md=f")
    ap.add_argument("--max-rank", type=int, default=10_000, help="both parts among the N most frequent map words")
    ap.add_argument("--delay", type=float, default=0.5, help="seconds between Datamuse calls")
    ap.add_argument("--report", action="store_true", help="print sample pairs per bucket")
    args = ap.parse_args(argv)

    graph_words = json.loads((ROOT / "data" / "graph_v1.json").read_text(encoding="utf-8"))["words"]
    # graph_v1 lists words in frequency order; the cap also keeps Datamuse under 100k calls a day.
    vocab = set(graph_words[:args.max_rank]) | PARTICLES
    found, flagged = read_kaikki(args.kaikki, vocab)
    print(f"Wiktionary: {len(found):,} two-part compounds of map words, "
          f"{len(found.keys() & flagged):,} flagged offensive", file=sys.stderr)
    # The list needs no API calls, so it may use the whole map (ginger is rank 10,047).
    listed = read_list(LIST.read_text(encoding="utf-8").splitlines(), set(graph_words) | PARTICLES)
    print(f"List: {len(listed):,} two-part compounds of map words, "
          f"{len(listed.keys() - found.keys()):,} new", file=sys.stderr)
    for t, hit in listed.items():
        found.setdefault(t, hit)
    # The hand-made list overrides the offensive filter (user's call, 2026-12-10): one
    # derogatory sense drops everyday words like rainbow, and slurs aren't on the list.
    flagged -= listed.keys()
    # Datamuse only for open and hyphenated ones off the list; closed ones get wordfreq.
    ask = sorted(t for t in found.keys() - flagged - listed.keys() if found[t][2] != CLOSED)
    cache = familiarity(ask, args.delay)
    if cache is None:
        sys.exit(2)
    freq = {}
    for t, (_, _, form) in found.items():
        f = cache.get(t, 0.0)
        if form == CLOSED:
            f = max(f, closed_freq(t))  # an earlier Datamuse answer still counts
        if t in listed:
            f = max(f, LISTED_FREQ)
        freq[t] = f
    data = build(found, flagged, freq, args.min_freq)
    OUT.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    followers = Counter(i for i, *_ in data["next"])
    print(f"Wrote {OUT.name}: {len(data['words']):,} words, {len(data['next']):,} links, "
          f"{len(followers):,} words with a follower", file=sys.stderr)
    if args.report:
        report(found, flagged, freq, args.min_freq)


if __name__ == "__main__":
    main()
