// Each action is tried with an input that fits, or it is named (RFC 33 rules 21 and 23 to 25, S-053.2, S-024.2).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer, CatalogAction, CatalogField } from "@unpublished/contracts";
import type { Sample, TestClient, TestWorkspace } from "@unpublished/testing";
import { tryActions } from "../../src/inputs/made.ts";
import { recordsOf } from "../../src/inputs/records.ts";
import { action, create, field } from "../support/catalog.ts";

type Input = Readonly<Record<string, unknown>>;
type Sent = { readonly workspace: string; readonly by: string; readonly action: string; readonly input: Input };

const optional = { required: false } as const;
const to = (collection: string, more: Partial<CatalogField> = {}) => field("id", { settings: { collection }, ...more });

const uuid = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const refused = (code: string): ActionAnswer => ({ ok: false, code, message: "No." });

/** Workspaces that are made up. `answer` says what an action gives, and without it the action succeeds with a new ID. */
function madeUp(answer: (sent: Sent) => ActionAnswer | undefined | Promise<never> = () => undefined) {
  const sent: Sent[] = [];
  let [workspaces, ids] = [0, 0];
  const newId = () => {
    ids += 1;
    return uuid(ids);
  };
  const workspace = async (): Promise<TestWorkspace> => {
    workspaces += 1;
    const id = `w${workspaces}`;
    const client = (by: string): TestClient => ({
      async tryRun(name, input) {
        const request = { workspace: id, by, action: name, input: input as Input };
        sent.push(request);
        return (await answer(request)) ?? { ok: true, output: { id: newId() }, hidden: false, repeated: false };
      },
      run: () => assert.fail("Only tryRun is expected."),
    });
    return {
      ...{ id, system: client("system") },
      async member() {
        const member = newId();
        return { member, ...client(member) };
      },
    };
  };
  return { workspace, sent };
}

const why = (name: string, reason: string) => ({ owner: "app", name, why: reason });
const none = new Map<string, Sample>();

test("RFC 33 rule 24: an input without a sample has a valid value for each setting, and a new record for each ID", async () => {
  const { workspace, sent } = madeUp();
  const catalog = [
    create("shop", { name: field("string", { settings: { max: 9 }, notEmpty: true }) }),
    action("rental.lend", {
      ...{ shop: to("shop"), other: to("shop", optional), note: field("text", optional) },
      days: field("integer", { ...optional, settings: { min: -1, max: 5 } }),
      files: field("file", optional),
      shops: to("shop", { ...optional, settings: { collection: "shop", many: true } }),
    }),
  ];
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(untested, []);
  assert.deepEqual(
    tried.map(({ action: { name } }) => name),
    ["shop.create", "rental.lend"],
  );
  const lent = sent.filter((request) => request.workspace === "w2");
  assert.deepEqual(
    lent.map((request) => request.action),
    ["shop.create", "shop.create", "shop.create", "rental.lend"],
  );
  assert.equal(new Set(lent.slice(0, 3).map(({ input }) => input["name"])).size, 3);
  const { shop, other, note, days, shops, ...rest } = lent[3]?.input ?? {};
  assert.deepEqual([shop, other, shops, rest], [uuid(2), uuid(3), [uuid(4)], {}]);
  assert.ok(typeof note === "string" && note !== "" && [-1, 1, 2, 3, 4, 5].includes(Number(days)));
  // What the caller needs to ask the same again.
  assert.deepEqual([tried[1]?.input, tried[1]?.workspace.id], [lent[3]?.input, "w2"]);
});

test("RFC 33 rule 24: a refused input is tried once more with only what is required, in a new workspace", async () => {
  const fields = { due: field("date"), note: field("text", optional) };
  const hasNote = ({ input }: Sent) => Object.hasOwn(input, "note");
  const catalog = [action("rental.lend", fields), action("rental.lose", fields)];
  const { workspace, sent } = madeUp((request) =>
    hasNote(request)
      ? refused("rental.first")
      : request.action === "rental.lose"
        ? refused("rental.second")
        : undefined,
  );
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(
    tried.map(({ action: { name } }) => name),
    ["rental.lend"],
  );
  assert.deepEqual(untested, [why("rental.lose", "rental.second")]);
  assert.deepEqual(
    sent.map((request) => [request.workspace, request.action, Object.keys(request.input)]),
    [
      ["w1", "rental.lend", ["due", "note"]],
      ["w2", "rental.lend", ["due"]],
      ["w3", "rental.lose", ["due", "note"]],
      ["w4", "rental.lose", ["due"]],
    ],
  );
});

test("RFC 33 rule 24: a record that is made for an ID has a value in each field, and a member can be one", async () => {
  const { workspace, sent } = madeUp();
  const catalog = [
    action("rental.lend", { rental: to("rental"), by: to("core.member") }),
    create("rental", {
      shop: to("shop", optional),
      owner: to("core.member", optional),
      parent: to("rental", optional),
    }),
    create("shop", { open: field("boolean", optional), best: to("rental", optional) }),
  ];
  await tryActions(catalog, { workspace, samples: none });
  const first = sent.filter((request) => request.workspace === "w1");
  assert.deepEqual(
    first.map((request) => [request.action, Object.keys(request.input)]),
    [
      // The rental is not there yet, so nothing can point to it.
      ["shop.create", ["open"]],
      ["rental.create", ["shop", "owner"]],
      ["rental.lend", ["rental", "by"]],
    ],
  );
});

test("RFC 33 rule 24: when required relations go round in a circle, there is no input, and an optional way in is left out", async () => {
  const { workspace, sent } = madeUp();
  const catalog = [
    create("egg", { hen: to("hen") }),
    create("hen", { egg: to("egg") }),
    create("nest", { egg: to("egg", optional) }),
    action("nest.clean", { nest: to("nest") }),
    action("nest.scan", { scan: field("file") }),
    action("nest.move", { place: to("place") }),
  ];
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(
    untested,
    ["egg.create", "hen.create", "nest.scan", "nest.move"].map((name) => why(name, "no input")),
  );
  assert.deepEqual(
    tried.map(({ action: { name } }) => name),
    ["nest.create", "nest.clean"],
  );
  assert.equal(
    sent.some((request) => /egg|hen/.test(request.action)),
    false,
  );
});

test("RFC 33 rule 24: collections that all point to each other make a few records, and not one for each way", async () => {
  const { workspace, sent } = madeUp();
  const names = Array.from({ length: 12 }, (_, at) => `c${at}`);
  const catalog = names.map((name) =>
    create(name, Object.fromEntries(names.map((other) => [`to_${other}`, to(other, optional)]))),
  );
  await tryActions([action("last", { c0: to("c0") }), ...catalog], { workspace, samples: none });
  assert.ok(sent.filter((request) => request.workspace === "w1").length <= 13);
});

test("RFC 33 rule 25: a record that cannot be made is named with its code, and the next action is still tried", async () => {
  const { workspace } = madeUp(({ action: name }) =>
    name === "shop.create" ? refused("access.restricted") : undefined,
  );
  const catalog = [
    create("shop", { name: field("text") }),
    action("a", { shop: to("shop") }),
    action("b", {}, { owner: "plugin" }),
  ];
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(untested, [
    why("shop.create", "access.restricted"),
    why("a", "no input: shop.create gives access.restricted"),
  ]);
  assert.deepEqual(
    tried.map(({ action: { name } }) => name),
    ["b"],
  );
});

test("RFC 33 rule 25: forbidden counts as tried only for an action with this risk, and action.unknown is not counted", async () => {
  const { workspace, sent } = madeUp(({ action: name }) =>
    refused(name === "gone" ? "action.unknown" : "action.forbidden"),
  );
  const catalog = [
    action("wipe", {}, { risk: "forbidden" }),
    action("maybe", {}, { risk: "by input" }),
    action("gone", { a: field("text", optional) }),
  ];
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(
    tried.map(({ action: { name } }) => name),
    ["wipe"],
  );
  assert.deepEqual(untested, [why("maybe", "action.forbidden")]);
  assert.equal(sent.filter((request) => request.action === "gone").length, 1);
});

test("RFC 33 rules 21 and 25: a sample gives the input and who asks, and what is wrong with one is named", async () => {
  const { workspace, sent } = madeUp(({ action: name }) =>
    name === "refused" ? refused("rental.not_late") : undefined,
  );
  const samples = new Map<string, Sample>([
    ["remind", async (shop) => ({ input: { shop: shop.id }, as: await shop.member({ roles: ["clerk"] }) })],
    ["plain", async () => ({ input: { days: 3 } })],
    ["refused", async () => ({ input: {} })],
    ["throws", () => Promise.reject(Object.assign(new Error("Acme has a secret"), { code: "data.not_found" }))],
    ["breaks", () => assert.fail("Acme has a secret")],
    ["nothing", async () => ({}) as { input: unknown }],
    ["nobody", async () => ({ input: {}, as: "Ana" }) as unknown as { input: unknown }],
    ["waits", () => new Promise(() => {})],
  ]);
  const catalog = [...samples.keys(), "last"].map((name) => action(name, { note: field("text", optional) }));
  const { tried, untested } = await tryActions(catalog, { workspace, samples, limitMs: 20 });
  assert.deepEqual(
    tried.map(({ action: { name }, as }) => [name, as?.member]),
    [
      ["remind", uuid(1)],
      ["plain", undefined],
      ["last", undefined],
    ],
  );
  assert.deepEqual(
    sent.map((request) => [request.workspace, request.by, request.action]),
    [
      ["w1", uuid(1), "remind"],
      ["w2", "system", "plain"],
      ["w3", "system", "refused"],
      ["w9", "system", "last"],
    ],
  );
  assert.deepEqual(untested, [
    why("refused", "rental.not_late"),
    why("throws", "its sample failed with data.not_found"),
    why("breaks", "its sample failed with ERR_ASSERTION"),
    why("nothing", "its sample gives no input"),
    why("nobody", 'its sample gives an "as" that is no client'),
    why("waits", "its sample does not end"),
  ]);
});

test("RFC 33 rule 25: an action that never answers is named, and the next one is still tried", async () => {
  const { workspace } = madeUp(({ action: name }) => (name === "waits" ? new Promise<never>(() => {}) : undefined));
  const outcome = await tryActions([action("waits", {}), action("last", {})], {
    workspace,
    samples: none,
    limitMs: 20,
  });
  assert.deepEqual(outcome.untested, [why("waits", "no answer")]);
  assert.equal(outcome.tried.length, 1);
});

/** Each type that has more than a few values, with its widest settings. */
const wide: CatalogAction["input"] = {
  ...{ string: field("string", { settings: { max: 512 } }), text: field("text"), integer: field("integer") },
  ...{ float: field("float"), bigint: field("bigint"), boolean: field("boolean") },
  decimal: field("decimal", { settings: { precision: 38, scale: 10 } }),
  enum: field("enum", { settings: { options: ["a", "b", "c"] } }),
  ...{ date: field("date"), time: field("time"), datetime: field("datetime") },
  ...{ zonedDatetime: field("zonedDatetime"), period: field("period"), money: field("money") },
};
test("(S) RFC 33 rule 24: three records for Birch have no value in common with three for Acme, and no number is 0", async () => {
  const { workspace, sent } = madeUp();
  const catalog = [create("rental", { ...wide, one: field("enum", { settings: { options: ["only"] } }) })];
  for (const side of ["Acme", "Birch"] as const) {
    const records = recordsOf(catalog, await workspace(), side);
    for (let made = 0; made < 3; made += 1) {
      await records.make("rental");
    }
  }
  const inputs = (id: string) => sent.filter((request) => request.workspace === id).map(({ input }) => input);
  const [acme, birch] = [inputs("w1"), inputs("w2")];
  assert.deepEqual([acme.length, birch.length], [3, 3]);
  for (const name of Object.keys(wide)) {
    const valuesOf = (records: readonly Input[]) =>
      new Set(
        records.flatMap(({ [name]: value }) =>
          // The end of one period may be the start of another, so each part is compared for itself.
          Object.entries(typeof value === "object" && value !== null ? value : { value }).map((part) => part.join(" ")),
        ),
      );
    const [here, there] = [valuesOf(acme), valuesOf(birch)];
    assert.equal(here.isDisjointFrom(there), true, `${name}: ${[...here]} and ${[...there]}`);
    assert.equal(
      [...here, ...there].some((value) => / -?0(\.0*)?$/.test(value)),
      false,
      name,
    );
  }
  // With one option, there is no other value.
  assert.deepEqual([acme[0]?.["one"], birch[0]?.["one"]], ["only", "only"]);
});
