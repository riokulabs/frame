// RFC 24 rules 43, 44 and 46 on a server: an action is saved with its history and its events, or nothing of it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase, type Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { preparedBy } from "../support/prepared-by.ts";
import { changingDesk, code, later, refusedWith, ticket } from "./support/changing.ts";
import { lineTo } from "./support/cut-line.ts";
import { type Acting, acme, begun, idOf, member } from "./support/desk.ts";

const event = { name: "ticket.passed", record: ticket, part: 0 };
const raise: Acting = { ...code(), head: { action: "ticket.raise", id: idOf(950), now: later } };
const asked: Acting = { ...raise, part: { name: "ticket.update", asked: true } };
const work = ({ data }: ReturnType<typeof begun>) => data("ticket").update(ticket, { title: "b" }, { version: 1 });
const isLost = { code: /^database\.(?:unavailable|outcome_unknown)$/ };

test(`${engine}: (S) cut at any statement, and while it is saved: all of the action is there or nothing`, async (t) => {
  const { options, tables, everything } = await changingDesk(t);
  let atCommit: "before" | "answered" | undefined;
  const watch = (sent: string) => (/COMMIT(?!TED)/.test(sent) ? atCommit : undefined);
  const line = await lineTo(t, options.host, options.port ?? 0, watch);
  const far = await openDatabase({ ...options, host: "127.0.0.1", port: line.port });
  t.after(() => far.close(AbortSignal.timeout(2000)));
  const undone = new Error("undone");
  let sent = 0;
  /** Cuts right before this statement. */
  const act = async (cutAt: number, acting: Acting, end = () => {}) => {
    sent = 0;
    const counted =
      <A extends unknown[], T>(ask: (...given: A) => Promise<T>) =>
      (...given: A) => {
        sent += 1;
        if (sent === cutAt) {
          line.cut();
        }
        return ask(...given);
      };
    await far.transaction(acme, async (session) => {
      const { run, runAll, rows, lock, lockRow } = session;
      const cutting: Session = {
        ...{ ...session, run: counted(run), runAll: counted(runAll), rows: counted(rows) },
        prepared: preparedBy(counted(rows)),
        ...{ lock: counted(lock), lockRow: counted(lockRow) as Session["lockRow"] },
      };
      const action = begun(cutting, tables, acting);
      await work(action);
      await action.save.end([event]);
      end();
    });
  };
  const before = await everything();
  const undo = () => {
    throw undone;
  };
  // Code saves its change at once. What the request itself asked for goes in one message with the history.
  for (const [acting, fewest] of [
    [raise, 4],
    [asked, 2],
  ] as const) {
    await assert.rejects(act(0, acting, undo), (error) => error === undone);
    const all = sent;
    assert.ok(all >= fewest, String(all));
    for (let at = 1; at <= all; at += 1) {
      await assert.rejects(act(at, acting), isLost, `at statement ${at}`);
      assert.deepEqual(await everything(), before, `at statement ${at}`);
    }
  }
  atCommit = "before";
  await assert.rejects(act(0, asked), isLost);
  assert.deepEqual(await everything(), before);
  // The server has saved it, but nobody could tell. So whoever asked does not hear "saved", and nothing is missing.
  atCommit = "answered";
  await assert.rejects(act(0, asked), isLost);
  const { sys_commit: commits = [], changes = [], ticket: tickets = [] } = await everything();
  assert.deepEqual([commits.length, changes.length], [2, 2]);
  assert.equal((tickets[0] as { title: string }).title, "b");
});

test(`${engine}: S-063 if the code goes on after one record too many, none of the 501 is saved`, async (t) => {
  const { act, everything } = await changingDesk(t);
  const before = await everything();
  const addTooMany = async ({ create }: ReturnType<typeof begun>) => {
    for (let index = 0; index < 501; index += 1) {
      await create({ count: index }, "sample");
    }
  };
  await assert.rejects(
    act({ bearers: [member("writer", "editor")] }, (action) => addTooMany(action).catch(() => {})),
    refusedWith("data.too_many_records"),
  );
  assert.deepEqual(await everything(), before);
});
