import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateAll } from "../src/evaluate.js";
import { detectConfig } from "../src/llm.js";

test("evaluateAll returns a fully-shaped CombinedReport", async () => {
  const config = detectConfig(true); // force dry-run
  const report = await evaluateAll({ runId: "test-run", config });

  assert.equal(report.runId, "test-run");
  assert.ok(typeof report.generatedAt === "string");

  // Experiment shape.
  assert.equal(report.experiments.baseline.experimentId, null);
  assert.equal(report.experiments.e1.experimentId, "ee250001-0000-0000-0000-000000000005");
  assert.equal(report.experiments.e9.experimentId, "ee250001-0000-0000-0000-000000000012");
  assert.equal(report.experiments.e11.experimentId, "ee250001-0000-0000-0000-000000000014");

  // Quantitative ordering: baseline < E1 < E9 < E11 (or at least monotonic-ish).
  const f1 = {
    baseline: report.experiments.baseline.scores.f1,
    e1: report.experiments.e1.scores.f1,
    e9: report.experiments.e9.scores.f1,
    e11: report.experiments.e11.scoresAfter.f1,
  };
  assert.ok(f1.e1 > f1.baseline, "E1 should beat self-report baseline");
  assert.ok(f1.e9 >= f1.e1, "E9 should beat or match E1");
  assert.ok(f1.e11 >= f1.e9, "E11 should beat or match E9");
});

test("evaluateAll fairness slice covers every reference employee", async () => {
  const config = detectConfig(true);
  const report = await evaluateAll({ runId: "test-fairness", config });
  const inSlices = new Set(
    report.fairness.buckets.flatMap((b) => b.employeeIds),
  );
  assert.equal(inSlices.size, report.corpus.referenceEmployeeCount);
});

test("evaluateAll lift fields are computed correctly", async () => {
  const config = detectConfig(true);
  const report = await evaluateAll({ runId: "test-lifts", config });
  const e1 = report.experiments.e1;
  const baseline = report.experiments.baseline;
  const expected = Math.round((e1.scores.f1 - baseline.scores.f1) * 10000) / 10000;
  assert.equal(e1.liftOverBaseline.f1, expected);
});
