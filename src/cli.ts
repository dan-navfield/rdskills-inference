#!/usr/bin/env tsx
/**
 * rdskills-inference CLI entry point — stub.
 *
 * Stage scaffold (commit 1). The LLM abstraction, inference pipeline,
 * scoring, soft-skills probe, feedback-loop, and combined evaluation are
 * wired in subsequent commits.
 */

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
    "  npm run experiment -- --employee <id>         # E1 — single employee inference",
    "  npm run experiment -- --all                   # E1 — score across reference set",
    "  npm run experiment -- --soft-skills --all     # E9 — soft-skills probe",
    "  npm run experiment -- --feedback-loop         # E11 — override-pattern loop",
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

  log("init", "scaffold ready - inference pipeline wiring lands in commit 2");

  // Touch every arg so noUnusedLocals / strict mode is happy in the stub.
  void args.employee;
  void args.all;
  void args.softSkills;
  void args.feedbackLoop;
  void args.out;
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`rdskills-inference: fatal: ${message}\n`);
  process.exit(1);
});
