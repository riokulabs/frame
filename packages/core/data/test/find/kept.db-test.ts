// RFC 58, "What a request may cost the database": two who ask the same get the text of one statement, and each only their own
// records.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { openDatabase } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, birch, desk, idOf, numbersOf, readsOf } from "./support/desk.ts";

const [ana, ben] = [idOf(901), idOf(902)];
const as = (member: string, ...roles: string[]): Principal => ({ kind: "member", member, roles });
const key = await crypto.subtle.importKey("raw", new Uint8Array(32).fill(7), "HKDF", false, ["deriveKey"]);
const fields = ["title", "team", "customer"];

/** Tickets 1 to 6 of Acme and 11 to 16 of Birch. The odd ones are Ana's, the even ones Ben's, and so are the customers. */
async function shared(t: Parameters<typeof desk>[0]) {
  const mine = [
    readsOf("ticket", fields, ({ createdBy }, member) => createdBy?.eq(member)),
    readsOf("customer", ["name"], ({ createdBy }, member) => createdBy?.eq(member)),
  ];
  const all = [readsOf("ticket", fields), readsOf("customer", ["name"])];
  const own = await desk(
    t,
    { mine, all, red: [readsOf("ticket", ["title"], ({ team }) => team?.eq("red"))] },
    { markKeys: [{ mark: "0a1b2c3d", key }], foreignKeys: false },
  );
  for (const [workspace, from] of [
    [acme, 0],
    [birch, 10],
  ] as const) {
    const by = (n: number) => ({ created_by: n % 2 === 1 ? ana : ben });
    await own.saveIn(
      workspace,
      [21, 22].map((n) => [n + from, { name: `Customer ${n % 2}`, ...by(n) }] as const),
      "customer",
    );
    await own.saveIn(
      workspace,
      [1, 2, 3, 4, 5, 6].map((n) => {
        const team = n < 4 ? "red" : "blue";
        return [
          n + from,
          { title: `T${n}`, team, customer_id: idOf((n % 2 === 1 ? 21 : 22) + from), ...by(n) },
        ] as const;
      }),
    );
  }
  const database = await openDatabase({ ...own.options, statements: "kept" });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  return (bearer: Principal, question: object, workspace = acme) =>
    own.find([bearer], question, { at: database, workspace, asker: { kind: "member", member: ana } });
}

const questions: Readonly<Record<string, readonly [question: object, ofAna: number[], ofBen: number[]]>> = {
  "all of them": [{}, [1, 3, 5], [2, 4, 6]],
  "a condition": [{ where: { field: "team", op: "eq", value: "red" } }, [1, 3], [2]],
  "a list of values": [{ where: { field: "title", op: "in", value: ["T1", "T2", "T5"] } }, [1, 5], [2]],
  "a condition about a related record": [
    { where: { relation: "customer", some: { field: "name", op: "eq", value: "Customer 1" } } },
    [1, 3, 5],
    [],
  ],
  "an order over a related record": [{ sort: ["customer.name", "-id"] }, [5, 3, 1], [6, 4, 2]],
};

test(`${engine}: two members with one role, and two workspaces, never get the records of each other`, async (t) => {
  const find = await shared(t);
  // Twice, so that each also gets a text that was kept for somebody else.
  for (const time of ["first", "kept"]) {
    for (const [what, [question, ofAna, ofBen]] of Object.entries(questions)) {
      for (const [workspace, from] of [
        [acme, 0],
        [birch, 10],
      ] as const) {
        for (const [member, expected] of [
          [ana, ofAna],
          [ben, ofBen],
        ] as const) {
          const { records } = await find(as(member, "mine"), question, workspace);
          const numbers = expected.map((n) => n + from);
          assert.deepEqual(numbersOf(records), numbers, `${what}, ${time}`);
        }
      }
    }
  }
});

test(`${engine}: each goes through their own pages, and gets their own customers with them`, async (t) => {
  const find = await shared(t);
  for (const [member, pages, customer] of [
    [ana, [[1, 3], [5]], 21],
    [ben, [[2, 4], [6]], 22],
    [ana, [[1, 3], [5]], 21],
  ] as const) {
    const question = { limit: 2, include: { customer: { select: ["name"] } } };
    const first = await find(as(member, "mine"), question);
    const second = await find(as(member, "mine"), { ...question, after: first.next });
    assert.deepEqual(
      [first, second].map(({ records }) => numbersOf(records)),
      pages,
    );
    for (const record of [...first.records, ...second.records]) {
      assert.deepEqual(record["customer"], { id: idOf(customer), version: 1, name: `Customer ${customer % 2}` });
    }
  }
});

test(`${engine}: the same question of people with other rights is another form`, async (t) => {
  const find = await shared(t);
  const asked = async (role: string) => numbersOf((await find(as(ana, role), { select: ["title"] })).records);
  for (const _ of ["first", "kept"]) {
    assert.deepEqual(await asked("all"), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(await asked("mine"), [1, 3, 5]);
    assert.deepEqual(await asked("red"), [1, 2, 3]);
  }
});

test(`${engine}: 50 requests with a new form at the same moment each get their own values`, async (t) => {
  const find = await shared(t);
  const asked = Array.from({ length: 50 }, async (_, index) => {
    const title = `T${(index % 6) + 1}`;
    const { records } = await find(as(ana, "all"), { where: { field: "title", op: "eq", value: title } });
    assert.deepEqual(numbersOf(records), [(index % 6) + 1]);
  });
  await Promise.all(asked);
});
