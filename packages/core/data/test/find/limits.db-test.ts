// How long a question may take (RFC 27 rule 42).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Asking, makeFinder, makeRecordStore } from "@unpublished/data";
import type { Database, Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { accessFor, acme, ana, desk, member, model, numbersOf, reads, readsOf } from "./support/desk.ts";

const roles = { agent: [reads(["title", "customer"]), readsOf("customer", ["name"])] };
const bearers = [member("agent")];
const asking: Asking = {
  ...{ bearers, now: "2026-12-23T10:00:00.000Z", zone: "UTC" },
  asker: { kind: "member", member: ana },
};

async function timed(t: TestContext) {
  const { database, tables, saveIn } = await desk(t, roles);
  await saveIn(
    acme,
    Array.from({ length: 200 }, (_, index) => [index + 1, { name: "Mia" }] as const),
    "customer",
  );
  await saveIn(acme, [[1, { title: "Printer" }]]);
  const place = { model, tables, access: accessFor(roles) };
  /** The question gets the session that `change` makes of the one with its time. */
  const through = (change: (timed: Session, ms: number) => Session, calls: (number | undefined)[] = []): Database => ({
    ...database,
    read: (workspace, run, options) => {
      calls.push(options?.statementMs);
      const refuse = () => assert.fail("A statement does not count for the time of the question.");
      const own = (session: Session): Session => ({
        ...session,
        rows: refuse,
        within: (ms) => change(session.within(ms), ms),
      });
      return database.read(workspace, (session) => run(own(session)), options);
    },
  });
  return { database, place, through };
}

/** The server counts 200 to the power of 4, which takes far longer than any time here. */
const slow = ({ build, rows, workspaceId }: Session) =>
  rows(
    build
      .selectFrom(["customer as a", "customer as b", "customer as c", "customer as d"])
      .select(({ fn }) => fn.countAll().as("all"))
      .where("a.workspace_id", "=", workspaceId)
      .where("b.workspace_id", "=", workspaceId)
      .where("c.workspace_id", "=", workspaceId)
      .where("d.workspace_id", "=", workspaceId),
    { all: "integer" },
  );

for (const [who, job, message] of [
  ["a request", false, "This question took longer than 0.2 seconds."],
  ["a job", true, "This question took longer than 0.3 seconds."],
] as const) {
  test(`${engine}: RFC 27 rule 42: the server ends a slow question of ${who}, and answers the next one`, async (t) => {
    const { database, place, through } = await timed(t);
    const finder = makeFinder({ ...place, questionMs: { usual: 200, job: 300 } });
    const ended: unknown[] = [];
    const at = through((session) => ({
      ...session,
      rows: async (...asked) => {
        await slow(session).catch((error: Error) => {
          ended.push((error.cause as { code: unknown }).code);
          throw error;
        });
        return session.rows(...asked);
      },
    }));
    const question = { from: "ticket" };
    const error = { name: "Error", code: "data.query_too_slow", fields: [], message };
    await assert.rejects(finder.find(at, acme, question, { ...asking, job }), error);
    // This is how the server says that it ended the statement itself.
    assert.deepEqual(ended, [{ postgres: "57014", mariadb: 1969 }[engine]]);
    assert.deepEqual(numbersOf((await finder.find(database, acme, question, asking)).records), [1]);
  });
}

test(`${engine}: RFC 27 rule 42: all statements of a question share 5 seconds, and 60 in a job`, async (t) => {
  const { place, through } = await timed(t);
  const [times, calls]: [number[], (number | undefined)[]] = [[], []];
  let statements = 0;
  const at = through((session, ms) => {
    times.push(ms);
    const rows: Session["rows"] = (...asked) => {
      statements += 1;
      return session.rows(...asked);
    };
    return { ...session, rows };
  }, calls);
  const question = { count: "exact" as const, include: { customer: {} } };
  const finder = makeFinder(place);
  await finder.find(at, acme, { from: "ticket", ...question }, asking);
  assert.ok(statements > 1);
  await finder.find(at, acme, { from: "ticket", ...question }, { ...asking, job: true });
  assert.deepEqual(
    [times, calls],
    [
      [5000, 60_000],
      [5000, 60_000],
    ],
  );
  await makeRecordStore(at, { ...place, catalog: [] })
    .read(
      acme,
      bearers,
      undefined,
    )("ticket")
    .find(question);
  assert.deepEqual(times, [5000, 60_000, 5000]);
});
