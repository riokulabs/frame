// RFC 24 rules 10 to 17 and 56 on a server: nobody overwrites a change that they have not seen.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Seen } from "@unpublished/contracts";
import { openDatabase } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { asked, changingDesk, code, conflict, ticket } from "./support/changing.ts";
import { acme, begun, idOf, member } from "./support/desk.ts";

test(`${engine}: (S) RFC 24 rule 13: the names of the changed fields leave out what somebody may not read`, async (t) => {
  const { change } = await changingDesk(t);
  await change({ title: "b", secret: "x", team: "y" }, { version: 1 });
  await assert.rejects(change({ title: "c" }, { version: 1 }), conflict(2, ["secret", "team", "title"]));
  await assert.rejects(change({ title: "c" }, { version: 1 }, asked("editor-without-secret")), conflict(2, ["title"]));
});

test(`${engine}: (S) after two changes of one record at the same moment, the next one begins with both of them`, async (t) => {
  const { act, row, entries } = await changingDesk(t, { title: "a", team: "sales" });
  await act(code(), async ({ data }) => {
    const { update } = data("ticket");
    await data("ticket").get(ticket, { lock: true });
    await Promise.all([update(ticket, { title: "b" }), update(ticket, { team: "support" })]);
    await update(ticket, { title: "a" });
  });
  const { title, team, version } = await row();
  assert.deepEqual([title, team, version], ["a", "support", 2]);
  assert.deepEqual(
    (await entries()).map(({ values }) => values?.["app.fld_team"]),
    [["sales", "support"]],
  );
});

test(`${engine}: of two at the same moment, one is saved and the other hears of the version of now`, async (t) => {
  const { change, row, entries, options, tables } = await changingDesk(t);
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  const other = elsewhere.transaction(acme, async (session) => {
    const { save, data } = begun(session, tables, { ...asked(), head: { id: idOf(800), action: "ticket.update" } });
    const answer = await data("ticket").update(ticket, { title: "c" }, { version: 1 });
    await save.end([]);
    return answer;
  });
  const both = await Promise.allSettled([change({ title: "b" }, { version: 1 }), other]);
  const lost = both.filter((one) => one.status === "rejected");
  assert.equal(lost.length, 1);
  assert.ok(conflict(2, ["title"])(lost[0]?.reason));
  assert.equal((await row()).version, 2);
  assert.equal((await entries()).length, 1);
});

/** As a request does it: the record is loaded with the version that somebody has seen, and then changed. */
const requested = (seen: Seen, id = ticket, readers = [member("editor")]) => [
  { collection: "ticket", id, readers, seen },
];

test(`${engine}: (S) of 400 changes with a version that others have too, one for each version is saved`, async (t) => {
  const { row, entries, options, tables } = await changingDesk(t);
  const [rounds, people] = [16, 25];
  const everybody = await openDatabase({ ...options, max: people });
  t.after(() => everybody.close(AbortSignal.timeout(2000)));
  for (let version = 1; version <= rounds; version += 1) {
    const all = Array.from({ length: people }, (_, index) =>
      everybody.transaction(acme, async (session) => {
        const number = 10_000 * version + 100 * index;
        const head = { id: idOf(number), action: "ticket.update" };
        const { save, data } = begun(session, tables, { ...asked(), head, from: number + 1 });
        await save.load(requested({ version }));
        await data("ticket").update(ticket, { title: `${version}-${index}` }, { version });
        await save.end([]);
      }),
    );
    const saved = (await Promise.allSettled(all)).filter(({ status }) => status === "fulfilled");
    assert.equal(saved.length, 1, `version ${version}`);
  }
  assert.equal((await row()).version, rounds + 1);
  assert.equal((await entries()).length, rounds);
});

test(`${engine}: (S) an old version of a hidden record gets the answer of one that nobody has`, async (t) => {
  const { act, change } = await changingDesk(t);
  await change({ title: "b" }, { version: 1 });
  const answers = await Promise.allSettled(
    [ticket, idOf(77)].map((id) =>
      act(asked(), ({ save }) => save.load(requested({ version: 1 }, id, [member("nobody")]))),
    ),
  );
  const refusals = answers.map((answer) => answer.status === "rejected" && [answer.reason.code, answer.reason.message]);
  assert.deepEqual(refusals, Array(2).fill(["data.not_found", "There is no such record."]));
});
