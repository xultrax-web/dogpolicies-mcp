import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { call, withClient } from "./helpers.mjs";

const ok = async (client, tool, args) => {
  const r = await call(client, tool, args);
  assert.equal(r.isError, undefined, `${tool} errored: ${r.content?.[0]?.text}`);
  return r.structuredContent;
};

describe("Tahoe polish: hyphenated slugs, official aliases, and Tahoe/Carson hotels (decision 152)", () => {
  it("resolves hyphenated area and region slugs identically to spaced names in find_hotels", async () => {
    await withClient(async (client) => {
      for (const [slug, spaced] of [
        ["lake-tahoe", "Lake Tahoe"],
        ["east-bay", "East Bay"],
        ["central-valley", "Central Valley"],
      ]) {
        const a = await ok(client, "dogpolicies_find_hotels", { query: slug, limit: 50 });
        const b = await ok(client, "dogpolicies_find_hotels", { query: spaced, limit: 50 });
        assert.ok(a.total > 0, `expected hotels for ${slug}`);
        assert.equal(a.total, b.total, `total mismatch for ${slug} vs ${spaced}`);
        assert.deepEqual(
          a.hotels.map((h) => h.id),
          b.hotels.map((h) => h.id),
          `id list mismatch for ${slug} vs ${spaced}`,
        );
      }
      // query="lake-tahoe" matches area="lake-tahoe"
      const byQuery = await ok(client, "dogpolicies_find_hotels", { query: "lake-tahoe", limit: 50 });
      const byArea = await ok(client, "dogpolicies_find_hotels", { area: "lake-tahoe", limit: 50 });
      assert.equal(byQuery.total, byArea.total);
    });
  });

  it("resolves hyphenated area and region slugs identically in near, search_places, and plan_trip", async () => {
    await withClient(async (client) => {
      for (const [slug, spaced] of [
        ["lake-tahoe", "Lake Tahoe"],
        ["east-bay", "East Bay"],
        ["central-valley", "Central Valley"],
      ]) {
        const nearSlug = await ok(client, "dogpolicies_near", { place: slug });
        const nearSpaced = await ok(client, "dogpolicies_near", { place: spaced });
        assert.ok(nearSlug.total > 0, `near(${slug}) should find places`);
        assert.equal(nearSlug.total, nearSpaced.total);
        assert.equal(nearSlug.label, nearSpaced.label);

        const searchSlug = await ok(client, "dogpolicies_search_places", { query: slug });
        const searchSpaced = await ok(client, "dogpolicies_search_places", { query: spaced });
        assert.ok(searchSlug.total > 0, `search_places(${slug}) should find places`);
        assert.equal(searchSlug.total, searchSpaced.total);
      }

      const tripSlug = await ok(client, "dogpolicies_plan_trip", { place: "lake-tahoe" });
      const tripSpaced = await ok(client, "dogpolicies_plan_trip", { place: "Lake Tahoe" });
      assert.equal(tripSlug.label, tripSpaced.label);
      assert.equal(tripSlug.outcome, undefined);
    });
  });

  it("finds Sorensen's Resort (with and without apostrophe) across search_places, get_place, find_hotels, and compare_places", async () => {
    await withClient(async (client) => {
      for (const q of ["sorensen's resort", "sorensens resort", "Sorensen’s Resort", "sorensen resort"]) {
        const s = await ok(client, "dogpolicies_search_places", { query: q });
        assert.ok(
          s.places.some((p) => p.id === "desolation-hotel-hope-valley"),
          `search_places(${q}) should find desolation-hotel-hope-valley`,
        );

        const h = await ok(client, "dogpolicies_find_hotels", { query: q });
        assert.ok(
          h.hotels.some((p) => p.id === "desolation-hotel-hope-valley"),
          `find_hotels(${q}) should find desolation-hotel-hope-valley`,
        );
      }

      for (const id of ["Sorensen's Resort", "sorensens resort"]) {
        const p = await ok(client, "dogpolicies_get_place", { id });
        assert.equal(p.id, "desolation-hotel-hope-valley");
        assert.ok(p.aliases?.includes("Sorensen's Resort"));
      }

      const cmp = await ok(client, "dogpolicies_compare_places", {
        ids: ["sorensen's resort", "heavenly-inn-south-lake-tahoe"],
      });
      assert.equal(cmp.places.length, 2);
      assert.deepEqual(
        cmp.places.map((p) => p.id),
        ["desolation-hotel-hope-valley", "heavenly-inn-south-lake-tahoe"],
      );
    });
  });

  it("resolves other officially verified Tahoe former names via aliases", async () => {
    await withClient(async (client) => {
      const cases = [
        ["Harveys Lake Tahoe", "caesars-republic-lake-tahoe-stateline"],
        ["Squaw Valley", "palisades-tahoe-winter"],
        ["Hard Rock Lake Tahoe", "golden-nugget-lake-tahoe-stateline"],
        ["Lake Tahoe Resort Hotel", "margaritaville-resort-lake-tahoe"],
      ];
      for (const [alias, expectedId] of cases) {
        const s = await ok(client, "dogpolicies_search_places", { query: alias });
        assert.ok(
          s.places.some((p) => p.id === expectedId),
          `search_places("${alias}") should find ${expectedId}`,
        );
        const p = await ok(client, "dogpolicies_get_place", { id: alias });
        assert.equal(p.id, expectedId);
      }
    });
  });

  it("includes Heavenly Inn and Hampton Inn locations for Lake Tahoe and Carson City", async () => {
    await withClient(async (client) => {
      const hi = await ok(client, "dogpolicies_find_hotels", { query: "heavenly inn" });
      assert.ok(hi.hotels.some((h) => h.id === "heavenly-inn-south-lake-tahoe"));

      const cc = await ok(client, "dogpolicies_find_hotels", { query: "Hampton Inn Carson City" });
      assert.ok(cc.hotels.some((h) => h.id === "hampton-inn-and-suites-carson-city"));

      const slt = await ok(client, "dogpolicies_find_hotels", { query: "Hampton Inn South Lake Tahoe" });
      assert.ok(slt.hotels.some((h) => h.id === "hampton-inn-and-suites-south-lake-tahoe"));
    });
  });
});
