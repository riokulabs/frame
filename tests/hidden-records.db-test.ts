// (S) Nobody hears more about a hidden record than about none, through `actions` and `data` on a server (RFC 23 rules 11
// to 13, 15 and 43).
import assert from "node:assert/strict";
import { test } from "node:test";
import { acme, birch, type Desk, deskOf, idle, member, nobodys, runs } from "./support/hidden-desk.ts";

/** One for each reason why Ana hears nothing of a record. */
async function outOfReach({ make, add, change }: Desk): Promise<Readonly<Record<string, string>>> {
  const deleted = await add("support");
  await change(deleted);
  return {
    "a hidden one": await add("sales"),
    "a deleted one": deleted,
    "one that nobody has": nobodys,
    "one of another workspace": await add("support", birch),
    "one of another collection": await make("report", {}),
  };
}
const notFound = (fields: string[], places = fields) => ({
  ...{
    ok: false,
    code: "data.not_found",
    message: `There is no such record, or you may not see it: ${places.join(", ")}.`,
    fields,
  },
  fix: "Check the ID, and whether you may see the record.",
});
const done = { ok: true, output: {}, hidden: false, repeated: false };

test("(S) rule 12: each record out of reach gives the same answer, after as many statements", async (t) => {
  const desk = await deskOf(t);
  const { ask, add, counted, rowsIn } = desk;
  const [seen, records] = [await add("support"), await outOfReach(desk)];
  const before = await rowsIn(acme);
  for (const [why, record] of Object.entries(records)) {
    for (const [input, fields] of [
      [{ ticket: record }, ["ticket"]],
      [{ ticket: seen, other: record }, ["other"]],
      [{ ticket: record, other: seen, third: record }, ["ticket", "third"]],
    ] as const) {
      counted.sent = 0;
      assert.deepEqual(await ask("ticket.link", input), notFound([...fields]), why);
      assert.equal(counted.sent, 1, why);
    }
  }
  assert.equal(runs, 0);
  assert.deepEqual(await ask("ticket.link", { ticket: seen, other: seen }), done);
  assert.equal(runs, 1);
  assert.deepEqual(await rowsIn(acme), before);
});

test("(S) a link in the input is asked for once, and a hidden one is refused, also if the ticket itself is locked", async (t) => {
  const { ask, add, counted, rowsIn } = await deskOf(t);
  const [seen, own, hidden] = [await add("support"), await add("support"), await add("sales")];
  /** How many more questions it takes with the link. */
  const cost = async (action: string, input: object) => {
    const sent: number[] = [];
    for (const more of [{}, { parent: seen }]) {
      counted.sent = 0;
      const answer = await ask(action, {
        ...input,
        ...more,
        ...(sent.length > 0 && "version" in input && { version: 2 }),
      });
      assert.ok(answer.ok, JSON.stringify(answer));
      sent.push(counted.sent);
    }
    return Number(sent[1]) - Number(sent[0]);
  };
  assert.equal(await cost("ticket.create", { title: "new", team: "support" }), 1);
  assert.equal(await cost("ticket.update", { id: own, version: 1, title: "changed" }), 1);
  const before = await rowsIn(acme);
  assert.deepEqual(await ask("ticket.create", { title: "new", team: "support", parent: hidden }), notFound(["parent"]));
  assert.deepEqual(await ask("ticket.update", { id: own, version: 3, parent: hidden }), notFound(["parent"]));
  assert.deepEqual(await rowsIn(acme), before);
});

test("(S) rule 11: each entry of a list is a name, and the answer says its place", async (t) => {
  // No app can write a field for several yet, so its input goes in without the check that refuses a list.
  const desk = await deskOf(t, (actions) => ({
    ...actions,
    checkInput: (name, input) =>
      Array.isArray(Object(input).other)
        ? { ok: true, values: input as never, seen: undefined as never }
        : actions.checkInput(name, input),
    riskOf: () => ({ ok: true, level: "low", failed: false }),
  }));
  const { ask, add, counted } = desk;
  const [seen, records] = [await add("support"), await outOfReach(desk)];
  for (const [why, record] of Object.entries(records)) {
    counted.sent = 0;
    const answer = await ask("ticket.link", { ticket: seen, other: [record, seen, record] });
    assert.deepEqual(answer, notFound(["other"], ["other[0]", "other[2]"]), why);
    assert.equal(counted.sent, 1, why);
  }
  assert.equal(runs, 0);
  assert.deepEqual(await ask("ticket.link", { ticket: seen, other: [seen] }), done);
});

test("(S) rule 15: what is hidden, deleted or forbidden after the first look gives the same answer", async (t) => {
  const { ask, add, change, turn } = await deskOf(t, undefined, [idle]);
  const seen = await add("support");
  const later: Readonly<Record<string, (record: string) => void>> = {
    hidden: (record) => {
      turn.between = () => change(record, "sales");
    },
    deleted: (record) => {
      turn.between = () => change(record);
    },
  };
  for (const [why, prepare] of Object.entries(later)) {
    for (const field of ["ticket", "other"]) {
      const record = await add("support");
      prepare(record);
      assert.deepEqual(await ask("ticket.link", { ticket: seen, [field]: record }), notFound([field]), why);
      turn.between = async () => undefined;
    }
  }
  turn.bearers = [[member("agent")], [member("blind")]];
  assert.deepEqual(await ask("ticket.link", { ticket: seen }), notFound(["ticket"]), "another role");
  assert.equal(runs, 0);
});

test("(S) what is hidden or deleted between the look and the lock of the same transaction is not found", async (t) => {
  const { ask, add, change, turn, rowsIn } = await deskOf(t);
  for (const team of ["sales", undefined]) {
    for (const field of ["ticket", "other"]) {
      const [seen, record] = [await add("support"), await add("support")];
      let before: unknown;
      turn.looked = async () => {
        turn.looked = async () => undefined;
        await change(record, team);
        before = await rowsIn(acme);
      };
      const input = { ticket: seen, other: seen, [field]: record, team: "support" };
      const answer = await ask("ticket.give", input);
      assert.deepEqual([answer.ok, "code" in answer && answer.code], [false, "data.not_found"], `${field}, ${team}`);
      assert.ok(before !== undefined, "nobody looked");
      assert.deepEqual(await rowsIn(acme), before);
    }
  }
});

test("(S) rule 12: each of several readers has to be allowed", async (t) => {
  const { ask, add, turn } = await deskOf(t);
  const [seen, hidden] = [await add("support"), await add("sales")];
  turn.bearers = [[member("chief")]];
  assert.deepEqual(await ask("ticket.link", { ticket: hidden }), done);
  for (const bearers of [
    [member("chief"), member("agent")],
    [member("agent"), member("chief")],
  ]) {
    turn.bearers = [bearers];
    assert.deepEqual(await ask("ticket.link", { ticket: hidden }), notFound(["ticket"]));
    assert.deepEqual(await ask("ticket.link", { ticket: seen }), done);
  }
});

test("(S) rule 13: with runsAs, only a field with asRole is looked up with the role", async (t) => {
  const desk = await deskOf(t);
  const { ask, add } = desk;
  const [seen, hidden] = [await add("support"), await add("sales")];
  assert.deepEqual(await ask("ticket.robot", { own: seen, role: hidden }), done);
  const { "a hidden one": _, ...others } = await outOfReach(desk);
  for (const [why, record] of Object.entries(others)) {
    assert.deepEqual(await ask("ticket.robot", { own: seen, role: record }), notFound(["role"]), why);
  }
  assert.deepEqual(await ask("ticket.robot", { own: hidden, role: hidden }), notFound(["own"]));
});

test("(S) rule 43: what the role read is cut to what whoever asks may read", async (t) => {
  const { ask, make, add, turn } = await deskOf(t);
  const [seen, hidden, report] = [await add("support"), await add("sales"), await make("report", {})];
  const told = { ticket: seen, status: "open" };
  assert.deepEqual(await ask("ticket.tell", { role: seen }), { ...done, output: told });
  assert.deepEqual(await ask("ticket.tell", { role: hidden }), { ...done, hidden: true });
  // Ana may read no report at all.
  assert.deepEqual(await ask("ticket.tell", { role: seen, report }), { ...done, output: told, hidden: true });
  assert.deepEqual(await ask("ticket.tell", { role: hidden, report }), { ...done, hidden: true });
  turn.bearers = [[member("without-status")]];
  assert.deepEqual(await ask("ticket.tell", { role: seen }), { ...done, output: { ticket: seen }, hidden: true });
});

test("(S) rule 43: a new ticket out of the author's reach is saved, and the answer has nothing of it", async (t) => {
  const { ask, rowsIn } = await deskOf(t);
  const answer = await ask("ticket.create", { title: "marked", team: "sales" });
  assert.deepEqual(answer, { ...done, hidden: true });
  const { ticket: saved } = await rowsIn(acme);
  assert.deepEqual(
    saved?.map(({ title, team }) => [title, team]),
    [["marked", "sales"]],
  );
});

test("(S) rule 43: whoever gives a ticket away can save that, and the answer has nothing of it any more", async (t) => {
  const { ask, add, rowsIn } = await deskOf(t);
  const [first, second, hidden] = [await add("support"), await add("support"), await add("sales")];
  const kept = await ask("ticket.give", { ticket: first, team: "support" });
  assert.deepEqual(kept, { ...done, output: { ticket: first, status: "open" } });
  assert.deepEqual(await ask("ticket.give", { ticket: first, team: "sales" }), { ...done, hidden: true });
  const updated = await ask("ticket.update", { id: second, version: 1, team: "sales" });
  assert.deepEqual(updated, { ...done, hidden: true });
  assert.deepEqual(await ask("ticket.give", { ticket: hidden, team: "support" }), notFound(["ticket"]));
  const { ticket: saved } = await rowsIn(acme);
  assert.deepEqual(
    saved?.map(({ team }) => team),
    ["sales", "sales", "sales"],
  );
});

test("(S) rule 6: a right with a check holds for the ticket as the action leaves it", async (t) => {
  const { ask, add, rowsIn, turn } = await deskOf(t);
  const ticket = await add("support");
  const before = await rowsIn(acme);
  turn.bearers = [[member("giver")]];
  const refused = { ok: false, code: "access.denied", message: "You may not do this." };
  assert.partialDeepStrictEqual(await ask("ticket.give", { ticket, team: "other" }), refused);
  assert.deepEqual(await rowsIn(acme), before);
  assert.deepEqual(await ask("ticket.give", { ticket, team: "sales" }), { ...done, hidden: true });
});
