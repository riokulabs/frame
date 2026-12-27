// The count of the trial, without servers: a small trial in which all went well, and then one thing after another that did not.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  type EndedEntry,
  listFiles,
  type RequestKind,
  readLists,
  type SentEntry,
  type ServerEntry,
  type TrialLists,
} from "../support/lists.ts";
import { countTrial, type RowName } from "./count.ts";

/** Everything can be changed, unlike in the lists of a real trial. */
type Changeable<Value> = Value extends readonly (infer Item)[]
  ? Changeable<Item>[]
  : { -readonly [Key in keyof Value]: Value[Key] extends object ? Changeable<Value[Key]> : Value[Key] };
type Lists = { -readonly [Key in keyof TrialLists]: Changeable<TrialLists[Key]> };

const lowest = { notSaved: 1, answerLost: 1, letterRepeated: 1, jobRepeated: 1, readElsewhere: 1 };

const sent = (request: string, attempt: number, at: number, kind: RequestKind, about?: string): SentEntry => ({
  event: "sent",
  at,
  request,
  attempt,
  kind,
  ...(about !== undefined && { about }),
});
const ended = (
  request: string,
  attempt: number,
  at: number,
  server: string,
  more: Partial<EndedEntry>,
): EndedEntry => ({
  event: "ended",
  at,
  request,
  attempt,
  server,
  ...more,
});
const inspected: ServerEntry = {
  event: "inspected",
  at: 65_000,
  server: "one",
  connections: 0,
  transactions: 0,
  locks: 0,
};

/** Server "one" is killed at 5,000 and is ready again at 15,000. */
function goodTrial(): Lists {
  return {
    requests: [
      sent("r1", 1, 1000, "customer.create"),
      ended("r1", 1, 1010, "one", { status: 201, record: { id: "c1", version: 1 } }),
      sent("r2", 1, 1020, "project.create"),
      ended("r2", 1, 1030, "two", { status: 201, record: { id: "p1", version: 1 } }),
      sent("r3", 1, 1040, "project.create"),
      ended("r3", 1, 1050, "two", { status: 201, record: { id: "p2", version: 1 } }),
      sent("r4", 1, 1060, "invoice.create", "p1"),
      ended("r4", 1, 1070, "two", { status: 201, record: { id: "i1", version: 1 } }),
      sent("r5", 1, 1080, "invoice.send", "i1"),
      ended("r5", 1, 1090, "three", { status: 204 }),
      sent("r6", 1, 1100, "invoice.pay", "i1"),
      ended("r6", 1, 1110, "three", { status: 204 }),
      sent("r7", 1, 1120, "invoice.billLater", "p2"),
      ended("r7", 1, 1130, "three", { status: 204 }),
      sent("r12", 1, 1140, "customer.search"),
      ended("r12", 1, 1150, "one", { status: 200 }),
      sent("r13", 1, 1160, "customer.change", "c1"),
      ended("r13", 1, 1170, "two", { status: 200, record: { id: "c1", version: 2 } }),
      // Saved, and then the server was killed before it could answer.
      sent("r8", 1, 4990, "customer.change", "c1"),
      ended("r8", 1, 5001, "one", {}),
      sent("r8", 2, 6100, "customer.change", "c1"),
      ended("r8", 2, 6110, "two", { status: 200, record: { id: "c1", version: 3 } }),
      // Not saved, and then sent again with the ID that the sender has chosen.
      sent("r9", 1, 4995, "customer.create", "c2"),
      ended("r9", 1, 5002, "one", {}),
      sent("r9", 2, 6120, "customer.create", "c2"),
      ended("r9", 2, 6130, "two", { status: 201, record: { id: "c2", version: 1 } }),
      sent("r10", 1, 6200, "customer.read", "c1"),
      ended("r10", 1, 6210, "three", { status: 200, record: { id: "c1", version: 3 } }),
      { ...sent("r11", 1, 6220, "customer.create"), expectsRefusal: true },
      ended("r11", 1, 6230, "three", { status: 422, code: "input.invalid" }),
    ],
    letters: [
      { at: 4900, server: "one", job: "j1", invoice: "i1" },
      { at: 64_000, server: "two", job: "j1", invoice: "i1" },
    ],
    servers: [
      { event: "job started", at: 4950, server: "one", job: "j2", project: "p2" },
      { event: "killed", at: 5000, server: "one" },
      { event: "ready", at: 15_000, server: "one" },
      { event: "job started", at: 64_500, server: "two", job: "j2", project: "p2" },
      { ...inspected },
    ],
    stored: {
      customers: [
        { id: "c1", version: 3, name: "r8" },
        { id: "c2", version: 1, name: "r9" },
      ],
      projects: [
        { id: "p1", version: 1, name: "r2" },
        { id: "p2", version: 1, name: "r3" },
      ],
      invoices: [
        { id: "i1", version: 3, project: "p1", status: "paid" },
        { id: "i2", version: 1, project: "p2", status: "draft" },
      ],
      history: [
        { record: "c1", version: 1, at: 1005 },
        { record: "c1", version: 2, at: 1165 },
        { record: "c1", version: 3, at: 4999 },
        { record: "c2", version: 1, at: 6125 },
        { record: "p1", version: 1, at: 1025 },
        { record: "p2", version: 1, at: 1045 },
        { record: "i1", version: 1, at: 1065 },
        { record: "i1", version: 2, at: 1085 },
        { record: "i1", version: 3, at: 1105 },
        { record: "i2", version: 1, at: 64_510 },
      ],
      jobs: [],
      countedByApp: { customers: 2, projects: 2, invoices: 2 },
    },
  };
}

/** The entry of a list that has all of these values. */
function entryWith<Entry extends object>(list: readonly Entry[], values: object): Entry {
  const found = list.find((entry) => Object.entries(values).every(([key, value]) => Reflect.get(entry, key) === value));
  assert.ok(found, JSON.stringify(values));
  return found;
}
function endOf(requests: Lists["requests"], request: string, attempt = 1) {
  const found = entryWith(requests, { event: "ended", request, attempt });
  assert.ok(found.event === "ended");
  return found;
}
const without = <Entry extends object>(list: Entry[], values: object) =>
  void list.splice(list.indexOf(entryWith(list, values)), 1);
const wrongRows = (lists: TrialLists) =>
  countTrial(lists, lowest)
    .rows.filter(({ wrong }) => wrong > 0)
    .map(({ row }) => row);

test("a trial in which nothing was lost has passed, and says what was hit", () => {
  const { result, rows, hits } = countTrial(goodTrial(), lowest);
  assert.deepEqual({ result, hits }, { result: "passed", hits: lowest });
  assert.deepEqual(
    rows.filter(({ checked, wrong }) => checked === 0 || wrong > 0),
    [],
  );
});

test("what a killed server explains is no fault: another one that cannot answer yet, and a job that it takes back", () => {
  const lists = goodTrial();
  const { requests, servers } = lists;
  requests.splice(
    requests.indexOf(entryWith(requests, { event: "sent", request: "r8", attempt: 2 })),
    2,
    sent("r8", 2, 6100, "customer.change", "c1"),
    ended("r8", 2, 6102, "two", { status: 409, code: "request.in_progress" }),
    sent("r8", 3, 6105, "customer.change", "c1"),
    ended("r8", 3, 6110, "two", { status: 200, record: { id: "c1", version: 3 } }),
  );
  servers.push({ event: "error", at: 64_000, server: "two", code: "job.worker_lost" });
  assert.equal(countTrial(lists, lowest).result, "passed");
  // Without the kill before it, the same answer is one.
  requests.push(
    sent("r14", 1, 7000, "customer.read", "c2"),
    ended("r14", 1, 7001, "two", { status: 409, code: "request.in_progress" }),
    sent("r14", 2, 7100, "customer.read", "c2"),
    ended("r14", 2, 7101, "two", { status: 200, record: { id: "c2", version: 1 } }),
  );
  assert.deepEqual(wrongRows(lists), ["only the killed server fails"]);
});

test("the clock of the app may be a little behind or ahead, and it stays clear which attempt has saved a change", () => {
  const lists = goodTrial();
  entryWith(lists.stored.history, { record: "c2" }).at = 6095; // The second attempt was sent at 6,120.
  entryWith(lists.stored.history, { record: "c1", version: 3 }).at = 5016; // The first one broke off at 5,001.
  const { result, hits } = countTrial(lists, lowest);
  assert.deepEqual({ result, hits }, { result: "passed", hits: lowest });
});

test("what a server does right after the kill was written down still belongs to that kill", () => {
  const lists = goodTrial();
  entryWith(lists.letters, { server: "one" }).at = 5002;
  Object.assign(entryWith(lists.servers, { event: "job started", server: "one" }), { at: 5001 });
  const { result, hits } = countTrial(lists, lowest);
  assert.deepEqual({ result, hits }, { result: "passed", hits: lowest });
});

test("each thing that went wrong is found by the row that is meant for it", () => {
  const faults: Readonly<Record<string, readonly [change: (lists: Lists) => void, rows: readonly RowName[]]>> = {
    "a request without an end": [
      ({ requests }) => without(requests, { event: "ended", request: "r10" }),
      ["every request has an end"],
    ],
    "a request that was given up": [
      ({ requests }) => {
        Object.assign(endOf(requests, "r10"), { status: 409, code: "request.in_progress" });
      },
      ["every request has an end", "only the killed server fails"],
    ],
    "an answer that came only after a minute": [
      ({ requests, stored }) => {
        entryWith(requests, { event: "sent", request: "r9", attempt: 2 }).at = 64_996;
        endOf(requests, "r9", 2).at = 64_999;
        entryWith(stored.history, { record: "c2" }).at = 64_998;
      },
      ["every request has an end"],
    ],
    "a server that lives and gives no answer": [
      ({ requests }) => {
        endOf(requests, "r8", 1).server = "three";
      },
      ["only the killed server fails"],
    ],
    "a server that lives and takes too long": [
      ({ requests }) => {
        endOf(requests, "r12").at = 6200;
        endOf(requests, "r12").server = "two";
      },
      ["only the killed server fails"],
    ],
    "a repeat that waits for long at a living server, and then hears that it has to ask again": [
      ({ requests }) => {
        const end = endOf(requests, "r8", 2);
        const { status, record } = end;
        Object.assign(end, { at: 36_100, status: 409, code: "request.in_progress", record: undefined });
        requests.push(
          sent("r8", 3, 36_200, "customer.change", "c1"),
          ended("r8", 3, 36_210, "two", { status, record } as Partial<EndedEntry>),
        );
        entryWith(requests, { event: "sent", request: "r10" }).at = 36_300;
        endOf(requests, "r10").at = 36_310;
      },
      ["only the killed server fails"],
    ],
    "a wrong request that is accepted": [
      ({ requests }) => {
        Object.assign(endOf(requests, "r11"), {
          status: 201,
          code: undefined,
          record: { id: "c2", version: 1 },
        });
      },
      ["every request has an end", "each new record is there once", "each answer is about the right record"],
    ],
    "a repeated request that gets another record": [
      ({ requests }) => {
        endOf(requests, "r9", 2).record = { id: "c1", version: 1 };
      },
      ["each answer is about the right record", "each new record is there once"],
    ],
    "a repeated request that gets another status": [
      ({ requests }) => {
        endOf(requests, "r9", 2).status = 200;
      },
      ["a repeated request gets the first answer"],
    ],
    "a confirmed record that is not there": [
      ({ stored }) => {
        without(stored.projects, { id: "p1" });
        stored.countedByApp.projects = 1;
      },
      ["each new record is there once", "the history has each change once"],
    ],
    "a record that was saved twice": [
      ({ stored }) => {
        stored.customers.push({ id: "c3", version: 1, name: "r9" });
        stored.history.push({ record: "c3", version: 1, at: 4999 });
        stored.countedByApp.customers = 3;
      },
      ["each new record is there once"],
    ],
    "a record of a refused request": [
      ({ stored }) => {
        stored.customers.push({ id: "c3", version: 1, name: "r11" });
        stored.history.push({ record: "c3", version: 1, at: 6225 });
        stored.countedByApp.customers = 3;
      },
      ["each new record is there once", "a refused request saves nothing"],
    ],
    "a last change that is gone": [
      ({ stored }) => {
        entryWith(stored.customers, { id: "c1" }).name = "r13";
      },
      ["each confirmed change is there once"],
    ],
    "a change in the middle that is gone": [
      ({ requests, stored }) => {
        endOf(requests, "r8", 2).record = { id: "c1", version: 2 };
        endOf(requests, "r10").record = { id: "c1", version: 2 };
        entryWith(stored.customers, { id: "c1" }).version = 2;
        without(stored.history, { record: "c1", version: 2 });
        entryWith(stored.history, { record: "c1", version: 3 }).version = 2;
      },
      ["each confirmed change is there once", "who saved something reads it everywhere"],
    ],
    "a change that was saved twice": [
      ({ stored }) => {
        entryWith(stored.customers, { id: "c1" }).version = 4;
        stored.history.push({ record: "c1", version: 4, at: 5105 });
      },
      ["each confirmed change is there once"],
    ],
    "a payment that is gone": [
      ({ stored }) => {
        Object.assign(entryWith(stored.invoices, { id: "i1" }), { status: "open", version: 2 });
        without(stored.history, { record: "i1", version: 3 });
      },
      ["each confirmed change is there once", "a letter for each payment, and no other"],
    ],
    "an older version from another server": [
      ({ requests }) => {
        endOf(requests, "r10").record = { id: "c1", version: 2 };
      },
      ["who saved something reads it everywhere"],
    ],
    "a version that never was": [
      ({ requests }) => {
        endOf(requests, "r10").record = { id: "c1", version: 9 };
      },
      ["who saved something reads it everywhere"],
    ],
    "a read that answers with another customer": [
      ({ requests }) => {
        endOf(requests, "r10").record = { id: "c2", version: 3 };
      },
      ["each answer is about the right record"],
    ],
    "two new projects whose answers were mixed up": [
      ({ requests }) => {
        endOf(requests, "r2").record = { id: "p2", version: 1 };
        endOf(requests, "r3").record = { id: "p1", version: 1 };
      },
      ["each answer is about the right record"],
    ],
    "an invoice of another project": [
      ({ requests }) => {
        Object.assign(entryWith(requests, { event: "sent", request: "r4" }), { about: "p2" });
      },
      ["each answer is about the right record"],
    ],
    "a change without its entry in the history": [
      ({ stored }) => without(stored.history, { record: "p1" }),
      ["the history has each change once"],
    ],
    "an entry in the history that is there twice": [
      ({ stored }) => void stored.history.push({ record: "p1", version: 1, at: 1025 }),
      ["the history has each change once"],
    ],
    "a payment without a letter": [
      ({ letters }) => void letters.splice(0),
      ["a letter for each payment, and no other"],
    ],
    "a letter for an invoice that nobody has paid": [
      ({ letters }) => void letters.push({ at: 5000, server: "two", job: "j3", invoice: "i2" }),
      ["a letter for each payment, and no other"],
    ],
    "a key that changes when the job is repeated": [
      ({ letters }) => {
        entryWith(letters, { at: 64_000 }).job = "j3";
      },
      ["a letter for each payment, and no other"],
    ],
    "a bill that was written twice": [
      ({ stored }) => {
        stored.invoices.push({ id: "i3", version: 1, project: "p2", status: "draft" });
        stored.history.push({ record: "i3", version: 1, at: 4960 });
        stored.countedByApp.invoices = 3;
      },
      ["each bill is written once"],
    ],
    "a bill that was never written": [
      ({ stored }) => {
        without(stored.invoices, { id: "i2" });
        without(stored.history, { record: "i2" });
        stored.countedByApp.invoices = 1;
      },
      ["each bill is written once"],
    ],
    "a job that runs again only after more than two minutes": [
      ({ letters }) => {
        entryWith(letters, { at: 64_000 }).at = 125_001;
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a job that runs again too late, and its server was killed once more before": [
      ({ letters, servers }) => {
        entryWith(letters, { at: 64_000 }).at = 300_000;
        servers.push(
          { event: "killed", at: 299_000, server: "one" },
          { event: "ready", at: 309_000, server: "one" },
          { ...inspected, at: 359_000 },
        );
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a letter that two living servers sent while another one was killed": [
      ({ letters }) => {
        entryWith(letters, { at: 4900 }).server = "three";
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a job that another server takes while the killed one still holds it": [
      ({ letters }) => {
        entryWith(letters, { at: 64_000 }).at = 6100;
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a letter that came first after an hour": [
      ({ letters }) => {
        letters.splice(0, 2, { at: 3_600_000, server: "two", job: "j1", invoice: "i1" });
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a server that never comes back": [
      ({ servers }) => without(servers, { event: "ready" }),
      ["a killed server comes back"],
    ],
    "a job that runs twice although no server was killed": [
      ({ servers }) => {
        Object.assign(entryWith(servers, { event: "job started", server: "one" }), { server: "three" });
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a bill whose job no server has begun": [
      ({ servers }) => {
        without(servers, { event: "job started" });
        without(servers, { event: "job started" });
      },
      ["each job runs soon, also if its server was killed"],
    ],
    "a job that is left": [
      ({ stored }) => void stored.jobs.push({ id: "j9", name: "invoice.sendReceipt", state: "waiting" }),
      ["no job is left"],
    ],
    "a lock of a killed server": [
      ({ servers }) => {
        Object.assign(entryWith(servers, { event: "inspected" }), { locks: 1 });
      },
      ["nothing of a killed server is left"],
    ],
    "a killed server that nobody has inspected": [
      ({ servers }) => without(servers, { event: "inspected" }),
      ["nothing of a killed server is left"],
    ],
    "an error in the log": [
      ({ servers }) => void servers.push({ event: "error", at: 6000, server: "two", code: "system.unexpected" }),
      ["no server has an error in its log"],
    ],
    "a lost job that no kill explains": [
      ({ servers }) => void servers.push({ event: "error", at: 4000, server: "two", code: "job.worker_lost" }),
      ["no server has an error in its log"],
    ],
    "a lost job right after a kill, while the killed server still holds it": [
      ({ servers }) => void servers.push({ event: "error", at: 5100, server: "two", code: "job.worker_lost" }),
      ["no server has an error in its log"],
    ],
    "an app that shows fewer records than there are": [
      ({ stored }) => {
        stored.countedByApp.customers = 1;
      },
      ["the app shows as many records as the database has"],
    ],
    "an answer to a request that nobody sent": [
      ({ requests }) => void requests.push(ended("r99", 1, 7000, "two", { status: 200 })),
      ["the lists fit together"],
    ],
    "a request that was repeated at once": [
      ({ requests }) => {
        entryWith(requests, { event: "sent", request: "r8", attempt: 2 }).at = 5100;
      },
      ["the lists fit together"],
    ],
    "a change that was saved between two attempts": [
      ({ stored }) => {
        entryWith(stored.history, { record: "c2" }).at = 5560;
      },
      ["the lists fit together"],
    ],
    "two changes of one customer at the same time": [
      ({ requests }) => {
        endOf(requests, "r13").at = 4991;
      },
      ["the lists fit together"],
    ],
  };
  for (const [what, [change, rows]] of Object.entries(faults)) {
    const lists = goodTrial();
    change(lists);
    assert.deepEqual(wrongRows(lists).toSorted(), rows.toSorted(), what);
    assert.equal(countTrial(lists, lowest).result, "failed", what);
  }
});

test("a trial that hit too little has shown nothing, whatever its rows say", () => {
  for (const kind of Object.keys(lowest) as (keyof typeof lowest)[]) {
    assert.equal(countTrial(goodTrial(), { ...lowest, [kind]: 2 }).result, "not shown", kind);
  }
  const withoutRefusal = goodTrial();
  withoutRefusal.requests = withoutRefusal.requests.filter(({ request }) => request !== "r11");
  assert.equal(countTrial(withoutRefusal, lowest).result, "not shown", "a row that had nothing to look at");
});

test("a wrong row shows which records and requests to look at, ten at most", () => {
  const lists = goodTrial();
  for (let index = 0; index < 12; index += 1) {
    lists.stored.jobs.push({ id: `left${index}`, name: "invoice.sendReceipt", state: "failed", code: "job.timeout" });
  }
  const row = countTrial(lists, lowest).rows.find(({ wrong }) => wrong > 0);
  assert.equal(row?.wrong, 12);
  assert.equal(row?.examples.length, 10);
  assert.equal(row?.examples[0], "invoice.sendReceipt left0 is failed with job.timeout");
});

test("the lists are read from their files, and one that was not written to its end is refused", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "trial-lists-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const { stored, ...lists } = goodTrial();
  const linesOf = (entries: readonly object[]) => entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  for (const name of ["requests", "letters", "servers"] as const) {
    writeFileSync(join(folder, listFiles[name]), linesOf(lists[name]));
  }
  writeFileSync(join(folder, listFiles.stored), JSON.stringify(stored));
  assert.deepEqual(readLists(folder), goodTrial());
  writeFileSync(join(folder, listFiles.letters), `${linesOf(lists.letters)}{"at":1`);
  assert.throws(() => readLists(folder), { message: /^letters\.jsonl: the last line is not complete/ });
  writeFileSync(join(folder, listFiles.letters), `{"at":1\n`);
  assert.throws(() => readLists(folder), { message: "letters.jsonl, line 1: this is no JSON." });
});
