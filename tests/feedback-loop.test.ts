import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyOverrides,
  applyPatterns,
  distilPatterns,
  inferAll,
  measureLift,
  type RefinedSkillProfile,
} from "../src/feedback-loop.js";
import {
  loadExpandedCorpus,
  loadOverrides,
  findEmployee,
} from "../src/corpus.js";
import { detectConfig } from "../src/llm.js";
import { scoreAgainstReference } from "../src/scoring.js";

test("applyOverrides replaces inferred levels with override levels exactly", () => {
  const profiles: RefinedSkillProfile[] = [
    {
      employeeId: "e1",
      skills: [
        {
          skillId: "skl-a",
          level: 0.55,
          confidence: 0.6,
          evidenceTypes: ["project"],
          rationale: "",
        },
      ],
    },
  ];
  const out = applyOverrides(profiles, [
    {
      employeeId: "e1",
      skillId: "skl-a",
      originalLevel: 0.55,
      overrideLevel: 0.85,
      reason: "test",
    },
  ]);
  assert.equal(out[0]!.skills[0]!.level, 0.85);
  assert.ok(out[0]!.skills[0]!.confidence >= 0.95);
});

test("applyPatterns mutates a level when seniority predicate matches", async () => {
  const corpus = await loadExpandedCorpus();
  const employee = findEmployee(corpus, "emp-06"); // principal
  const profile: RefinedSkillProfile = {
    employeeId: employee.id,
    skills: [
      {
        skillId: "skl-leadership",
        level: 0.7,
        confidence: 0.8,
        evidenceTypes: ["self-report"],
        rationale: "",
      },
    ],
  };
  const skillCategoryOf = (id: string) =>
    corpus.skills.find((s) => s.id === id)?.category;
  const after = applyPatterns(
    profile,
    employee,
    [
      {
        pattern: "principal leadership lift",
        appliesWhen: { seniority: ["principal"], skillIds: ["skl-leadership"] },
        delta: 0.1,
        rationale: "",
      },
    ],
    skillCategoryOf,
  );
  assert.ok(Math.abs(after.skills[0]!.level - 0.8) < 1e-9);
});

test("override-pattern application produces a different (non-zero) F1 on the reference set", async () => {
  const corpus = await loadExpandedCorpus();
  const overrides = await loadOverrides();
  const config = detectConfig(true);
  const refIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );
  const before = await inferAll(refIds, corpus, config);
  const patterns = await distilPatterns(overrides, corpus, config);
  const skillCategoryOf = (id: string) =>
    corpus.skills.find((s) => s.id === id)?.category;
  const after = before.map((p) => {
    const e = findEmployee(corpus, p.employeeId);
    return applyPatterns(p, e, patterns, skillCategoryOf);
  });

  const lift = measureLift(before, after, corpus.reference, corpus.skills);
  // Sanity: scoring is non-zero, lift array is shaped, and the F1 changed.
  assert.ok(lift.before.f1 > 0);
  assert.ok(lift.after.f1 > 0);
  assert.notStrictEqual(lift.before.f1, lift.after.f1);
});

test("override-pattern application improves F1 over the E9 baseline", async () => {
  const corpus = await loadExpandedCorpus();
  const overrides = await loadOverrides();
  const config = detectConfig(true);
  const refIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );
  const before = await inferAll(refIds, corpus, config);
  const patterns = await distilPatterns(overrides, corpus, config);
  const skillCategoryOf = (id: string) =>
    corpus.skills.find((s) => s.id === id)?.category;
  const after = before.map((p) => {
    const e = findEmployee(corpus, p.employeeId);
    return applyPatterns(p, e, patterns, skillCategoryOf);
  });
  const lift = measureLift(before, after, corpus.reference, corpus.skills);
  assert.ok(
    lift.lift.f1Lift > 0,
    `expected non-negative F1 lift, got ${lift.lift.f1Lift}`,
  );
});

test("exact-override application is the upper bound on lift", async () => {
  const corpus = await loadExpandedCorpus();
  const overrides = await loadOverrides();
  const config = detectConfig(true);
  const refIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );
  const before = await inferAll(refIds, corpus, config);
  const patterns = await distilPatterns(overrides, corpus, config);
  const skillCategoryOf = (id: string) =>
    corpus.skills.find((s) => s.id === id)?.category;
  const patternsAfter = before.map((p) => {
    const e = findEmployee(corpus, p.employeeId);
    return applyPatterns(p, e, patterns, skillCategoryOf);
  });
  const exactAfter = applyOverrides(before, overrides);

  const exactRows = exactAfter.flatMap((p) =>
    p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
  );
  const patternRows = patternsAfter.flatMap((p) =>
    p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
  );
  const exactScores = scoreAgainstReference(
    exactRows,
    corpus.reference,
    corpus.skills,
  );
  const patternScores = scoreAgainstReference(
    patternRows,
    corpus.reference,
    corpus.skills,
  );
  assert.ok(
    exactScores.f1 >= patternScores.f1 - 1e-9,
    `exact-override F1 (${exactScores.f1}) should be >= pattern F1 (${patternScores.f1})`,
  );
});
