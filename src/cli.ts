#!/usr/bin/env tsx
/**
 * rdskills-inference CLI entry point.
 *
 * Flags pick which experiment(s) to run:
 *   (no flags)                            -> combined harness (E1+E9+E11)   [commit 5]
 *   --employee <id>                       -> E1 single-employee inference   [commit 2]
 *   --all                                 -> E1 across the reference set    [commit 2]
 *   --soft-skills [--all]                 -> E9 soft-skills probe           [commit 3]
 *   --feedback-loop                       -> E11 override-pattern loop      [commit 4]
 */

import {
  type Corpus,
  type ExpandedCorpus,
  loadCorpus,
  loadExpandedCorpus,
  loadOverrides,
  findEmployee,
  skillById,
} from "./corpus.js";
import { detectConfig } from "./llm.js";
import { type InferredSkill, inferSkills } from "./inference.js";
import { inferSoftSkills } from "./soft-skills.js";
import {
  type Scores,
  scoreAgainstReference,
  selfReportBaseline,
} from "./scoring.js";
import {
  applyOverrides,
  applyPatterns,
  distilPatterns,
  inferAll,
  measureLift,
  type RefinedSkillProfile,
} from "./feedback-loop.js";
import { evaluateAll } from "./evaluate.js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

interface CliArgs {
  employee?: string;
  all: boolean;
  softSkills: boolean;
  feedbackLoop: boolean;
  out?: string;
  help: boolean;
}

function parseArgs(argv: ReadonlyArray<string>): CliArgs {
  const args: CliArgs = {
    all: false,
    softSkills: false,
    feedbackLoop: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    switch (token) {
      case "--employee":
        args.employee = argv[i + 1];
        i += 1;
        break;
      case "--all":
        args.all = true;
        break;
      case "--soft-skills":
        args.softSkills = true;
        break;
      case "--feedback-loop":
        args.feedbackLoop = true;
        break;
      case "--out":
        args.out = argv[i + 1];
        i += 1;
        break;
      case "-h":
      case "--help":
        args.help = true;
        break;
      default:
        break;
    }
  }
  return args;
}

function printHelp(): void {
  const lines = [
    "rdskills-inference - evidence-based skills inference",
    "",
    "Usage:",
    "  npm run experiment                            # combined harness (E1+E9+E11)",
    "  npm run experiment -- --employee <id>         # E1 - single employee inference",
    "  npm run experiment -- --all                   # E1 - score across reference set",
    "  npm run experiment -- --soft-skills --all     # E9 - soft-skills probe",
    "  npm run experiment -- --feedback-loop         # E11 - override-pattern loop",
    "",
    "Environment:",
    "  AI_GATEWAY_API_KEY   Preferred. Routes through the Vercel AI Gateway.",
    "  ANTHROPIC_API_KEY    Fallback. Routes through the direct Anthropic provider.",
    "  Neither set         Pipeline runs in dry-run mode against fixtures.",
  ];
  for (const line of lines) {
    process.stdout.write(`${line}\n`);
  }
}

function log(stage: string, message: string): void {
  process.stdout.write(`[${stage}] ${message}\n`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const config = detectConfig(false);
  log("init", `mode=${config.mode} model=${config.modelId}`);

  if (args.softSkills) {
    const expanded = await loadExpandedCorpus();
    log(
      "init",
      `expanded corpus: ${expanded.employees.length} employees, ${expanded.chat.length} chat rows, ${expanded.narratives.length} narratives`,
    );
    if (args.employee) {
      await runSoftSkillsSingle(args.employee, expanded, config);
    } else {
      await runSoftSkillsReferenceSet(expanded, config);
    }
    return;
  }

  if (args.feedbackLoop) {
    const expanded = await loadExpandedCorpus();
    const overrides = await loadOverrides();
    log(
      "init",
      `feedback-loop: ${expanded.employees.length} employees, ${overrides.length} overrides`,
    );
    await runFeedbackLoop(expanded, overrides, config);
    return;
  }

  const corpus = await loadCorpus();
  log(
    "init",
    `corpus loaded: ${corpus.employees.length} employees, ${corpus.skills.length} skills, ${corpus.reference.length} reference ratings`,
  );

  if (args.employee) {
    await runSingleEmployee(args.employee, corpus, config);
    return;
  }
  if (args.all) {
    await runReferenceSet(corpus, config);
    return;
  }

  // No flags -> combined harness (E1 + E9 + E11) and emit one CombinedReport.
  await runCombinedHarness(args.out, config);
}

async function runCombinedHarness(
  outPath: string | undefined,
  config: ReturnType<typeof detectConfig>,
): Promise<void> {
  log("eval", "running combined harness across CA3-E1, CA3-E9, CA3-E11");
  const report = await evaluateAll({ config });
  const reportPath = outPath ?? `reports/combined-evaluation.json`;
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
  log("eval", `report -> ${reportPath}`);

  log(
    "eval",
    `baseline:   ${formatExperimentScores(report.experiments.baseline.scores)}`,
  );
  log(
    "eval",
    `E1:         ${formatExperimentScores(report.experiments.e1.scores)}  (lift over baseline: F1 ${formatDelta(report.experiments.e1.liftOverBaseline.f1)})`,
  );
  log(
    "eval",
    `E9:         ${formatExperimentScores(report.experiments.e9.scores)}  (lift over E1: F1 ${formatDelta(report.experiments.e9.liftOverE1.f1)}, soft F1 ${formatDelta(report.experiments.e9.perCategoryLiftOverE1.soft.f1)})`,
  );
  log(
    "eval",
    `E11:        ${formatExperimentScores(report.experiments.e11.scoresAfter)}  (lift over E9: F1 ${formatDelta(report.experiments.e11.liftOverE9.f1)}, process F1 ${formatDelta(report.experiments.e11.perCategoryLiftOverE9.process.f1)})`,
  );
  log("eval", "");
  log("eval", `fairness slices: ${report.fairness.buckets.length} buckets`);
  for (const b of report.fairness.buckets) {
    log(
      "eval",
      `  ${b.bucket}  (n=${b.employeeIds.length})  F1=${b.scores.f1.toFixed(3)} P=${b.scores.precision.toFixed(3)} R=${b.scores.recall.toFixed(3)}`,
    );
  }
}

function formatExperimentScores(s: {
  precision: number;
  recall: number;
  f1: number;
}): string {
  return `P=${s.precision.toFixed(3)} R=${s.recall.toFixed(3)} F1=${s.f1.toFixed(3)}`;
}

async function runSingleEmployee(
  employeeId: string,
  corpus: Corpus,
  config: ReturnType<typeof detectConfig>,
): Promise<void> {
  const employee = findEmployee(corpus, employeeId);
  log("e1", `inferring skills for ${employee.name} (${employee.id})`);
  const inferred = await inferSkills(employee.id, corpus, config);
  log("e1", `produced ${inferred.length} skill row(s)`);
  printInferred(corpus, inferred);

  const referenceForEmployee = corpus.reference.filter(
    (r) => r.employeeId === employee.id,
  );
  if (referenceForEmployee.length > 0) {
    const scores = scoreAgainstReference(
      inferred,
      referenceForEmployee,
      corpus.skills,
    );
    log("e1", `scores: ${formatScores(scores)}`);
  } else {
    log("e1", "no reference rating for this employee; skipping scoring");
  }
}

async function runReferenceSet(
  corpus: Corpus,
  config: ReturnType<typeof detectConfig>,
): Promise<void> {
  const employeeIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );
  log("e1", `running across ${employeeIds.length} reference employee(s)`);

  const allInferred: InferredSkill[] = [];
  const baselineInferred: InferredSkill[] = [];

  for (const id of employeeIds) {
    const employee = findEmployee(corpus, id);
    const inferred = await inferSkills(id, corpus, config);
    const baseline = selfReportBaseline(employee.declaredSkills);

    const refForEmp = corpus.reference.filter((r) => r.employeeId === id);
    const empScores = scoreAgainstReference(inferred, refForEmp, corpus.skills);
    const baseScores = scoreAgainstReference(baseline, refForEmp, corpus.skills);
    log(
      "e1",
      `${id}: inferred F1=${empScores.f1.toFixed(3)} (P=${empScores.precision.toFixed(3)} R=${empScores.recall.toFixed(3)}) baseline F1=${baseScores.f1.toFixed(3)}`,
    );

    allInferred.push(...inferred.map((i) => ({ ...i, employeeId: id })));
    baselineInferred.push(...baseline.map((i) => ({ ...i, employeeId: id })));
  }

  const overall = scoreAgainstReference(
    allInferred,
    corpus.reference,
    corpus.skills,
  );
  const baselineOverall = scoreAgainstReference(
    baselineInferred,
    corpus.reference,
    corpus.skills,
  );

  log("e1", "");
  log("e1", `overall (inferred): ${formatScores(overall)}`);
  log("e1", `overall (baseline): ${formatScores(baselineOverall)}`);
  log(
    "e1",
    `lift over self-report baseline: F1 ${(overall.f1 - baselineOverall.f1).toFixed(3)} (P ${(overall.precision - baselineOverall.precision).toFixed(3)}, R ${(overall.recall - baselineOverall.recall).toFixed(3)})`,
  );
}

async function runSoftSkillsSingle(
  employeeId: string,
  corpus: ExpandedCorpus,
  config: ReturnType<typeof detectConfig>,
): Promise<void> {
  const employee = findEmployee(corpus, employeeId);
  log("e9", `inferring soft-skills for ${employee.name} (${employee.id})`);
  const inferred = await inferSoftSkills(employee.id, corpus, config);
  log("e9", `produced ${inferred.length} skill row(s) (incl. base + soft)`);
  printInferred(corpus, inferred);

  const refForEmp = corpus.reference.filter((r) => r.employeeId === employee.id);
  if (refForEmp.length > 0) {
    const scores = scoreAgainstReference(inferred, refForEmp, corpus.skills);
    log("e9", `scores: ${formatScores(scores)}`);
  }
}

async function runSoftSkillsReferenceSet(
  corpus: ExpandedCorpus,
  config: ReturnType<typeof detectConfig>,
): Promise<void> {
  const employeeIds = Array.from(
    new Set(corpus.reference.map((r) => r.employeeId)),
  );
  log("e9", `running soft-skills inference across ${employeeIds.length} reference employee(s)`);

  const allE9: (InferredSkill & { employeeId: string })[] = [];
  const allE1: (InferredSkill & { employeeId: string })[] = [];

  for (const id of employeeIds) {
    const e9 = await inferSoftSkills(id, corpus, config);
    const e1 = await inferSkills(id, corpus, config);
    allE9.push(...e9.map((i) => ({ ...i, employeeId: id })));
    allE1.push(...e1.map((i) => ({ ...i, employeeId: id })));
    const refEmp = corpus.reference.filter((r) => r.employeeId === id);
    const e9Scores = scoreAgainstReference(e9, refEmp, corpus.skills);
    const e1Scores = scoreAgainstReference(e1, refEmp, corpus.skills);
    log(
      "e9",
      `${id}: E9 F1=${e9Scores.f1.toFixed(3)} (soft F1=${e9Scores.perCategory.soft.f1.toFixed(3)}) vs E1 F1=${e1Scores.f1.toFixed(3)} (soft F1=${e1Scores.perCategory.soft.f1.toFixed(3)})`,
    );
  }

  const e9Overall = scoreAgainstReference(allE9, corpus.reference, corpus.skills);
  const e1Overall = scoreAgainstReference(allE1, corpus.reference, corpus.skills);
  log("e9", "");
  log("e9", `overall E9: ${formatScores(e9Overall)}`);
  log("e9", `overall E1: ${formatScores(e1Overall)}`);
  log(
    "e9",
    `soft-skills lift: F1 ${(e9Overall.perCategory.soft.f1 - e1Overall.perCategory.soft.f1).toFixed(3)} ` +
      `technical-skills change: F1 ${(e9Overall.perCategory.technical.f1 - e1Overall.perCategory.technical.f1).toFixed(3)}`,
  );
}

async function runFeedbackLoop(
  corpus: ExpandedCorpus,
  overrides: Awaited<ReturnType<typeof loadOverrides>>,
  config: ReturnType<typeof detectConfig>,
): Promise<void> {
  const employeeIds = corpus.employees.map((e) => e.id);

  log("e11", `running E9 baseline inference for ${employeeIds.length} employees`);
  const before = await inferAll(employeeIds, corpus, config);

  log("e11", "distilling patterns from override corpus");
  const patterns = await distilPatterns(overrides, corpus, config);
  for (const p of patterns) {
    log("e11", `  pattern (delta=${p.delta >= 0 ? "+" : ""}${p.delta.toFixed(2)}): ${p.pattern}`);
  }

  log("e11", "applying patterns to baseline profiles");
  const skillCategoryOf = (id: string) =>
    corpus.skills.find((s) => s.id === id)?.category;
  const after: RefinedSkillProfile[] = before.map((profile) => {
    const employee = findEmployee(corpus, profile.employeeId);
    return applyPatterns(profile, employee, patterns, skillCategoryOf);
  });

  log("e11", "measuring lift on the reference set (5 employees)");
  const referenceEmployeeIds = new Set(corpus.reference.map((r) => r.employeeId));
  const beforeScored = before.filter((p) => referenceEmployeeIds.has(p.employeeId));
  const afterScored = after.filter((p) => referenceEmployeeIds.has(p.employeeId));
  const { before: bScores, after: aScores, lift } = measureLift(
    beforeScored,
    afterScored,
    corpus.reference,
    corpus.skills,
  );

  log("e11", `before: ${formatScores(bScores)}`);
  log("e11", `after:  ${formatScores(aScores)}`);
  log(
    "e11",
    `lift: F1 ${formatDelta(lift.f1Lift)} (P ${formatDelta(lift.precisionLift)}, R ${formatDelta(lift.recallLift)})`,
  );
  log(
    "e11",
    `per-category lift: technical F1 ${formatDelta(lift.perCategory.technical.f1Lift)} | soft F1 ${formatDelta(lift.perCategory.soft.f1Lift)} | process F1 ${formatDelta(lift.perCategory.process.f1Lift)}`,
  );

  // Upper-bound: apply overrides exactly.
  const exact = applyOverrides(beforeScored, overrides);
  const exactScores = scoreAgainstReference(
    exact.flatMap((p) =>
      p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
    ),
    corpus.reference,
    corpus.skills,
  );
  log("e11", `exact-override upper-bound: ${formatScores(exactScores)}`);
}

function formatDelta(x: number): string {
  return `${x >= 0 ? "+" : ""}${x.toFixed(3)}`;
}

function printInferred(corpus: Corpus, inferred: InferredSkill[]): void {
  for (const inf of inferred) {
    const skill = skillById(corpus, inf.skillId);
    const name = skill?.name ?? inf.skillId;
    process.stdout.write(
      `  ${inf.level.toFixed(2)}  conf=${inf.confidence.toFixed(2)}  ${name.padEnd(28)}  [${inf.evidenceTypes.join(",")}]\n`,
    );
  }
}

function formatScores(s: Scores): string {
  return `P=${s.precision.toFixed(3)} R=${s.recall.toFixed(3)} F1=${s.f1.toFixed(3)} (TP=${s.truePositives} FP=${s.falsePositives} FN=${s.falseNegatives})`;
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`rdskills-inference: fatal: ${message}\n`);
  process.exit(1);
});
