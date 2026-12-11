import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "../src/dogpolicies/server.mjs";
import { tools } from "../src/dogpolicies/tools/index.mjs";
import { offTopic } from "../src/dogpolicies/tools/coverage.mjs";

const ctx = createRuntime({ offline: true });
const byName = new Map(tools.map((make) => {
  const t = make(ctx);
  return [t.name, t];
}));

describe("airline MCP tools and off-topic narrowing (decision 150)", () => {
  it("resolves an airline by name, IATA code, and fuzzy spelling with citations", async () => {
    const tool = byName.get("dogpolicies_get_airline_policy");
    assert.ok(tool, "dogpolicies_get_airline_policy is registered");

    const res = await tool.handler({ airline: "DL", response_format: "json" });
    assert.equal(res.structuredContent.id, "delta-air-lines");
    assert.equal(res.structuredContent.cabin_fee_usd, 150);
    assert.ok(res.structuredContent.source_urls.some((u) => u.includes("delta.com")));
    assert.match(res.structuredContent.verified_at, /^\d{4}-\d{2}-\d{2}$/);

    const fuzzy = await tool.handler({ airline: "Alska", response_format: "json" });
    assert.equal(fuzzy.structuredContent.id, "alaska-airlines");
    assert.equal(fuzzy.structuredContent.resolved_from, "Alska");
  });

  it("reports blocked carriers honestly without guessing facts", async () => {
    const tool = byName.get("dogpolicies_get_airline_policy");
    const res = await tool.handler({ airline: "Spirit", response_format: "json" });
    assert.equal(res.structuredContent.id, "spirit-airlines");
    assert.equal(res.structuredContent.verification_status, "blocked");
    assert.equal(res.structuredContent.facts.length, 0);
    assert.ok(res.structuredContent.unverified.length >= 1);
  });

  it("compares airlines with fee, cargo, and large-dog filters", async () => {
    const tool = byName.get("dogpolicies_compare_airlines");
    assert.ok(tool, "dogpolicies_compare_airlines is registered");

    const all = await tool.handler({ response_format: "json" });
    assert.equal(all.structuredContent.count, 15);

    const cheap = await tool.handler({ max_fee_usd: 75, response_format: "json" });
    assert.ok(cheap.structuredContent.count >= 3);
    assert.ok(cheap.structuredContent.airlines.every((a) => a.cabin_fee_usd <= 75));

    const cargo = await tool.handler({ cargo_only: true, response_format: "json" });
    assert.ok(cargo.structuredContent.airlines.some((a) => a.id === "alaska-airlines"));
    assert.ok(cargo.structuredContent.airlines.every((a) => a.cargo_available === "yes"));

    const large = await tool.handler({ large_dog_cabin: true, response_format: "json" });
    assert.ok(large.structuredContent.airlines.some((a) => a.id === "jsx"));
  });

  it("narrows off-topic flights rule: pet policies pass, flight prices stay off_topic", () => {
    assert.equal(offTopic("delta airline pet policy"), null);
    assert.equal(offTopic("flying with a dog on southwest"), null);
    assert.equal(offTopic("airline carrier size for dogs"), null);

    assert.equal(offTopic("cheap flights to tokyo")?.topic, "flights");
    assert.equal(offTopic("airfare to los angeles")?.topic, "flights");
    assert.equal(offTopic("boarding pass")?.topic, "flights");
  });

  it("resolves newly added CA/NV commercial airports in near and find_hotels (decision 151)", async () => {
    const nearTool = byName.get("dogpolicies_near");
    const rdd = await nearTool.handler({ place: "RDD", response_format: "json" });
    assert.equal(rdd.structuredContent.outcome, undefined);
    assert.match(JSON.stringify(rdd.structuredContent), /Redding Regional Airport \(RDD\)/);

    const eko = await nearTool.handler({ place: "EKO", response_format: "json" });
    assert.equal(eko.structuredContent.outcome, undefined);
    assert.match(JSON.stringify(eko.structuredContent), /Elko Regional Airport \(EKO\)/);
  });
});
