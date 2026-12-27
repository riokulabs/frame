// What a condition can be in the editor, once the fields of a collection are listed.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { makeAuthor } from "./support/author.ts";

const registry = `import type { Kinds, Unavailable } from "@unpublished/sdk";
declare module "@unpublished/sdk" {
  interface Registry {
    ticket: {
      record: { readonly id: string; readonly title: string; readonly count: number | null; readonly status: "open" | "done";
        readonly due: Kinds["datetime"] | null; readonly customer: string | Unavailable | null; readonly fee: Kinds["money"]; readonly visit: Kinds["zonedDatetime"];
        readonly watchers: readonly string[] };
      create: object; update: object; numbers: never;
      links: { readonly customer: "customer"; readonly watchers: readonly ["customer"]; readonly "lines": readonly ["line"] };
    };
    customer: {
      record: { readonly id: string; readonly name: string | null; readonly kind: "shop" | "person"; readonly parent: string | Unavailable | null };
      create: object; update: object; numbers: never;
      links: { readonly parent: "customer"; readonly "ticket.customer": readonly ["ticket"] };
    };
    line: {
      record: { readonly id: string; readonly price: Kinds["money"]; readonly text: string; readonly ticket: string | Unavailable };
      create: object; update: object; numbers: never;
      links: { readonly ticket: "ticket" };
    };
  }
}
`;
const head = `import { all, both, type Data, empty, gte, includes, lt, none, not, now, oneOf, some } from "@unpublished/sdk";
declare const data: Data;
declare const status: string;
const open = { status: "open", count: 5 };
const long = { and: [{ field: "status", op: "eq", value: "open" }] } as const;
`;
const right = [
  ...["{ title: 'a', count: 5, status: 'open' }", "{ status }", "open", "{ status: oneOf(['open', 'done']) }"],
  ...["{ due: lt(now()), customer: empty() }", "{ count: both(gte(1), lt(5)) }", "{ due: now(), customer: 'a' }"],
  ...["{ visit: gte(now()) }", "{ visit: both(gte('2027-03-01T07:00:00Z'), lt(now())) }", "{ visit: empty() }"],
  ...["{ visit: lt({ local: '2027-03-01T08:00:00', zone: 'Europe/Berlin' }) }"],
  ...["{ fee: lt({ amount: '5', currency: 'EUR' }) }", "{ status: not('open'), due: not(lt(now())) }"],
  ...["{ status: not(oneOf(['open'])), title: not(status) }", "{ fee: not(lt({ amount: '5', currency: 'EUR' })) }"],
  ...["{ 'customer.name': 'a', 'customer.kind': not('shop') }", "{ 'customer.parent.kind': oneOf(['shop']) }"],
  ...["{ watchers: includes('a') }", "{ watchers: not(includes(status)) }", "{ watchers: empty() }"],
  ...["{ watchers: some({ name: 'a', kind: not('shop') }) }", "{ watchers: none() }"],
  ...["{ lines: some() }", "{ lines: none({ text: not('a'), 'ticket.customer.name': empty() }) }"],
];
const wrong = [
  ...["{ titel: 'a' }", "{ status: 'opne' }", "{ status: oneOf(['open', 'opne']) }", "{ status: 5 }"],
  ...["{ count: null }", "{ count: '5' }", "{ count: lt('5') }", "{ title: { isEmpty: false } }", "{ title: ['a'] }"],
  ...["{ visit: { local: '2027-03-01T08:00:00', zone: 'Europe/Berlin' } }", "{ visit: '2027-03-01T07:00:00Z' }"],
  ...["{ fee: { amount: '5', currency: 'EUR' } }", "{ title: 'a', titel: 'a' }"],
  ...["{ status: not('opne') }", "{ 'customer.nobody': 'a' }", "{ 'customer.kind': 'shpo' }", "{ 'customer.name': 5 }"],
  ...["{ 'customer.parent.nobody': 'a' }", "{ 'title.name': 'a' }", "{ 'customer.name': { a: 'b' } }"],
  ...["{ watchers: 'a' }", "{ watchers: ['a'] }", "{ watchers: some({ naem: 'a' }) }", "{ title: includes('a') }"],
  ...["{ lines: 'a' }", "{ lines: { text: 'a' } }", "{ lines: some({ txet: 'a' }) }"],
  ...["{ customer: some() }", "{ lines: some({ 'ticket.status': 'opne' }) }"],
];
/** A condition in each method that takes one. */
const methods = [
  ...["count(?)", "findOne(?)", "exists(?)", "sum('count', ?)", "sum('fee', ?)", "sum('fee', ?, { currency: 'EUR' })"],
  ...["find({ where: ? })", "each({ where: ?, sort: ['due'] })"],
];
const inEach = (conditions: readonly string[]) =>
  methods.flatMap((method) => conditions.map((one) => method.replace("?", () => one)));
/** Which of these the compiler refuses. */
async function refusedOf(t: TestContext, good: readonly string[], bad: readonly string[]) {
  const fileOf = (uses: readonly string[]) => head + uses.map((use) => `void data.ticket.${use};`).join("\n");
  const author = await makeAuthor({ "registry.d.ts": registry, "right.ts": fileOf(good), "wrong.ts": fileOf(bad) });
  t.after(() => author.remove());
  const errors = await author.compile(["registry.d.ts", "right.ts", "wrong.ts"]);
  const first = head.split("\n").length;
  return [...new Set(errors.map((line) => bad[Number(/^wrong\.ts\((\d+),/.exec(line)?.[1]) - first] ?? line))];
}

test("the editor takes a value or a comparison for each field in every method, and nothing that would fail when it runs", async (t) => {
  const bad = [...inEach(wrong), "count(undefined)", "findOne()", "find({ where: 'open' })", "find({ where: all() })"];
  const good = [
    ...inEach(right),
    "count()",
    "count(all())",
    "count(all(), { certain: true })",
    "find({})",
    "each({})",
    'get("1", { strong: true, lock: true })',
  ];
  assert.deepEqual(await refusedOf(t, good, bad), bad);
});

test("the long form has fields, operators and values too", async (t) => {
  const inBoth = (conditions: readonly string[]) =>
    conditions.flatMap((one) => [`find({ where: ${one} })`, `each({ where: ${one} })`]);
  const good = inBoth([
    ...["{ field: 'status', op: 'eq', value: 'open' }", "{ field: 'due', op: 'lt', value: { now: true } }"],
    ...["{ or: [{ field: 'count', op: 'in', value: [1, 2] }, { not: { field: 'title', op: 'isEmpty' } }] }"],
    ...["{ and: [{ field: 'title', op: 'icontains', value: 'a' }] }"],
    ...["{ field: 'fee', op: 'gt', value: { amount: '5', currency: 'EUR' } }", "long"],
    "{ field: 'fee.currency', op: 'eq', value: 'EUR' }",
    "{ relation: 'tasks', some: { field: 'title', op: 'eq', value: 'a' } }",
  ]);
  const bad = inBoth([
    ...["{ field: 'titel', op: 'eq', value: 'a' }", "{ field: 'title', op: 'is', value: 'a' }"],
    ...["{ field: 'status', op: 'eq', value: 'opne' }", "{ field: 'count', op: 'lt', value: '5' }"],
    ...["{ field: 'customer.name', op: 'eq', value: 'a' }", "{ field: 'title.currency', op: 'isEmpty' }"],
    ...["{ and: [{ field: 'titel', op: 'isEmpty' }] }", "{ field: 'title' }"],
  ]);
  assert.deepEqual(await refusedOf(t, good, bad), bad);
});

test("the editor knows what a sum gives, and refuses a field that cannot be added up", async (t) => {
  const uses = (...all: readonly string[]) => head + all.map((use) => `${use};`).join("\n");
  const good = [
    "const total: Promise<string> = data.ticket.sum('count', { status: 'open' }, { certain: true })",
    "const each: Promise<readonly Kinds['money'][]> = data.ticket.sum('fee')",
    "const euros: Promise<Kinds['money']> = data.ticket.sum('fee', all(), { currency: 'EUR' })",
  ];
  const bad = [
    ...[
      "void data.ticket.sum('cuont')",
      "void data.ticket.sum('customer')",
      "void data.ticket.sum('count', undefined)",
    ],
    ...["void data.ticket.sum('count', all(), { currency: 'EUR' })", "void data.ticket.sum('fee', { titel: 'a' })"],
  ];
  const files = {
    "good.ts": `import type { Kinds } from "@unpublished/sdk";\n${uses(...good)}`,
    "bad.ts": uses(...bad),
  };
  const author = await makeAuthor({ "registry.d.ts": registry, ...files });
  t.after(() => author.remove());
  const errors = await author.compile(["registry.d.ts", "good.ts", "bad.ts"]);
  const first = head.split("\n").length;
  const refused = errors.map((line) => bad[Number(/^bad\.ts\((\d+),/.exec(line)?.[1]) - first] ?? line);
  assert.deepEqual([...new Set(refused)], bad);
});

test("a service knows the fields as a job does, also of what a relation brings along", async (t) => {
  const listed = `import type { Unavailable } from "@unpublished/sdk";
declare module "@unpublished/sdk" {
  interface Registry {
    customer: { record: { readonly id: string; readonly name: string }; create: object; update: object; numbers: never; links: {} };
    ticket: {
      record: { readonly id: string; readonly title: string; readonly customer: string | Unavailable | null };
      create: object; update: object; numbers: never; links: { readonly customer: "customer" };
    };
  }
}
`;
  const body = (more: string) => `async (id: string): Promise<string> => {
    const { title, customer } = await data.ticket.get(id, { include: { customer: true } });
    ${more}
  }`;
  const fileOf = (more: string) => `import { id, job, service } from "@unpublished/sdk";
export const letters = service("letters", ({ data }) => ({ write: ${body(more)} }));
export const send = job("ticket.send", {
  input: { ticket: id("ticket", { required: true }) },
  async run({ data, input }) { await (${body(more)})(input.ticket); },
});
`;
  const author = await makeAuthor({
    "registry.d.ts": listed,
    "good.ts": fileOf('return customer === null || "unavailable" in customer ? title : customer.name.toUpperCase();'),
    "bad.ts": fileOf("return title + customer.name;"),
  });
  t.after(() => author.remove());
  const errors = await author.compile(["registry.d.ts", "good.ts", "bad.ts"]);
  assert.deepEqual([...new Set(errors.map((line) => line.split("(")[0]))], ["bad.ts"], errors.join("\n"));
  assert.equal(new Set(errors.map((line) => /\((\d+),/.exec(line)?.[1])).size, 2, errors.join("\n"));
});

test("a misspelled field of what was found is refused in a route, a job and a service, by each method that gives records", async (t) => {
  const uses = (field: string) => [
    `(await data.ticket.get("1")).${field};`,
    `(await data.ticket.findOne({ title: "a" }))?.${field};`,
    `(await data.ticket.find({}))[0]?.${field};`,
    `(await data.ticket.page({ limit: 5 })).records[0]?.${field};`,
    `for await (const one of data.ticket.each({})) one.${field};`,
  ];
  const fileOf = (field: string) =>
    [
      'import { job, route, service } from "@unpublished/sdk";',
      'export const look = route("GET /look", { async handle({ data }) {',
      ...uses(field),
      '} });\nexport const check = job("ticket.check", { async run({ data }) {',
      ...uses(field),
      '} });\nexport const tickets = service("tickets", ({ data }) => ({ async look() {',
      ...uses(field),
      "} }));",
    ].join("\n");
  const author = await makeAuthor({ "registry.d.ts": registry, "good.ts": fileOf("title"), "bad.ts": fileOf("titel") });
  t.after(() => author.remove());
  const errors = await author.compile(["registry.d.ts", "good.ts", "bad.ts"]);
  const places = errors.flatMap(
    (line) => /^(\w+\.ts)\((\d+),.*'titel' does not exist/u.exec(line)?.slice(1).join(" ") ?? [],
  );
  const lines = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 17, 18, 19, 20, 21];
  assert.deepEqual(
    places,
    lines.map((line) => `bad.ts ${line}`),
    errors.join("\n"),
  );
  // As long as the app has listed no fields, any name will do, as before.
  assert.deepEqual(await author.compile(["good.ts", "bad.ts"]), []);
});

test("a wrong field in a condition is marked there, and not at the fields that were selected beside it", async (t) => {
  const line = 'void data.ticket.find({ select: ["title"], where: { titel: "a" } });';
  const author = await makeAuthor({ "registry.d.ts": registry, "bad.ts": `${head}${line}\n` });
  t.after(() => author.remove());
  const errors = await author.compile(["registry.d.ts", "bad.ts"]);
  const columns = errors.flatMap((error) => /^bad\.ts\(\d+,(\d+)\)/u.exec(error)?.[1] ?? []);
  assert.deepEqual(columns, [String(line.indexOf("titel") + 1)], errors.join("\n"));
});
