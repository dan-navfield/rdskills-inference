/**
 * Corpus loader. Reads the synthetic JSON corpus from /corpus and the skills
 * taxonomy from /taxonomy. All loaders are async + deterministic (the corpus
 * is shipped in source).
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

export interface Employee {
  id: string;
  name: string;
  role: string;
  seniority: "junior" | "mid" | "senior" | "lead" | "principal";
  declaredSkills: string[];
}

export interface Project {
  id: string;
  name: string;
  type: string;
  technologies: string[];
  contributors: string[];
}

export interface Contribution {
  employeeId: string;
  projectId: string;
  commits: number;
  prs: number;
  reviewedPrs: number;
}

export interface DocumentSignal {
  employeeId: string;
  docType: string;
  topic: string;
  count: number;
}

export interface ChatSignal {
  employeeId: string;
  threadCount: number;
  helpfulnessRating: number;
  responseTimeMedian: number;
  leadershipMoments: number;
}

export interface ProjectNarrative {
  projectId: string;
  retrospective: string;
  mentions: { employeeId: string; descriptors: string[] }[];
}

export interface Override {
  employeeId: string;
  skillId: string;
  originalLevel: number;
  overrideLevel: number;
  reason: string;
}

export interface ReferenceRating {
  employeeId: string;
  skill: string;
  level: number;
  reasoning: string;
}

export type SkillCategory = "technical" | "soft" | "process";

export interface Skill {
  id: string;
  name: string;
  category: SkillCategory;
  escoCode: string;
  onetCode: string;
}

export interface Corpus {
  employees: Employee[];
  projects: Project[];
  contributions: Contribution[];
  documents: DocumentSignal[];
  skills: Skill[];
  reference: ReferenceRating[];
}

export interface ExpandedCorpus extends Corpus {
  chat: ChatSignal[];
  narratives: ProjectNarrative[];
}

async function readJson<T>(relPath: string): Promise<T> {
  const raw = await readFile(resolve(REPO_ROOT, relPath), "utf8");
  return JSON.parse(raw) as T;
}

export async function loadCorpus(): Promise<Corpus> {
  const [employees, projects, contributions, documents, skills, reference] =
    await Promise.all([
      readJson<{ employees: Employee[] }>("corpus/employees.json"),
      readJson<{ projects: Project[] }>("corpus/projects.json"),
      readJson<{ contributions: Contribution[] }>("corpus/contributions.json"),
      readJson<{ documents: DocumentSignal[] }>("corpus/documents.json"),
      readJson<{ skills: Skill[] }>("taxonomy/skills.json"),
      readJson<{ ratings: ReferenceRating[] }>("corpus/reference-set.json"),
    ]);
  return {
    employees: employees.employees,
    projects: projects.projects,
    contributions: contributions.contributions,
    documents: documents.documents,
    skills: skills.skills,
    reference: reference.ratings,
  };
}

export async function loadExpandedCorpus(): Promise<ExpandedCorpus> {
  const base = await loadCorpus();
  const [chat, narratives] = await Promise.all([
    readJson<{ chat: ChatSignal[] }>("corpus/chat-signals.json").catch(
      () => ({ chat: [] }),
    ),
    readJson<{ narratives: ProjectNarrative[] }>(
      "corpus/project-narratives.json",
    ).catch(() => ({ narratives: [] })),
  ]);
  return {
    ...base,
    chat: chat.chat,
    narratives: narratives.narratives,
  };
}

export async function loadOverrides(): Promise<Override[]> {
  try {
    const data = await readJson<{ overrides: Override[] }>(
      "corpus/overrides.json",
    );
    return data.overrides;
  } catch {
    return [];
  }
}

export function findEmployee(
  corpus: Pick<Corpus, "employees">,
  id: string,
): Employee {
  const e = corpus.employees.find((x) => x.id === id);
  if (!e) {
    throw new Error(`unknown employee: ${id}`);
  }
  return e;
}

export function skillById(
  corpus: Pick<Corpus, "skills">,
  id: string,
): Skill | undefined {
  return corpus.skills.find((s) => s.id === id);
}
