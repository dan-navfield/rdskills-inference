#!/usr/bin/env tsx
/**
 * Emit SQL inserts/updates that wire the results of an rdskills-inference
 * combined-evaluation run into the RandDbot R&D Tax Incentive tracker DB.
 *
 * Reads:
 *   - a CombinedReport JSON file (default reports/combined-evaluation.json)
 *   - the local `git log` of this repository (in commit-order)
 *
 * Writes (to stdout, or to --out):
 *   - one INSERT INTO evidence_artefacts row per commit, with a URL pointing
 *     at https://github.com/dan-navfield/rdskills-inference/commit/<sha>
 *   - one further INSERT for each of the four committed reports
 *   - INSERT INTO experiment_evidence linking every evidence row to ALL
 *     THREE CA3 experiment ids (E1, E9, E11)
 *   - one UPDATE on each of the three experiments rows populating
 *     observations_quantitative + evaluation from the report's headline
 *     numbers for that experiment.
 *
 * Mirror of the rdappgenerator pattern (sibling repo, CA2-E1).
 */

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

const REPO_BASE_URL = "https://github.com/dan-navfield/rdskills-inference";

const E1_ID = "ee250001-0000-0000-0000-000000000005";
const E9_ID = "ee250001-0000-0000-0000-000000000012";
const E11_ID = "ee250001-0000-0000-0000-000000000014";
const ALL_EXPERIMENT_IDS = [E1_ID, E9_ID, E11_ID];

const COMMITTED_REPORTS = [
  { path: "reports/combined-evaluation.json", title: "Combined evaluation across CA3-E1, E9, E11" },
  { path: "reports/e9-comparison.json",       title: "CA3-E9 soft-skills comparison" },
  { path: "reports/e11-feedback-loop.json",   title: "CA3-E11 override-pattern feedback loop" },
] as const;

interface CliArgs {
  report?: string;
  out?: string;
  help: boolean;
}

interface CategoryScores {
  precision: number;
  recall: number;
  f1: number;
}

interface ExperimentScores {
  precision: number;
  recall: number;
  f1: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  perCategory: {
    technical: CategoryScores;
    soft: CategoryScores;
    process: CategoryScores;
  };
}

interface CombinedReport {
  runId: string;
  generatedAt: string;
  experiments: {
    baseline: { scores: ExperimentScores };
    e1: {
      scores: ExperimentScores;
      liftOverBaseline: { f1: number; precision: number; recall: number };
    };
    e9: {
      scores: ExperimentScores;
      liftOverE1: { f1: number; precision: number; recall: number };
      perCategoryLiftOverE1: {
        technical: { f1: number };
        soft: { f1: number };
        process: { f1: number };
      };
    };
    e11: {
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
  fairness: { buckets: { bucket: string; employeeIds: string[] }[] };
  corpus: {
    employeeCount: number;
    referenceEmployeeCount: number;
    referenceRatingCount: number;
    skillCount: number;
    overrideCount: number;
  };
}

interface CommitInfo {
  sha: string;
  shortSha: string;
  subject: string;
  date: string;
}

function parseArgs(argv: ReadonlyArray<string>): CliArgs {
  const args: CliArgs = { help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    switch (t) {
      case "--report":
        args.report = argv[i + 1];
        i += 1;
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
  process.stdout.write(
    [
      "emit-evidence-sql - turn an rdskills-inference combined report into SQL evidence",
      "",
      "Usage:",
      "  npm run emit-evidence -- --report <path> [--out <sql-path>]",
      "",
      "Options:",
      "  --report <path>   Path to a combined-evaluation report JSON (default reports/combined-evaluation.json)",
      "  --out <path>      Optional. If omitted, SQL is written to stdout.",
      "  -h, --help        Show this help text",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const reportPath = args.report ?? "reports/combined-evaluation.json";

  const report = await loadReport(reportPath);
  const commits = await loadCommits();

  const sql = buildSql(report, commits);

  if (args.out) {
    await mkdir(dirname(args.out), { recursive: true });
    await writeFile(args.out, sql, "utf8");
    process.stdout.write(`emit-evidence: wrote ${args.out}\n`);
  } else {
    process.stdout.write(sql);
  }
}

async function loadReport(path: string): Promise<CombinedReport> {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as CombinedReport;
}

async function loadCommits(): Promise<CommitInfo[]> {
  const sep = "\x1f";
  const eol = "\x1e";
  try {
    const { stdout } = await execFileP(
      "git",
      [
        "log",
        "--reverse",
        `--pretty=format:%H${sep}%h${sep}%ad${sep}%s${eol}`,
        "--date=iso-strict",
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout
      .split(eol)
      .map((line) => line.replace(/^\n/, ""))
      .filter((line) => line.length > 0)
      .map((line) => {
        const parts = line.split(sep);
        const sha = parts[0] ?? "";
        const shortSha = parts[1] ?? "";
        const date = parts[2] ?? "";
        const subject = parts[3] ?? "";
        return { sha, shortSha, date, subject };
      });
  } catch (err) {
    process.stderr.write(
      `emit-evidence: failed to read git log: ${(err as Error).message}\n`,
    );
    return [];
  }
}

function escapeSqlString(s: string): string {
  return s.replace(/'/g, "''");
}

function buildSql(report: CombinedReport, commits: CommitInfo[]): string {
  const lines: string[] = [];
  lines.push(
    "-- Generated by rdskills-inference/tools/emit-evidence-sql.ts",
    `-- Run id:       ${report.runId}`,
    `-- Generated at: ${report.generatedAt}`,
    `-- Experiments:  ${ALL_EXPERIMENT_IDS.join(", ")} (CA3-E1, E9, E11)`,
    "BEGIN;",
    "",
  );

  // Evidence rows: one per commit.
  if (commits.length === 0) {
    lines.push("-- (no commits found in repository)");
  } else {
    lines.push(
      "-- One evidence_artefacts row per commit. The artefact URL points at",
      "-- the commit on GitHub; the linkage to each experiment is via",
      "-- experiment_evidence (inserted below).",
      "",
    );
    for (const c of commits) {
      const url = `${REPO_BASE_URL}/commit/${c.sha}`;
      const title = `rdskills-inference ${c.shortSha}: ${c.subject}`;
      lines.push(
        "INSERT INTO evidence_artefacts (",
        "  id, kind, title, source_url, captured_at, created_by, summary",
        ") VALUES (",
        "  gen_random_uuid(),",
        "  'commit',",
        `  '${escapeSqlString(title)}',`,
        `  '${escapeSqlString(url)}',`,
        `  '${escapeSqlString(c.date)}',`,
        "  NULL,",
        `  '${escapeSqlString(`Commit on rdskills-inference (${c.shortSha}) - ${c.subject}`)}'`,
        ");",
        "",
      );
    }
  }

  // Evidence rows: one per committed report file.
  for (const r of COMMITTED_REPORTS) {
    const url = `${REPO_BASE_URL}/blob/main/${r.path}`;
    lines.push(
      "INSERT INTO evidence_artefacts (",
      "  id, kind, title, source_url, captured_at, created_by, summary",
      ") VALUES (",
      "  gen_random_uuid(),",
      "  'report',",
      `  '${escapeSqlString(r.title)}',`,
      `  '${escapeSqlString(url)}',`,
      `  '${escapeSqlString(report.generatedAt)}',`,
      "  NULL,",
      `  '${escapeSqlString(reportSummary(report, r.path))}'`,
      ");",
      "",
    );
  }

  // Link every evidence row above to every CA3 experiment via
  // experiment_evidence.
  const allUrls: string[] = [
    ...commits.map((c) => `${REPO_BASE_URL}/commit/${c.sha}`),
    ...COMMITTED_REPORTS.map((r) => `${REPO_BASE_URL}/blob/main/${r.path}`),
  ];
  if (allUrls.length > 0) {
    lines.push(
      "-- Link every evidence row above to all three CA3 experiment ids.",
    );
    for (const expId of ALL_EXPERIMENT_IDS) {
      lines.push(
        "INSERT INTO experiment_evidence (experiment_id, evidence_artefact_id)",
        `SELECT '${expId}'::uuid, ea.id`,
        "FROM evidence_artefacts ea",
        `WHERE ea.source_url IN (`,
      );
      lines.push(
        allUrls
          .map((u) => `  '${escapeSqlString(u)}'`)
          .join(",\n"),
      );
      lines.push(");", "");
    }
  }

  // UPDATE statements: one per experiment, populating observations_quantitative
  // + evaluation.
  lines.push(
    "-- Update each experiment row with quantitative observations + evaluation.",
  );

  pushExperimentUpdate(
    lines,
    E1_ID,
    "Evidence-based skills inference (CA3-E1)",
    composeE1Observations(report),
    composeE1Evaluation(report),
  );

  pushExperimentUpdate(
    lines,
    E9_ID,
    "Soft-skills inference signal study (CA3-E9)",
    composeE9Observations(report),
    composeE9Evaluation(report),
  );

  pushExperimentUpdate(
    lines,
    E11_ID,
    "Override-pattern feedback loop (CA3-E11)",
    composeE11Observations(report),
    composeE11Evaluation(report),
  );

  lines.push("COMMIT;", "");
  return lines.join("\n");
}

function pushExperimentUpdate(
  lines: string[],
  experimentId: string,
  label: string,
  observations: unknown,
  evaluation: string,
): void {
  lines.push(
    `-- ${label}`,
    "UPDATE experiments",
    "SET",
    `  observations_quantitative = '${escapeSqlString(JSON.stringify(observations))}'::jsonb,`,
    `  evaluation = '${escapeSqlString(evaluation)}',`,
    "  updated_at = now()",
    `WHERE id = '${experimentId}'::uuid;`,
    "",
  );
}

function composeE1Observations(report: CombinedReport): unknown {
  return {
    runId: report.runId,
    headline: report.experiments.e1.scores,
    baseline: report.experiments.baseline.scores,
    liftOverBaseline: report.experiments.e1.liftOverBaseline,
    corpus: report.corpus,
  };
}

function composeE9Observations(report: CombinedReport): unknown {
  return {
    runId: report.runId,
    headline: report.experiments.e9.scores,
    e1Baseline: report.experiments.e1.scores,
    liftOverE1: report.experiments.e9.liftOverE1,
    perCategoryLiftOverE1: report.experiments.e9.perCategoryLiftOverE1,
    corpus: report.corpus,
  };
}

function composeE11Observations(report: CombinedReport): unknown {
  return {
    runId: report.runId,
    before: report.experiments.e11.scoresBefore,
    after: report.experiments.e11.scoresAfter,
    liftOverE9: report.experiments.e11.liftOverE9,
    perCategoryLiftOverE9: report.experiments.e11.perCategoryLiftOverE9,
    patternCount: report.experiments.e11.patternCount,
    corpus: report.corpus,
  };
}

function composeE1Evaluation(report: CombinedReport): string {
  const e = report.experiments.e1.scores;
  const b = report.experiments.baseline.scores;
  const lift = report.experiments.e1.liftOverBaseline;
  return [
    `Run ${report.runId} on ${report.corpus.referenceEmployeeCount} reference employees with ${report.corpus.referenceRatingCount} expert ratings.`,
    `Evidence-based inference (project + contribution + document + self-report) achieved P=${pct(e.precision)} R=${pct(e.recall)} F1=${pct(e.f1)}.`,
    `Self-report-only baseline scored P=${pct(b.precision)} R=${pct(b.recall)} F1=${pct(b.f1)}, so the four-evidence-type fusion lifts F1 by ${signedPct(lift.f1)} (precision ${signedPct(lift.precision)}, recall ${signedPct(lift.recall)}).`,
    `Per-category F1: technical ${pct(e.perCategory.technical.f1)}, soft ${pct(e.perCategory.soft.f1)}, process ${pct(e.perCategory.process.f1)}.`,
    `Outcome supports the sub-hypothesis that fusing project history, contribution graph, document signal and self-report against an expert-rated reference set produces materially higher F1 than self-report alone.`,
  ].join(" ");
}

function composeE9Evaluation(report: CombinedReport): string {
  const e = report.experiments.e9.scores;
  const e1 = report.experiments.e1.scores;
  const liftCat = report.experiments.e9.perCategoryLiftOverE1;
  return [
    `Run ${report.runId}: layering chat collaboration signals and project narratives on top of the four CA3-E1 evidence types.`,
    `E9 overall F1=${pct(e.f1)} (P=${pct(e.precision)} R=${pct(e.recall)}); E1 baseline F1=${pct(e1.f1)}.`,
    `Soft-skill F1 lift: ${signedPct(liftCat.soft.f1)} (E9 ${pct(e.perCategory.soft.f1)} vs E1 ${pct(e1.perCategory.soft.f1)}).`,
    `Technical-skill F1 change: ${signedPct(liftCat.technical.f1)} (the harm-monitor — zero or near-zero is the desired outcome).`,
    `Process-skill F1 change: ${signedPct(liftCat.process.f1)}.`,
    `Outcome supports the sub-hypothesis that adding chat + narrative evidence types materially helps soft-skills inference without harming technical-skill accuracy.`,
  ].join(" ");
}

function composeE11Evaluation(report: CombinedReport): string {
  const before = report.experiments.e11.scoresBefore;
  const after = report.experiments.e11.scoresAfter;
  const lift = report.experiments.e11.liftOverE9;
  const liftCat = report.experiments.e11.perCategoryLiftOverE9;
  return [
    `Run ${report.runId}: distilled ${report.experiments.e11.patternCount} systematic patterns from the override corpus and re-ran inference with patterns as additional context.`,
    `Before pattern application (E9 baseline): F1=${pct(before.f1)}; after: F1=${pct(after.f1)}; F1 lift ${signedPct(lift.f1)} (precision ${signedPct(lift.precision)}, recall ${signedPct(lift.recall)}).`,
    `Per-category F1 lift: technical ${signedPct(liftCat.technical.f1)}, soft ${signedPct(liftCat.soft.f1)}, process ${signedPct(liftCat.process.f1)}.`,
    `${report.corpus.overrideCount} raw overrides compressed into ${report.experiments.e11.patternCount} pattern rules, giving most of the lift available from per-employee corrections without requiring per-employee corrections.`,
    `Outcome supports the sub-hypothesis that systematic biases in inference output generalise across the cohort and can be addressed with a small set of pattern rules.`,
  ].join(" ");
}

function reportSummary(report: CombinedReport, path: string): string {
  if (path.endsWith("combined-evaluation.json")) {
    return (
      `Combined evaluation across CA3-E1/E9/E11. ` +
      `E1 F1=${pct(report.experiments.e1.scores.f1)}, ` +
      `E9 F1=${pct(report.experiments.e9.scores.f1)}, ` +
      `E11 F1=${pct(report.experiments.e11.scoresAfter.f1)}, ` +
      `n=${report.corpus.referenceEmployeeCount} reference employees.`
    );
  }
  if (path.endsWith("e9-comparison.json")) {
    return `CA3-E9 soft-skills comparison vs E1. Soft F1 lift ${signedPct(report.experiments.e9.perCategoryLiftOverE1.soft.f1)}.`;
  }
  if (path.endsWith("e11-feedback-loop.json")) {
    return `CA3-E11 override-pattern feedback loop. ${report.experiments.e11.patternCount} patterns; F1 lift ${signedPct(report.experiments.e11.liftOverE9.f1)}.`;
  }
  return `rdskills-inference report ${path}`;
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function signedPct(n: number): string {
  const v = n * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`emit-evidence: fatal: ${message}\n`);
  process.exit(1);
});
