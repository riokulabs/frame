// RFC 24 rules 10 to 17 and 56 on a server: nobody overwrites a change that they have not seen.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Seen } from "@unpublished/contracts";
import { openDatabase } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { asked, changingDesk, code, conflict, later, needed, refusedWith, ticket } from "./support/changing.ts";
import { acme, ana, anaId, begun, idOf, member } from "./support/desk.ts";

test(`${engine}: RFC 24 rules 10, 12, 13 and 15: a change needs the version of now, and the refusal says what changed`, async (t) => {
  const { change, set, everything, row, entries } = await changingDesk(t);
  assert.deepEqual(await change({ title: "b", priority: "low" }, { version: 1 }), { version: 2 });
  // As `add` will leave it: a version that replaced nothing.
  await set({ version: 3 });
  const before = await everything();
  const refused = [
    [undefined, needed],
    [{}, needed],
    [{ version: 2 }, conflict(3, [])],
    [{ version: 1 }, conflict(3, ["priority", "title"])],
    [{ version: 4 }, conflict(3, [])],
    [{ version: "3" as unknown as number }, conflict(3, [])],
    [{ expectedEditVersion: 1 }, conflict(3, ["priority", "title"])],
    [{ expectedEditVersion: 4 }, conflict(3, [])],
    [{ version: 3, expectedEditVersion: 1 }, conflict(3, ["priority", "title"])],
  ] as const;
  for (const [seen, expected] of refused) {
    for (const values of [{ title: "c" }, { team: null }, { priority: "low" }]) {
      await assert.rejects(change(values, seen), expected, JSON.stringify(seen));
    }
  }
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await change({ title: "c" }, { expectedEditVersion: 2 }), { version: 4 });
  assert.deepEqual(await change({ title: "d" }, { version: 4, expectedEditVersion: 4 }), { version: 5 });
  const { version, edit_version, title, updated_at, updated_by, created_at } = await row();
  assert.deepEqual([version, edit_version, title, updated_at, updated_by], [5, 5, "d", later, anaId]);
  assert.notEqual(created_at, later);
  assert.deepEqual((await entries()).slice(-1), [{ version: 5, part: 0, values: { "app.fld_title": ["c", "d"] } }]);
});

test(`${engine}: (S) RFC 24 rule 13: the names of the changed fields leave out what somebody may not read`, async (t) => {
  const { change } = await changingDesk(t);
  await change({ title: "b", secret: "x", team: "y" }, { version: 1 });
  await assert.rejects(change({ title: "c" }, { version: 1 }), conflict(2, ["secret", "team", "title"]));
  await assert.rejects(change({ title: "c" }, { version: 1 }, asked("editor-without-secret")), conflict(2, ["title"]));
});

test(`${engine}: RFC 24 rule 16: where nothing differs, nothing is written`, async (t) => {
  const { act, change, everything } = await changingDesk(t, { team: "\u00e9" });
  const values = {
    ...{ rate: "12.5", fee: { amount: "10.5", currency: "EUR" }, due: "2026-12-23T10:00:00Z", large: "7", body: "a" },
    ...{ share: 0.1, urgent: false, day: "2026-02-28", clock: "23:59:59", count: 0 },
    ...{ shift: { start: "2026-12-23T10:00:00Z", end: null }, visit: { local: "2026-07-01T09:00:00", zone: "UTC" } },
  };
  const sample = idOf(2);
  await act({ part: { name: "sample.create" }, head: { action: "sample.create" } }, ({ create }) =>
    create({ id: sample, ...values }, "sample"),
  );
  const before = await everything();
  assert.deepEqual(await change({}, { version: 1 }), { version: 1 });
  assert.deepEqual(await change({ team: "e\u0301", title: "a", reference: null }, { version: 1 }), { version: 1 });
  const same = { ...values, rate: "12.50", fee: { currency: "EUR", amount: "10.50" }, due: "2026-12-23T10:00:00.000Z" };
  const update = (given: object) =>
    act({ ...asked(), part: { name: "sample.update", asked: true } }, ({ data }) =>
      data("sample").update(sample, { ...given }, { version: 1 }),
    );
  assert.deepEqual(await update(same), { version: 1 });
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await update({ rate: "12.51" }), { version: 2 });
});

test(`${engine}: RFC 24 rules 15, 17 and 35: one part raises the version once, until another part changes the record`, async (t) => {
  const { act, row, entries } = await changingDesk(t);
  const versions = await act(code(), async ({ save, data }) => {
    const tickets = data("ticket");
    await tickets.get(ticket, { lock: true });
    const called = save.part({ name: "ticket.close", by: ana, causedBy: 0 }, code().bearers ?? []).data("ticket");
    const first = await tickets.update(ticket, { title: "b" });
    const second = await tickets.update(ticket, { title: "c", team: "x" });
    const third = await called.update(ticket, { title: "d" }, second);
    const fourth = await tickets.update(ticket, { title: "e" });
    const fifth = await tickets.update(ticket, { title: "d" }, fourth);
    return [first, second, third, fourth, fifth].map(({ version }) => version);
  });
  assert.deepEqual(versions, [2, 2, 3, 4, 4]);
  // The last two are as before in the end, so they give no entry, although the version rose.
  assert.deepEqual(await entries(), [
    { version: 2, part: 0, values: { "app.fld_title": ["a", "c"], "app.fld_team": [null, "x"] } },
    { version: 3, part: 1, values: { "app.fld_title": ["c", "d"] } },
  ]);
  const { version, edit_version, title } = await row();
  assert.deepEqual([version, edit_version, title], [4, 4, "d"]);
});

test(`${engine}: RFC 24 rules 17 and 35: a new record that the same action changes has one entry and one version`, async (t) => {
  const { act, everything } = await changingDesk(t);
  const own = idOf(5);
  const seen = await act({ ...asked("editor"), part: { name: "ticket.raise" } }, async ({ save, data }) => {
    const made = await data("ticket").create({ id: own, title: "a" });
    assert.deepEqual(await data("ticket").update(own, { title: "b" }, made), { version: 1 });
    return save.changed(code().bearers ?? []);
  });
  assert.deepEqual(
    seen.map(({ id, kind, version, after }) => [id, kind, version, after?.["title"]]),
    [[own, "create", 1, "b"]],
  );
  const changes = ((await everything()).changes ?? []).filter(({ record }) => record === own);
  assert.deepEqual(
    changes.map(({ kind, version, values }) => [kind, version, values?.["app.fld_title"]]),
    [["create", 1, [null, "b"]]],
  );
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

test(`${engine}: (S) after a change with an old version was refused and caught, the next action begins with the values of now`, async (t) => {
  const { act, entries } = await changingDesk(t);
  await act(code(), async ({ save, data }) => {
    await data("ticket").get(ticket, { lock: true });
    await data("ticket").update(ticket, { title: "b" });
    await assert.rejects(data("ticket").update(ticket, { title: "x" }, { version: 1 }), conflict(2, []));
    const called = save.part({ name: "ticket.close", by: ana, causedBy: 0 }, code().bearers ?? []);
    await called.data("ticket").update(ticket, { title: "c" }, { version: 2 });
  });
  assert.deepEqual(
    (await entries()).map(({ version, values }) => [version, values?.["app.fld_title"]]),
    [
      [2, ["a", "b"]],
      [3, ["b", "c"]],
    ],
  );
});

test(`${engine}: (S) the ID of a ticket is that of no customer, also after the ticket was changed`, async (t) => {
  const { act } = await changingDesk(t);
  // Both roles together may read customers, so nothing but the collection can refuse them here.
  const both = [member("editor", "task-editor")];
  // The first of these actions may change customers too, and the second one only tickets.
  for (const action of ["ticket.raise", "ticket.update"]) {
    const naming = act({ ...code(), bearers: both, head: { action } }, ({ save }) =>
      save.load(["ticket", "customer"].map((collection) => ({ collection, id: ticket, readers: both }))),
    );
    await assert.rejects(naming, refusedWith("data.not_found"), action);
  }
  const mixing = act({ ...code(), bearers: both }, async ({ data }) => {
    await data("ticket").get(ticket, { lock: true });
    await data("ticket").update(ticket, { title: "b" });
    await data("customer").update(ticket, { name: "b" }, { version: 2 });
  });
  await assert.rejects(mixing, refusedWith("data.not_found"));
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

test(`${engine}: whoever has another version than that of now holds nobody up, and never saves`, async (t) => {
  const { act, change, row, options } = await changingDesk(t);
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  const set = (version: number) =>
    elsewhere.transaction(acme, ({ build, run }) =>
      run(build.updateTable("ticket").set({ version }).where("workspace_id", "=", acme).where("id", "=", ticket)),
    );
  await change({ title: "b" }, { version: 1 });
  const tries = async (version: number, next: number, changed: string[], loading = async () => {}) => {
    const late = act(asked(), async ({ save, data }) => {
      const loaded = save.load(requested({ version }));
      await loading();
      await loaded;
      await set(next); // It would wait for a lock, and then fail.
      return data("ticket").update(ticket, { title: "late" }, { version });
    });
    await assert.rejects(late, conflict(next, changed));
  };
  await tries(1, 2, ["title"]); // Too old from the beginning.
  const isHeld = Promise.withResolvers<void>();
  const mayEnd = Promise.withResolvers<void>();
  const holder = elsewhere.transaction(acme, async (session) => {
    await session.lock("ticket", [ticket]);
    isHeld.resolve();
    await mayEnd.promise;
    const { build, run } = session;
    await run(
      build.updateTable("ticket").set({ version: 3 }).where("workspace_id", "=", acme).where("id", "=", ticket),
    );
  });
  await isHeld.promise;
  // Right when they came, and too old once whoever has the record is done with it.
  await tries(2, 3, [], async () => {
    await sleep(50);
    mayEnd.resolve();
    await holder;
  });
  await tries(4, 4, []); // It becomes right while they run, and nobody has locked the record for it.
  assert.equal((await row()).title, "b");
});

test(`${engine}: (S) of a thousand changes with a version that others have too, one for each version is saved`, async (t) => {
  const { row, entries, options, tables } = await changingDesk(t);
  const [rounds, people] = [40, 25];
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

test(`${engine}: RFC 24 rule 14: code needs no version for what was locked before it read it`, async (t) => {
  const { act, everything } = await changingDesk(t);
  const named = [{ collection: "ticket", id: ticket, readers: code().bearers ?? [] }];
  const before = await everything();
  const refuse = (work: Parameters<typeof act>[1], acting = code()) => assert.rejects(act(acting, work), needed);
  // Not named and never read, read without a lock, or read before the lock came.
  await refuse(({ data }) => data("ticket").update(ticket, { title: "b" }));
  await refuse(async ({ data }) => {
    await data("ticket").get(ticket);
    return data("ticket").update(ticket, { title: "b" });
  });
  const called = (save: { part: ReturnType<typeof begun>["save"]["part"] }, name: string) =>
    save.part({ name, by: ana }, code().bearers ?? []).data("ticket");
  await refuse(async ({ save, data }) => {
    await data("ticket").get(ticket);
    await save.load(named);
    called(save, "ticket.close");
    return data("ticket").update(ticket, { title: "b" });
  });
  // An action of the model that code calls has only what that code saw.
  await refuse(async ({ save }) => {
    await save.load(named);
    return called(save, "ticket.update").update(ticket, { title: "b" });
  });
  // The request itself named `ticket.update`: whoever asked saw the record earlier.
  await refuse(async ({ save, data }) => {
    await save.load(named);
    return data("ticket").update(ticket, { title: "b" });
  }, asked());
  assert.deepEqual(await everything(), before);
});

test(`${engine}: RFC 24 rule 14: after step 9, or after a lock, code replaces values without a version`, async (t) => {
  const { act, row } = await changingDesk(t);
  const bearers = code().bearers ?? [];
  const named = [{ collection: "ticket", id: ticket, readers: bearers }];
  const update = async (title: string, work: (action: ReturnType<typeof begun>) => Promise<unknown>) => {
    await act(code(), async (action) => {
      await work(action);
      await action.data("ticket").update(ticket, { title });
    });
    assert.equal((await row()).title, title);
  };
  await update("locked", ({ data }) => data("ticket").get(ticket, { lock: true }));
  await act(code(), async ({ save }) => {
    await save.load(named);
    const own = save.part({ name: "ticket.raise", by: ana }, bearers).data("ticket");
    await own.update(ticket, { title: "never read" });
    // The target was locked before, so `ctx.run("ticket.update", …)` needs none either.
    await save.load(named);
    await save
      .part({ name: "ticket.update", by: ana, causedBy: 0 }, bearers)
      .data("ticket")
      .update(ticket, { title: "run" });
  });
  assert.equal((await row()).title, "run");
});
