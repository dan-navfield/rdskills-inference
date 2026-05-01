import { test } from "node:test";
import assert from "node:assert/strict";
import { collectSoftSignals, inferSoftSkills } from "../src/soft-skills.js";
import { loadExpandedCorpus } from "../src/corpus.js";
import { detectConfig } from "../src/llm.js";
import { inferSkills } from "../src/inference.js";
import { scoreAgainstReference } from "../src/scoring.js";

test("collectSoftSignals maps narrative descriptors to soft skills", async () => {
  const corpus = await loadExpandedCorpus();
  const signals = collectSoftSignals("emp-09", corpus.chat, corpus.narratives);
  const ids = new Set(signals.map((s) => s.skillId));
  // emp-09 retros mention empathy, presenting, discovery, mentor, collaborative.
  assert.ok(ids.has("skl-empathy"), "expected empathy");
  assert.ok(ids.has("skl-presenting"), "expected presenting");
  assert.ok(ids.has("skl-discovery"), "expected discovery");
  assert.ok(ids.has("skl-mentoring"), "expected mentoring");
});

test("collectSoftSignals turns high chat helpfulness + leadership-moments into leadership skill", async () => {
  const corpus = await loadExpandedCorpus();
  const signals = collectSoftSignals("emp-06", corpus.chat, corpus.narratives);
  const leadership = signals.find((s) => s.skillId === "skl-leadership");
  assert.ok(leadership, "expected leadership soft signal for emp-06");
  assert.ok((leadership!.weight ?? 0) > 0.5);
});

test("inferSoftSkills lifts the soft-skills F1 over inferSkills on the reference set", async () => {
  const corpus = await loadExpandedCorpus();
  const config = detectConfig(true); // force dry-run

  const employeeIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );
  const e1ByEmp = await Promise.all(
    employeeIds.map(async (id) => ({ id, rows: await inferSkills(id, corpus, config) })),
  );
  const e9ByEmp = await Promise.all(
    employeeIds.map(async (id) => ({ id, rows: await inferSoftSkills(id, corpus, config) })),
  );
  const e1Rows = e1ByEmp.flatMap(({ id, rows }) =>
    rows.map((r) => ({ ...r, employeeId: id })),
  );
  const e9Rows = e9ByEmp.flatMap(({ id, rows }) =>
    rows.map((r) => ({ ...r, employeeId: id })),
  );

  const e1Scores = scoreAgainstReference(e1Rows, corpus.reference, corpus.skills);
  const e9Scores = scoreAgainstReference(e9Rows, corpus.reference, corpus.skills);

  assert.ok(
    e9Scores.perCategory.soft.f1 > e1Scores.perCategory.soft.f1,
    `expected E9 soft F1 (${e9Scores.perCategory.soft.f1}) > E1 soft F1 (${e1Scores.perCategory.soft.f1})`,
  );
  // Technical-skills regression check: E9 must not be worse than E1 on technical.
  assert.ok(
    e9Scores.perCategory.technical.f1 >=
      e1Scores.perCategory.technical.f1 - 1e-6,
    `E9 must not regress technical F1`,
  );
});
