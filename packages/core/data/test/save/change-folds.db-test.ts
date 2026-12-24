// RFC 28 rules 9, 11 and 13 to 15 on a server: whoever changes a text of a record changes its folded form with it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { openDatabase, type Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { asked, changingDesk, code, ticket } from "./support/changing.ts";
import { acme, begun, birch, idOf } from "./support/desk.ts";

/** RFC 28 rule 5 makes the name. */
const ofTickets = "sys_fold1_ticket_9d63f9365f";
const first = { title: "Broken", team: "SALES", secret: "Key", reference: "R1" };
const firstFolds = { title: "broken", team: "sales", secret: "key", reference: "r1" };
const own = { workspace_id: acme, id: ticket };

async function desk(t: TestContext) {
  const made = await changingDesk(t, first);
  const folds = async () => (await made.everything())[ofTickets];
  /** Straight to the row of the folded forms, as no action does it. */
  const direct = (work: (session: Session) => Promise<number>) =>
    made.act(asked(), async (_, session) => assert.equal(await work(session), 1));
  const remove = () =>
    direct(({ build, run }) =>
      run(build.deleteFrom(ofTickets).where("workspace_id", "=", acme).where("id", "=", ticket)),
    );
  const mark = (values: object) =>
    direct(({ build, run }) =>
      run(build.updateTable(ofTickets).set(values).where("workspace_id", "=", acme).where("id", "=", ticket)),
    );
  return { ...made, folds, remove, mark };
}

test(`${engine}: RFC 28 rule 11: a changed text, an emptied one and a hidden one have their new folded form`, async (t) => {
  const { change, folds, options, tables } = await desk(t);
  // A ticket of another workspace with the same ID stays as it is.
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  await elsewhere.transaction(birch, async (session) => {
    const { save, create } = begun(session, tables, { head: { id: idOf(800) } });
    await create({ id: ticket, ...first });
    await save.end([]);
  });
  const ofBirch = { ...own, workspace_id: birch, ...firstFolds };
  let now: object = firstFolds;
  const steps: [values: object, folded: object, role?: string][] = [
    [{ title: "\u00c9t\u00e9" }, { title: "ete" }],
    // The folded form stays the same, and MariaDB has to find the row all the same.
    [{ title: "ETE" }, { title: "ete" }],
    [
      { team: null, reference: "R2" },
      { team: null, reference: "r2" },
    ],
    [{ secret: "NEW" }, { secret: "new" }, "editor-without-secret"],
    [{ secret: "NEW" }, {}, "editor-without-secret"],
  ];
  for (const [index, [values, folded, role]] of steps.entries()) {
    assert.deepEqual(await change(values, { version: index + 1 }, asked(role)), { version: index + 2 });
    now = { ...now, ...folded };
    assert.deepEqual(await folds(), [{ ...own, ...now }, ofBirch]);
  }
});

test(`${engine}: RFC 28 rule 11: of two changes in one action, the last one stays`, async (t) => {
  const { act, folds } = await desk(t);
  await act(code(), async ({ data }) => {
    await data("ticket").get(ticket, { lock: true });
    await data("ticket").update(ticket, { title: "One", team: "A" });
    await data("ticket").update(ticket, { title: "TWO" });
  });
  assert.deepEqual(await folds(), [{ ...own, ...firstFolds, title: "two", team: "a" }]);
});

test(`${engine}: RFC 28 rule 13: only the texts that change are written, and without one the row is not touched`, async (t) => {
  const { change, folds, mark, remove } = await desk(t);
  await mark({ title: "marked" });
  await change({ title: "Broken", team: "Support" }, { version: 1 });
  assert.deepEqual(await folds(), [{ ...own, ...firstFolds, title: "marked", team: "support" }]);
  await remove();
  await change({ title: "Broken", priority: "low" }, { version: 2 });
  assert.equal(await folds(), undefined);
});

test(`${engine}: RFC 28 rules 11 and 15: a record of an older release gets its row, with all its texts`, async (t) => {
  const { change, folds, remove } = await desk(t);
  await remove();
  await change({ title: "Fixed", reference: null }, { version: 1 });
  assert.deepEqual(await folds(), [{ ...own, ...firstFolds, title: "fixed", reference: null }]);
});
