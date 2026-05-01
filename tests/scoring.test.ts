import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LEVEL_TOLERANCE,
  POSITIVE_THRESHOLD,
  scoreAgainstReference,
  selfReportBaseline,
} from "../src/scoring.js";
import type { ReferenceRating, Skill } from "../src/corpus.js";
import type { InferredSkill } from "../src/inference.js";

const SKILLS: Skill[] = [
  { id: "skl-a", name: "A", category: "technical", escoCode: "x", onetCode: "x" },
  { id: "skl-b", name: "B", category: "technical", escoCode: "x", onetCode: "x" },
  { id: "skl-c", name: "C", category: "soft", escoCode: "x", onetCode: "x" },
  { id: "skl-d", name: "D", category: "process", escoCode: "x", onetCode: "x" },
];

const REF: ReferenceRating[] = [
  { employeeId: "e1", skill: "skl-a", level: 0.8, reasoning: "" },
  { employeeId: "e1", skill: "skl-b", level: 0.7, reasoning: "" },
  { employeeId: "e1", skill: "skl-c", level: 0.6, reasoning: "" },
  { employeeId: "e1", skill: "skl-d", level: 0.3, reasoning: "" },
];

function inf(skillId: string, level: number): InferredSkill {
  return {
    skillId,
    level,
    confidence: 0.5,
    evidenceTypes: ["project"],
    rationale: "",
  };
}

test("perfect match scores precision = recall = F1 = 1", () => {
  const inferred: InferredSkill[] = [
    inf("skl-a", 0.8),
    inf("skl-b", 0.7),
    inf("skl-c", 0.6),
    inf("skl-d", 0.3),
  ];
  const s = scoreAgainstReference(inferred, REF, SKILLS);
  assert.equal(s.precision, 1);
  assert.equal(s.recall, 1);
  assert.equal(s.f1, 1);
});

test("0.2 tolerance: skill predicted within tolerance is a TP", () => {
  const inferred: InferredSkill[] = [inf("skl-a", 0.65)]; // |0.65 - 0.8| = 0.15 <= 0.2
  const ref = [REF[0]!];
  const s = scoreAgainstReference(inferred, ref, SKILLS);
  assert.equal(s.truePositives, 1);
  assert.equal(s.falsePositives, 0);
});

test("over-tolerance prediction counts as both FP and FN", () => {
  const inferred: InferredSkill[] = [inf("skl-a", 0.5)]; // |0.5 - 0.8| = 0.3 > 0.2
  const ref = [REF[0]!];
  const s = scoreAgainstReference(inferred, ref, SKILLS);
  assert.equal(s.truePositives, 0);
  assert.equal(s.falsePositives, 1);
  assert.equal(s.falseNegatives, 1);
});

test("missing reference-positive skill counts as FN", () => {
  const inferred: InferredSkill[] = [inf("skl-a", 0.8)];
  const s = scoreAgainstReference(inferred, REF, SKILLS);
  // ref has 3 reference-positive skills (a, b, c). We predicted a -> 1 TP, miss b and c -> 2 FN.
  assert.equal(s.truePositives, 1);
  assert.equal(s.falseNegatives, 2);
});

test("predicting on a skill the reference rates negative is a FP", () => {
  const inferred: InferredSkill[] = [inf("skl-d", 0.8)];
  const ref = [REF[3]!]; // d is rated 0.3 (negative)
  const s = scoreAgainstReference(inferred, ref, SKILLS);
  assert.equal(s.falsePositives, 1);
  assert.equal(s.truePositives, 0);
});

test("per-category breakdown attributes correctly", () => {
  const inferred: InferredSkill[] = [
    inf("skl-a", 0.8), // technical TP
    inf("skl-c", 0.55), // soft TP
  ];
  const s = scoreAgainstReference(inferred, REF, SKILLS);
  assert.equal(s.perCategory.technical.truePositives, 1);
  assert.equal(s.perCategory.soft.truePositives, 1);
  // technical b is reference-positive but not predicted -> FN
  assert.equal(s.perCategory.technical.falseNegatives, 1);
});

test("selfReportBaseline produces inferred at the positive threshold", () => {
  const baseline = selfReportBaseline(["skl-a", "skl-b"]);
  assert.equal(baseline.length, 2);
  assert.ok(baseline[0]!.level >= POSITIVE_THRESHOLD);
  assert.ok(LEVEL_TOLERANCE > 0);
});
