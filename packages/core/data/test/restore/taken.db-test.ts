// What is not free any more when a record comes back, and what happens at the same moment.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import { DatabaseError } from "@unpublished/database";
import type { Field } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import { actingFor } from "../delete/support/acting.ts";
import { link, modelOf, text } from "../delete/support/deleting.ts";
import { acme, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const code = { ...text("code"), unique: true } as Field;
const model = modelOf({
  customer: [text("name")],
  ticket: [code, link("customer", "customer", "cascade", true)],
  // It points to a ticket, and goes neither with it nor against it.
  visit: [link("ticket", "ticket", "unlink")],
});
const rights = model.collections.flatMap(({ name }) =>
  ["read", "update", "delete", "restore"].map((verb) => `${name}.${verb}`),
);
const own = { all: defineRole("all", { grants: rights.map((right) => allow(right)) }) };
const all = [member("all")];
const codeOf = (error: unknown) =>
  error instanceof DataError || error instanceof DatabaseError ? error.code : assert.fail(String(error));

test(`${engine}: (S) S-049.3: a unique value that is taken and a target that is gone keep it in the trash`, async (t) => {
  const { add, act, restore, rows } = await actingFor(t, { model, own });
  const remove = (collection: string, id: string) =>
    act(all, `${collection}.delete`, (data) => data(collection).delete(id));
  const [kim, lee, taken, lost, other] = [1, 2, 3, 4, 5].map(idOf) as [string, string, string, string, string];
  await add(acme, [
    ...[kim, lee].map((id) => ({ collection: "customer", id })),
    { collection: "ticket", id: taken, values: { code: "T1", customer: kim } },
    { collection: "ticket", id: lost, values: { code: "T2", customer: lee } },
  ]);
  await remove("ticket", taken);
  await remove("ticket", lost);
  await add(acme, [{ collection: "ticket", id: other, values: { code: "T1", customer: kim } }]);
  await remove("customer", lee);
  const before = await rows(acme);
  for (const [id, field] of [
    [taken, "code"],
    [lost, "customer"],
  ] as const) {
    await assert.rejects(restore(all, "ticket", id), (error) => {
      assert.ok(error instanceof DataError && !error.message.includes(other), String(error));
      assert.deepEqual([error.code, error.fields], ["data.conflict", [field]]);
      return true;
    });
  }
  assert.deepEqual(await rows(acme), before);
  // The customer comes back alone: this deletion did not take the ticket along. Then the ticket can come too.
  await restore(all, "customer", lee);
  await restore(all, "ticket", lost);

  // Links that somebody has touched since stay as they are.
  const visits = [21, 22, 23, 24].map(idOf) as [string, string, string, string];
  const [free, anew, emptied, away] = visits;
  await add(
    acme,
    visits.map((id) => ({ collection: "visit", id, values: { ticket: lost } })),
  );
  await remove("ticket", lost);
  const change = (id: string, ticket: string | null, version: number) =>
    act(all, "visit.update", (data) => data("visit").update(id, { ticket }, { version }));
  await change(anew, other, 2);
  await change(emptied, other, 2);
  await change(emptied, null, 3);
  await remove("visit", away);
  await restore(all, "ticket", lost);
  const links = ((await rows(acme))["visit"] ?? []).map((row) => [row["id"], row["ticket_id"], row["version"]]);
  assert.deepEqual(links, [
    [free, lost, 3],
    [anew, other, 3],
    [emptied, null, 4],
  ]);
});

test(`${engine}: (S) S-049.3: of two that restore, delete or take the value at the same moment, no half tree is left`, async (t) => {
  const { add, act, restore, rows } = await actingFor(t, { model, own });
  const remove = (collection: string, id: string) =>
    act(all, `${collection}.delete`, (data) => data(collection).delete(id));
  const meetings = {
    "two restore": (ticket: string) => restore(all, "ticket", ticket),
    "the customer goes": (_: string, customer: string) => remove("customer", customer),
    "the value is taken": (_: string, customer: string, code_: string, spare: string) =>
      add(acme, [{ collection: "ticket", id: spare, values: { code: code_, customer } }]),
  };
  let count = 0;
  for (const [what, meets] of Object.entries(meetings)) {
    const heard: string[] = [];
    for (let round = 0; round < 50; round += 1) {
      count += 1;
      const [customer, ticket, spare] = [100_000, 200_000, 300_000].map((from) => idOf(from + count)) as [
        string,
        string,
        string,
      ];
      await add(acme, [
        { collection: "customer", id: customer },
        { collection: "ticket", id: ticket, values: { code: `C${count}`, customer } },
      ]);
      await remove("ticket", ticket);
      const met = async () => {
        await new Promise((go) => setTimeout(go, round % 5));
        return meets(ticket, customer, `C${count}`, spare);
      };
      const both = await Promise.allSettled([restore(all, "ticket", ticket), met()]);
      const refused = both.flatMap((one) => (one.status === "rejected" ? [codeOf(one.reason)] : []));
      assert.ok(refused.length < 2, `${what}: ${refused.join(" and ")}`);
      heard.push(...refused);
    }
    const known = new Set(["data.not_found", "data.conflict", "database.conflict"]);
    assert.deepEqual(
      heard.filter((one) => !known.has(one)),
      [],
      what,
    );
    // Whoever tried it four times in vain gets this.
    const busy = heard.filter((one) => one === "database.conflict").length;
    assert.ok(busy <= 2, `${what}: ${busy} of 50 were busy`);
  }
  const { ticket = [], customer = [], sys_record: entries = [], sys_trash: trash = [] } = await rows(acme);
  const there = new Set([...ticket, ...customer].map(({ id }) => id));
  assert.deepEqual(
    ticket.filter((row) => !there.has(row["customer_id"])),
    [],
  );
  // Each record is in its table or in the trash, and never in both or in neither.
  const gone = new Set(trash.map(({ record }) => record));
  assert.deepEqual(
    entries.filter(({ id, state }) => there.has(id) === gone.has(id) || there.has(id) !== (state === "live")),
    [],
  );
});
