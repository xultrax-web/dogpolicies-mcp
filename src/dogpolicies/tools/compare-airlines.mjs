import * as z from "zod/v4";
import { READ_ONLY } from "../../core/server.mjs";
import { Envelope, OutcomeFields, pageSchema, result } from "./common.mjs";
import { resolveAirline } from "./get-airline-policy.mjs";

const AirlineRow = z.looseObject({
  id: z.string(),
  name: z.string(),
  iata: z.string(),
  verification_status: z.string(),
  cabin_fee_usd: z.number().nullable(),
  carrier_soft_in: z.string().nullable(),
  carrier_hard_in: z.string().nullable(),
  cabin_weight_limit_lb: z.number().nullable(),
  cargo_available: z.string().nullable(),
  large_dog_cabin: z.boolean(),
  verified_at: z.string(),
  url: z.string(),
  source_urls: z.array(z.string()),
});

const CompareOut = z.looseObject({
  ...Envelope,
  ...OutcomeFields,
  count: z.number(),
  airlines: z.array(AirlineRow),
});

export const compareAirlines = (ctx) => ({
  name: "dogpolicies_compare_airlines",
  title: "Compare U.S. airline pet policies",
  since: "0.7.0",
  cache: true,
  description: `Compare U.S. airline pet policies side by side: one-way in-cabin fee, carrier dimensions, weight limit, cargo availability and large-dog cabin options.
Answers comparison questions such as "Which airlines charge under $100 for a dog?", "Which U.S. airlines allow pets in cargo?" or "Compare Delta, Alaska and Southwest pet policies"; it does not check ticket prices, flight schedules or availability.
All filters are optional; calling with no filters returns all covered U.S. airlines sorted by lowest in-cabin fee. Each row carries its official source URLs and verified date.`,
  inputSchema: z.strictObject({
    airlines: z
      .array(z.string().min(2).max(60))
      .max(15)
      .optional()
      .describe(
        'Specific airlines to compare by id, name or IATA code, e.g. ["Delta", "Alaska", "Southwest"]',
      ),
    max_fee_usd: z.coerce
      .number()
      .min(0)
      .max(500)
      .optional()
      .describe("Maximum one-way in-cabin pet fee in US dollars"),
    cargo_only: z
      .boolean()
      .optional()
      .describe(
        "Only airlines that accept general public pets in checked baggage or cargo",
      ),
    large_dog_cabin: z
      .boolean()
      .optional()
      .describe(
        "Only airlines with a stated in-cabin option for large dogs without an under-seat carrier",
      ),
    dog_weight_lb: z.coerce
      .number()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Filter out airlines whose stated in-cabin weight cap is below this dog weight in pounds",
      ),
    response_format: pageSchema.response_format,
  }),
  outputSchema: CompareOut,
  annotations: READ_ONLY,
  handler: async ({
    airlines: askedList,
    max_fee_usd,
    cargo_only,
    large_dog_cabin,
    dog_weight_lb,
    response_format,
  }) => {
    let list = [...(ctx.graph.airlines ?? [])];
    const unresolved = [];
    if (askedList?.length) {
      const matched = [];
      const seen = new Set();
      for (const q of askedList) {
        const { airline } = resolveAirline(ctx.graph, q);
        if (airline && !seen.has(airline.id)) {
          seen.add(airline.id);
          matched.push(airline);
        } else if (!airline) {
          unresolved.push(q);
        }
      }
      list = matched;
    }
    if (max_fee_usd != null) {
      list = list.filter(
        (a) => a.cabin_fee_usd != null && a.cabin_fee_usd <= max_fee_usd,
      );
    }
    if (cargo_only) {
      list = list.filter((a) => a.cargo_available === "yes");
    }
    if (large_dog_cabin) {
      list = list.filter((a) => Boolean(a.large_dog_cabin));
    }
    if (dog_weight_lb != null) {
      list = list.filter((a) => {
        if (a.verification_status === "blocked") return false;
        if (a.cabin_weight_limit_lb == null) return true;
        return a.cabin_weight_limit_lb >= dog_weight_lb;
      });
    }

    list.sort(
      (a, b) =>
        (a.cabin_fee_usd ?? 9999) - (b.cabin_fee_usd ?? 9999) ||
        a.name.localeCompare(b.name),
    );

    const rows = list.map((a) => ({
      id: a.id,
      name: a.name,
      iata: a.iata,
      verification_status: a.verification_status,
      cabin_fee_usd: a.cabin_fee_usd ?? null,
      carrier_soft_in: a.carrier_soft_in ?? null,
      carrier_hard_in: a.carrier_hard_in ?? null,
      cabin_weight_limit_lb: a.cabin_weight_limit_lb ?? null,
      cargo_available: a.cargo_available ?? null,
      large_dog_cabin: Boolean(a.large_dog_cabin),
      verified_at: a.verified_at,
      url: a.url,
      source_urls: a.source_urls ?? [],
    }));

    const data = {
      ...ctx.citations.envelope(ctx.graph.as_of),
      outcome: rows.length ? "ok" : "no_match",
      ...(rows.length ? {} : { code: "no_results" }),
      count: rows.length,
      airlines: rows,
      ...(unresolved.length ? { unresolved } : {}),
    };

    const lines = [
      `# U.S. airline pet policies (${rows.length})`,
      ...(unresolved.length
        ? [`Not found in covered airlines: ${unresolved.join(", ")}.`]
        : []),
      "",
      ...(rows.length
        ? [
            "| Airline | Fee (1-way) | Soft carrier | Weight cap | Cargo | Large dog | Checked |",
            "|---|---|---|---|---|---|---|",
            ...rows.map(
              (r) =>
                `| ${r.name} (${r.iata}) | ${r.cabin_fee_usd != null ? `$${r.cabin_fee_usd}` : r.verification_status} | ${r.carrier_soft_in ?? "Not stated"} | ${r.cabin_weight_limit_lb != null ? `${r.cabin_weight_limit_lb} lb` : r.verification_status === "blocked" ? "Unverified" : "None stated"} | ${r.cargo_available ?? "Unverified"} | ${r.large_dog_cabin ? "Yes" : "No"} | ${r.verified_at} |`,
            ),
            "",
            ...rows.map(
              (r) =>
                `- ${r.name}: ${r.url}${r.source_urls[0] ? ` (official source: ${r.source_urls[0]})` : ""}`,
            ),
          ]
        : [
            "No covered U.S. airlines matched those filters. Try raising max_fee_usd or removing a filter.",
          ]),
      "",
      `Comparison page: ${ctx.graph.site.url}/airlines/`,
      ctx.citations.line(rows[0]?.verified_at ?? ctx.graph.as_of),
    ];
    return result(data, response_format, () => lines.join("\n"));
  },
});
