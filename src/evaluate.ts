/**
 * Combined evaluation harness across the three CA3 experiments.
 *
 *   E1  baseline (self-report only) -> evidence-based inference
 *   E9  E1 -> + chat & narrative evidence (soft-skills probe)
 *   E11 E9 -> + override-pattern feedback loop
 *
 * The harness produces a single `CombinedReport` JSON that captures:
 *
 *   - per-experiment headline metrics (precision/recall/F1)
 *   - E1 vs self-report-only baseline (lift from evidence fusion)
 *   - E9 vs E1 (soft-skills lift from new evidence types)
 *   - E11 vs E9 (override-pattern lift)
 *   - Per-category breakdown (technical/soft/process)
 *   - Fairness slice: scores per role x seniority bucket
 */

import {
  type ExpandedCorpus,
  type Override,
  loadExpandedCorpus,
  loadOverrides,
  findEmployee,
} from "./corpus.js";
import { type LlmConfig, detectConfig } from "./llm.js";
import { type InferredSkill, inferSkills } from "./inference.js";
import { inferSoftSkills } from "./soft-skills.js";
import {
  applyPatterns,
  distilPatterns,
  inferAll,
  type RefinedSkillProfile,
} from "./feedback-loop.js";
import {
  type Scores,
  scoreAgainstReference,
  selfReportBaseline,
} from "./scoring.js";

export interface ExperimentScores {
  precision: number;
  recall: number;
  f1: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  perCategory: {
    technical: { precision: number; recall: number; f1: number };
    soft: { precision: number; recall: number; f1: number };
    process: { precision: number; recall: number; f1: number };
  };
}

export interface FairnessBucket {
  bucket: string;
  employeeIds: string[];
  scores: ExperimentScores;
}

export interface CombinedReport {
  runId: string;
  generatedAt: string;
  experiments: {
    baseline: {
      experimentId: null;
      label: "self-report-only baseline";
      scores: ExperimentScores;
    };
    e1: {
      experimentId: "ee250001-0000-0000-0000-000000000005";
      label: "Evidence-based skills inference";
      scores: ExperimentScores;
      liftOverBaseline: { f1: number; precision: number; recall: number };
    };
    e9: {
      experimentId: "ee250001-0000-0000-0000-000000000012";
      label: "Soft-skills inference signal study";
      scores: ExperimentScores;
      liftOverE1: { f1: number; precision: number; recall: number };
      perCategoryLiftOverE1: {
        technical: { f1: number };
        soft: { f1: number };
        process: { f1: number };
      };
    };
    e11: {
      experimentId: "ee250001-0000-0000-0000-000000000014";
      label: "Override-pattern feedback loop";
      scoresBefore: ExperimentScores;
      scoresAfter: ExperimentScores;
      liftOverE9: { f1: number; precision: number; recall: number };
      perCategoryLiftOverE9: {
        technical: { f1: number };
        soft: { f1: number };
        process: { f1: number };
      };
      patternCount: number;
    };
  };
  fairness: {
    note: string;
    buckets: FairnessBucket[];
  };
  corpus: {
    employeeCount: number;
    referenceEmployeeCount: number;
    referenceRatingCount: number;
    skillCount: number;
    overrideCount: number;
  };
}

export async function evaluateAll(
  options: { runId?: string; config?: LlmConfig } = {},
): Promise<CombinedReport> {
  const corpus = await loadExpandedCorpus();
  const overrides = await loadOverrides();
  const config = options.config ?? detectConfig(false);
  const runId = options.runId ?? newRunId();

  const referenceEmployeeIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );

  const baseline = await scoreBaseline(corpus, referenceEmployeeIds);
  const e1 = await scoreE1(corpus, referenceEmployeeIds, config);
  const e9 = await scoreE9(corpus, referenceEmployeeIds, config);
  const e11 = await scoreE11(corpus, overrides, referenceEmployeeIds, config);

  return {
    runId,
    generatedAt: new Date().toISOString(),
    experiments: {
      baseline: {
        experimentId: null,
        label: "self-report-only baseline",
        scores: baseline,
      },
      e1: {
        experimentId: "ee250001-0000-0000-0000-000000000005",
        label: "Evidence-based skills inference",
        scores: e1,
        liftOverBaseline: liftFor(e1, baseline),
      },
      e9: {
        experimentId: "ee250001-0000-0000-0000-000000000012",
        label: "Soft-skills inference signal study",
        scores: e9,
        liftOverE1: liftFor(e9, e1),
        perCategoryLiftOverE1: {
          technical: { f1: round4(e9.perCategory.technical.f1 - e1.perCategory.technical.f1) },
          soft: { f1: round4(e9.perCategory.soft.f1 - e1.perCategory.soft.f1) },
          process: { f1: round4(e9.perCategory.process.f1 - e1.perCategory.process.f1) },
        },
      },
      e11: {
        experimentId: "ee250001-0000-0000-0000-000000000014",
        label: "Override-pattern feedback loop",
        scoresBefore: e11.before,
        scoresAfter: e11.after,
        liftOverE9: liftFor(e11.after, e11.before),
        perCategoryLiftOverE9: {
          technical: { f1: round4(e11.after.perCategory.technical.f1 - e11.before.perCategory.technical.f1) },
          soft: { f1: round4(e11.after.perCategory.soft.f1 - e11.before.perCategory.soft.f1) },
          process: { f1: round4(e11.after.perCategory.process.f1 - e11.before.perCategory.process.f1) },
        },
        patternCount: e11.patternCount,
      },
    },
    fairness: await fairnessSlice(corpus, referenceEmployeeIds, config),
    corpus: {
      employeeCount: corpus.employees.length,
      referenceEmployeeCount: referenceEmployeeIds.length,
      referenceRatingCount: corpus.reference.length,
      skillCount: corpus.skills.length,
      overrideCount: overrides.length,
    },
  };
}

async function scoreBaseline(
  corpus: ExpandedCorpus,
  refIds: string[],
): Promise<ExperimentScores> {
  const rows: (InferredSkill & { employeeId: string })[] = [];
  for (const id of refIds) {
    const employee = findEmployee(corpus, id);
    const baseline = selfReportBaseline(employee.declaredSkills);
    rows.push(...baseline.map((b) => ({ ...b, employeeId: id })));
  }
  return summarise(scoreAgainstReference(rows, corpus.reference, corpus.skills));
}

async function scoreE1(
  corpus: ExpandedCorpus,
  refIds: string[],
  config: LlmConfig,
): Promise<ExperimentScores> {
  const rows: (InferredSkill & { employeeId: string })[] = [];
  for (const id of refIds) {
    const inferred = await inferSkills(id, corpus, config);
    rows.push(...inferred.map((i) => ({ ...i, employeeId: id })));
  }
  return summarise(scoreAgainstReference(rows, corpus.reference, corpus.skills));
}

async function scoreE9(
  corpus: ExpandedCorpus,
  refIds: string[],
  config: LlmConfig,
): Promise<ExperimentScores> {
  const rows: (InferredSkill & { employeeId: string })[] = [];
  for (const id of refIds) {
    const inferred = await inferSoftSkills(id, corpus, config);
    rows.push(...inferred.map((i) => ({ ...i, employeeId: id })));
  }
  return summarise(scoreAgainstReference(rows, corpus.reference, corpus.skills));
}

async function scoreE11(
  corpus: ExpandedCorpus,
  overrides: Override[],
  refIds: string[],
  config: LlmConfig,
): Promise<{ before: ExperimentScores; after: ExperimentScores; patternCount: number }> {
  const before = await inferAll(refIds, corpus, config);
  const patterns = await distilPatterns(overrides, corpus, config);
  const skillCategoryOf = (id: string) =>
    corpus.skills.find((s) => s.id === id)?.category;
  const after: RefinedSkillProfile[] = before.map((p) => {
    const employee = findEmployee(corpus, p.employeeId);
    return applyPatterns(p, employee, patterns, skillCategoryOf);
  });

  const beforeRows = before.flatMap((p) =>
    p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
  );
  const afterRows = after.flatMap((p) =>
    p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
  );
  return {
    before: summarise(scoreAgainstReference(beforeRows, corpus.reference, corpus.skills)),
    after: summarise(scoreAgainstReference(afterRows, corpus.reference, corpus.skills)),
    patternCount: patterns.length,
  };
}

async function fairnessSlice(
  corpus: ExpandedCorpus,
  refIds: string[],
  config: LlmConfig,
): Promise<CombinedReport["fairness"]> {
  // Slice the reference set by (role, seniority) and rescore E11 within
  // each bucket. Buckets with < 1 reference employee are skipped.
  const buckets = new Map<string, string[]>();
  for (const id of refIds) {
    const e = findEmployee(corpus, id);
    const key = `${e.seniority}::${e.role}`;
    const list = buckets.get(key) ?? [];
    list.push(id);
    buckets.set(key, list);
  }

  const out: FairnessBucket[] = [];
  for (const [key, ids] of buckets) {
    const beforeProfiles = await inferAll(ids, corpus, config);
    const patterns = await distilPatterns(
      await loadOverrides(),
      corpus,
      config,
    );
    const skillCategoryOf = (sid: string) =>
      corpus.skills.find((s) => s.id === sid)?.category;
    const afterProfiles = beforeProfiles.map((p) => {
      const employee = findEmployee(corpus, p.employeeId);
      return applyPatterns(p, employee, patterns, skillCategoryOf);
    });
    const rows = afterProfiles.flatMap((p) =>
      p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
    );
    const refForBucket = corpus.reference.filter((r) =>
      ids.includes(r.employeeId),
    );
    out.push({
      bucket: key,
      employeeIds: ids,
      scores: summarise(scoreAgainstReference(rows, refForBucket, corpus.skills)),
    });
  }

  return {
    note:
      "Per (seniority::role) slice scored against the held-out reference set. " +
      "Single-employee buckets are noisy by construction; treat as descriptive only.",
    buckets: out.sort((a, b) => a.bucket.localeCompare(b.bucket)),
  };
}

function summarise(s: Scores): ExperimentScores {
  return {
    precision: s.precision,
    recall: s.recall,
    f1: s.f1,
    truePositives: s.truePositives,
    falsePositives: s.falsePositives,
    falseNegatives: s.falseNegatives,
    perCategory: {
      technical: {
        precision: s.perCategory.technical.precision,
        recall: s.perCategory.technical.recall,
        f1: s.perCategory.technical.f1,
      },
      soft: {
        precision: s.perCategory.soft.precision,
        recall: s.perCategory.soft.recall,
        f1: s.perCategory.soft.f1,
      },
      process: {
        precision: s.perCategory.process.precision,
        recall: s.perCategory.process.recall,
        f1: s.perCategory.process.f1,
      },
    },
  };
}

function liftFor(
  newer: ExperimentScores,
  older: ExperimentScores,
): { f1: number; precision: number; recall: number } {
  return {
    f1: round4(newer.f1 - older.f1),
    precision: round4(newer.precision - older.precision),
    recall: round4(newer.recall - older.recall),
  };
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

function newRunId(): string {
  const d = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const ts = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return ts;
}
