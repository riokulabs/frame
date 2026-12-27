// An event about a record that the action itself has deleted or hidden: what the action had in its hands, it may name.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRole, type RuleFunction } from "@unpublished/contracts";
import { DataError, type Emitted, type PartAccess } from "../../src/save/save.ts";
import { actingFor } from "../delete/support/acting.ts";
import { link, modelOf, text } from "../delete/support/models.ts";
import { engine } from "../support/database.ts";
import { acme, idOf, member } from "./support/desk.ts";

const model = modelOf({
  customer: [text("region")],
  ticket: [text("team"), text("title"), link("customer", "customer", "cascade")],
  note: [link("ticket", "ticket", "unlink"), text("title")],
});
const inNorth: RuleFunction = ({ record }) => record.customer.region.eq("north");
const ofSupport: RuleFunction = ({ record }) => record.team.eq("support");
const changes = ["customer", "ticket", "note"].flatMap((name) =>
  ["create", "update", "delete"].map((verb) => allow(`${name}.${verb}`)),
);
const own = Object.fromEntries(
  Object.entries({
    north: [
      allow("ticket.read", { fields: ["title", "team"], where: inNorth }),
      allow("customer.read"),
      allow("note.read"),
      ...changes,
    ],
    support: [allow("ticket.read", { fields: ["title"], where: ofSupport }), allow("customer.read"), ...changes],
    all: [allow("ticket.read"), allow("customer.read"), allow("note.read"), ...changes],
  }).map(([name, grants]) => [name, defineRole(name, { grants })]),
);
type Role = "north" | "support" | "all";
const as = (role: Role): readonly Principal[] => [member(role)];
const [customer, ticket, note, nobodys] = [idOf(1), idOf(2), idOf(3), idOf(77)];
const about = (record = ticket, part = 0, name = "ticket.passed"): Emitted => ({ name, record, part });
const hide = (part: PartAccess) => part.data("customer").update(customer, { region: "south" }, { version: 1 });

async function desk(t: TestContext, team = "support", region = "north") {
  const acting = await actingFor(t, { model, own, actions: { "ticket.tell": ["customer", "ticket", "note"] } });
  await acting.add(acme, [
    { collection: "customer", id: customer, values: { region } },
    { collection: "ticket", id: ticket, values: { team, title: "Help", customer } },
    { collection: "note", id: note, values: { ticket } },
  ]);
  const events = async () =>
    ((await acting.rows(acme))["sys_commit"] ?? []).flatMap((row) => row["events"] as unknown[]);
  /** What the event says, or the refusal, after which nothing is saved. */
  const tell = async (
    role: Role,
    work: Parameters<typeof acting.telling>[2],
    event = about(),
    input: readonly string[] = [],
    tried?: (part: PartAccess) => Promise<unknown>,
  ) => {
    const before = await acting.rows(acme);
    const named = input.map((id) => ({ collection: "ticket", id, readers: as(role) }));
    try {
      await acting.telling(as(role), { input: named, events: [event] }, work, tried);
    } catch (error) {
      assert.ok(error instanceof DataError, String(error));
      assert.deepEqual(await acting.rows(acme), before);
      return [error.code, error.message, error.fields];
    }
    return (await events()).at(-1);
  };
  return { ...acting, tell };
}

test(`${engine}: (S) what the action never got stays unknown, word for word like an ID that nobody has`, async (t) => {
  const { tell, add } = await desk(t);
  const unknown = await tell("north", hide, about(nobodys));
  assert.equal((unknown as unknown[])[0], "data.not_found");
  const after = (work: (part: PartAccess) => Promise<unknown>) => async (part: PartAccess) => {
    await work(part);
    await hide(part);
  };
  const cases: Readonly<Record<string, [Role, Parameters<typeof tell>[1], Emitted?]>> = {
    "not read": ["north", hide],
    count: ["north", after((part) => part.data("ticket").count())],
    exists: [
      "north",
      after((part) =>
        part
          .data("ticket")
          .exists({ title: "Help" })
          .catch(() => {}),
      ),
    ],
    history: [
      "north",
      after((part) =>
        part
          .data("ticket")
          .history(ticket)
          .catch(() => {}),
      ),
    ],
    "a customer in its place": [
      "north",
      after((part) => part.data("ticket").get(ticket)),
      about(ticket, 0, "customer.passed"),
    ],
    "read by others": [
      "north",
      async (part, partOf) => {
        await partOf(as("all")).data("ticket").get(ticket);
        await hide(part);
      },
    ],
    "read for others": [
      "all",
      async (part, partOf) => {
        partOf(as("north"));
        await part.data("ticket").get(ticket);
        await hide(part);
      },
      about(ticket, 1),
    ],
    "deleted for others": [
      "all",
      async (part, partOf) => {
        partOf(as("north"));
        await part.data("customer").update(customer, { region: "south" }, { version: 1 });
        await part.data("ticket").delete(ticket);
      },
      about(ticket, 1),
    ],
    "deleted, and of another kind": [
      "all",
      (part) => part.data("ticket").delete(ticket),
      about(ticket, 0, "customer.passed"),
    ],
  };
  for (const [name, [role, work, event]] of Object.entries(cases)) {
    assert.deepEqual(await tell(role, work, event), unknown, name);
  }
  // Hidden before, and it goes along with its customer.
  const [other, hidden] = [idOf(11), idOf(12)];
  await add(acme, [
    { collection: "customer", id: other, values: { region: "north" } },
    { collection: "ticket", id: hidden, values: { team: "sales", title: "Secret", customer: other } },
  ]);
  assert.deepEqual(await tell("support", (part) => part.data("customer").delete(other), about(hidden)), unknown);
});
