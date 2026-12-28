// The count of a day, without servers: a small trial in which all went well, although a server stood still, and then one thing after
// another that did not.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EndedEntry, FaultEntry, LetterEntry, RequestKind, SentEntry, ServerEntry } from "../support/lists.ts";
import { countDay, type DayLists, type Lowest } from "./count.ts";
import type { StoredEntry } from "./records.ts";
import type { RowName } from "./rows.ts";

const minute = 60_000;
const lowest: Lowest = {
  sameVersion: 1,
  companiesCompared: 1,
  eitherOne: 1,
  jobRepeated: 1,
  faults: { "standing still": 1 },
};

type Told = Partial<Omit<EndedEntry, "event" | "at" | "request" | "attempt" | "server">>;
interface Asked extends Partial<Omit<SentEntry, "event">> {
  readonly request: string;
  readonly kind: RequestKind;
  readonly at: number;
}
/** One attempt that took 10 milliseconds. Ana asks, in the company Acme. */
const asks = (server: string, { attempt = 1, ...asked }: Asked, told: Told, took = 10): [SentEntry, EndedEntry] => [
  { event: "sent", attempt, company: "acme", member: "ana", ...asked },
  { event: "ended", at: asked.at + took, request: asked.request, attempt, server, companies: ["acme"], ...told },
];
const customer = (version: number, id = "c1"): Told => ({ status: 200, record: { id, version } });

/** Server "one" stands still from second 100 to 190, in the middle of `late`. Server "two" has done its job meanwhile. */
function goodDay() {
  const requests = [
    ...asks("one", { request: "new", kind: "customer.create", at: 1000 }, { ...customer(1), status: 201 }),
    ...asks("two", { request: "p", kind: "project.create", at: 2000 }, { ...customer(1, "p1"), status: 201 }),
    ...asks("two", { request: "q", kind: "project.create", at: 2100 }, { ...customer(1, "p2"), status: 201 }),
    ...asks(
      "two",
      { request: "i", kind: "invoice.create", about: "p1", at: 3000 },
      { ...customer(1, "i1"), status: 201 },
    ),
    ...asks("two", { request: "send", kind: "invoice.send", about: "i1", at: 4000 }, { status: 204 }),
    ...asks("two", { request: "pay", kind: "invoice.pay", about: "i1", at: 5000 }, { status: 204 }),
    ...asks("two", { request: "bill", kind: "invoice.billLater", about: "p2", at: 90_000 }, { status: 204 }),
    ...asks("one", { request: "find", kind: "customer.search", at: 91_000 }, { status: 200 }),
    // Ana and Ben change the first version at the same time.
    ...asks("one", { request: "ana", kind: "customer.change", about: "c1", from: 1, at: 92_000 }, customer(2)),
    ...asks(
      "two",
      { request: "ben", kind: "customer.change", about: "c1", from: 1, member: "ben", at: 92_020 },
      { status: 412, code: "data.version_conflict" },
    ),
    ...asks(
      "two",
      { request: "wrong", kind: "customer.create", at: 93_000, expectsRefusal: true },
      { status: 422, code: "input.invalid" },
    ),
    // The first attempt is stuck, and saves once the server goes on. Until then nobody can say what became of it.
    ...asks("one", { request: "late", kind: "customer.change", about: "c1", at: 99_990 }, {}, 35_000),
    ...asks(
      "two",
      { request: "late", kind: "customer.change", about: "c1", attempt: 2, at: 161_000 },
      { status: 409, code: "request.in_progress" },
    ),
    ...asks("two", { request: "late", kind: "customer.change", about: "c1", attempt: 3, at: 191_000 }, customer(3)),
    ...asks("two", { request: "read", kind: "customer.read", about: "c1", at: 192_000 }, customer(3)),
  ];
  const letters: LetterEntry[] = [{ at: 5100, server: "two", job: "j1", invoice: "i1" }];
  const servers: ServerEntry[] = [
    { event: "job started", at: 95_100, server: "one", job: "j2", project: "p2" },
    { event: "job started", at: 160_000, server: "two", job: "j2", project: "p2" },
    // Server "one" goes on where it was.
    { event: "job started", at: 190_050, server: "one", job: "j2", project: "p2" },
  ];
  const faults: FaultEntry[] = [{ kind: "standing still", at: 100_000, until: 190_000, servers: ["one"] }];
  const records: StoredEntry[] = [
    { type: "customer", id: "c1", version: 3, name: "late", company: "acme" },
    { type: "project", id: "p1", version: 1, name: "p", company: "acme" },
    { type: "project", id: "p2", version: 1, name: "q", company: "acme" },
    { type: "invoice", id: "i1", version: 3, project: "p1", status: "paid", company: "acme" },
    { type: "invoice", id: "i2", version: 1, project: "p2", status: "draft", company: "acme" },
  ];
  const history = [
    { record: "c1", version: 1, at: 1005, by: "ana" },
    { record: "c1", version: 2, at: 92_005, by: "ana" },
    { record: "c1", version: 3, at: 190_010, by: "ana" },
    { record: "i1", version: 1, at: 3005, by: "ana" },
    { record: "i1", version: 2, at: 4005, by: "ana" },
    { record: "i1", version: 3, at: 5005, by: "ana" },
    { record: "i2", version: 1, at: 160_100 },
    { record: "p1", version: 1, at: 2005, by: "ana" },
    { record: "p2", version: 1, at: 2105, by: "ana" },
  ];
  const countedByApp = { customers: 1, projects: 2, invoices: 2 };
  return { requests, letters, servers, faults, records, history, jobs: [], countedByApp };
}

/** The rows with a mistake, each with the hours in which it was. */
const mistakes = (lists: DayLists) =>
  countDay(lists, lowest)
    .rows.filter(({ wrong }) => wrong > 0)
    .map(({ row, hours }): [RowName, object] => [row, hours]);

test("S-055.1 a server that stood still goes on with a job that another one has done, and that is no mistake, but two bills are", () => {
  const { result, hits } = countDay(goodDay(), lowest);
  assert.equal(result, "passed", JSON.stringify(mistakes(goodDay())));
  assert.deepEqual([hits.eitherOne, hits.jobRepeated, hits.changeLost], [1, 2, 0]);

  const twice = goodDay();
  twice.records.push({ type: "invoice", id: "i3", version: 1, project: "p2", status: "draft", company: "acme" });
  twice.history.splice(7, 0, { record: "i3", version: 1, at: 190_060 });
  twice.countedByApp.invoices = 3;
  assert.deepEqual(mistakes(twice), [["each bill is written once", { 0: 1 }]]);

  // The server that had sent the letter stands still 95 seconds later. That is no reason to send it again.
  const again = goodDay();
  again.letters[0] = { at: 5100, server: "one", job: "j1", invoice: "i1" };
  again.letters.push({ at: 160_000, server: "two", job: "j1", invoice: "i1" });
  assert.deepEqual(mistakes(again), [["each job runs soon, and again only after a fault", { 0: 1 }]]);
});

test("S-055.1 a fault excuses no wrong answer, no request that hangs at a dead server, and no server that it does not hit", () => {
  const allowed = "only what a fault allows goes wrong" as const;
  const missing = goodDay();
  const read: Asked = { request: "x", kind: "customer.read", about: "c1", at: 150_000 };
  missing.requests.push(...asks("one", read, { status: 404, code: "data.not_found" }));
  assert.deepEqual(mistakes(missing), [
    ["every request has an end", { 0: 1 }],
    [allowed, { 0: 1 }],
  ]);

  // Nobody has to wait for a server that is dead.
  const hung = goodDay();
  const find: Asked = { request: "z", kind: "customer.search", at: 300_500 };
  hung.requests.push(
    ...asks("three", find, {}, 35_000),
    ...asks("two", { ...find, attempt: 2, at: 336_600 }, { status: 200 }),
  );
  hung.servers.push(
    { event: "killed", at: 300_000, server: "three" },
    { event: "ready", at: 312_000, server: "three" },
  );
  hung.servers.push({ event: "inspected", at: 360_000, server: "three", connections: 0, transactions: 0, locks: 0 });
  assert.deepEqual(mistakes(hung), [["nobody waits too long, also in a fault", { 0: 1 }]]);

  for (const code of ["system.busy", "system.outcome_unknown"]) {
    const healthy = goodDay();
    const change: Asked = { request: "y", kind: "project.create", at: 150_000 };
    healthy.requests.push(...asks("two", change, { status: 503, code }));
    healthy.requests.push(
      ...asks("two", { ...change, attempt: 2, at: 150_100 }, { status: 201, record: { id: "p3" } }),
    );
    healthy.records.push({ type: "project", id: "p3", version: 1, name: "y", company: "acme" });
    healthy.history.push({ record: "p3", version: 1, at: 150_105, by: "ana" });
    healthy.countedByApp.projects = 3;
    assert.deepEqual(mistakes(healthy), [[allowed, { 0: 1 }]], code);
  }

  // Also if a fault broke off an attempt before: this server has a database that answers.
  const unknown = goodDay();
  unknown.requests = unknown.requests.map((entry) =>
    entry.event === "ended" && entry.request === "late" && entry.attempt === 2
      ? { ...entry, status: 503, code: "system.outcome_unknown" }
      : entry,
  );
  assert.deepEqual(mistakes(unknown), [[allowed, { 0: 1 }]]);
});

test("S-055.1 two people change the same version, and both hear yes: one of the changes is lost, and that is found", () => {
  const lists = goodDay();
  lists.requests = lists.requests.map((entry) =>
    entry.event === "ended" && entry.request === "ben" ? { ...entry, ...customer(2), code: "" } : entry,
  );
  assert.deepEqual(mistakes(lists), [["of several who change one version, one hears yes", { 0: 1 }]]);
});

test("(S) S-055.1 an answer with another company, and a history that names another person, are found", () => {
  const lists = goodDay();
  lists.requests = lists.requests.map((entry) =>
    entry.event === "ended" && entry.request === "find" ? { ...entry, companies: ["acme", "birch"] } : entry,
  );
  lists.history = lists.history.map((entry) => (entry.version === 2 ? { ...entry, by: "ben" } : entry));
  assert.deepEqual(mistakes(lists), [
    ["nobody sees another company", { 0: 1 }],
    ["the history has each change once, and who made it", { 0: 2 }],
  ]);
});

test("S-055.1 a change that is open from one hour to the next counts once, and one of the first hour that is gone at the end is found", () => {
  const lists = goodDay();
  const change: Asked = { request: "over", kind: "customer.change", about: "c1", at: 60 * minute + 990 };
  lists.requests.push(...asks("two", change, customer(4), 20));
  lists.records[0] = { type: "customer", id: "c1", version: 4, name: "over", company: "acme" };
  lists.history.splice(3, 0, { record: "c1", version: 4, at: 60 * minute + 995, by: "ana" });
  assert.deepEqual(mistakes(lists), []);

  // Server "three" is killed. By the clock of the app, which is half a second off, the first change was saved after its attempt had
  // broken off, and the second one before it was sent again.
  const at = 70 * minute;
  lists.servers.push({ event: "killed", at, server: "three" }, { event: "ready", at: at + 9000, server: "three" });
  lists.servers.push({
    event: "inspected",
    at: at + minute,
    server: "three",
    connections: 0,
    transactions: 0,
    locks: 0,
  });
  for (const [request, id, savedAt] of [
    ["lost", "p8", at + 400],
    ["none", "p9", at + 1600],
  ] as const) {
    const made: Asked = { request, kind: "project.create", at: at - 10 };
    lists.requests.push(
      ...asks("three", made, {}),
      ...asks("two", { ...made, attempt: 2, at: at + 2000 }, { status: 201, record: { id } }),
    );
    lists.records.push({ type: "project", id, version: 1, name: request, company: "acme" });
    lists.history.push({ record: id, version: 1, at: savedAt, by: "ana" });
    lists.countedByApp.projects += 1;
  }
  const { hits } = countDay(lists, lowest);
  assert.deepEqual([mistakes(lists), hits.newLost, hits.notSaved], [[], 1, 1]);

  lists.requests.push(...asks("two", { request: "end", kind: "customer.search", at: 1430 * minute }, { status: 200 }));
  lists.records.splice(1, 1);
  lists.history = lists.history.filter(({ record }) => record !== "p1");
  lists.countedByApp.projects -= 1;
  assert.deepEqual(mistakes(lists), [["each new record is there once", { 0: 1 }]]);
});
