import * as z from "zod/v4";
import { READ_ONLY } from "../../core/server.mjs";
import {
  Envelope,
  FactItem,
  OutcomeFields,
  answer,
  editDistance,
  noMatchText,
  norm,
  pageSchema,
  result,
} from "./common.mjs";

const AirlineDetail = z.looseObject({
  ...Envelope,
  ...OutcomeFields,
  resolved_from: z
    .string()
    .optional()
    .describe(
      "Set when the name given was not exact and this airline was the one clear match",
    ),
  id: z.string(),
  name: z.string(),
  iata: z.string(),
  verification_status: z.string(),
  answer: z.string(),
  facts: z.array(FactItem),
  unverified: z.array(
    z.looseObject({ field: z.string(), reason: z.string() }),
  ),
  verified_at: z.string(),
  url: z.string(),
  source_urls: z.array(z.string()),
});

export function resolveAirline(graph, query) {
  const airlines = graph.airlines ?? [];
  const raw = String(query ?? "").trim();
  const asked = norm(raw);
  const up = raw.toUpperCase();
  let a =
    graph.airlineById?.get(raw.toLowerCase()) ??
    airlines.find((x) => x.iata === up) ??
    airlines.find((x) => (x.aliases ?? []).some((al) => norm(al) === asked)) ??
    airlines.find(
      (x) =>
        norm(x.name) === asked ||
        norm(x.name).includes(asked) ||
        asked.includes(norm(x.name)) ||
        (x.aliases ?? []).some(
          (al) => al.length >= 3 && asked.includes(norm(al)),
        ),
    );
  if (a) return { airline: a, resolvedFrom: null };
  const near = airlines
    .map((x) => {
      const names = [x.name, ...(x.aliases ?? [])].filter((n) => n.length >= 3);
      const d = Math.min(...names.map((n) => editDistance(norm(n), asked, 2)));
      return { x, d };
    })
    .filter((c) => c.d <= 2)
    .sort((p, q) => p.d - q.d);
  if (near.length === 1 || (near.length > 1 && near[0].d < near[1].d)) {
    return { airline: near[0].x, resolvedFrom: raw };
  }
  return { airline: null, resolvedFrom: null };
}

export const getAirlinePolicy = (ctx) => ({
  name: "dogpolicies_get_airline_policy",
  title: "Get airline pet policy",
  since: "0.7.0",
  cache: true,
  description: `What is this U.S. airline's pet policy: in-cabin fee, carrier dimensions, weight limit, cargo availability, breed rules, service animals and booking steps?
Answers single-carrier questions such as "What is Delta's pet policy?", "Can my 50 lb dog fly in the cabin on JSX?" or "Does Alaska Airlines allow pets in cargo?"; it does not check flight prices, schedules or seat availability.
Input: airline id, name or 2-letter IATA code, e.g. "delta-air-lines", "Southwest", "JSX" or "AS".
Returns the published policy with official source URLs, verbatim quotes, verification status and check date.`,
  inputSchema: z.strictObject({
    airline: z
      .string()
      .min(2)
      .max(60)
      .describe("Airline id, name or 2-letter IATA code"),
    response_format: pageSchema.response_format,
  }),
  outputSchema: AirlineDetail,
  annotations: READ_ONLY,
  handler: async ({ airline, response_format }) => {
    const airlines = ctx.graph.airlines ?? [];
    const { airline: a, resolvedFrom } = resolveAirline(ctx.graph, airline);
    if (!a) {
      const asked = norm(airline);
      const did_you_mean = [...airlines]
        .map((x) => ({
          id: x.id,
          name: x.name,
          kind: "airline",
          d: editDistance(norm(x.name), asked, 8),
        }))
        .sort((x, y) => x.d - y.d || x.name.localeCompare(y.name))
        .map(({ d, ...x }) => x);
      const message = `No verified airline pet policy for "${airline}" in the data. Covered U.S. airlines: ${airlines.map((x) => `${x.name} (${x.iata})`).join(", ")}.`;
      const next = [
        ...(did_you_mean[0]
          ? [`airline="${did_you_mean[0].id}" is the closest covered airline`]
          : []),
      ];
      return answer({
        outcome: "no_match",
        code: "not_found",
        message,
        shape: {
          ...ctx.citations.envelope(ctx.graph.as_of),
          id: airline,
          name: airline,
          iata: "",
          verification_status: "unverified",
          answer: "No verified pet policy for this airline.",
          facts: [],
          unverified: [],
          verified_at: "",
          url: `${ctx.graph.site.url}/airlines/`,
          source_urls: [],
        },
        did_you_mean,
        next,
        format: response_format,
        text: noMatchText(ctx, {
          title: `No verified policy for "${airline}"`,
          message,
          did_you_mean: [],
          next,
          extraLines: [
            "",
            "Covered U.S. airlines:",
            ...did_you_mean.map((x) => `- ${x.name} (\`${x.id}\`)`),
          ],
        }),
      });
    }

    const data = {
      ...ctx.citations.envelope(ctx.graph.as_of),
      ...a,
      ...(resolvedFrom ? { resolved_from: resolvedFrom } : {}),
    };
    const lines = [
      `# ${a.name} (${a.iata}) pet policy`,
      ...(resolvedFrom
        ? [`(The closest covered airline to "${resolvedFrom}".)`]
        : []),
      "",
      `**${a.answer}**`,
      `Applies to: ${a.applies_to}`,
      `Verification status: ${a.verification_status} · Checked ${a.verified_at}`,
      "",
      ...a.facts.map(
        (f) => `- **${f.label}:** ${f.value}${f.note ? ` (${f.note})` : ""}`,
      ),
      ...(a.unverified?.length
        ? [
            "",
            "Not stated or unverified:",
            ...a.unverified.map((u) => `- ${u.field}: ${u.reason}`),
          ]
        : []),
      "",
      ...(a.sources?.length
        ? [
            "Official sources:",
            ...a.sources.map(
              (s) =>
                `- ${s.title}: ${s.url}${s.quote ? ` — "${s.quote}"` : ""} (checked ${s.captured_at})`,
            ),
            "",
          ]
        : []),
      `Full policy page: ${a.url}`,
      ctx.citations.line(a.verified_at),
    ];
    return result(data, response_format, () => lines.join("\n"));
  },
});
