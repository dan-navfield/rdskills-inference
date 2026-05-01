import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateEvidence, inferSkills } from "../src/inference.js";
import { loadCorpus, findEmployee } from "../src/corpus.js";
import { detectConfig } from "../src/llm.js";

test("aggregateEvidence picks up project, contribution, doc + self-report signals", async () => {
  const corpus = await loadCorpus();
  const employee = findEmployee(corpus, "emp-01");
  const rows = aggregateEvidence(employee, corpus);

  // Should produce at least the declared skills + tech from contributed projects.
  assert.ok(rows.length >= employee.declaredSkills.length);
  const skillIds = new Set(rows.map((r) => r.skillId));
  for (const declared of employee.declaredSkills) {
    assert.ok(skillIds.has(declared), `missing declared ${declared}`);
  }

  // TypeScript should pull from project + contribution + self-report at minimum.
  const ts = rows.find((r) => r.skillId === "skl-typescript");
  assert.ok(ts, "expected skl-typescript row");
  assert.ok(ts!.evidenceTypes.includes("self-report"));
  assert.ok(ts!.evidenceTypes.includes("project"));
  assert.ok(ts!.evidenceTypes.includes("contribution"));
  assert.ok(ts!.level >= 0.5);
});

test("aggregateEvidence applies a self-report floor of 0.4", async () => {
  const corpus = await loadCorpus();
  const employee = findEmployee(corpus, "emp-14"); // junior designer with thin signal
  const rows = aggregateEvidence(employee, corpus);
  const figma = rows.find((r) => r.skillId === "skl-figma");
  assert.ok(figma);
  assert.ok(
    figma!.level >= 0.4,
    `expected self-report floor on declared skill, got ${figma!.level}`,
  );
});

test("inferSkills returns InferredSkill rows with fields populated", async () => {
  const corpus = await loadCorpus();
  const config = detectConfig(true); // force dry-run
  const inferred = await inferSkills("emp-02", corpus, config);
  assert.ok(inferred.length > 0);
  for (const row of inferred) {
    assert.ok(typeof row.skillId === "string" && row.skillId.length > 0);
    assert.ok(row.level >= 0 && row.level <= 1);
    assert.ok(row.confidence >= 0 && row.confidence <= 1);
    assert.ok(Array.isArray(row.evidenceTypes) && row.evidenceTypes.length > 0);
    assert.ok(typeof row.rationale === "string");
  }
});
