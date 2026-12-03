import { test } from "node:test";
import assert from "node:assert/strict";
import { linkClue } from "../../js/logic.js";
import { INFORMATIVE } from "../../js/seeded.js";

const SYM = ["Synonym", "SimilarTo", "LocatedNear"];

test("every informative relation has a plain dash-free clue", () => {
  for (const rel of INFORMATIVE) {
    for (const f of SYM.includes(rel) ? [null] : [true, false]) {
      const t = linkClue(rel, f, "roof");
      assert.ok(t.includes("roof") && !/[\u2013\u2014-]/.test(t), `${rel} ${f}: ${t}`);
    }
  }
});

test("brief examples and RelatedTo", () => {
  assert.equal(linkClue("AtLocation", false, "roof"), "Something you find in the roof");
  assert.equal(linkClue("AtLocation", true, "computer"), "Where you find the computer");
  assert.equal(linkClue("IsA", true, "garment"), "A broader word for garment");
  assert.equal(linkClue("IsA", false, "musician"), "A kind of musician");
  assert.equal(linkClue("Synonym", null, "big"), "Means the same as big");
  assert.throws(() => linkClue("RelatedTo", null, "x"));
});

test("clues read naturally with real words", () => {
  assert.equal(linkClue("PartOf", true, "hand"), "The hand is part of this");
  assert.equal(linkClue("PartOf", false, "arm"), "Part of the arm");
  assert.equal(linkClue("UsedFor", true, "yacht"), "What you use the yacht for");
  assert.equal(linkClue("LocatedNear", null, "chair"), "Found near the chair");
  assert.equal(linkClue("HasA", true, "trees"), "Something trees can have");
  assert.equal(linkClue("CreatedBy", false, "programmer"), "Something made by a programmer");
  assert.equal(linkClue("CreatedBy", false, "engineer"), "Something made by an engineer");
  assert.equal(linkClue("CapableOf", true, "dog"), "What a dog can do");
});

test("relations no wording reads right are not used for clues", () => {
  for (const rel of ["HasSubevent", "ReceivesAction", "MotivatedByGoal", "HasPrerequisite", "Desires"]) {
    assert.equal(INFORMATIVE.has(rel), false, rel);
  }
});
