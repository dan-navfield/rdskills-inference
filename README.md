# rdskills-inference

Evidence-based skills inference for workforce talent management. This repository
is the working software artefact for **R&D experiments CA3-E1, CA3-E9, and
CA3-E11** of Hide and Seek Group's FY2024-25 R&D Tax Incentive program.

- RandDbot core activity id: `ca250001-0000-0000-0000-000000000003`
  ("Skills profiling and talent management agility")
- Experiment CA3-E1 `ee250001-0000-0000-0000-000000000005` — Evidence-based
  skills inference (status: completed)
- Experiment CA3-E9 `ee250001-0000-0000-0000-000000000012` — Soft-skills
  inference signal study (status: in_progress)
- Experiment CA3-E11 `ee250001-0000-0000-0000-000000000014` — Override-pattern
  feedback loop (status: completed)

## Hypothesis

> AI-driven inference combining heterogeneous evidence (project history,
> document signal, contribution graphs, self-report) produces skills profiles
> with higher accuracy and acceptable fairness compared to self-report alone,
> when measured against an expert-rated reference set.

Three sub-hypotheses are tested across the three experiments:

- **CA3-E1**: combining four evidence types beats self-report alone on
  precision/recall against an expert-rated reference set.
- **CA3-E9**: adding chat-collaboration and project-narrative evidence to the
  CA3-E1 pipeline materially lifts soft-skills accuracy without harming
  technical-skills accuracy.
- **CA3-E11**: distilling decision-maker overrides into systematic patterns and
  feeding them back as inference context produces a measurable F1 lift on the
  reference set.

## Pipeline

```mermaid
flowchart LR
    C1[corpus/employees.json] --> P[inference]
    C2[corpus/projects.json] --> P
    C3[corpus/contributions.json] --> P
    C4[corpus/documents.json] --> P
    P --> S[score vs reference]
    R[corpus/reference-set.json] --> S
    T[taxonomy/skills.json] --> P
    C5[corpus/chat-signals.json] --> P9[soft-skills inference E9]
    C6[corpus/project-narratives.json] --> P9
    P --> P9
    O[corpus/overrides.json] --> P11[feedback-loop E11]
    P --> P11
    S --> EV[combined-evaluation report]
    P9 --> EV
    P11 --> EV
    EV --> SQL[emit-evidence-sql -> RandDbot]
```

## Method

A small synthetic corpus of 12-15 fake employees, 8-10 fake projects, and four
evidence types (contributions, documents, chat signals, project narratives) is
shipped in `corpus/`. Inference produces a per-employee skills profile keyed
against a flat ESCO/O*NET-style taxonomy of ~30 skills in `taxonomy/skills.json`.
The expert-rated `corpus/reference-set.json` is the ground-truth held-out test
set for ~5 employees and is the single source of truth for precision/recall.

## Running

```sh
npm install

# E1 — base inference for one employee
npm run experiment -- --employee emp-01

# E1 — score across the full reference set
npm run experiment -- --all

# E9 — soft-skills probe with expanded evidence types
npm run experiment -- --soft-skills --all

# E11 — override-pattern feedback loop
npm run experiment -- --feedback-loop

# Combined harness (E1 + E9 + E11) — default with no flags
npm run experiment

# Tests
npm test
npm run typecheck
```

### Dry-run mode

The pipeline runs end-to-end without any API keys when no provider key is set
in the environment. In dry-run mode the LLM abstraction returns deterministic
canned responses loaded from `src/dry-run-fixtures.ts`; if a fixture is missing
for a prompt, a generic schema-walker produces a deterministic minimal valid
object. Both modes return identical schemas; only the values differ. This means
tests and CI can exercise the full pipeline without external dependencies.

### Real-LLM mode

When `ANTHROPIC_API_KEY` or `AI_GATEWAY_API_KEY` is present in the environment,
the abstraction routes calls to the live model. The AI Gateway is preferred
when both are available; provider strings like `anthropic/claude-sonnet-4-7` are
resolved through the gateway.

## Design

- **Strict TypeScript**, ESM modules, Node 22+.
- Plain ASCII source files.
- Each inference stage has its own zod schema that defines the contract with
  the LLM, identical pattern to the sibling `rdappgenerator` repo.
- A small synthetic corpus keeps the experiment hermetic and re-runnable.

## Repository layout

```
src/
  cli.ts              entry point — flags pick which experiment(s) to run
  llm.ts              LLM abstraction (gateway / direct / dry-run)
  dry-run-fixtures.ts canned responses keyed by stage
  inference.ts        E1 — evidence-based skills inference
  soft-skills.ts      E9 — soft-skills probe with expanded evidence
  feedback-loop.ts    E11 — override-pattern feedback loop
  scoring.ts          precision/recall/F1 against the reference set
  evaluate.ts         combined harness producing one CombinedReport
corpus/               synthetic test data (employees, projects, signals, ...)
taxonomy/             flat ESCO/O*NET-style skills taxonomy (~30 skills)
reports/              committed reports for the three experiments
tests/                node:test suites
tools/                evidence-emit utilities -> RandDbot SQL
```

## Wiring evidence back

After a successful evaluation pass, the combined report plus the git history
of this repo are turned into SQL evidence rows for the three linked experiments
in the RandDbot R&D Tax Incentive tracker.

```sh
# emit to stdout
npm run emit-evidence -- --report reports/combined-evaluation.json

# emit to a file
npm run emit-evidence -- --report reports/combined-evaluation.json --out evidence/insert-<runId>.sql
```

The script:

1. Reads the combined report at `--report`.
2. Walks the local `git log --reverse` to enumerate commits in chronological
   order.
3. Emits one `INSERT INTO evidence_artefacts` per commit, with `source_url`
   pointing at the GitHub commit URL.
4. Emits further evidence rows for each of the four committed reports.
5. Emits `INSERT INTO experiment_evidence` rows linking each evidence row to
   all three CA3 experiment ids.
6. Emits three `UPDATE experiments` statements populating
   `observations_quantitative` (jsonb of summary numbers) and `evaluation`
   (a paragraph composed from the report's headline numbers) on each of the
   three experiment rows.

Sample output is committed at `evidence/insert-example.sql`.

The whole script is wrapped in `BEGIN;` / `COMMIT;` so partial application is
not possible. Re-running for the same run produces stable evidence URLs (so
linkage by `source_url` stays stable), though `evidence_artefacts.id` is freshly
generated each time.

See `tools/emit-evidence-sql.ts` for the full implementation.
