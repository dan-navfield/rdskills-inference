/**
 * E9 — Soft-skills inference signal study.
 *
 * Builds on E1 by adding two new evidence types:
 *
 *   - Chat collaboration signals (threadCount, helpfulnessRating,
 *     responseTimeMedian, leadershipMoments)
 *   - Project narratives / retrospectives (descriptor mentions)
 *
 * The hypothesis: adding these evidence types to the E1 pipeline materially
 * lifts soft-skills accuracy (collaboration, communication, mentoring,
 * leadership, stakeholder management, empathy, presenting) without harming
 * technical-skills accuracy.
 */

import { z } from "zod";
import {
  type ChatSignal,
  type ExpandedCorpus,
  type ProjectNarrative,
  findEmployee,
} from "./corpus.js";
import { type LlmConfig, generateStructured } from "./llm.js";
import { type EvidenceType, type InferredSkill, inferSkills } from "./inference.js";

const SoftAdjustmentSchema = z.object({
  adjustments: z.array(
    z.object({
      skillId: z.string(),
      delta: z.number().min(-0.2).max(0.25),
      rationale: z.string().min(1).max(200),
    }),
  ),
});

const DESCRIPTOR_TO_SKILL: Record<string, string> = {
  "leadership": "skl-leadership",
  "mentor": "skl-mentoring",
  "mentoring": "skl-mentoring",
  "communicator": "skl-communication",
  "communication": "skl-communication",
  "presenting": "skl-presenting",
  "empathy": "skl-empathy",
  "stakeholder-management": "skl-stakeholder",
  "collaborative": "skl-collaboration",
  "discovery": "skl-discovery",
};

interface SoftSignal {
  skillId: string;
  weight: number;
  sources: EvidenceType[];
  evidence: string[];
}

export async function inferSoftSkills(
  employeeId: string,
  corpus: ExpandedCorpus,
  config: LlmConfig,
): Promise<InferredSkill[]> {
  // Start with the E1 inference, then layer soft-skill specific signals on
  // top. The override-pattern E11 stage will re-use this output too.
  const base = await inferSkills(employeeId, corpus, config);
  const employee = findEmployee(corpus, employeeId);

  const signals = collectSoftSignals(
    employeeId,
    corpus.chat,
    corpus.narratives,
  );

  // Merge soft signals into the base profile. The merge formula is:
  // newLevel = clamp01(baseLevel + 0.18 * weight)  for an existing skill,
  //            clamp01(0.4 + 0.4 * weight)         for a brand-new skill
  // capped by the LLM adjustment in [-0.2, 0.25].
  const baseBySkill = new Map(base.map((b) => [b.skillId, b]));
  for (const sig of signals) {
    const existing = baseBySkill.get(sig.skillId);
    if (existing) {
      const lift = clamp(0.18 * sig.weight, 0, 0.4);
      existing.level = round2(clamp01(existing.level + lift));
      existing.evidenceTypes = uniqueEv([
        ...existing.evidenceTypes,
        ...sig.sources,
      ]);
      existing.confidence = round2(
        clamp01(Math.max(existing.confidence, 0.7 + 0.05 * sig.weight)),
      );
      existing.rationale = `${existing.rationale}; soft-signal ${sig.evidence.join(",")}`;
    } else {
      const level = clamp01(0.4 + 0.4 * sig.weight);
      baseBySkill.set(sig.skillId, {
        skillId: sig.skillId,
        level: round2(level),
        confidence: round2(clamp01(0.55 + 0.1 * sig.weight)),
        evidenceTypes: uniqueEv(sig.sources),
        rationale: `soft-signal ${sig.evidence.join(", ")}`,
      });
    }
  }

  const merged = Array.from(baseBySkill.values());

  // Final pass: ask LLM for a small refinement on the soft-skill rows only.
  const softRows = merged.filter((m) => isSoftSkillId(m.skillId));
  if (softRows.length > 0) {
    const adjustments = await refineWithLlm(employee.name, softRows, config, employeeId);
    const adjBySkill = new Map(
      adjustments.adjustments.map((a) => [a.skillId, a]),
    );
    for (const row of softRows) {
      const adj = adjBySkill.get(row.skillId);
      if (adj) {
        row.level = round2(clamp01(row.level + adj.delta));
        row.rationale = `${row.rationale}; ${adj.rationale}`;
      }
    }
  }

  merged.sort((a, b) =>
    b.level !== a.level ? b.level - a.level : a.skillId.localeCompare(b.skillId),
  );
  return merged;
}

export function collectSoftSignals(
  employeeId: string,
  chat: ChatSignal[],
  narratives: ProjectNarrative[],
): SoftSignal[] {
  const out = new Map<string, SoftSignal>();

  // Chat signal -> collaboration / mentoring / leadership.
  const chatRow = chat.find((c) => c.employeeId === employeeId);
  if (chatRow) {
    const collabWeight = clamp(
      (chatRow.helpfulnessRating - 0.5) * 1.6 +
        Math.min(chatRow.threadCount, 250) / 250 * 0.4,
      0,
      1,
    );
    if (collabWeight > 0.2) {
      mergeSignal(out, {
        skillId: "skl-collaboration",
        weight: collabWeight,
        sources: ["project"],
        evidence: [`chat helpfulness ${chatRow.helpfulnessRating}, threads ${chatRow.threadCount}`],
      });
    }

    if (chatRow.leadershipMoments >= 15) {
      const w = clamp(chatRow.leadershipMoments / 40, 0, 1);
      mergeSignal(out, {
        skillId: "skl-leadership",
        weight: w,
        sources: ["project"],
        evidence: [`chat leadership-moments ${chatRow.leadershipMoments}`],
      });
    }
    if (chatRow.helpfulnessRating > 0.78 && chatRow.threadCount > 100) {
      const w = clamp((chatRow.helpfulnessRating - 0.7) * 3, 0, 1);
      mergeSignal(out, {
        skillId: "skl-mentoring",
        weight: w,
        sources: ["project"],
        evidence: [`chat mentoring proxy`],
      });
    }
    if (chatRow.responseTimeMedian < 25 && chatRow.helpfulnessRating > 0.78) {
      mergeSignal(out, {
        skillId: "skl-communication",
        weight: clamp(chatRow.helpfulnessRating, 0, 1),
        sources: ["project"],
        evidence: [`chat fast + helpful response`],
      });
    }
  }

  // Narrative descriptors -> mapped soft skills.
  const descriptorCounts = new Map<string, { count: number; from: string[] }>();
  for (const narr of narratives) {
    for (const mention of narr.mentions) {
      if (mention.employeeId !== employeeId) continue;
      for (const d of mention.descriptors) {
        const key = d.toLowerCase();
        const existing = descriptorCounts.get(key);
        if (existing) {
          existing.count += 1;
          existing.from.push(narr.projectId);
        } else {
          descriptorCounts.set(key, { count: 1, from: [narr.projectId] });
        }
      }
    }
  }
  for (const [descriptor, info] of descriptorCounts) {
    const skillId = DESCRIPTOR_TO_SKILL[descriptor];
    if (!skillId) continue;
    const w = clamp(info.count / 3 + 0.25, 0, 1);
    mergeSignal(out, {
      skillId,
      weight: w,
      sources: ["document"],
      evidence: [
        `narrative descriptor "${descriptor}" x${info.count} (${info.from.join(",")})`,
      ],
    });
  }

  return Array.from(out.values());
}

async function refineWithLlm(
  employeeName: string,
  softRows: InferredSkill[],
  config: LlmConfig,
  employeeId: string,
): Promise<z.infer<typeof SoftAdjustmentSchema>> {
  const prompt = [
    `Employee: ${employeeName}`,
    "Candidate soft-skill rows after E9 evidence merge:",
    softRows
      .map((r) => `- ${r.skillId}: level=${r.level} sources=[${r.evidenceTypes.join(",")}] rationale="${r.rationale}"`)
      .join("\n"),
    "",
    "Return one adjustment per row above, delta in [-0.2, 0.25] with a one-line rationale.",
    "Be conservative; only suggest > 0.1 when the evidence clearly supports it.",
  ].join("\n");
  return generateStructured(SoftAdjustmentSchema, prompt, config, {
    fixtureKey: `soft-skills:adjustments:${employeeId}`,
  });
}

function mergeSignal(map: Map<string, SoftSignal>, sig: SoftSignal): void {
  const existing = map.get(sig.skillId);
  if (existing) {
    existing.weight = Math.max(existing.weight, sig.weight);
    existing.sources = uniqueEv([...existing.sources, ...sig.sources]);
    existing.evidence.push(...sig.evidence);
  } else {
    map.set(sig.skillId, { ...sig });
  }
}

function isSoftSkillId(id: string): boolean {
  return [
    "skl-collaboration",
    "skl-communication",
    "skl-mentoring",
    "skl-leadership",
    "skl-stakeholder",
    "skl-empathy",
    "skl-presenting",
  ].includes(id);
}

function uniqueEv(xs: EvidenceType[]): EvidenceType[] {
  return Array.from(new Set(xs));
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function clamp01(x: number): number {
  return clamp(x, 0, 1);
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
