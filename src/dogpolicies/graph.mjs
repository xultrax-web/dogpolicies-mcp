// Validates a snapshot and turns it into the in-memory graph the tools read:
// indexes by id, a rule index, and date-aware views (freshness per rule and
// per place, computed for today, never stored).

import * as z from "zod/v4";
import { SNAPSHOT_SCHEMA } from "../snapshot/build.mjs";
import { freshnessOf, worstFreshness } from "../core/freshness.mjs";

const Rule = z.looseObject({
  id: z.string(),
  kind: z.string(),
  verifiedAt: z.string(),
  reviewDue: z.string(),
});
const Place = z.looseObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  uid: z.string(),
  name: z.string(),
  type: z.string(),
  state: z.string(),
  status: z.string(),
  answer: z.string(),
  citation: z.string(),
  verified_at: z.string(),
  review_due: z.string(),
  url: z.string(),
  rule_records: z.array(Rule),
  facts: z.record(z.string(), z.looseObject({})),
});
const Snapshot = z.looseObject({
  schema: z.literal(SNAPSHOT_SCHEMA),
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  site: z.looseObject({
    name: z.string(),
    url: z.string().url(),
    license: z.looseObject({ name: z.string(), url: z.string() }),
  }),
  regions: z.array(z.looseObject({ id: z.string(), name: z.string() })),
  areas: z
    .array(z.looseObject({ id: z.string(), name: z.string() }))
    .optional()
    .default([]),
  towns: z
    .array(
      z.looseObject({
        name: z.string(),
        kind: z.enum(["area", "city", "county"]),
        id: z.string().optional(),
        state: z.string(),
        lat: z.number(),
        lon: z.number(),
        places: z.number(),
      }),
    )
    .optional()
    .default([]),
  places: z.array(Place).min(1),
  brands: z.array(z.looseObject({ id: z.string(), name: z.string() })),
  airlines: z
    .array(z.looseObject({ id: z.string(), name: z.string() }))
    .optional()
    .default([]),
  answers: z.array(
    z.looseObject({
      slug: z.string(),
      question: z.string(),
      place_ids: z.array(z.string()),
    }),
  ),
  routes: z.record(
    z.string(),
    z.looseObject({
      id: z.string(),
      short: z.string(),
      state: z.string(),
      length_miles: z.number(),
      heading: z.enum(["north", "east"]),
      points: z.array(z.array(z.any())),
      stops: z.array(z.looseObject({ place_id: z.string(), mile: z.number() })),
    }),
  ),
  changes: z.array(z.looseObject({ date: z.string() })),
});

/** Throws with a readable message when a snapshot is not one we can serve. */
export function validateSnapshot(raw) {
  const parsed = Snapshot.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `snapshot rejected: ${first.path.join(".")}: ${first.message}`,
    );
  }
  return parsed.data;
}

/**
 * For a snapshot this deployment built itself and read from its own assets (the
 * hosted Worker): the checks that catch a wrong file (schema number, date, the
 * arrays the tools index) and the two defaults, without walking every place
 * through zod, which costs about 50 ms of each cold start. The full
 * validateSnapshot stays the gate for anything fetched or cached;
 * test/graph-trusted.test.mjs keeps the two in step.
 */
export function trustSnapshot(raw) {
  const ok =
    raw &&
    raw.schema === SNAPSHOT_SCHEMA &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(raw.as_of)) &&
    typeof raw.site?.url === "string" &&
    Array.isArray(raw.places) &&
    raw.places.length > 0 &&
    ["regions", "brands", "answers", "changes"].every((k) =>
      Array.isArray(raw[k]),
    ) &&
    raw.routes &&
    typeof raw.routes === "object";
  if (!ok)
    throw new Error("snapshot rejected: not the shape this server reads");
  raw.areas ??= [];
  raw.towns ??= [];
  raw.airlines ??= [];
  return raw;
}

export const snapshotVersion = (s) => s.as_of;

/** Builds the indexes once per snapshot. Date-aware fields are computed per call. */
export function hydrate(snapshot) {
  const placeById = new Map(snapshot.places.map((p) => [p.id, p]));
  const ruleIndex = new Map();
  for (const p of snapshot.places)
    for (const r of p.rule_records) ruleIndex.set(r.id, { place: p, rule: r });
  const brandById = new Map(snapshot.brands.map((b) => [b.id, b]));
  const airlines = snapshot.airlines ?? [];
  const airlineById = new Map(airlines.map((a) => [a.id, a]));
  const answerBySlug = new Map(snapshot.answers.map((a) => [a.slug, a]));
  const routes = Object.fromEntries(
    Object.entries(snapshot.routes).map(([id, r]) => [
      id,
      {
        ...r,
        stops: r.stops
          .map((s) => ({ ...s, place: placeById.get(s.place_id) }))
          .filter((s) => s.place),
      },
    ]),
  );
  // Only the two change tools read the verification log: built on first use, once.
  let eventLog = null;
  const buildEvents = () =>
    snapshot.places
      .flatMap((p) =>
        (p.verifications ?? []).map((v) => ({
          ...v,
          placeId: p.id,
          placeUid: p.uid,
          name: p.name,
          url: p.url,
        })),
      )
      .sort((a, b) => b.at.localeCompare(a.at) || a.name.localeCompare(b.name));
  return {
    ...snapshot,
    placeById,
    ruleIndex,
    brandById,
    airlines,
    airlineById,
    airlineIds: airlines.map((a) => a.id),
    answerBySlug,
    routes,
    get events() {
      return (eventLog ??= buildEvents());
    },
    regionIds: snapshot.regions.map((r) => r.id),
    areaIds: snapshot.areas.map((a) => a.id),
    areaById: new Map(snapshot.areas.map((a) => [a.id, a])),
    brandIds: snapshot.brands.map((b) => b.id),
    routeIds: Object.keys(routes),
  };
}

/** Freshness of every rule and the place as a whole, for a date. */
export function placeFreshness(place, today) {
  const byKind = {};
  for (const r of place.rule_records) byKind[r.kind] = freshnessOf(r, today);
  return { byKind, state: worstFreshness(Object.values(byKind)) };
}

/** The rule with freshness filled in for today. */
export const ruleWithFreshness = (r, today) => ({
  ...r,
  freshness: freshnessOf(r, today),
});
