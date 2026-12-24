// RFC 24 rules 43, 44 and 46 on a server: an action is saved with its history and its events, or nothing of it is.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { openDatabase, type Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { changingDesk, code, later, refusedWith, ticket } from "./support/changing.ts";
import { lineTo } from "./support/cut-line.ts";
import { type Acting, acme, begun, idOf, member } from "./support/desk.ts";
import { rowsIn } from "./support/everything.ts";
import { provenIn } from "./support/proven.ts";

const event = { name: "ticket.passed", record: ticket, part: 0 };
const raise: Acting = { ...code(), head: { action: "ticket.raise", id: idOf(950), now: later } };
const work = ({ data }: ReturnType<typeof begun>) => data("ticket").update(ticket, { title: "b" }, { version: 1 });
const isLost = { code: /^database\.(?:unavailable|outcome_unknown)$/ };

test(`${engine}: (S) cut at any statement, and while it is saved: all of the action is there or nothing`, async (t) => {
  const { options, tables, everything } = await changingDesk(t);
  let atCommit: "before" | "answered" | undefined;
  let isPrepared = false;
  /** MariaDB gets the text first, and is told to run it with what is sent next. */
  const watch = (sent: string) => {
    const hasText = /COMMIT(?!TED)/.test(sent);
    const runs = engine === "mariadb" ? isPrepared : hasText;
    isPrepared = hasText;
    return runs ? atCommit : undefined;
  };
  const line = await lineTo(t, options.host, options.port ?? 0, watch);
  const far = await openDatabase({ ...options, host: "127.0.0.1", port: line.port });
  t.after(() => far.close(AbortSignal.timeout(2000)));
  const undone = new Error("undone");
  let sent = 0;
  /** Cuts right before this statement. */
  const act = async (cutAt: number, end = () => {}) => {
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
      const { run, rows, lock } = session;
      const cutting: Session = { ...session, run: counted(run), rows: counted(rows), lock: counted(lock) };
      const action = begun(cutting, tables, raise);
      await work(action);
      await action.save.end([event]);
      end();
    });
  };
  const before = await everything();
  const undo = () => {
    throw undone;
  };
  await assert.rejects(act(0, undo), (error) => error === undone);
  const all = sent;
  // The change, its two entries, the commit and the outbox, and what is locked and read for them.
  assert.ok(all >= 7, String(all));
  for (let at = 1; at <= all; at += 1) {
    await assert.rejects(act(at), isLost, `at statement ${at}`);
    assert.deepEqual(await everything(), before, `at statement ${at}`);
  }
  atCommit = "before";
  await assert.rejects(act(0), isLost);
  assert.deepEqual(await everything(), before);
  // The server has saved it, but nobody could tell. So whoever asked does not hear "saved", and nothing is missing.
  atCommit = "answered";
  await assert.rejects(act(0), isLost);
  const { sys_outbox: outbox = [], sys_commit: commits = [], changes = [], ticket: tickets = [] } = await everything();
  assert.deepEqual([outbox.length, commits.length, changes.length], [2, 2, 2]);
  assert.equal((tickets[0] as { title: string }).title, "b");
});

test(`${engine}: (S) S-049: a process that is gone before it saved leaves nothing, and its ticket is free`, async (t) => {
  const { options, everything, change } = await changingDesk(t);
  const { password, keyOf: _, ...rest } = options;
  const env = { ...process.env, TEST_OPTIONS: JSON.stringify({ ...rest, password: password?.reveal() }) };
  const before = await everything();
  const file = join(import.meta.dirname, "support/vanishing.ts");
  assert.equal((await promisify(execFile)(process.execPath, [file], { env, timeout: 20_000 })).stdout, "sent");
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await change({ title: "b" }, { version: 1 }), { version: 2 });
});

test(`${engine}: rule 44: 500 records are saved, each counted once, and one more refuses the whole action`, async (t) => {
  const { act, everything } = await changingDesk(t);
  const acting: Acting = { bearers: [member("writer", "editor")] };
  const make = async ({ create, save }: ReturnType<typeof begun>, count: number) => {
    let last = "";
    for (let index = 0; index < count; index += 1) {
      last = (await create({ count: index }, "sample")).id;
    }
    const again = save.part({ name: "sample.update" }, [member("editor")]);
    await again.data("sample").update(last, { count: -1 }, { version: 1 });
  };
  const before = await everything();
  const tooMany = refusedWith("data.too_many_records");
  await assert.rejects(
    act(acting, (action) => make(action, 501)),
    tooMany,
  );
  // Code that goes on as if nothing were wrong.
  await assert.rejects(
    act(acting, (action) => make(action, 501).catch(() => {})),
    tooMany,
  );
  assert.deepEqual(await everything(), before);
  await act(acting, (action) => make(action, 500));
  assert.equal((await everything()).sample?.length, 500);
});

test(`${engine}: rule 46: a dry run writes the same rows and events, and leaves every table as it was`, async (t) => {
  const { database, tables, everything } = await changingDesk(t);
  const before = await everything();
  const undone = new Error("a dry run");
  let dry: unknown;
  const act = (isDry: boolean) =>
    database.transaction(acme, async (session) => {
      const action = begun(session, tables, raise);
      await work(action);
      await action.save.end([event]);
      if (isDry) {
        dry = provenIn(await rowsIn(session, tables));
        throw undone;
      }
    });
  await assert.rejects(act(true), (error) => error === undone);
  assert.deepEqual(await everything(), before);
  await act(false);
  const saved = await everything();
  assert.deepEqual(dry, saved);
  assert.equal(saved.sys_outbox?.length, 2);
});
