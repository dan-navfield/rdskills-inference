/**
 * Score an inferred skills profile against an expert-rated reference set.
 *
 * Definitions:
 *   - "Predicted positive" for a skill: inferred level >= 0.5
 *   - "Reference positive" for a skill: reference level >= 0.5
 *   - True positive: predicted positive AND reference positive AND
 *     |inferredLevel - referenceLevel| <= 0.2
 *   - Predictions for skills not in the reference are ignored (the reference
 *     is the held-out test set; absence is "unknown", not "negative").
 */

import type { InferredSkill } from "./inference.js";
import type { ReferenceRating, Skill } from "./corpus.js";

export interface CategoryScores {
  precision: number;
  recall: number;
  f1: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

export interface Scores {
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

export const POSITIVE_THRESHOLD = 0.5;
export const LEVEL_TOLERANCE = 0.2;

export function scoreAgainstReference(
  inferred: InferredSkill[],
  reference: ReferenceRating[],
  skills: Skill[],
): Scores {
  const skillsById = new Map(skills.map((s) => [s.id, s]));
  const referenceBySkill = new Map(reference.map((r) => [r.skill, r]));
  const referenceSkillIds = new Set(reference.map((r) => r.skill));

  const tally = freshTally();
  const tech = freshTally();
  const soft = freshTally();
  const proc = freshTally();

  const tallyForCat = (cat: Skill["category"]) =>
    cat === "technical" ? tech : cat === "soft" ? soft : proc;

  // Walk inferred skills that exist in the reference: TP / FP attribution.
  for (const inf of inferred) {
    if (!referenceSkillIds.has(inf.skillId)) {
      continue;
    }
    const skill = skillsById.get(inf.skillId);
    const ref = referenceBySkill.get(inf.skillId);
    if (!skill || !ref) continue;

    const predictedPos = inf.level >= POSITIVE_THRESHOLD;
    const refPos = ref.level >= POSITIVE_THRESHOLD;
    const within = Math.abs(inf.level - ref.level) <= LEVEL_TOLERANCE;

    if (predictedPos && refPos && within) {
      tally.truePositives += 1;
      tallyForCat(skill.category).truePositives += 1;
    } else if (predictedPos && !refPos) {
      tally.falsePositives += 1;
      tallyForCat(skill.category).falsePositives += 1;
    } else if (predictedPos && refPos && !within) {
      // Predicted positive on the right skill but at the wrong level: this is
      // a "soft" miss — counts as a false positive for precision but the
      // reference still expects something here, so also a false negative.
      tally.falsePositives += 1;
      tally.falseNegatives += 1;
      tallyForCat(skill.category).falsePositives += 1;
      tallyForCat(skill.category).falseNegatives += 1;
    }
  }

  // Walk reference skills missed by inference (FN attribution).
  const inferredSkillIds = new Set(
    inferred.filter((i) => i.level >= POSITIVE_THRESHOLD).map((i) => i.skillId),
  );
  for (const ref of reference) {
    if (ref.level < POSITIVE_THRESHOLD) continue;
    const skill = skillsById.get(ref.skill);
    if (!skill) continue;
    if (!inferredSkillIds.has(ref.skill)) {
      tally.falseNegatives += 1;
      tallyForCat(skill.category).falseNegatives += 1;
    }
  }

  return {
    ...finalise(tally),
    perCategory: {
      technical: finalise(tech),
      soft: finalise(soft),
      process: finalise(proc),
    },
  };
}

interface RawTally {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

function freshTally(): RawTally {
  return { truePositives: 0, falsePositives: 0, falseNegatives: 0 };
}

function finalise(t: RawTally): CategoryScores {
  const precision =
    t.truePositives + t.falsePositives === 0
      ? 0
      : t.truePositives / (t.truePositives + t.falsePositives);
  const recall =
    t.truePositives + t.falseNegatives === 0
      ? 0
      : t.truePositives / (t.truePositives + t.falseNegatives);
  const f1 =
    precision + recall === 0
      ? 0
      : (2 * precision * recall) / (precision + recall);
  return {
    precision: round4(precision),
    recall: round4(recall),
    f1: round4(f1),
    truePositives: t.truePositives,
    falsePositives: t.falsePositives,
    falseNegatives: t.falseNegatives,
  };
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

/**
 * Self-report-only baseline: each declared skill is treated as a level-0.55
 * inference (a generous floor for self-report). Used by E1 to compute the
 * lift against the cohort's stated profile.
 */
export function selfReportBaseline(
  declaredSkills: string[],
): InferredSkill[] {
  return declaredSkills.map((skillId) => ({
    skillId,
    level: 0.55,
    confidence: 0.45,
    evidenceTypes: ["self-report"],
    rationale: "self-report baseline",
  }));
}
