// Turns the site's data graph into the snapshot the package ships: every
// field a tool needs, precomputed, with nothing that depends on the date
// (freshness is recomputed at call time from verifiedAt and reviewDue).
//
// This module runs inside the repository (it takes the loaded graph as its
// input) and is also used by the site's /data/mcp-snapshot-v1.json endpoint,
// so the hosted snapshot and the bundled one are built by the same code.

/** Snapshot format version. Bump when a field changes meaning or disappears. */
export const SNAPSHOT_SCHEMA = 1;

const clean = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/** An emergency animal hospital as the tools read it. */
function vetRecord(v) {
  return clean({
    id: v.id,
    name: v.name,
    city: v.city,
    county: v.county,
    state: v.state,
    address: v.address,
    zip: v.zip,
    geo: v.geo,
    phone: v.phone,
    website: v.website,
    emergency: v.emergency,
    hours: v.hours,
    note: v.note,
    // Hours on a named day, each with the page it came from (decision 139).
    holidays: v.holidays?.map((h) =>
      clean({
        date: h.date,
        holiday: h.holiday,
        open: h.open,
        hours: h.hours,
        source_url: v.sources[h.source].url,
      }),
    ),
    corridors: v.corridors,
    verified_at: v.verifiedAt,
    source_url: v.sources.site.url,
    quote: v.sources.site.quote,
  });
}

/** An airline pet policy as the tools read it (decision 150). */
function airlineRecord(a, { abs }) {
  const sourceList = Object.entries(a.sources).map(([key, s]) =>
    clean({
      key,
      url: s.url,
      publisher: s.publisher,
      title: s.title,
      captured_at: s.capturedAt,
      quote: s.quote,
      read_method: s.readMethod,
    }),
  );
  return clean({
    id: a.id,
    name: a.name,
    iata: a.iata,
    aliases: a.aliases ?? [],
    website: a.website,
    applies_to: a.scope,
    verification_status: a.verificationStatus,
    browser_check_only: Boolean(a.browserCheckOnly),
    answer: a.headline,
    cabin_fee_usd: a.facts?.cabinFeeUsd?.value?.amount ?? null,
    cabin_fee_note: a.facts?.cabinFeeUsd?.value?.note ?? null,
    carrier_soft_in: a.facts?.carrierSoftIn?.value ?? null,
    carrier_hard_in: a.facts?.carrierHardIn?.value ?? null,
    cabin_weight_limit_lb: a.facts?.cabinWeightLimitLb?.value?.maxLb ?? null,
    cabin_weight_note: a.facts?.cabinWeightLimitLb?.value?.note ?? null,
    cargo_available: a.facts?.cargoChecked?.value?.available ?? null,
    large_dog_cabin: Boolean(a.facts?.largeDogCabin),
    large_dog_note: a.facts?.largeDogCabin?.value ?? null,
    facts: (a.rows ?? []).map((r) =>
      clean({
        key: r.key,
        label: r.label,
        value: r.display,
        note: r.note ?? null,
        source_url: a.sources[r.source]?.url ?? a.website,
      }),
    ),
    unverified: a.unverified ?? [],
    sources: sourceList,
    source_urls: [...new Set(sourceList.map((s) => s.url))],
    verified_at: a.verifiedAt,
    url: abs(`/airlines/${a.id}/`),
  });
}

function placeRecord(
  p,
  { regionName, areaName, tagsOf, abs, placePath, ruleJson },
) {
  const sourceKeys = Object.keys(p.sources);
  return clean({
    id: p.id,
    uid: p.uid,
    name: p.name,
    aliases: p.aliases?.length ? p.aliases : undefined,
    type: p.type,
    alsoTypes: p.alsoTypes,
    city: p.city ?? null,
    county: p.county ?? null,
    state: p.state,
    regionId: p.regionId ?? null,
    // Areas (Region > Area > City > Place) land on the `areas` branch; the
    // fields are optional here so the snapshot format needs no bump.
    area_id: p.areaId ?? null,
    area: p.areaId ? (areaName[p.areaId] ?? null) : null,
    region: p.regionId ? (regionName[p.regionId] ?? null) : null,
    status: p.answer.status,
    // The year-round answer and citation: a seasonal rule in effect leads
    // them at call time (`today`, from facts.seasons), never in the snapshot.
    answer: p.answer.yearRound ?? p.answer.headline,
    citation: p.citationYearRound ?? p.citation,
    brand_policy: Boolean(p.facts.dogsAllowed?.inheritedFrom),
    confidence:
      p.rules.find((r) => r.kind === "dogsAllowed")?.confidence ?? "unstated",
    confirmed_by: p.confirmedBy ?? null,
    tags: tagsOf(p),
    verified_at: p.verifiedAt,
    review_due: p.freshness.reviewDue,
    url: abs(placePath(p)),
    markdown_url: abs(`/places/${p.id}.md`),
    source_urls: [
      ...new Set(Object.values(p.facts).map((f) => p.sources[f.source].url)),
    ],
    record_license: p.license,
    osm: p.provenance === "import:osm-chain-hotels" || undefined,
    geo: p.geo ?? null,
    managing_agency: p.managingAgency ?? null,
    brand: p.brandName ?? null,
    brand_id: p.brandId ?? null,
    address: [p.address, p.city, p.zip].filter(Boolean).join(", ") || null,
    exit: p.exit ?? null,
    // The I-5 axis position (s, offM, side, ele, strip, mile), or absent.
    axis: p.axis ?? undefined,
    // The typed facts the matcher reads: fee, weight limit, pet count, leash, inheritance.
    facts: Object.fromEntries(
      Object.entries(p.facts).map(([k, f]) => [
        k,
        clean({
          value: f.value,
          byApproval: f.byApproval || undefined,
          combined: f.combined || undefined,
          inheritedFrom: f.inheritedFrom || undefined,
        }),
      ]),
    ),
    rows: p.rows.map((r) =>
      clean({
        key: r.key,
        label: r.label,
        value: r.display,
        note: r.note ?? null,
        source: sourceKeys.indexOf(r.source) + 1,
        from_brand_policy: Boolean(r.inheritedFrom),
      }),
    ),
    not_stated: p.unstated.map((r) => r.label),
    rules: p.facts.rules?.value ?? [],
    rule_records: p.rules.map((r) => {
      const j = ruleJson(r);
      // freshness is date-dependent; keep only what recomputes it
      const { freshness, ...rest } = j;
      return clean({
        ...rest,
        unreadable: freshness === "unreadable" || undefined,
      });
    }),
    sources: Object.values(p.sources).map((s, i) =>
      clean({
        n: i + 1,
        publisher: s.publisher,
        title: s.title,
        url: s.url,
        kind: s.kind,
        checked: s.capturedAt,
        quote: s.quote ?? null,
      }),
    ),
    // Every field of an event, as the API publishes it (at, outcome, by, method, facts, note).
    verifications: (p.verifications ?? []).map((v) => clean({ ...v })),
  });
}

function brandRecord(b, { abs, brandPath }) {
  return {
    id: b.id,
    name: b.name,
    answer: b.answer.headline,
    applies_to: b.scope ?? null,
    facts: b.rows.map((r) =>
      clean({ label: r.label, value: r.display, note: r.note ?? null }),
    ),
    not_stated: b.unstated.map((r) => r.label),
    rules: b.facts.rules?.value ?? [],
    exceptions: b.exceptions.map((x) => ({
      name: x.name,
      state: x.state,
      note: x.note,
    })),
    california_properties: b.properties.filter((p) => p.state === "CA").length,
    nevada_properties: b.properties.filter((p) => p.state === "NV").length,
    source: Object.values(b.sources)[0]?.url ?? null,
    source_urls: [
      ...new Set(
        Object.values(b.facts)
          .map((f) => b.sources[f.source]?.url)
          .filter(Boolean),
      ),
    ],
    verified_at: b.verifiedAt,
    url: abs(brandPath(b)),
  };
}

/** The centroid of the places in an area, or null when none has coordinates. */
function centroid(places) {
  const geo = places.filter((p) => p.geo);
  if (!geo.length) return null;
  const lat = geo.reduce((s, p) => s + p.geo.lat, 0) / geo.length;
  const lon = geo.reduce((s, p) => s + p.geo.lon, 0) / geo.length;
  return { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 };
}

/** An area as the snapshot carries it: the name a traveler gives the trip. */
function areaRecord(a, places) {
  const members = places.filter((p) => p.areaId === a.id);
  return {
    id: a.id,
    name: a.name,
    in_name: a.inName ?? a.name,
    kind: a.kind ?? null,
    regionId: a.regionId ?? null,
    state: a.state ?? "CA",
    blurb: a.blurb ?? null,
    places: members.length,
    centroid: centroid(members),
  };
}

/** The gazetteer entry for an area, so "Lake Tahoe" resolves like a town. */
function areaTown(a, places) {
  const members = places.filter((p) => p.areaId === a.id);
  const c = centroid(members);
  if (!c) return null;
  return {
    name: a.name,
    kind: "area",
    id: a.id,
    county: null,
    state: a.state ?? "CA",
    lat: c.lat,
    lon: c.lon,
    places: members.length,
  };
}

/**
 * A gazetteer built from the places themselves: every city and county that
 * has places with coordinates, with the centroid of those places. It lets a
 * tool take "Monterey" or "Washoe County, NV" instead of a latitude.
 */
export function towns(places) {
  const acc = new Map();
  const add = (key, entry, p) => {
    const t = acc.get(key) ?? { ...entry, lat: 0, lon: 0, places: 0 };
    t.lat += p.geo.lat;
    t.lon += p.geo.lon;
    t.places++;
    acc.set(key, t);
  };
  for (const p of places) {
    if (!p.geo) continue;
    if (p.city)
      add(
        `city:${p.city}|${p.state}`,
        {
          name: p.city,
          kind: "city",
          county: p.county ?? null,
          state: p.state,
        },
        p,
      );
    if (p.county)
      add(
        `county:${p.county}|${p.state}`,
        { name: p.county, kind: "county", county: p.county, state: p.state },
        p,
      );
  }
  return [...acc.values()]
    .map((t) => ({
      ...t,
      lat: Math.round((t.lat / t.places) * 1e4) / 1e4,
      lon: Math.round((t.lon / t.places) * 1e4) / 1e4,
    }))
    .sort((a, b) => b.places - a.places || a.name.localeCompare(b.name));
}

/**
 * The snapshot's gazetteer: every area with located places, then every city
 * and county (towns). The website's /data/names-v1.json carries the same list.
 */
export function gazetteerTowns(graph) {
  return [
    ...(graph.areas ?? [])
      .map((a) => areaTown(a, graph.places))
      .filter(Boolean),
    ...towns(graph.places),
  ];
}

/**
 * @param {object} graph the loaded graph (loadGraph())
 * @param {object} deps helpers from the repository
 * @param {object} deps.site
 * @param {Function} deps.tagsOf
 * @param {Function} deps.abs
 * @param {Function} deps.placePath
 * @param {Function} deps.brandPath
 * @param {Function} deps.ruleJson
 * @param {Array} deps.answers from getAnswers(graph)
 * @param {object} deps.routeGuides ROUTE_GUIDES
 * @param {object} [deps.routeExtras] CONDITIONS_ROUTE_EXTRAS: heading and named stretches of routes without a guide
 * @param {object} [deps.axes] per route id, the axis block (src/lib/axis-snapshot.mjs)
 */
export function buildSnapshot(graph, deps) {
  const { site, answers, routeGuides, routeExtras = {}, axes = {} } = deps;
  const regionName = Object.fromEntries(
    graph.regions.map((r) => [r.id, r.name]),
  );
  const areaName = Object.fromEntries(
    (graph.areas ?? []).map((a) => [a.id, a.name]),
  );
  const ctx = { ...deps, regionName, areaName };
  return {
    schema: SNAPSHOT_SCHEMA,
    as_of: graph.builtAt,
    site: {
      name: site.name,
      url: site.url,
      license: site.license,
      coverage: site.coverage,
      tagline: site.tagline,
    },
    regions: graph.regions.map((r) => ({ id: r.id, name: r.name })),
    areas: (graph.areas ?? []).map((a) => areaRecord(a, graph.places)),
    towns: gazetteerTowns(graph),
    places: graph.places.map((p) => placeRecord(p, ctx)),
    brands: graph.brands.map((b) => brandRecord(b, ctx)),
    // U.S. airline pet policies (decision 150): each fact from the carrier's official page.
    airlines: (graph.airlines ?? []).map((a) => airlineRecord(a, ctx)),
    // Emergency animal hospitals (R-29, 0.6.0): where and when, from each hospital's own page.
    vets: (graph.vets ?? []).map(vetRecord),
    // An answer whose items are emergency hospitals (the Lake Tahoe holiday
    // vets question) has no places to list; the emergency_vet tool serves them.
    answers: answers
      .filter((a) => !a.vets)
      .map((a) => ({
        slug: a.slug,
        question: a.question,
        intro: a.intro ?? "",
        place_ids: a.items.map((p) => p.id),
      })),
    routes: Object.fromEntries(
      Object.entries(graph.routes).map(([id, r]) => [
        id,
        {
          id,
          short: r.short,
          state: r.state,
          length_miles: r.lengthMiles,
          // Whether a road-trip page exists at /road-trips/<id>/ (US-395 and the Lake Tahoe highways have none).
          has_guide: Boolean(routeGuides[id]),
          heading: (routeGuides[id]?.heading ?? routeExtras[id]?.heading) === "east" ? "east" : "north",
          // The guide's named stretches ("Donner Pass and Truckee", miles 170-204),
          // for the tools that take a stretch by name (0.5.0).
          ...((routeGuides[id]?.highlights ?? routeExtras[id]?.stretches)?.length
            ? {
                stretches: (routeGuides[id]?.highlights ?? routeExtras[id].stretches).map((h) => ({
                  name: h.name,
                  from_mile: h.fromMile,
                  to_mile: h.toMile,
                })),
              }
            : {}),
          points: r.points,
          // The I-5 axis: calibration table, strips, paired stops (0.3.0).
          ...(axes[id] ? { axis: axes[id] } : {}),
          stops: (graph.corridors[id] ?? []).map((s) =>
            clean({
              place_id: s.place.id,
              mile: s.mile,
              off_miles: s.offMiles,
              via: s.via,
              side: s.side,
              // The I-5 axis: s in meters, side of northbound travel,
              // elevation, strip (src/lib/axis.mjs).
              s_m: s.axis?.s,
              off_m: s.axis?.offM,
              axis_side: s.axis?.side,
              elevation_m: s.axis?.ele,
              strip: s.axis?.strip,
            }),
          ),
        },
      ]),
    ),
    changes: graph.changes.entries,
  };
}
