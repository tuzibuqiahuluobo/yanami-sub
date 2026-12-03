import assert from "node:assert/strict";
import test from "node:test";

import {
  blockingResources,
  isEnvironmentReady,
  missingRequiredResources,
  validatedResourceIds,
  unresolvedDependency,
  watchResources,
} from "../lib/resources";
import type { ResourceInstallSnapshot, ResourceStatus } from "../lib/types";

const settlePoll = () => new Promise<void>((resolve) => setImmediate(resolve));

test("idle resources check immediately, then no more than once every five seconds", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let checks = 0;
  const stop = watchResources({
    async listResourceInstalls() { return []; },
    async getResourceStatuses() { checks += 1; return []; },
  }, false, () => undefined, () => false);
  await settlePoll();
  assert.equal(checks, 1);
  for (let second = 0; second < 12; second += 1) {
    mock.timers.tick(4999);
    await settlePoll();
    assert.equal(checks, second + 1);
    mock.timers.tick(1);
    await settlePoll();
  }
  assert.equal(checks, 13); // One immediate check, twelve scheduled in a minute.
  stop();
  mock.timers.tick(5000);
  assert.equal(checks, 13);
});

test("active resource refreshes don't overlap and a catalog error doesn't hide install progress", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const ready = {
    resource_id: "uv", resource_version: "1", state: "ready", phase: "complete", message: "",
    downloaded: 10, total: 10, bytes_per_second: 0, cache_path: "", install_path: "",
    logs: [], error: "", started_at: 1, updated_at: 2,
  } satisfies ResourceInstallSnapshot;
  const observed: (ResourceStatus[] | null)[] = [];
  let rejectRead!: (error: Error) => void;
  const calls: string[] = [];
  const stop = watchResources({
    async listResourceInstalls() { calls.push("install"); return [ready]; },
    getResourceStatuses() {
      calls.push("catalog");
      if (calls.length === 2) return new Promise((_, reject) => { rejectRead = reject; });
      return Promise.resolve([{ id: "uv", state: "ready", version: "1" }]);
    },
  }, true, (installs, resources) => {
    assert.equal(installs[0].state, "ready");
    observed.push(resources);
  }, () => false);
  await settlePoll();
  mock.timers.tick(2000);
  assert.deepEqual(calls, ["install", "catalog"]);
  rejectRead(new Error("temporary bridge failure"));
  await settlePoll();
  assert.equal(observed.length, 1);
  assert.equal(observed[0], null);
  mock.timers.tick(499);
  assert.equal(calls.length, 2);
  mock.timers.tick(1);
  await settlePoll();
  assert.equal(observed[1]?.[0].state, "ready");
  stop();
});

test("leaving the resources page ignores an outstanding poll", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let resolveList!: (installs: ResourceInstallSnapshot[]) => void;
  let catalogCalls = 0, updates = 0;
  const stop = watchResources({
    listResourceInstalls: () => new Promise((resolve) => { resolveList = resolve; }),
    async getResourceStatuses() { catalogCalls += 1; return []; },
  }, false, () => { updates += 1; }, () => false);
  stop();
  resolveList([]);
  await settlePoll();
  mock.timers.tick(60_000);
  assert.equal(catalogCalls, 0);
  assert.equal(updates, 0);
});

test("guidance accepts only known resource IDs and waits for confirmed readiness", () => {
  assert.deepEqual(validatedResourceIds(["yt-dlp", "../../unsafe", "yt-dlp", null, "uv"]), ["yt-dlp", "uv"]);
  assert.deepEqual(validatedResourceIds("yt-dlp"), []);
  const resources = [
    { id: "uv", version: "1", state: "ready" as const },
    { id: "yt-dlp", version: "1", state: "outdated" as const },
  ];
  assert.deepEqual(missingRequiredResources(["uv", "yt-dlp"], resources, []), []);
  assert.deepEqual(missingRequiredResources(["uv", "yt-dlp", "ffmpeg"], resources, ["uv"]), ["uv", "ffmpeg"]);
});


test("optional on-demand tools never block a task", () => {
  // yt-dlp has no system-tool finder by design, so it is permanently "missing"
  // on a healthy machine. Gating on it meant no task could ever start.
  const resources = [
    { id: "uv", version: "1", state: "ready" as const },
    { id: "ffmpeg", version: "1", state: "ready" as const },
    { id: "git", version: "1", state: "missing" as const, optional: true },
    { id: "yt-dlp", version: "1", state: "missing" as const, optional: true },
  ];

  assert.deepEqual(blockingResources(resources), []);
  assert.equal(isEnvironmentReady(resources), true);
});


test("a missing required resource still blocks", () => {
  const resources = [
    { id: "uv", version: "1", state: "missing" as const },
    { id: "git", version: "1", state: "missing" as const, optional: true },
  ];

  assert.deepEqual(
    blockingResources(resources).map((resource) => resource.id),
    ["uv"],
  );
  assert.equal(isEnvironmentReady(resources), false);
});

test("all missing required resources are retained for guidance", () => {
  const resources = [
    { id: "uv", version: "1", state: "missing" as const },
    { id: "ffmpeg", version: "1", state: "failed" as const },
    { id: "yt-dlp", version: "1", state: "missing" as const, optional: true },
  ];
  assert.deepEqual(blockingResources(resources).map((resource) => resource.id), ["uv", "ffmpeg"]);
});


test("installing a dependency immediately unblocks its resource", () => {
  const models = {
    id: "models",
    version: "on-demand",
    state: "missing" as const,
    optional: true,
    blocked_by: "uv",
  };
  const before = [
    { id: "uv", version: "1", state: "missing" as const },
    models,
  ];
  const after = [
    { id: "uv", version: "1", state: "ready" as const },
    models,
  ];

  assert.equal(unresolvedDependency(models, before), "uv");
  assert.equal(unresolvedDependency(models, after), "");
});
