import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { example } from "../example.ts";
import { analyze, MAX_JSON_BYTES } from "../model.ts";
import { createBoardServer } from "../server.ts";

test("the example repairs startup without changing the steady modes", () => {
  const report = analyze(example);
  const before = report.baseline.rails.find((rail) => rail.id === "radio");
  const after = report.candidate.rails.find((rail) => rail.id === "radio");
  assert.ok(before && after);
  assert.deepEqual(before.loads.startup, { currentMa: 1620, powerUw: 8_100_000, marginMa: -120 });
  assert.deepEqual(after.loads.startup, { currentMa: 1400, powerUw: 7_000_000, marginMa: 100 });
  assert.equal(report.baseline.modes.startup.powerUw, 10_080_000);
  assert.equal(report.candidate.modes.startup.powerUw, 8_980_000);
  assert.deepEqual(report.baseline.modes.startup.overloadedRails, ["radio"]);
  assert.deepEqual(report.candidate.modes.startup.overloadedRails, []);
  assert.deepEqual(report.candidate.modes.active, report.baseline.modes.active);
  assert.deepEqual(report.candidate.modes.idle, report.baseline.modes.idle);
  assert.deepEqual(report.baseline.limiting, { railId: "radio", mode: "startup", marginMa: -120 });
  assert.equal(example.board.components[3].currents.startup, 520);
});

test("capacity rounds down in mA and µW power remains exact", () => {
  const board = {
    name: "Fractional derating",
    rails: [{ id: "test", label: "Test rail", voltageMv: 3301, ratedMa: 3, usablePercent: 50 }],
    components: [{ id: "b", label: "Device", rail: "test", currents: { idle: 0, active: 1, startup: 2 } }],
  };
  const report = analyze({ board, change: null });
  assert.equal(report.baseline.rails[0].usableMa, 1);
  assert.deepEqual(report.baseline.rails[0].loads.active, { currentMa: 1, powerUw: 3301, marginMa: 0 });
  assert.deepEqual(report.baseline.modes.active.overloadedRails, []);
  assert.deepEqual(report.baseline.modes.startup.overloadedRails, ["test"]);
  assert.deepEqual(report.candidate, report.baseline);
});

test("the limiting rail is chosen by proportional headroom", () => {
  const board = {
    name: "Mixed capacity",
    rails: [
      { id: "small", label: "Small rail", voltageMv: 1200, ratedMa: 60, usablePercent: 100 },
      { id: "large", label: "Large rail", voltageMv: 5000, ratedMa: 1000, usablePercent: 100 },
    ],
    components: [
      { id: "s", label: "Small device", rail: "small", currents: { idle: 30, active: 30, startup: 30 } },
      { id: "l", label: "Large device", rail: "large", currents: { idle: 900, active: 900, startup: 900 } },
    ],
  };
  const sameLoad = analyze({ board, change: null });
  assert.equal(sameLoad.baseline.modes.active.limitingRailId, "large");
  assert.deepEqual(sameLoad.baseline.limiting, { railId: "large", mode: "startup", marginMa: 100 });
});

test("maximum supported values stay inside exact integer arithmetic", () => {
  const board = {
    name: "Bounded arithmetic",
    rails: [{ id: "q", label: "Test rail", voltageMv: 60_000, ratedMa: 100_000, usablePercent: 100 }],
    components: Array.from({ length: 128 }, (_, index) => ({
      id: "device-" + index, label: "Device " + index, rail: "q",
      currents: { idle: 100_000, active: 100_000, startup: 100_000 },
    })),
  };
  const { baseline } = analyze({ board, change: null });
  assert.deepEqual(baseline.rails[0].loads.startup, {
    currentMa: 12_800_000, powerUw: 768_000_000_000, marginMa: -12_700_000,
  });
  assert.throws(() => analyze({ board: { ...board, components: [...board.components, board.components[0]] }, change: null }),
    /128 entries/);
});

test("rejects unknown references, duplicates, structures and scalar bounds", () => {
  const invalid = [
    { update: (value: typeof example) => { value.board.components[0].rail = "missing"; }, error: /unknown rail/ },
    { update: (value: typeof example) => { value.change.componentId = "missing"; }, error: /does not exist/ },
    { update: (value: typeof example) => { value.board.rails[1].id = value.board.rails[0].id; }, error: /Duplicate rail/ },
    { update: (value: typeof example) => { value.board.components[1].id = value.board.components[0].id; }, error: /Duplicate component/ },
    { update: (value: typeof example) => { value.change.mode = "standby"; }, error: /must be idle/ },
    { update: (value: typeof example) => { value.change.currentMa = 100_001; }, error: /Comparison current mA/ },
    { update: (value: typeof example) => { value.board.rails[0].voltageMv = 3300.25; }, error: /whole number/ },
    { update: (value: typeof example) => { value.board.rails[0].usablePercent = 101; }, error: /usable percentage/ },
    { update: (value: typeof example) => { value.board.rails[0].ratedMa = 1; }, error: /less than 1 mA/ },
    { update: (value: typeof example) => { value.board.components[0].currents.active = -1; }, error: /whole number/ },
  ];
  for (const { update, error } of invalid) {
    const value = structuredClone(example);
    update(value);
    assert.throws(() => analyze(value), error);
  }
  assert.throws(() => analyze({ board: example.board, change: null, surprise: true }), /must contain/);
});

test("CLI analyzes board JSON from stdin with an explicit change", () => {
  const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
  const result = spawnSync(process.execPath, [
    cli, "analyze", "--file", "-", "--component", "aux", "--mode", "startup", "--current", "300",
  ], { input: JSON.stringify(example.board), encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), analyze(example));
});

test("the loopback service runs the shared engine and rejects malformed and oversized bodies", async (t) => {
  const server = createBoardServer();
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); }));
  await once(server, "listening");
  const address = server.address();
  assert.ok(typeof address === "object" && address);
  const base = "http://127.0.0.1:" + address.port;
  const endpoint = base + "/api/analyze";
  const sample = await fetch(base + "/api/example");
  assert.equal(sample.status, 200);
  assert.deepEqual(await sample.json(), example);
  const post = (body: string) => fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, body,
  });
  const result = await post(JSON.stringify(example));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), analyze(example));
  assert.equal((await post("{")).status, 400);
  assert.equal((await post(JSON.stringify({ board: {}, change: null }))).status, 400);
  assert.equal((await post(" ".repeat(MAX_JSON_BYTES + 1))).status, 413);
  assert.equal((await fetch(endpoint, { method: "POST", body: "abc" })).status, 415);

  await new Promise<void>((resolve, reject) => {
    const req = httpRequest(endpoint, { method: "POST", headers: { "Content-Type": "application/json" } }, (response) => {
      response.resume();
      if (response.statusCode === 413) resolve();
      else reject(new Error("Expected HTTP 413 for oversized chunked input, got " + response.statusCode));
    });
    req.on("error", reject);
    req.write(" ".repeat(MAX_JSON_BYTES));
    req.end(" ");
  });
});
