// The count of the trial, without servers: a small trial in which all went well, and then one thing after another that did not.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EndedEntry, RequestKind, SentEntry, ServerEntry, TrialLists } from "../support/lists.ts";
import { errorIn } from "../support/log-error.ts";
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
      // A read saves nothing, so what the server broke off is no answer that was lost after a change.
      sent("r14", 1, 4996, "customer.read", "c1"),
      ended("r14", 1, 5003, "one", {}),
      sent("r14", 2, 6140, "customer.read", "c1"),
      ended("r14", 2, 6150, "two", { status: 200, record: { id: "c1", version: 3 } }),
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

test("the clock of the app may be a little behind or ahead, and it stays clear which attempt has saved a change", () => {
  const lists = goodTrial();
  entryWith(lists.stored.history, { record: "c2" }).at = 6095; // The second attempt was sent at 6,120.
  entryWith(lists.stored.history, { record: "c1", version: 3 }).at = 5016; // The first one broke off at 5,001.
  const { result, hits } = countTrial(lists, lowest);
  assert.deepEqual({ result, hits }, { result: "passed", hits: lowest });
});

test("what was lost, done twice or shown to the wrong one is found, each by its own row", () => {
  const faults: Readonly<Record<string, readonly [change: (lists: Lists) => void, rows: readonly RowName[]]>> = {
    "a repeated request that gets another record": [
      ({ requests }) => {
        endOf(requests, "r9", 2).record = { id: "c1", version: 1 };
      },
      ["each answer is about the right record", "each new record is there once"],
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
    "a change that was saved twice": [
      ({ stored }) => {
        entryWith(stored.customers, { id: "c1" }).version = 4;
        stored.history.push({ record: "c1", version: 4, at: 5105 });
      },
      ["each confirmed change is there once"],
    ],
    "an older version from another server": [
      ({ requests }) => {
        endOf(requests, "r10").record = { id: "c1", version: 2 };
      },
      ["who saved something reads it everywhere"],
    ],
    "a read that answers with another customer": [
      ({ requests }) => {
        endOf(requests, "r10").record = { id: "c2", version: 3 };
      },
      ["each answer is about the right record"],
    ],
    "a payment without a letter": [
      ({ letters }) => void letters.splice(0),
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

test("an error in the log of a server counts also without a code, as the code of an app throws it", () => {
  const at = { at: ["routes/x.ts:1:1"] };
  const entries = [
    { level: "error", event: "system.unexpected", error: at },
    { level: "error", event: "app.not_awaited", error: at },
    { level: "warn", event: "job.failed_try", error: { code: "job.worker_lost" } },
    { level: "warn", event: "run.warning", error: { code: "route.for_all_members" } },
    { level: "info", event: "server.listening", values: { port: 3000 } },
  ];
  assert.deepEqual(
    entries.map((entry) => errorIn(entry)),
    ["system.unexpected", "app.not_awaited", "job.worker_lost", undefined, undefined],
  );
});
