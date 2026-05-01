/**
 * E1 — Evidence-based skills inference.
 *
 * Fuses four heterogeneous evidence types into a per-employee skills profile:
 *
 *   1. Project history     (technologies on projects the employee contributed to)
 *   2. Contribution graph  (commits / prs / reviewedPrs weighting)
 *   3. Document signal     (rfc / tech-note authorship per topic)
 *   4. Self-report         (the employee's declaredSkills)
 *
 * The fusion produces a numeric level in [0, 1] per skill plus a confidence
 * score and the list of evidence types that contributed. The aggregation is
 * deterministic; the LLM is used to produce a human-readable rationale and
 * a small adjustment factor (-0.1..+0.1) per skill, but the score floor / ceiling
 * is anchored in the deterministic aggregation so dry-run and live runs stay
 * comparable.
 */

import { z } from "zod";
import {
  type Contribution,
  type Corpus,
  type DocumentSignal,
  type Employee,
  type Project,
  findEmployee,
} from "./corpus.js";
import { type LlmConfig, generateStructured } from "./llm.js";

export type EvidenceType = "project" | "contribution" | "document" | "self-report";

export interface InferredSkill {
  skillId: string;
  level: number;
  confidence: number;
  evidenceTypes: EvidenceType[];
  rationale: string;
}

interface AggregateRow {
  skillId: string;
  level: number;
  evidenceTypes: EvidenceType[];
  evidenceWeight: number;
  signals: {
    projectMentions: number;
    contributionVolume: number;
    documentCount: number;
    selfReported: boolean;
  };
}

const AdjustmentSchema = z.object({
  adjustments: z.array(
    z.object({
      skillId: z.string(),
      delta: z.number().min(-0.1).max(0.1),
      rationale: z.string().min(1).max(200),
    }),
  ),
});

const SELF_REPORT_FLOOR = 0.4;

export async function inferSkills(
  employeeId: string,
  corpus: Corpus,
  config: LlmConfig,
): Promise<InferredSkill[]> {
  const employee = findEmployee(corpus, employeeId);
  const aggregate = aggregateEvidence(employee, corpus);
  if (aggregate.length === 0) {
    return [];
  }

  const adjustments = await refineWithLlm(employee, aggregate, corpus, config);
  const rationaleByKey = new Map(
    adjustments.adjustments.map((a) => [a.skillId, a]),
  );

  return aggregate.map((row) => {
    const adj = rationaleByKey.get(row.skillId);
    const delta = adj?.delta ?? 0;
    const adjusted = clamp01(row.level + delta);
    return {
      skillId: row.skillId,
      level: round2(adjusted),
      confidence: round2(confidenceFor(row)),
      evidenceTypes: row.evidenceTypes,
      rationale: adj?.rationale ?? defaultRationale(row),
    };
  });
}

export function aggregateEvidence(
  employee: Employee,
  corpus: Corpus,
): AggregateRow[] {
  const byContribution = corpus.contributions.filter(
    (c) => c.employeeId === employee.id,
  );
  const byDocuments = corpus.documents.filter(
    (d) => d.employeeId === employee.id,
  );
  const projectIds = new Set(byContribution.map((c) => c.projectId));
  const projects = corpus.projects.filter((p) => projectIds.has(p.id));

  const skillRows = new Map<string, AggregateRow>();

  // Project tech (each tech on a contributed-to project counts, scaled by
  // contribution volume on that project).
  for (const c of byContribution) {
    const project = projects.find((p) => p.id === c.projectId);
    if (!project) continue;
    const volume = c.commits + c.prs * 3 + c.reviewedPrs * 0.5;
    const projWeight = saturate(volume / 80); // 80 ~= solid contributor on a project
    for (const techId of project.technologies) {
      const row = ensureRow(skillRows, techId);
      row.evidenceTypes = unique([...row.evidenceTypes, "project", "contribution"]);
      row.signals.projectMentions += 1;
      row.signals.contributionVolume += volume;
      row.evidenceWeight += projWeight;
    }
  }

  // Document signal.
  for (const d of byDocuments) {
    const row = ensureRow(skillRows, d.topic);
    row.evidenceTypes = unique([...row.evidenceTypes, "document"]);
    const docWeight = saturate(d.count / 8) * (d.docType === "rfc" ? 1.2 : 1.0);
    row.evidenceWeight += docWeight;
    row.signals.documentCount += d.count;
  }

  // Derived contribution signal: high review count -> code review craft +
  // (above a high threshold) mentoring proxy. Uses contribution data only.
  const totalReviewed = byContribution.reduce(
    (sum, c) => sum + c.reviewedPrs,
    0,
  );
  if (totalReviewed > 30) {
    const reviewWeight = saturate(totalReviewed / 80);
    const cr = ensureRow(skillRows, "skl-code-review");
    cr.evidenceTypes = unique([...cr.evidenceTypes, "contribution"]);
    cr.evidenceWeight += reviewWeight * 1.4;
    cr.signals.contributionVolume += totalReviewed;
  }
  if (totalReviewed > 80) {
    const ment = ensureRow(skillRows, "skl-mentoring");
    ment.evidenceTypes = unique([...ment.evidenceTypes, "contribution"]);
    ment.evidenceWeight += saturate((totalReviewed - 50) / 100) * 1.2;
    ment.signals.contributionVolume += totalReviewed;
  }
  if (totalReviewed > 150) {
    const lead = ensureRow(skillRows, "skl-leadership");
    lead.evidenceTypes = unique([...lead.evidenceTypes, "contribution"]);
    lead.evidenceWeight += saturate((totalReviewed - 100) / 120) * 1.1;
    lead.signals.contributionVolume += totalReviewed;
  }

  // Self-report (everyone gets the floor; weight is small).
  for (const skillId of employee.declaredSkills) {
    const row = ensureRow(skillRows, skillId);
    row.evidenceTypes = unique([...row.evidenceTypes, "self-report"]);
    row.signals.selfReported = true;
    row.evidenceWeight += 0.6;
  }

  // Fold weight -> level. A weight of ~2 saturates near 0.86; weight ~3 -> 0.95.
  const result: AggregateRow[] = [];
  for (const row of skillRows.values()) {
    const baseLevel = saturate(row.evidenceWeight / 1.5);
    const withFloor = row.signals.selfReported
      ? Math.max(baseLevel, SELF_REPORT_FLOOR)
      : baseLevel;
    row.level = clamp01(withFloor);
    result.push(row);
  }
  // Stable order: highest level first, then by skill id.
  result.sort((a, b) =>
    b.level !== a.level ? b.level - a.level : a.skillId.localeCompare(b.skillId),
  );
  return result;
}

async function refineWithLlm(
  employee: Employee,
  aggregate: AggregateRow[],
  corpus: Corpus,
  config: LlmConfig,
): Promise<z.infer<typeof AdjustmentSchema>> {
  const system =
    "You are an expert skills assessor. You receive an evidence-aggregate per " +
    "employee and produce small refinements (-0.1..+0.1) reflecting nuance " +
    "the deterministic aggregation cannot capture. Be conservative and brief.";

  const evidenceSummary = aggregate
    .map((r) => {
      const skill = corpus.skills.find((s) => s.id === r.skillId);
      const skillName = skill?.name ?? r.skillId;
      return `- ${r.skillId} (${skillName}): level=${round2(r.level)} sources=[${r.evidenceTypes.join(",")}] projectMentions=${r.signals.projectMentions} commits/prs=${Math.round(r.signals.contributionVolume)} docs=${r.signals.documentCount} selfReported=${r.signals.selfReported}`;
    })
    .join("\n");

  const prompt = [
    `Employee: ${employee.name} (${employee.role}, seniority=${employee.seniority})`,
    `Declared skills: ${employee.declaredSkills.join(", ")}`,
    "",
    "Aggregated evidence per skill:",
    evidenceSummary,
    "",
    "Return one adjustment per skill above (skillId verbatim) with delta in [-0.1, 0.1] and a one-line rationale.",
  ].join("\n");

  return generateStructured(AdjustmentSchema, prompt, config, {
    fixtureKey: `inference:adjustments:${employee.id}`,
    system,
  });
}

function ensureRow(map: Map<string, AggregateRow>, skillId: string): AggregateRow {
  const existing = map.get(skillId);
  if (existing) return existing;
  const fresh: AggregateRow = {
    skillId,
    level: 0,
    evidenceTypes: [],
    evidenceWeight: 0,
    signals: {
      projectMentions: 0,
      contributionVolume: 0,
      documentCount: 0,
      selfReported: false,
    },
  };
  map.set(skillId, fresh);
  return fresh;
}

function unique(xs: EvidenceType[]): EvidenceType[] {
  return Array.from(new Set(xs));
}

function saturate(x: number): number {
  // Smooth squashing 0..inf -> 0..1.
  return 1 - Math.exp(-Math.max(0, x));
}

function clamp01(x: number): number {
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function confidenceFor(row: AggregateRow): number {
  // Confidence rises with the number of distinct evidence types.
  const distinct = row.evidenceTypes.length;
  const base = distinct >= 3 ? 0.85 : distinct === 2 ? 0.65 : 0.45;
  const volumeBoost = saturate(row.evidenceWeight / 4) * 0.15;
  return clamp01(base + volumeBoost);
}

function defaultRationale(row: AggregateRow): string {
  const parts: string[] = [];
  if (row.signals.projectMentions > 0) {
    parts.push(`${row.signals.projectMentions} project mention(s)`);
  }
  if (row.signals.contributionVolume > 0) {
    parts.push(`contribution volume ${Math.round(row.signals.contributionVolume)}`);
  }
  if (row.signals.documentCount > 0) {
    parts.push(`${row.signals.documentCount} doc topic mention(s)`);
  }
  if (row.signals.selfReported) {
    parts.push("self-reported");
  }
  return parts.length > 0 ? parts.join("; ") : "no salient signals";
}

// Re-export for tests.
export { Project, Contribution, DocumentSignal, Employee };
