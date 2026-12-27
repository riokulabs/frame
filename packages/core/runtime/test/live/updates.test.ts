// All pages of a server: who is asked about together, and what a fault of one route writes into the log.
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { SavedChange } from "@unpublished/database";
import { type MayHear, makeLiveUpdates } from "../../src/live/live.ts";

const change: SavedChange = {
  ...{ workspaceId: "acme", collection: "app.col_invoice", record: "a", version: 1, kind: "update" },
  ...{ fields: [], commit: "", savedAt: Date.now() },
};

test("all pages of a company are looked at together, and a fault that all of them have is told once for each route", async (t) => {
  const looks: string[] = [];
  const told: string[] = [];
  let saved: readonly SavedChange[] = [];
  const live = makeLiveUpdates({
    ask: async ({ workspaceIds }) => saved.filter(({ workspaceId }) => workspaceIds.includes(workspaceId)),
    clock: { ready: async () => {}, now: () => new Date() },
    outside: (run) => run(),
    async look({ workspaceId, works }) {
      looks.push(`${workspaceId} ${works.length}`);
      await Promise.all(works.map((work) => work()));
    },
    onFailure: () => assert.fail(),
  });
  t.after(() => live.stop());
  const pageOf = async (company: string, route: string) => {
    const reader = live
      .open(company, { route, ask: () => Promise.reject(new Error("broken")), failed: () => told.push(route) })
      .getReader();
    await reader.read();
    return reader.read();
  };
  const pages = [
    pageOf("acme", "GET /a"),
    pageOf("acme", "GET /a"),
    pageOf("acme", "GET /b"),
    pageOf("birch", "GET /a"),
  ];
  await setTimeout(100);
  saved = [change, { ...change, workspaceId: "birch" }];
  assert.ok((await Promise.all(pages)).every(({ done }) => done));
  assert.deepEqual(
    [looks.toSorted(), told.toSorted()],
    [
      ["acme 3", "birch 1"],
      ["GET /a", "GET /b"],
    ],
  );
});

test("a stop breaks off a look that runs and waits for its end, and its page ends once", async () => {
  const steps: string[] = [];
  let saved: readonly SavedChange[] = [];
  const begun = Promise.withResolvers<void>();
  const live = makeLiveUpdates({
    ask: async () => saved,
    clock: { ready: async () => {}, now: () => new Date() },
    outside: (run) => run(),
    async look({ works, signal }) {
      const brokenOff = once(signal, "abort");
      const all = Promise.all(works.map((work) => work()));
      begun.resolve();
      await brokenOff;
      steps.push("broken off");
      answer.resolve({ says: "yes", heard: [{ id: "a", version: 1 }] });
      await all;
      steps.push("look over");
      throw new Error("broken off");
    },
    onFailure: () => assert.fail(),
  });
  const answer = Promise.withResolvers<MayHear>();
  const reader = live
    .open("acme", { route: "GET /a", ask: () => answer.promise, failed: () => assert.fail() })
    .getReader();
  await reader.read();
  const next = reader.read();
  saved = [change];
  await begun.promise;
  live.end();
  assert.equal((await next).done, true);
  await live.stop();
  steps.push("stopped");
  assert.deepEqual(steps, ["broken off", "look over", "stopped"]);
});
