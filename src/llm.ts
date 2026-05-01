/**
 * LLM abstraction.
 *
 * Three modes, picked at runtime:
 *  1. Dry-run     -> returns canned fixtures or schema-walked stubs.
 *  2. AI Gateway  -> Vercel AI Gateway via AI_GATEWAY_API_KEY.
 *  3. Anthropic   -> direct provider via ANTHROPIC_API_KEY.
 *
 * All modes return values that match the supplied zod schema.
 *
 * Ported verbatim from sibling repo rdappgenerator (CA2-E1) so the cross-repo
 * bones stay identical.
 */

import { generateObject } from "ai";
import { createGateway } from "@ai-sdk/gateway";
import { createAnthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { lookupFixture } from "./dry-run-fixtures.js";

export type LlmMode = "dry-run" | "gateway" | "anthropic";

export interface LlmConfig {
  mode: LlmMode;
  modelId: string;
}

export interface GenerateOpts {
  /** Stable identifier used to look up dry-run fixtures. */
  fixtureKey?: string;
  /** System prompt prepended to the user prompt. */
  system?: string;
  /** Temperature override. Defaults to 0 for deterministic structured output. */
  temperature?: number;
  /** Hard cap on retries for transient failures. */
  maxRetries?: number;
}

const DEFAULT_GATEWAY_MODEL = "anthropic/claude-sonnet-4-7";
const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-7";

export function detectConfig(forceDryRun: boolean): LlmConfig {
  if (forceDryRun) {
    return { mode: "dry-run", modelId: "stub" };
  }
  if (process.env["AI_GATEWAY_API_KEY"]) {
    return {
      mode: "gateway",
      modelId: process.env["RDSKILLS_MODEL"] ?? DEFAULT_GATEWAY_MODEL,
    };
  }
  if (process.env["ANTHROPIC_API_KEY"]) {
    return {
      mode: "anthropic",
      modelId: process.env["RDSKILLS_MODEL"] ?? DEFAULT_ANTHROPIC_MODEL,
    };
  }
  return { mode: "dry-run", modelId: "stub" };
}

export class LlmError extends Error {
  public override readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "LlmError";
    this.cause = cause;
  }
}

/**
 * Generate a value that conforms to the supplied zod schema. Throws LlmError
 * on any model or transport failure (callers decide whether to fall back).
 */
export async function generateStructured<T>(
  schema: z.ZodType<T>,
  prompt: string,
  config: LlmConfig,
  opts: GenerateOpts = {},
): Promise<T> {
  if (config.mode === "dry-run") {
    return resolveDryRun(schema, prompt, opts);
  }

  const model = buildModel(config);
  const maxRetries = opts.maxRetries ?? 2;

  try {
    const result = await generateObject({
      model,
      schema,
      prompt,
      ...(opts.system !== undefined ? { system: opts.system } : {}),
      temperature: opts.temperature ?? 0,
      maxRetries,
    });
    return result.object;
  } catch (err) {
    throw new LlmError(
      `LLM call failed (mode=${config.mode}, model=${config.modelId})`,
      err,
    );
  }
}

function buildModel(config: LlmConfig) {
  if (config.mode === "gateway") {
    const provider = createGateway({
      apiKey: process.env["AI_GATEWAY_API_KEY"],
    });
    return provider.languageModel(config.modelId);
  }
  if (config.mode === "anthropic") {
    const provider = createAnthropic({
      apiKey: process.env["ANTHROPIC_API_KEY"],
    });
    return provider.languageModel(config.modelId);
  }
  throw new LlmError(`unsupported mode: ${config.mode}`);
}

function resolveDryRun<T>(
  schema: z.ZodType<T>,
  prompt: string,
  opts: GenerateOpts,
): T {
  const fixtureKey = opts.fixtureKey ?? hashPrompt(prompt);
  const canned = lookupFixture(fixtureKey);
  if (canned !== undefined) {
    const parsed = schema.safeParse(canned);
    if (parsed.success) {
      return parsed.data;
    }
    throw new LlmError(
      `dry-run fixture "${fixtureKey}" did not match schema: ${parsed.error.message}`,
    );
  }
  const stub = walkSchema(schema);
  const parsed = schema.safeParse(stub);
  if (!parsed.success) {
    throw new LlmError(
      `dry-run schema-walker produced invalid object for fixture "${fixtureKey}": ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/**
 * Deterministic 32-bit hash of a prompt string. Used as the default fixture
 * lookup key when callers do not supply one.
 */
export function hashPrompt(prompt: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < prompt.length; i += 1) {
    h ^= prompt.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `h_${h.toString(16).padStart(8, "0")}`;
}

/**
 * Generic schema-walker that produces a deterministic minimal valid object
 * for any zod schema. Used when no fixture is registered for a prompt.
 */
export function walkSchema(schema: z.ZodType<unknown>): unknown {
  const def = (schema as { _def?: { type?: string } })._def;
  const tag = def?.type;
  switch (tag) {
    case "string":
      return "stub";
    case "number":
      return 0;
    case "boolean":
      return false;
    case "literal":
      return (def as { values?: unknown[] }).values?.[0];
    case "enum": {
      const entries = (def as { entries?: Record<string, string> }).entries;
      if (entries) {
        const first = Object.values(entries)[0];
        return first ?? "stub";
      }
      return "stub";
    }
    case "array": {
      const element = (def as { element?: z.ZodType<unknown> }).element;
      return element ? [walkSchema(element)] : [];
    }
    case "object": {
      const shape = (
        def as { shape?: Record<string, z.ZodType<unknown>> }
      ).shape;
      const out: Record<string, unknown> = {};
      if (shape) {
        for (const [k, v] of Object.entries(shape)) {
          const value = walkSchema(v);
          if (value !== undefined) {
            out[k] = value;
          }
        }
      }
      return out;
    }
    case "optional":
    case "nullable": {
      const inner = (def as { innerType?: z.ZodType<unknown> }).innerType;
      return inner ? walkSchema(inner) : undefined;
    }
    case "union": {
      const options = (def as { options?: z.ZodType<unknown>[] }).options;
      return options && options[0] ? walkSchema(options[0]) : undefined;
    }
    case "default": {
      const inner = (def as { innerType?: z.ZodType<unknown> }).innerType;
      return inner ? walkSchema(inner) : undefined;
    }
    default:
      return undefined;
  }
}
