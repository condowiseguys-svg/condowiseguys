import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { recordClaudeUsage } from "@/lib/ops/costs";

/**
 * Model used for every step of the report. Set ANALYSIS_MODEL in the environment to change it
 * (for example claude-sonnet-5-5 to lower the cost per report).
 */
export function analysisModel() {
  return process.env.ANALYSIS_MODEL || "claude-opus-5-5";
}

/** Model for reading scanned pages. Defaults to the main model. */
export function ocrModel() {
  return process.env.OCR_MODEL || analysisModel();
}

/**
 * Where Claude may process the documents. Set CLAUDE_INFERENCE_GEO=us in Trigger.dev to keep
 * processing on US servers only (costs about 10% more). Unset uses Anthropic's default
 * ("global"), which may route a request to servers outside the US.
 */
export function inferenceGeo(): "us" | undefined {
  return process.env.CLAUDE_INFERENCE_GEO?.trim().toLowerCase() === "us" ? "us" : undefined;
}

let client: Anthropic | null = null;
export function claude() {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("Claude is not configured (ANTHROPIC_API_KEY).");
  }
  client = new Anthropic({ maxRetries: 4 });
  return client;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * One Claude request that must come back as JSON matching `schema`. Streams (pages can
 * be long), records its cost against the order once per `costKey`, and throws on a
 * refusal, a cut-off answer or JSON that doesn't match.
 */
export async function askForJson<S extends z.ZodType>(opts: {
  orderId: string;
  step: string;
  costKey: string;
  schema: S;
  system: string;
  content: Anthropic.ContentBlockParam[];
  effort?: Effort;
  model?: string;
  maxTokens?: number;
}): Promise<z.infer<S>> {
  const model = opts.model ?? analysisModel();
  const format = zodOutputFormat(opts.schema);
  const request = (constrained: boolean) =>
    claude().messages.stream({
      model,
      max_tokens: opts.maxTokens ?? 64000,
      system: constrained
        ? opts.system
        : `${opts.system}\n\nReply with a single JSON object, and nothing else, that matches this JSON Schema:\n${JSON.stringify(format.schema)}`,
      output_config: { effort: opts.effort ?? "high", ...(constrained ? { format } : {}) },
      ...(inferenceGeo() ? { inference_geo: inferenceGeo() } : {}),
      messages: [{ role: "user", content: opts.content }],
    });

  // Structured outputs compile the schema into a grammar, and the API refuses a schema whose
  // grammar is too large. The report steps are split to stay well under that limit; if one is
  // still refused, the step asks for plain JSON and checks it against the same schema instead.
  let constrained = true;
  let message: Anthropic.Message;
  try {
    message = await request(true).finalMessage();
  } catch (err) {
    if (!(err instanceof Anthropic.BadRequestError && /grammar is too large|too many strict/i.test(err.message))) throw err;
    console.warn(`${opts.step}: schema too large for structured output; asking for plain JSON instead`);
    constrained = false;
    message = await request(false).finalMessage();
  }
  await recordClaudeUsage(opts.orderId, opts.step, model, message.usage, opts.costKey);

  if (message.stop_reason === "refusal") {
    throw new Error(`Claude declined the ${opts.step} step (${message.stop_details?.category ?? "no category"}).`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error(`The ${opts.step} answer was cut off (max_tokens).`);
  }
  if (constrained) {
    const parsed = (message as Anthropic.Message & { parsed_output?: unknown }).parsed_output;
    if (parsed == null) throw new Error(`The ${opts.step} answer was not valid JSON for its schema.`);
    return parsed as z.infer<S>;
  }
  const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    return format.parse(json) as z.infer<S>;
  } catch (err) {
    throw new Error(`The ${opts.step} answer was not valid JSON for its schema: ${err instanceof Error ? err.message : String(err)}`);
  }
}
