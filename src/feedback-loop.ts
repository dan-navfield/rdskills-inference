/**
 * E11 — Override-pattern feedback loop.
 *
 * Decision-makers correct the inference output via overrides on specific
 * (employee, skill) pairs. We:
 *
 *   1. Take all overrides as ground truth for the rows they touch.
 *   2. Distil systematic patterns out of the (originalLevel - overrideLevel)
 *      deltas: e.g. "junior self-report inflates technical skills",
 *      "principal leadership signal is under-rated", "designer technical
 *      exposure is over-rated", "code-review craft is consistently under-rated".
 *   3. Re-run inference with the patterns surfaced as additional context, so
 *      future inferences benefit from the corrections without needing the
 *      override on every (employee, skill) pair.
 *   4. Score the lift against the held-out reference set.
 */

import { z } from "zod";
import {
  type Employee,
  type ExpandedCorpus,
  type Override,
  findEmployee,
} from "./corpus.js";
import { type LlmConfig, generateStructured } from "./llm.js";
import type { InferredSkill } from "./inference.js";
import {
  type Scores,
  scoreAgainstReference,
} from "./scoring.js";
import { inferSoftSkills } from "./soft-skills.js";

export interface RefinedSkillProfile {
  employeeId: string;
  skills: InferredSkill[];
}

export interface PatternRule {
  pattern: string;
  appliesWhen: {
    seniority?: Employee["seniority"][];
    role?: string[];
    skillCategory?: ("technical" | "soft" | "process")[];
    skillIds?: string[];
  };
  delta: number;
  rationale: string;
}

const PatternBundleSchema = z.object({
  patterns: z.array(
    z.object({
      pattern: z.string().min(1).max(200),
      appliesWhen: z.object({
        seniority: z
          .array(z.enum(["junior", "mid", "senior", "lead", "principal"]))
          .optional(),
        role: z.array(z.string()).optional(),
        skillCategory: z
          .array(z.enum(["technical", "soft", "process"]))
          .optional(),
        skillIds: z.array(z.string()).optional(),
      }),
      delta: z.number().min(-0.4).max(0.4),
      rationale: z.string().min(1).max(200),
    }),
  ),
});

export interface LiftReport {
  precisionLift: number;
  recallLift: number;
  f1Lift: number;
  perCategory: {
    technical: { precisionLift: number; recallLift: number; f1Lift: number };
    soft: { precisionLift: number; recallLift: number; f1Lift: number };
    process: { precisionLift: number; recallLift: number; f1Lift: number };
  };
}

/**
 * Apply overrides directly to inferred profiles. This is the trivial
 * "what if every override is exact ground truth" upper bound.
 */
export function applyOverrides(
  profiles: RefinedSkillProfile[],
  overrides: Override[],
): RefinedSkillProfile[] {
  const out: RefinedSkillProfile[] = [];
  for (const profile of profiles) {
    const empOverrides = overrides.filter(
      (o) => o.employeeId === profile.employeeId,
    );
    const skillsByKey = new Map(profile.skills.map((s) => [s.skillId, s]));
    for (const o of empOverrides) {
      const existing = skillsByKey.get(o.skillId);
      if (existing) {
        existing.level = o.overrideLevel;
        existing.confidence = Math.max(existing.confidence, 0.95);
        existing.rationale = `override: ${o.reason}`;
      } else {
        skillsByKey.set(o.skillId, {
          skillId: o.skillId,
          level: o.overrideLevel,
          confidence: 0.95,
          evidenceTypes: ["self-report"],
          rationale: `override: ${o.reason}`,
        });
      }
    }
    out.push({
      employeeId: profile.employeeId,
      skills: Array.from(skillsByKey.values()),
    });
  }
  return out;
}

/**
 * Re-run inference for every employee and return their profiles.
 */
export async function inferAll(
  employeeIds: string[],
  corpus: ExpandedCorpus,
  config: LlmConfig,
): Promise<RefinedSkillProfile[]> {
  const out: RefinedSkillProfile[] = [];
  for (const id of employeeIds) {
    const skills = await inferSoftSkills(id, corpus, config);
    out.push({ employeeId: id, skills });
  }
  return out;
}

/**
 * Distil patterns from the override set. The LLM compresses ~30-50 raw
 * overrides into a small number of generalisable rules. Falls back to a
 * deterministic heuristic in dry-run mode (the fixture).
 */
export async function distilPatterns(
  overrides: Override[],
  corpus: ExpandedCorpus,
  config: LlmConfig,
): Promise<PatternRule[]> {
  const summary = overrides
    .map((o) => {
      const emp = findEmployee(corpus, o.employeeId);
      return `- ${o.employeeId} (${emp.role}, ${emp.seniority}) skill=${o.skillId} ${o.originalLevel} -> ${o.overrideLevel} (${o.reason})`;
    })
    .join("\n");

  const prompt = [
    "We have a set of decision-maker overrides on prior skills inference output.",
    "Distil 4-8 generalisable patterns that capture the systematic biases in the inference.",
    "Each pattern needs a clear `appliesWhen` predicate (seniority/role/category/skillIds), a delta to add, and a one-line rationale.",
    "",
    "Overrides:",
    summary,
  ].join("\n");

  const result = await generateStructured(PatternBundleSchema, prompt, config, {
    fixtureKey: "feedback-loop:patterns",
  });
  return result.patterns;
}

/**
 * Apply distilled patterns to a profile. Each pattern checks its
 * `appliesWhen` predicate against the employee + skill, and if matched the
 * delta is added to the level (clamped to [0,1]).
 */
export function applyPatterns(
  profile: RefinedSkillProfile,
  employee: Employee,
  patterns: PatternRule[],
  skillCategoryOf: (id: string) => "technical" | "soft" | "process" | undefined,
): RefinedSkillProfile {
  const skills = profile.skills.map((s) => ({ ...s }));
  for (const skill of skills) {
    const cat = skillCategoryOf(skill.skillId);
    for (const p of patterns) {
      const w = p.appliesWhen;
      if (w.seniority && !w.seniority.includes(employee.seniority)) continue;
      if (w.role && !w.role.includes(employee.role)) continue;
      if (w.skillCategory) {
        if (!cat || !w.skillCategory.includes(cat)) continue;
      }
      if (w.skillIds && !w.skillIds.includes(skill.skillId)) continue;
      skill.level = clamp01(skill.level + p.delta);
      skill.rationale = `${skill.rationale}; pattern("${p.pattern}") ${p.delta >= 0 ? "+" : ""}${p.delta.toFixed(2)}`;
    }
  }
  return { employeeId: profile.employeeId, skills };
}

export function measureLift(
  before: RefinedSkillProfile[],
  after: RefinedSkillProfile[],
  reference: ExpandedCorpus["reference"],
  skills: ExpandedCorpus["skills"],
): { before: Scores; after: Scores; lift: LiftReport } {
  const beforeRows = before.flatMap((p) =>
    p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
  );
  const afterRows = after.flatMap((p) =>
    p.skills.map((s) => ({ ...s, employeeId: p.employeeId })),
  );
  const beforeScores = scoreAgainstReference(beforeRows, reference, skills);
  const afterScores = scoreAgainstReference(afterRows, reference, skills);
  return {
    before: beforeScores,
    after: afterScores,
    lift: {
      precisionLift: round4(afterScores.precision - beforeScores.precision),
      recallLift: round4(afterScores.recall - beforeScores.recall),
      f1Lift: round4(afterScores.f1 - beforeScores.f1),
      perCategory: {
        technical: liftFor(beforeScores, afterScores, "technical"),
        soft: liftFor(beforeScores, afterScores, "soft"),
        process: liftFor(beforeScores, afterScores, "process"),
      },
    },
  };
}

function liftFor(
  before: Scores,
  after: Scores,
  cat: "technical" | "soft" | "process",
): { precisionLift: number; recallLift: number; f1Lift: number } {
  return {
    precisionLift: round4(after.perCategory[cat].precision - before.perCategory[cat].precision),
    recallLift: round4(after.perCategory[cat].recall - before.perCategory[cat].recall),
    f1Lift: round4(after.perCategory[cat].f1 - before.perCategory[cat].f1),
  };
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}
