/**
 * Deterministic canned LLM responses for dry-run mode.
 *
 * Each entry is keyed by a fixture identifier that the calling stage supplies.
 * Fixtures must match the schema declared by the caller. When no fixture is
 * registered for a key the LLM abstraction falls back to a generic
 * schema-walker.
 *
 * Mirror of the rdappgenerator pattern. See src/inference.ts for the
 * "inference:adjustments:<employeeId>" callers, src/soft-skills.ts for the
 * "soft-skills:adjustments:<employeeId>" callers, and src/feedback-loop.ts
 * for the "feedback-loop:patterns" caller.
 */

const fixtures: Record<string, unknown> = {
  // ---- E1 inference adjustments. Empty arrays are valid; deltas are small
  // refinements only. Keys present so dry-run is hermetic per employee.
  "inference:adjustments:emp-01": {
    adjustments: [
      { skillId: "skl-typescript", delta: 0.0, rationale: "Aggregate matches expected senior TS output." },
      { skillId: "skl-react", delta: 0.0, rationale: "Two-project React contributor." },
      { skillId: "skl-nextjs", delta: 0.05, rationale: "Tech-note authorship indicates above-baseline depth." },
      { skillId: "skl-supabase", delta: 0.0, rationale: "Doc + project signal aligned." },
      { skillId: "skl-postgres", delta: 0.0, rationale: "Reasonable mid-level postgres usage." },
      { skillId: "skl-architecture", delta: 0.0, rationale: "Influence not lead — keep as aggregated." },
      { skillId: "skl-css", delta: 0.0, rationale: "ok" },
      { skillId: "skl-vercel", delta: -0.05, rationale: "Touches Vercel via deploys but not the deploy lead." },
    ],
  },
  "inference:adjustments:emp-02": {
    adjustments: [
      { skillId: "skl-typescript", delta: 0.0, rationale: "Lead author, level matches." },
      { skillId: "skl-architecture", delta: 0.05, rationale: "Top RFC author across pod." },
      { skillId: "skl-leadership", delta: 0.05, rationale: "Pod lead — reviews + RFCs match." },
      { skillId: "skl-mentoring", delta: 0.05, rationale: "Reviews + retrospective mentions support a small lift." },
      { skillId: "skl-code-review", delta: 0.05, rationale: "Highest review count." },
      { skillId: "skl-incident", delta: 0.0, rationale: "Co-author of runbook only." },
    ],
  },
  "inference:adjustments:emp-03": {
    adjustments: [
      { skillId: "skl-react", delta: 0.0, rationale: "Frontend on two projects." },
      { skillId: "skl-css", delta: 0.0, rationale: "Daily Tailwind." },
      { skillId: "skl-figma", delta: 0.0, rationale: "Design-system contributor." },
      { skillId: "skl-typescript", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-04": {
    adjustments: [
      { skillId: "skl-python", delta: 0.0, rationale: "Owns python on warehouse + feature store." },
      { skillId: "skl-postgres", delta: 0.0, rationale: "Top DB author." },
      { skillId: "skl-data-analysis", delta: 0.05, rationale: "11 tech notes — small lift." },
      { skillId: "skl-aws", delta: 0.0, rationale: "Authored AWS RFC." },
      { skillId: "skl-ml", delta: 0.0, rationale: "Contributor not lead." },
      { skillId: "skl-cicd", delta: 0.0, rationale: "Indirect via warehouse pipeline." },
    ],
  },
  "inference:adjustments:emp-05": {
    adjustments: [
      { skillId: "skl-typescript", delta: 0.0, rationale: "Junior — declared + small contribution." },
      { skillId: "skl-rest", delta: 0.0, rationale: "ok" },
      { skillId: "skl-testing", delta: 0.0, rationale: "ok" },
      { skillId: "skl-postgres", delta: 0.0, rationale: "Reads via portal API." },
      { skillId: "skl-supabase", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-06": {
    adjustments: [
      { skillId: "skl-architecture", delta: 0.05, rationale: "Top-of-cohort RFC volume." },
      { skillId: "skl-llm", delta: 0.05, rationale: "Drove LLM adoption." },
      { skillId: "skl-ml", delta: 0.0, rationale: "Strong but not leading modelling." },
      { skillId: "skl-leadership", delta: 0.05, rationale: "Principal-level direction." },
      { skillId: "skl-mentoring", delta: 0.05, rationale: "Highest review count overall." },
      { skillId: "skl-code-review", delta: 0.05, rationale: "ok" },
      { skillId: "skl-stakeholder", delta: 0.05, rationale: "Exec-facing." },
      { skillId: "skl-typescript", delta: 0.0, rationale: "Reviews TS daily." },
      { skillId: "skl-python", delta: 0.0, rationale: "Comfortable, not author." },
      { skillId: "skl-incident", delta: 0.0, rationale: "Runbook contributor." },
    ],
  },
  "inference:adjustments:emp-07": {
    adjustments: [
      { skillId: "skl-typescript", delta: 0.0, rationale: "ok" },
      { skillId: "skl-postgres", delta: 0.0, rationale: "ok" },
      { skillId: "skl-supabase", delta: 0.0, rationale: "ok" },
      { skillId: "skl-rest", delta: 0.0, rationale: "ok" },
      { skillId: "skl-testing", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-08": {
    adjustments: [
      { skillId: "skl-aws", delta: 0.0, rationale: "Authored AWS RFC." },
      { skillId: "skl-cicd", delta: 0.0, rationale: "ok" },
      { skillId: "skl-vercel", delta: 0.0, rationale: "ok" },
      { skillId: "skl-incident", delta: 0.0, rationale: "ok" },
      { skillId: "skl-postgres", delta: 0.0, rationale: "Touches via warehouse migration." },
      { skillId: "skl-python", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-09": {
    adjustments: [
      { skillId: "skl-figma", delta: 0.05, rationale: "Owns design system v2." },
      { skillId: "skl-discovery", delta: 0.05, rationale: "Runs discovery on portal + onboarding." },
      { skillId: "skl-empathy", delta: 0.05, rationale: "Cited in user-research retros." },
      { skillId: "skl-presenting", delta: 0.0, rationale: "Weekly product presentations." },
      { skillId: "skl-css", delta: 0.0, rationale: "ok" },
      { skillId: "skl-react", delta: 0.0, rationale: "Prototype-only." },
    ],
  },
  "inference:adjustments:emp-10": {
    adjustments: [
      { skillId: "skl-typescript", delta: 0.0, rationale: "Junior." },
      { skillId: "skl-react", delta: 0.0, rationale: "Junior portal contributor." },
      { skillId: "skl-css", delta: 0.0, rationale: "ok" },
      { skillId: "skl-figma", delta: 0.0, rationale: "ok" },
      { skillId: "skl-nextjs", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-11": {
    adjustments: [
      { skillId: "skl-leadership", delta: 0.0, rationale: "ok" },
      { skillId: "skl-stakeholder", delta: 0.0, rationale: "ok" },
      { skillId: "skl-mentoring", delta: 0.0, rationale: "ok" },
      { skillId: "skl-agile", delta: 0.0, rationale: "ok" },
      { skillId: "skl-presenting", delta: 0.0, rationale: "ok" },
      { skillId: "skl-figma", delta: 0.0, rationale: "ok" },
      { skillId: "skl-discovery", delta: 0.0, rationale: "ok" },
      { skillId: "skl-empathy", delta: 0.0, rationale: "ok" },
      { skillId: "skl-react", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-12": {
    adjustments: [
      { skillId: "skl-typescript", delta: 0.0, rationale: "Daily TS author." },
      { skillId: "skl-react", delta: 0.0, rationale: "ok" },
      { skillId: "skl-nextjs", delta: 0.0, rationale: "ok" },
      { skillId: "skl-supabase", delta: 0.0, rationale: "ok" },
      { skillId: "skl-testing", delta: 0.0, rationale: "ok" },
      { skillId: "skl-postgres", delta: 0.0, rationale: "ok" },
      { skillId: "skl-architecture", delta: 0.0, rationale: "ok" },
      { skillId: "skl-llm", delta: 0.0, rationale: "ok" },
      { skillId: "skl-rest", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-13": {
    adjustments: [
      { skillId: "skl-python", delta: 0.0, rationale: "ok" },
      { skillId: "skl-ml", delta: 0.0, rationale: "ok" },
      { skillId: "skl-llm", delta: 0.0, rationale: "ok" },
      { skillId: "skl-data-analysis", delta: 0.0, rationale: "ok" },
      { skillId: "skl-architecture", delta: 0.0, rationale: "ok" },
      { skillId: "skl-aws", delta: 0.0, rationale: "ok" },
    ],
  },
  "inference:adjustments:emp-14": {
    adjustments: [
      { skillId: "skl-figma", delta: 0.0, rationale: "Junior designer." },
      { skillId: "skl-css", delta: 0.0, rationale: "ok" },
      { skillId: "skl-react", delta: 0.0, rationale: "ok" },
      { skillId: "skl-discovery", delta: 0.0, rationale: "ok" },
      { skillId: "skl-empathy", delta: 0.0, rationale: "ok" },
    ],
  },
};

// ---- E9 soft-skills adjustments. The merge step already produces the
// bulk of the lift; the LLM is asked only for tiny refinements here.
const e9Fixtures: Record<string, unknown> = {
  "soft-skills:adjustments:emp-01": {
    adjustments: [
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Steady chat helpfulness." },
    ],
  },
  "soft-skills:adjustments:emp-02": {
    adjustments: [
      { skillId: "skl-leadership", delta: 0.0, rationale: "Strong leadership-moment count + retro mentions align." },
      { skillId: "skl-mentoring", delta: 0.0, rationale: "Mentor descriptor in retros corroborates." },
      { skillId: "skl-communication", delta: 0.0, rationale: "Fast + helpful chat ratio." },
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Cross-pod liaison." },
    ],
  },
  "soft-skills:adjustments:emp-03": {
    adjustments: [
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Frontend pairing with design." },
    ],
  },
  "soft-skills:adjustments:emp-04": {
    adjustments: [
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Quiet but reliable." },
    ],
  },
  "soft-skills:adjustments:emp-05": {
    adjustments: [],
  },
  "soft-skills:adjustments:emp-06": {
    adjustments: [
      { skillId: "skl-leadership", delta: 0.0, rationale: "Top leadership-moment count overall." },
      { skillId: "skl-mentoring", delta: 0.0, rationale: "Highest review + mentor descriptor." },
      { skillId: "skl-communication", delta: 0.0, rationale: "Fast helpful chat." },
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Cross-pod liaison." },
      { skillId: "skl-stakeholder", delta: 0.0, rationale: "Stakeholder descriptor in retros." },
    ],
  },
  "soft-skills:adjustments:emp-07": {
    adjustments: [],
  },
  "soft-skills:adjustments:emp-08": {
    adjustments: [
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Strong helpfulness." },
      { skillId: "skl-leadership", delta: 0.0, rationale: "Some leadership-moments." },
    ],
  },
  "soft-skills:adjustments:emp-09": {
    adjustments: [
      { skillId: "skl-empathy", delta: 0.0, rationale: "Repeated empathy descriptor." },
      { skillId: "skl-presenting", delta: 0.0, rationale: "Weekly product showcases." },
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Cross-functional bridge." },
      { skillId: "skl-mentoring", delta: 0.0, rationale: "Pairs with junior designer." },
      { skillId: "skl-communication", delta: 0.0, rationale: "" },
    ].map((a) => (a.rationale ? a : { ...a, rationale: "ok" })),
  },
  "soft-skills:adjustments:emp-10": {
    adjustments: [],
  },
  "soft-skills:adjustments:emp-11": {
    adjustments: [
      { skillId: "skl-leadership", delta: 0.0, rationale: "EM-led alignment." },
      { skillId: "skl-stakeholder", delta: 0.0, rationale: "Stakeholder descriptor." },
      { skillId: "skl-communication", delta: 0.0, rationale: "Communicator in retro." },
    ],
  },
  "soft-skills:adjustments:emp-12": {
    adjustments: [
      { skillId: "skl-collaboration", delta: 0.0, rationale: "Cross-project contributor." },
    ],
  },
  "soft-skills:adjustments:emp-13": {
    adjustments: [],
  },
  "soft-skills:adjustments:emp-14": {
    adjustments: [],
  },
};
for (const [k, v] of Object.entries(e9Fixtures)) {
  fixtures[k] = v;
}

// ---- E11 distilled patterns from the override corpus.
const e11Fixtures: Record<string, unknown> = {
  "feedback-loop:patterns": {
    patterns: [
      {
        pattern: "junior self-report inflation on technical skills",
        appliesWhen: { seniority: ["junior"], skillCategory: ["technical"] },
        delta: -0.12,
        rationale:
          "Juniors over-rate technical depth on declared skills; calibrate down.",
      },
      {
        pattern: "principal leadership signal under-rated by inference",
        appliesWhen: {
          seniority: ["principal"],
          skillIds: ["skl-leadership", "skl-mentoring", "skl-stakeholder"],
        },
        delta: 0.10,
        rationale:
          "Principals lead by review/mentor signal that contribution graph under-counts.",
      },
      {
        pattern: "code-review craft consistently under-rated",
        appliesWhen: { skillIds: ["skl-code-review"] },
        delta: 0.25,
        rationale:
          "Quality of reviews scales above raw count; inference under-weights.",
      },
      {
        pattern: "senior+ reviewer TypeScript fluency under-rated",
        appliesWhen: {
          seniority: ["senior", "lead", "principal"],
          skillIds: ["skl-typescript"],
        },
        delta: 0.10,
        rationale:
          "Senior reviewers read TS daily even when not authoring; inference under-counts.",
      },
      {
        pattern: "designer engineering-skill exposure over-rated",
        appliesWhen: {
          role: ["Senior product designer", "Junior designer"],
          skillIds: [
            "skl-typescript",
            "skl-react",
            "skl-nextjs",
            "skl-postgres",
            "skl-supabase",
          ],
        },
        delta: -0.30,
        rationale:
          "Designers' engineering exposure is incidental; their TS/React rows over-weight prototyping. Design skills (figma, css, design-system) excluded.",
      },
      {
        pattern: "incident response under-rated when on-call lead",
        appliesWhen: {
          role: ["Senior platform engineer"],
          skillIds: ["skl-incident"],
        },
        delta: 0.15,
        rationale:
          "Platform engineers carry on-call burden that the runbook authorship signal misses.",
      },
      {
        pattern: "lead/EM stakeholder + leadership under-rated",
        appliesWhen: {
          seniority: ["lead"],
          skillIds: ["skl-leadership", "skl-stakeholder"],
        },
        delta: 0.08,
        rationale:
          "Engineering managers lead via 1:1s and exec liaison that no signal captures directly.",
      },
    ],
  },
};
for (const [k, v] of Object.entries(e11Fixtures)) {
  fixtures[k] = v;
}

export function lookupFixture(key: string): unknown {
  return Object.prototype.hasOwnProperty.call(fixtures, key)
    ? fixtures[key]
    : undefined;
}

export function listFixtureKeys(): string[] {
  return Object.keys(fixtures);
}

/**
 * Programmatically register additional fixtures (used by tests / E9 / E11
 * fixtures registered next to their callers).
 */
export function registerFixture(key: string, value: unknown): void {
  fixtures[key] = value;
}
