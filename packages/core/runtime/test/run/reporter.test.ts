// What a program that opened an app hears of what went wrong in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedApp } from "@unpublished/contracts";
import { ProgramReporter } from "../../src/run/reporter.ts";

const appIn = (mode: string) => ({ mode: { mode } }) as unknown as LoadedApp; // Nothing else of it is used.
const names = { action: new Set(["ticket.create"]), job: new Set<string>(), plugin: new Set(["rest"]) };
const failure = { code: "database.failed", at: ["actions/ticket.ts:3:9"] };
const waiting = { code: "database.unavailable", message: "It is away.", where: [], fix: "start it." };

/** The entries of its log without their time, after each kind of trouble. */
function entriesIn(mode: string) {
  const entries: unknown[] = [];
  const target = {
    write(line: string) {
      const { time: _, ...entry } = JSON.parse(line);
      entries.push(entry);
    },
  };
  const reporter = new ProgramReporter(appIn(mode), { release: "1", names }, target);
  reporter.failure({ action: "ticket.create" }, failure);
  reporter.failure({ plugin: "rest" }, failure);
  reporter.failure({}, { at: "not known" });
  reporter.warnings([{ code: "security.key_not_kept", message: "a", where: [], fix: "b" } as never]);
  reporter.waiting(waiting as never);
  reporter.unknownProxy();
  return entries;
}

const all = [
  { level: "error", event: "action.failed", release: "1", action: "ticket.create", error: failure },
  { level: "error", event: "system.unexpected", release: "1", plugin: "rest", error: failure },
  { level: "error", event: "system.unexpected", release: "1", error: { at: "not known" } },
  { level: "warn", event: "run.warning", release: "1", error: { code: "security.key_not_kept", at: "not known" } },
  { level: "warn", event: "database.waiting", release: "1", error: { code: "database.unavailable", at: "not known" } },
  { level: "warn", event: "server.unknown_proxy", release: "1" },
];

test("each error, each warning and the waiting is an entry of the log, with its code and its place", () => {
  assert.deepEqual(entriesIn("production"), all);
});
