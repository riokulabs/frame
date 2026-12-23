// RFC 24 rules 26, 27, 32, 33, 47 and 58 on a server: a new record is there with its history, or nothing is.
import assert from "node:assert/strict";
import { connect, createServer, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Principal } from "@unpublished/access";
import type { Forms } from "@unpublished/contracts";
import { type Database, openDatabase, type Session, type Table, tryAgain } from "@unpublished/database";
import { DataError } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import {
  type Acting,
  acme,
  ana,
  anaId,
  begun,
  birch,
  commitId,
  idOf,
  member,
  model,
  now,
  system,
} from "./support/desk.ts";

async function desk(t: TestContext) {
  const { database, tables, options } = await databaseFor(t, model);
  /** Runs one action to its end. */
  const act = <T>(work: (action: ReturnType<typeof begun>) => Promise<T>, acting?: Acting, workspace = acme) =>
    database.transaction(workspace, async (session) => {
      const action = begun(session, tables, acting);
      const answer = await work(action);
      await action.save.end([]);
      return answer;
    });
  const make = (values: object, acting?: Acting, workspace?: string) =>
    act(({ create }) => create(values), acting, workspace);
  return { database, tables, options, act, make, everything: () => everythingIn(database, tables) };
}

/** Each row of each table that belongs to a workspace, for both. An empty table is left out. */
async function everythingIn(database: Database, tables: readonly Table[]) {
  const all: Record<string, unknown[]> = {};
  const ofWorkspaces = tables.filter(({ columns }) => columns.some(({ name }) => name === "workspace_id"));
  for (const workspace of [acme, birch]) {
    for (const { name, columns } of ofWorkspaces) {
      const shape = Object.fromEntries(columns.map((column): [string, keyof Forms] => [column.name, column.form]));
      const rows = await database.read(workspace, ({ build, rows: ask }: Session) =>
        ask(build.selectFrom(name).select(Object.keys(shape)).where("workspace_id", "=", workspace), shape),
      );
      all[name] = [...(all[name] ?? []), ...rows];
    }
  }
  return Object.fromEntries(Object.entries(all).filter(([, rows]) => rows.length > 0));
}

const person = { member: anaId, roles: ["writer"] };
const author = { created_by: anaId, updated_by: anaId };
const ticketRow = {
  ...{ workspace_id: acme, id: idOf(100), version: 1, edit_version: 1, created_at: now, updated_at: now, ...author },
  ...{
    title: "Help",
    priority: "normal",
    reference: null,
    team: null,
    secret: null,
    status: "st_new",
    customer_id: null,
  },
};
const recordRow = {
  ...{ workspace_id: acme, id: idOf(100), collection: "app.col_ticket", state: "live", leads_to: null, marks: null },
};
const commitRow = {
  ...{ workspace_id: acme, id: commitId, at: now, action: "ticket.create", cause: "request", member: anaId },
  ...{ parts: [{ name: "ticket.create", by: ana }], form: 1 },
};

test(`${engine}: a new record is there with its row in sys_record and its action in sys_commit`, async (t) => {
  const { make, everything } = await desk(t);
  assert.deepEqual(await make({ title: "Help" }), { id: idOf(100), version: 1 });
  assert.deepEqual(await everything(), { ticket: [ticketRow], sys_record: [recordRow], sys_commit: [commitRow] });
});

test(`${engine}: RFC 17 rule 9: a text that is left out has its default, though no column has one`, async (t) => {
  const { act, everything } = await desk(t);
  const part = { name: "note.create" };
  await act(async ({ create }) => [await create({}, "note"), await create({ label: null }, "note")], { part });
  const { note = [] } = await everything();
  assert.deepEqual(new Set(note.map((row) => Object(row).label)), new Set(["new", null]));
});

test(`${engine}: a value of each type is saved as it was given, and a text in the form NFC`, async (t) => {
  const { act, everything } = await desk(t);
  const odd = `'); drop table ticket; -- "\\ \u{1f600} é`;
  const sample = {
    ...{ body: `${odd} e\u0301`, count: -7, large: "9007199254740993", rate: "12.5", share: 0.1, urgent: false },
    ...{ day: "2026-02-28", clock: "23:59:59", due: "2026-12-23T10:00:00Z" },
    ...{ fee: { amount: "10.5", currency: "EUR" }, shift: { start: "2026-12-23T10:00:00Z", end: null } },
    visit: { local: "2026-07-01T09:00:00", zone: "Europe/Berlin" },
  };
  await act(({ create }) => create(sample, "sample"), { part: { name: "sample.create" } });
  await act(({ create }) => create({}, "sample"), { head: { id: idOf(1) }, from: 200 });
  const { sample: [saved, empty] = [] } = await everything();
  const own = { workspace_id: acme, version: 1, edit_version: 1, created_at: now, updated_at: now, ...author };
  assert.deepEqual(saved, {
    ...{ ...own, id: idOf(100), body: `${odd} \u00e9`, count: -7, large: "9007199254740993", rate: "12.50" },
    ...{ share: 0.1, urgent: false, day: "2026-02-28", clock: "23:59:59", due: "2026-12-23T10:00:00.000Z" },
    ...{ fee_amount: "10.5000", fee_currency: "EUR", shift_start: "2026-12-23T10:00:00.000Z", shift_end: null },
    ...{ visit_local: "2026-07-01T09:00:00", visit_zone: "Europe/Berlin", visit_utc: "2026-07-01T07:00:00.000Z" },
  });
  const columns = Object.keys(saved as object).filter((name) => !(name in own) && name !== "id");
  assert.deepEqual(empty, { ...own, id: idOf(200), ...Object.fromEntries(columns.map((name) => [name, null])) });
});

test(`${engine}: (S) the author is the person who asks, and nobody for a service or a role`, async (t) => {
  const { make, everything } = await desk(t);
  const role = { kind: "system", role: "writer" } as const;
  const service = { kind: "service", service: "import", token: idOf(7) } as const;
  const agent = { kind: "agent", agents: ["helper"], member: anaId } as const;
  const cases: { by: object; author: string | null; bearers: Principal[] }[] = [
    { by: agent, author: anaId, bearers: [{ kind: "agent", chain: [{ roles: ["writer"] }], actsFor: person }] },
    { by: ana, author: anaId, bearers: [system("writer"), member("writer")] },
    { by: service, author: null, bearers: [{ kind: "service", roles: ["writer"] }] },
    { by: role, author: null, bearers: [system("writer")] },
  ];
  for (const [index, { by, author: who, bearers }] of cases.entries()) {
    const head = { id: idOf(index + 1), member: who ?? undefined } as NonNullable<Acting["head"]>;
    await make({ title: "Help" }, { bearers, head, part: { by: by as typeof ana }, from: 100 + index });
  }
  const { ticket = [], sys_commit: commits = [] } = await everything();
  type Rows = Record<string, unknown>[];
  const byId = (rows: unknown[]) => (rows as Rows).toSorted((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
  const authors = cases.map((one) => one.author);
  assert.deepEqual(
    byId(ticket).map((row) => [row.created_by, row.updated_by]),
    authors.map((one) => [one, one]),
  );
  assert.deepEqual(
    byId(commits).map((row) => [row.member, row.parts]),
    cases.map((one) => [one.author, [{ name: "ticket.create", by: one.by }]]),
  );
});

test(`${engine}: (S) an ID that anybody has gives one answer, and in another workspace it is free`, async (t) => {
  const { database, act, make, everything } = await desk(t);
  await make({ title: "Hidden", team: "marked" });
  await act(({ create }) => create({ name: "a" }, "customer"), { head: { id: idOf(1) }, from: 200 });
  // As a deleted record leaves it: only its row in sys_record.
  const gone = { workspace_id: acme, id: idOf(300), collection: "app.col_ticket", state: "deleted" };
  await database.transaction(acme, ({ build, run }) => run(build.insertInto("sys_record").values(gone)));
  const before = await everything();
  const message = "This ID is taken. Give another one, or none.";
  for (const id of [idOf(100), idOf(200), idOf(300)]) {
    for (const part of [{ name: "ticket.create" }, { name: "ticket.import" }]) {
      const call = make({ title: "marked", id }, { bearers: [member("without-secret")], head: { id: idOf(2) }, part });
      await assert.rejects(call, (error) => {
        assert.ok(error instanceof DataError);
        assert.deepEqual([error.code, error.fields, error.message], ["data.conflict", ["id"], message]);
        assert.doesNotMatch(inspect(error, { depth: 9 }), /marked|uplicate|sys_record/);
        return true;
      });
    }
  }
  assert.deepEqual(await everything(), before);
  await make({ title: "Help", id: idOf(100) }, { head: { id: idOf(3) } }, birch);
  assert.equal((await everything()).ticket?.length, 2);
});

test(`${engine}: RFC 24 rule 47: a value that another record has names its field, and nothing is saved`, async (t) => {
  const { make, everything } = await desk(t);
  await make({ title: "a", reference: "marked" });
  const before = await everything();
  await assert.rejects(make({ title: "b", reference: "marked" }, { head: { id: idOf(1) }, from: 200 }), (error) => {
    assert.ok(error instanceof DataError);
    assert.deepEqual([error.code, error.fields], ["data.conflict", ["reference"]]);
    assert.doesNotMatch(inspect(error, { depth: 9 }), /marked/);
    return true;
  });
  assert.deepEqual(await everything(), before);
});

test(`${engine}: of two with the same new ID at once, one is saved and the other hears of the conflict`, async (t) => {
  const { make, everything } = await desk(t);
  const both = [1, 2].map((commit) => make({ title: "Help", id: idOf(100) }, { head: { id: idOf(commit) } }));
  const answers = await Promise.allSettled(both);
  const codes = answers.map((answer) => (answer.status === "fulfilled" ? "saved" : answer.reason.code));
  assert.deepEqual(codes.toSorted(), ["data.conflict", "saved"]);
  const all = await everything();
  assert.deepEqual([all.ticket?.length, all.sys_record?.length, all.sys_commit?.length], [1, 1, 1]);
});

test(`${engine}: another try has the same IDs, and one record is saved`, async (t) => {
  const { database, tables, everything } = await desk(t);
  const ids: string[] = [];
  await database.transaction(acme, async (session) => {
    const { save, create } = begun(session, tables);
    ids.push((await create({ title: "Help" })).id);
    await save.end([]);
    if (ids.length === 1) {
      throw tryAgain();
    }
  });
  assert.deepEqual(ids, [idOf(100), idOf(100)]);
  assert.deepEqual(await everything(), { ticket: [ticketRow], sys_record: [recordRow], sys_commit: [commitRow] });
});

test(`${engine}: who asks hears of the new record as far as each of them may read it`, async (t) => {
  const { act, everything } = await desk(t);
  const seen = await act(async ({ save, create }) => {
    await create({ title: "Help", secret: "marked" });
    return [[member("writer")], [member("writer"), member("without-secret")], [member("of-support")], []].map(
      (readers) => save.changed(readers),
    );
  });
  const change = { collection: { owner: "app", id: "col_ticket" }, id: idOf(100), kind: "create", version: 1 };
  const all = { title: "Help", priority: "normal", reference: null, team: null, secret: "marked", status: "fresh" };
  assert.deepEqual(seen, [
    [{ ...change, after: { ...all, customer: null } }],
    [{ ...change, after: { title: "Help" } }],
    ...[[], []],
  ]);
  assert.equal((await everything()).sys_commit?.length, 1);
});

test(`${engine}: an action that changes nothing leaves no row in the history`, async (t) => {
  const { act, everything } = await desk(t);
  await act(async () => {});
  assert.deepEqual(await everything(), {});
});

/** Stands between the app and the server, so that a test can cut every connection. */
async function lineTo(t: TestContext, host: string, port: number) {
  const open = new Set<Socket>();
  const cut = () => {
    for (const socket of open) {
      socket.destroy();
    }
    open.clear();
  };
  const server = createServer((near) => {
    const far = connect(port, host);
    for (const socket of [near, far]) {
      open.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        near.destroy();
        far.destroy();
      });
    }
    near.pipe(far).pipe(near);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    cut();
    server.close();
  });
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  return { cut, port: address.port };
}

test(`${engine}: (S) when the connection breaks after any of the statements, nothing is saved`, async (t) => {
  const { tables, options, everything } = await desk(t);
  const line = await lineTo(t, options.host, options.port ?? 0);
  const far = await openDatabase({ ...options, host: "127.0.0.1", port: line.port });
  t.after(() => far.close(AbortSignal.timeout(2000)));
  const makeAndCut = async (after: number) => {
    let sent = 0;
    const call = far.transaction(acme, async (session) => {
      const run: Session["run"] = async (query) => {
        const count = await session.run(query);
        sent += 1;
        if (sent === after) {
          line.cut();
        }
        return count;
      };
      const { save, create } = begun({ ...session, run }, tables);
      await create({ title: "Help" });
      await save.end([]);
    });
    return [
      await call.then(
        () => "saved",
        (error: { code?: string }) => error.code,
      ),
      sent,
    ];
  };
  for (const after of [1, 2, 3]) {
    const [code, sent] = await makeAndCut(after);
    assert.match(String(code), /^database\.(?:unavailable|outcome_unknown)$/, `after statement ${after}`);
    assert.equal(sent, after);
    assert.deepEqual(await everything(), {}, `after statement ${after}`);
  }
  assert.deepEqual(await makeAndCut(4), ["saved", 3]);
  assert.deepEqual(await everything(), { ticket: [ticketRow], sys_record: [recordRow], sys_commit: [commitRow] });
});
