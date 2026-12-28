// Runs in a container beside an app, before anything is measured: does it do what the other two do? An app that leaves something
// out is faster for it. The same questions for all three. What only the database or an owner can do, it asks the program outside
// for, with a line, and waits for a line back.
import { once } from "node:events";
import { request } from "node:http";
import { createInterface } from "node:readline";
import { names, type Order, type Tokens } from "./world.ts";

export interface Report {
  readonly problems: readonly string[];
  /** So many entries have to stand in the history now that were not there before. */
  readonly saved: number;
}

const { [names.address]: address = "", [names.host]: host = "" } = process.env;
const tokens: Tokens = JSON.parse(process.env[names.tokens] ?? "{}");
const atOnce = 20;
const times = 5;

interface Answer {
  readonly status: number;
  readonly json: {
    readonly id?: string;
    readonly version?: number;
    readonly more?: boolean;
    readonly records?: readonly { readonly id: string }[];
  };
}
interface Asked {
  readonly token?: string;
  readonly body?: object;
  readonly version?: number;
}

function ask(method: string, path: string, { token, body, version }: Asked): Promise<Answer> {
  const text = body === undefined ? "" : JSON.stringify(body);
  const headers = {
    Host: host,
    ...(token !== undefined && { Authorization: `Bearer ${token}` }),
    ...(text !== "" && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }),
    ...(version !== undefined && { "If-Match": `"${version}"` }),
  };
  return new Promise((resolve, reject) => {
    const asking = request({ host: address, port: 3000, path, method, headers }, async (answer) => {
      const read = Buffer.concat(await answer.toArray()).toString();
      resolve({ status: answer.statusCode ?? 0, json: read.startsWith("{") ? JSON.parse(read) : {} });
    });
    asking.on("error", reject).end(text);
  });
}

const problems: string[] = [];
let saved = 0;
function expect(what: string, isSo: boolean, found: unknown): void {
  if (!isSo) {
    problems.push(`${what}: ${JSON.stringify(found)}`);
  }
}
const isRefusal = ({ status }: Answer) => status >= 400 && status < 500;

const lines = createInterface({ input: process.stdin });
async function make(order: Order): Promise<void> {
  process.stdout.write(`${JSON.stringify({ order })}\n`);
  await once(lines, "line");
}

const { clerk, visitor, other, few } = tokens;
async function newTent(token: string): Promise<{ id: string; version: number }> {
  const { status, json } = await ask("POST", "/api/v1/tents", { token, body: { name: "Asked" } });
  if (status !== 201 || json.id === undefined || json.version === undefined) {
    throw new Error(`A tent could not be made: ${status} ${JSON.stringify(json)}`);
  }
  saved += 1;
  return { id: json.id, version: json.version };
}
const at = (hour: number) => new Date(Date.UTC(2029, 0, 1, hour)).toISOString();
const period = { start: at(10), end: at(11) };

const [own, foreign] = [await newTent(clerk), await newTent(other)];
const change = (asked: Asked, id = own.id) => ask("PATCH", `/api/v1/tents/${id}`, asked);
const book = (asked: Asked) => ask("POST", "/api/v1/bookings", asked);
const list = (asked: Asked) => ask("GET", "/api/v1/tents?limit=20", asked);

// Who may ask at all.
for (const [who, token, status] of [
  ["without a token", undefined, 401],
  ["with a wrong token", `fwt_${"x".repeat(107)}`, 401],
  ["without the right", visitor, 403],
] as const) {
  const asked = { ...(token !== undefined && { token }) };
  const answers = [
    await list(asked),
    await change({ ...asked, version: own.version, body: { name: "No" } }),
    await book({ ...asked, body: { tent: own.id, period } }),
  ];
  expect(
    `${who}: ${status} for a list, a change and a booking`,
    answers.every((one) => one.status === status),
    answers,
  );
}

// A list: only of this company, 20 of them, and whether there are more.
const [ofAcme, ofOther, ofFew] = [
  await list({ token: clerk }),
  await list({ token: other }),
  await list({ token: few }),
];
const idsOf = ({ json }: Answer) => json.records?.map(({ id }) => id) ?? [];
expect(
  "a list has 20 records, and there are more",
  idsOf(ofAcme).length === 20 && ofAcme.json.more === true,
  ofAcme.json,
);
expect(
  "a small company sees its own five, and there are no more",
  idsOf(ofFew).length === 5 && !ofFew.json.more,
  ofFew.json,
);
const seen = [ofAcme, ofOther, ofFew].flatMap(idsOf);
expect("no company sees a tent of another one", new Set(seen).size === 45, seen.length);

// The record of another company.
const strange = { token: clerk, version: foreign.version, body: { name: "Mine" } };
const foreignChange = await change(strange, foreign.id);
expect("a tent of another company cannot be changed", foreignChange.status === 404, foreignChange);
const foreignBooking = await book({ token: clerk, body: { tent: foreign.id, period } });
expect("a tent of another company cannot be booked", isRefusal(foreignBooking), foreignBooking);

// A wrong input.
// In our app a change names only what it changes, so an empty one is no mistake. A field that nobody knows is one everywhere.
const wrongName = [{ nam: "No" }, { name: { a: 1 } }, { name: "x".repeat(81) }];
const wrongBooking = [
  ...[
    { tent: own.id },
    { period },
    { tent: { a: 1 }, period },
    { tent: own.id, period: { start: "soon", end: at(11) } },
  ],
  { tent: own.id, period: { start: at(11), end: at(10) } },
];
for (const body of wrongName) {
  const answer = await change({ token: clerk, version: own.version, body });
  expect(`a change with ${JSON.stringify(body).slice(0, 40)} is refused`, isRefusal(answer), answer);
}
for (const body of wrongBooking) {
  const answer = await book({ token: clerk, body });
  expect(`a booking with ${JSON.stringify(body)} is refused`, isRefusal(answer), answer);
}
const withoutVersion = await change({ token: clerk, body: { name: "No" } });
expect("a change without a version is refused", isRefusal(withoutVersion), withoutVersion);

// Many at the same moment: one of them gets it. With two, an app without a lock would often pass by luck.
const together = (work: () => Promise<Answer>) => Promise.all(Array.from({ length: atOnce }, work));
let { version } = own;
for (let time = 0; time < times; time += 1) {
  const changes = await together(() => change({ token: clerk, version, body: { name: `Try ${time}` } }));
  const changed = changes.filter(({ status }) => status === 200);
  const late = changes.filter(({ status }) => status === 412);
  expect(
    `of ${atOnce} changes with one version, one is saved`,
    changed.length === 1 && late.length === atOnce - 1,
    changes,
  );
  version = changed[0]?.json.version ?? version;
  const start = 100 + time * 10;
  const body = { tent: own.id, period: { start: at(start), end: at(start + 1) } };
  const bookings = await together(() => book({ token: clerk, body }));
  const [booked, taken] = [201, 409].map((wanted) => bookings.filter(({ status }) => status === wanted).length);
  expect(`of ${atOnce} bookings for one tent and time, one is kept`, booked === 1 && taken === atOnce - 1, bookings);
  saved += 2;
}
const tooSoon = await book({ token: clerk, body: { tent: own.id, period: { start: at(102), end: at(103) } } });
expect("the tent has to dry for 2 hours after a booking", tooSoon.status === 409, tooSoon);

// Nobody remembers who asks.
for (const [order, token, status] of [
  ["end token", tokens.ended, 401],
  ["take role", tokens.leaves, 403],
] as const) {
  const before = await list({ token });
  await make(order);
  const after = await list({ token });
  expect(`${order}: the very next request is refused`, before.status === 200 && after.status === status, [
    before.status,
    after,
  ]);
}
lines.close();
process.stdout.write(`${JSON.stringify({ problems, saved } satisfies Report)}\n`);
