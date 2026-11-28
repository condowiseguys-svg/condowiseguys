import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod/v4";
import { recordClaudeUsage } from "@/lib/ops/costs";
import { analysisModel, claude, inferenceGeo } from "./claude";

/**
 * Public research on the property's location, done with Claude's web search before the
 * report is written. It enriches the Property Description (section 1) and the provincial and
 * municipal rules in section 6. Research never decides a rating on its own, and a failure
 * here never stops a report: the report is then written from the documents alone.
 *
 * Brian's rules apply here too: no reference to value, price, assessments or the market.
 */
export const LocationResearchSchema = z.object({
  location: z
    .array(z.object({ fact: z.string().describe("One factual sentence about the location"), url: z.string() }))
    .describe("Neighbourhood and setting: where the property is, what is nearby (transit, shopping, parks, schools, the lake or waterfront), year built and building facts from public sources"),
  rules: z
    .array(
      z.object({
        rule: z.string().describe("The rule in one sentence, e.g. 'Short-term rentals are limited to the host's principal residence'"),
        jurisdiction: z.enum(["provincial", "municipal"]),
        effect: z.string().describe("What it means for an owner of this unit, in one sentence"),
        url: z.string(),
      }),
    )
    .describe("Provincial and municipal rules that affect how a unit at this address can be used: short-term rental rules and licences, rental and tenancy rules, zoning and permitted use, speculation and vacancy tax"),
});
export type LocationResearch = z.infer<typeof LocationResearchSchema>;

const SYSTEM = `You research public information about the location of a British Columbia strata property for Condo Wise Guys, which reviews strata documents for home buyers. Your notes are used in the report's Property Description and in its section on bylaws, rules and laws that affect the unit.

Use web search (and web fetch for a listing link you are given) to find:
1. The location: the neighbourhood and municipality, what is nearby (transit, shopping, parks, schools, waterfront), and public facts about the building or complex (name, year built, number of storeys or units, developer, amenities).
2. Provincial and municipal rules that affect how a unit at this address can be used, current as of today: short-term rental rules (including BC's principal residence requirement and whether this municipality or area is exempt), business licences, rental and tenancy rules, zoning or permitted use, and the speculation and vacancy tax where it applies.

Rules:
- Facts only, each with the URL you took it from. Prefer official sources (municipal and provincial government sites) for rules. Never guess; leave a fact out if you can't confirm it.
- Make no reference to value: never record prices, list or sale prices, assessed values, sales history, market conditions or trends, or anything about the investment merit of the property. Ignore that content on listing pages.
- Do not record anything about the seller, the listing agent, occupants or neighbours, or the race, religion, ethnicity, age or family status of people in the area.
- Building facts from a listing are the seller's marketing: record them only if they are plain facts (year built, storeys, amenities), and say "per the listing".
- At most 8 location facts and 6 rules.

Reply with a single JSON object, and nothing else, that matches this JSON Schema:
${JSON.stringify(z.toJSONSchema(LocationResearchSchema))}`;

export async function researchLocation(opts: {
  orderId: string;
  costKey: string;
  address: string;
  unit: string | null;
  listing: string | null;
  today: string;
}): Promise<LocationResearch | null> {
  const model = analysisModel();
  const isUrl = !!opts.listing && /^https?:\/\//i.test(opts.listing.trim());
  const request = [
    `Property: ${opts.address}${opts.unit ? `, unit ${opts.unit}` : ""}`,
    opts.listing ? (isUrl ? `Listing link: ${opts.listing.trim()}` : `MLS or listing number: ${opts.listing.trim()}`) : "No listing was given.",
    `Today: ${opts.today}`,
    "Research the location and the rules, then reply with the JSON object.",
  ].join("\n");
  const tools: Anthropic.ToolUnion[] = [
    { type: "web_search_20260209", name: "web_search", max_uses: 8, user_location: { type: "approximate", country: "CA", region: "British Columbia" } },
    ...(isUrl ? [{ type: "web_fetch_20260209", name: "web_fetch", max_uses: 2 } as Anthropic.ToolUnion] : []),
  ];

  try {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: request }];
    let message: Anthropic.Message | null = null;
    // A long search can pause the turn; send it back to let the model continue.
    for (let turn = 0; turn < 4; turn++) {
      message = await claude()
        .messages.stream({
          model,
          max_tokens: 32000,
          system: SYSTEM,
          output_config: { effort: "medium" },
          tools,
          ...(inferenceGeo() ? { inference_geo: inferenceGeo() } : {}),
          messages,
        })
        .finalMessage();
      await recordClaudeUsage(opts.orderId, "Research the location", model, message.usage, `${opts.costKey}:t${turn}`);
      if (message.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: message.content });
    }
    if (!message || message.stop_reason !== "end_turn") {
      console.warn(`location research ended with ${message?.stop_reason}; continuing without it`);
      return null;
    }
    const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const parsed = LocationResearchSchema.safeParse(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)));
    if (!parsed.success) {
      console.warn("location research did not match its schema; continuing without it", parsed.error.message);
      return null;
    }
    const ok = (u: string) => /^https?:\/\//i.test(u);
    return { location: parsed.data.location.filter((f) => ok(f.url)).slice(0, 8), rules: parsed.data.rules.filter((r) => ok(r.url)).slice(0, 6) };
  } catch (err) {
    console.warn("location research failed; continuing without it", err);
    return null;
  }
}

/** The research as notes for the report writer. */
export function describeResearch(r: LocationResearch | null) {
  if (!r || (!r.location.length && !r.rules.length)) return "No public location research is available. Describe the property from the documents only.";
  return [
    "Public sources, not the strata documents. Cite them as public sources, not with package pages.",
    ...r.location.map((f) => `- Location: ${f.fact} (${f.url})`),
    ...r.rules.map((x) => `- ${x.jurisdiction === "provincial" ? "Provincial" : "Municipal"} rule: ${x.rule} Effect: ${x.effect} (${x.url})`),
  ].join("\n");
}

/** Unique source addresses, for the list in section 19. */
export function researchSources(r: LocationResearch | null) {
  return r ? [...new Set([...r.location.map((f) => f.url), ...r.rules.map((x) => x.url)])] : [];
}
