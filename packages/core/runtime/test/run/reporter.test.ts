// What a program that opened an app hears of what went wrong in it.
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";
import type { LoadedApp } from "@unpublished/contracts";
import { type LogTarget, ProgramReporter } from "../../src/run/reporter.ts";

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
  reporter.waiting({ ...waiting, serverCode: "28P01" } as never, 61);
  reporter.waiting({ ...waiting, serverCode: "no password for ana" } as never, 121);
  reporter.unknownProxy();
  reporter.signFailure("database.unavailable");
  reporter.nightProblem({ work: "months", reason: "held", code: "database.failed", months: 2 });
  reporter.nightProblem({ work: "old_keys", reason: "not_allowed", code: "database.failed" });
  reporter.nightProblem({ work: "old_trash", reason: "other", code: "database.failed" });
  reporter.nightProblem({
    waiting: [
      { table: "sys_change", month: "202511" },
      { table: "sys_commit", month: "202510" },
    ],
  });
  reporter.slowClock(700.4);
  reporter.manyConnections({ together: 110, allowed: 97 });
  reporter.namesOff();
  reporter.damagedKey("019b0000-0000-7000-8000-0000000000aa");
  reporter.keysFailure("database.failed");
  reporter.mustStop({ ...waiting, code: "migration.release_too_old" } as never);
  reporter.mustStop({ ...waiting, code: "workspace.list_elsewhere" } as never);
  reporter.unknownSender();
  return entries;
}

const all = [
  { level: "error", event: "action.failed", release: "1", action: "ticket.create", error: failure },
  { level: "error", event: "system.unexpected", release: "1", plugin: "rest", error: failure },
  { level: "error", event: "system.unexpected", release: "1", error: { at: "not known" } },
  { level: "warn", event: "run.warning", release: "1", error: { code: "security.key_not_kept", at: "not known" } },
  ...[{ values: { serverCode: "28P01", seconds: 61 } }, { values: { seconds: 121 }, leftOut: 1 }].map((more) => ({
    ...{ level: "warn", event: "database.waiting", release: "1", ...more },
    error: { code: "database.unavailable", at: "not known" },
  })),
  { level: "warn", event: "server.unknown_proxy", release: "1" },
  {
    level: "warn",
    event: "database.sign_failed",
    release: "1",
    error: { code: "database.unavailable", at: "not known" },
  },
  {
    ...{ level: "warn", event: "database.few_months", release: "1" },
    ...{ values: { reason: "held", months: 2 }, error: { code: "database.failed", at: "not known" } },
  },
  {
    ...{ level: "warn", event: "database.old_keys_kept", release: "1" },
    ...{ values: { reason: "not_allowed" }, error: { code: "database.failed", at: "not known" } },
  },
  {
    ...{ level: "warn", event: "database.old_trash_kept", release: "1" },
    ...{ values: { reason: "other" }, error: { code: "database.failed", at: "not known" } },
  },
  {
    ...{ level: "warn", event: "database.old_months_waiting", release: "1" },
    values: { months: 2, first: 202510, last: 202511 },
  },
  { level: "warn", event: "database.slow_clock", release: "1", values: { duration_ms: 700 } },
  {
    ...{ level: "warn", event: "database.many_connections", release: "1" },
    values: { connections: 110, allowed: 97 },
  },
  { level: "warn", event: "database.names_off", release: "1" },
  {
    ...{ level: "error", event: "database.damaged_token_key", release: "1" },
    values: { key: "019b0000-0000-7000-8000-0000000000aa" },
  },
  {
    ...{ level: "warn", event: "database.keys_not_read", release: "1" },
    error: { code: "database.failed", at: "not known" },
  },
  { level: "error", event: "app.release_too_old", release: "1" },
  { level: "error", event: "app.list_elsewhere", release: "1" },
  { level: "error", event: "server.sender_unknown", release: "1" },
];

test("each error, each warning and the waiting is an entry of the log, with its code and its place", () => {
  assert.deepEqual(entriesIn("production"), all);
});

/** How many of 20,000 entries reach a log that takes none of them for now. Each has more than 500 letters. */
function writtenTo(target: LogTarget): number {
  let written = 0;
  const counted: LogTarget = {
    get writableLength() {
      return target.writableLength ?? 0;
    },
    write(line) {
      written += 1;
      return target.write(line);
    },
  };
  const reporter = new ProgramReporter(appIn("production"), { release: "1", names }, counted);
  const long = { code: "database.failed", at: [`actions/${"a".repeat(500)}.ts:3:9`] };
  for (let count = 0; count < 20_000; count += 1) {
    reporter.failure({}, long);
  }
  return written;
}

test("a log that is slower than the app does not fill the memory: what is too much is left out", () => {
  const slow = writtenTo({ write: () => new Promise(() => {}) });
  assert.ok(slow > 1_000 && slow < 20_000, `${slow} entries wait`);
  const stream = new Writable({ write: () => {} });
  const waiting = writtenTo(stream);
  assert.ok(waiting > 1_000 && waiting < 20_000, `${waiting} entries wait`);
});

test("(S) the log names the job and the field of a hidden record, and only names that the app has", () => {
  const lines: string[] = [];
  const known = { ...names, job: new Set(["ticket.tell"]), field: new Set(["ticket"]) };
  const reporter = new ProgramReporter(
    appIn("production"),
    { release: "1", names: known },
    { write: (line: string) => lines.push(line) },
  );
  const cause = { what: "gave the job ticket.tell a record", fix: "hand over another one" };
  reporter.failure({ action: "ticket.create" }, failure, { ...cause, job: "ticket.tell", field: "ticket" });
  reporter.failure({ action: "ticket.create" }, failure, { ...cause, job: "ana@example.com", field: "a value" });
  reporter.jobsBrokenOff("ticket.tell", 2);
  reporter.requestsBrokenOff({ requests: 2, actions: { "ticket.create": 1, "ana@example.com": 1 } });
  const [named, unknown, broken, cut] = lines.map((line) => JSON.parse(line));
  const { time: _, ...entry } = cut;
  assert.deepEqual(entry, {
    ...{ level: "warn", event: "server.broken_off", release: "1" },
    ...{ actions: { "ticket.create": 1 }, values: { requests: 2 } },
  });
  assert.deepEqual([broken.event, broken.job, broken.values], ["job.broken_off", "ticket.tell", { jobs: 2 }]);
  assert.deepEqual(
    [named.job, named.field, unknown.job, unknown.field],
    ["ticket.tell", "ticket", undefined, undefined],
  );
  assert.doesNotMatch(lines.join(), /gave the job|example|a value/u);
});

test("a request that was refused is an entry in production alone", () => {
  const entriesOf = (mode: "development" | "production") => {
    const lines: string[] = [];
    const output = { write: (line: string) => lines.push(line) };
    const reporter = new ProgramReporter(appIn(mode), { release: "1", names }, output);
    reporter.refused("access.denied", { plugin: "rest", request: "a".repeat(32) });
    return lines.map((line) => ({ ...JSON.parse(line), time: "" }));
  };
  assert.deepEqual(entriesOf("production"), [
    { ...{ time: "", level: "info", event: "access.denied", release: "1" }, request: "a".repeat(32), plugin: "rest" },
  ]);
  assert.deepEqual(entriesOf("development"), []);
});
