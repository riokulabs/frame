// A role is given and taken in an app that runs: from the folder of the app to the rows on the server (RFC 38, S-042.1).
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { roleStore } from "@unpublished/data";
import { type DatabaseOptions, expand, makeTestDatabase, openDatabase } from "@unpublished/database";
import { type AppReport, openApp, prepareApp } from "@unpublished/runtime";
import { atEnd } from "../support/at-end.ts";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, birch] = [uuid("aa"), uuid("bb")];
const text = process.env["TEST_DATABASE"] ?? assert.fail("Run this test with: node --run test:db");
const { password, ...place }: Omit<DatabaseOptions, "name" | "password"> & { password: string } = JSON.parse(text);
const server = { ...place, tls: false as const, password: { reveal: () => password } };

const roles = `import { allow, defineRole } from "@unpublished/contracts";
  const members = ["core.member.read", "core.role.give", "core.role.take"].map((right) => allow(right));
  export const agent = defineRole("agent", { grants: [allow("team.create"), allow("team.read")] });
  export const lead = defineRole("lead", { grants: [...members, allow("team.read")] });
  export const blind = defineRole("blind", { grants: [allow("core.role.give"), allow("team.read")] });
  export const reader = defineRole("reader", { grants: [allow("team.read")] });`;

/** The same app twice, each with connections of its own. */
async function opened(t: TestContext) {
  const folder = await appWith({ ...example, "package.json": { type: "module" }, "access/roles.ts": roles });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(import.meta.dirname, "../../../contracts"), join(folder, "node_modules/@unpublished/contracts"));
  const outcome = await prepareApp(await migrated(folder), {
    ...{ ...address, APP__CORE__DATABASE_ENGINE: server.engine },
    ...{ APP__CORE__DATABASE_PASSWORD: "env:ITS_PASSWORD", ITS_PASSWORD: "not used" },
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const app = outcome.value;
  const made = await makeTestDatabase({ ...server, name: { postgres: "postgres", mariadb: "mysql" }[server.engine] });
  atEnd(t, made.remove);
  const run = await expand({ database: { ...server, name: made.name }, history: app.history });
  assert.ok(run.ok, JSON.stringify(run));
  const reports: AppReport[] = [];
  const open = async () => {
    const one = await openApp(app, {
      ...{ database: { ...server, name: made.name }, principalsOf: roleStore.principalsOf },
      report: (entry) => reports.push(entry),
    });
    atEnd(t, () => one.close());
    return one;
  };
  const [first, second] = [await open(), await open()];
  const ask = async (member: string, action: string, input: object, on = first) => {
    const cause = action.startsWith("core.") ? "command" : "request";
    const asker = { kind: "member", member } as const;
    const { fix: _, ...answer } = {
      ...{ fix: "", ...(await on.runner.runAction({ workspaceId: acme, asker, cause, action, input })) },
    };
    return answer;
  };
  /** How many entries the history of both workspaces has, without those of the members who were added. */
  const entries = async () => {
    const database = await openDatabase({ ...server, name: made.name });
    const count = (workspace: string) =>
      database
        .read(workspace, ({ build, rows }) =>
          rows(build.selectFrom("sys_change").select(["version", "collection"]).where("workspace_id", "=", workspace), {
            version: "integer",
            collection: "text",
          }),
        )
        .then((all) => all.filter((one) => one.collection !== "core.col_member" || Number(one.version) > 1));
    return Promise.all([count(acme), count(birch)])
      .then((all) => all.map(({ length }) => length))
      .finally(() => database.close());
  };
  const historyOf = async (record: string) => {
    const database = await openDatabase({ ...server, name: made.name });
    const query = ({ build, rows }: Parameters<Parameters<typeof database.read>[1]>[0]) =>
      rows(
        build
          .selectFrom("sys_change as c")
          .innerJoin("sys_change_values as v", (join) =>
            join.onRef("v.record", "=", "c.record").onRef("v.version", "=", "c.version"),
          )
          .select(["c.version as version", "c.kind as kind", "v.values as values"])
          .where("c.workspace_id", "=", acme)
          .where("v.workspace_id", "=", acme)
          .where("c.record", "=", record)
          .orderBy("c.version"),
        { version: "integer", kind: "text", values: "json" },
      );
    const found = await database.read(acme, query).finally(() => database.close());
    return found.map(({ version, kind, values }) => ({
      ...{ version: Number(version), kind },
      roles: (values as Record<string, unknown[]>)["core.roles"]?.slice(0, 2),
    }));
  };
  return { ...first, second, ask, reports, entries, historyOf };
}
const changed = (is: boolean) => ({ ok: true, output: { changed: is }, hidden: false, repeated: false });

test("(S) S-042.1: a role that was given counts at once, and one that was taken no more, also over another connection", async (t) => {
  const { addMember, ask, second, reports, entries } = await opened(t);
  const ana = await addMember(acme, { roles: ["owner"] });
  const ben = await addMember(acme, { roles: [] });
  const create = async (on?: typeof second) => {
    const answer = await ask(ben, "team.create", { name: "Day" }, on);
    return "code" in answer ? answer.code : "done";
  };
  assert.equal(await create(), "access.denied");
  assert.deepEqual(await ask(ana, "core.role.give", { member: ben, role: "agent" }), changed(true));
  assert.deepEqual([await create(), await create(second)], ["done", "done"]);
  assert.deepEqual(await ask(ana, "core.role.give", { member: ben, role: "agent" }), changed(false));
  assert.deepEqual(await ask(ana, "core.role.take", { member: ben, role: "agent" }), changed(true));
  assert.deepEqual([await create(), await create(second)], ["access.denied", "access.denied"]);
  // Two teams, and the two changes at Ben.
  assert.deepEqual([await entries(), reports], [[4, 0], []]);
});

test("RFC 50: a role that is given between reading a member and changing their name: the version has moved on", async (t) => {
  const { addMember, ask, entries, reports } = await opened(t);
  const [ana, ben] = [await addMember(acme, { roles: ["owner"] }), await addMember(acme, { roles: [], name: "Ben" })];
  assert.deepEqual(await ask(ana, "core.role.give", { member: ben, role: "reader" }), changed(true));
  const rename = (version: number) => ask(ana, "core.member.update", { id: ben, name: "Benno", version });
  const late = await rename(1);
  assert.equal("code" in late && late.code, "data.version_conflict");
  assert.deepEqual(await entries(), [1, 0]);
  const renamed = await rename(2);
  assert.deepEqual(reports, []);
  assert.deepEqual(renamed, { ok: true, output: { id: ben, version: 3 }, hidden: false, repeated: false });
  assert.deepEqual(await entries(), [2, 0]);
});

test("RFC 38 rules 22 and 25: the first roles of a member and one that comes later join up in the history", async (t) => {
  const { addMember, ask, historyOf } = await opened(t);
  const ana = await addMember(acme, { roles: ["owner"] });
  const ben = await addMember(acme, { roles: ["reader"] });
  assert.deepEqual(await ask(ana, "core.role.give", { member: ben, role: "agent" }), changed(true));
  assert.deepEqual(await historyOf(ben), [
    { version: 1, kind: "create", roles: [{ value: [] }, { value: ["reader"] }] },
    { version: 2, kind: "update", roles: [{ value: [] }, { value: ["agent"] }] },
  ]);
});

test("(S) RFC 38 rules 2 and 15: what whoever asks does not have, a role that nobody has, and a member who is not there", async (t) => {
  const { addMember, ask, reports, entries } = await opened(t);
  const [owner, lead, ben, blind] = [
    await addMember(acme, { roles: ["owner"] }),
    await addMember(acme, { roles: ["lead"] }),
    await addMember(acme, { roles: [] }),
    await addMember(acme, { roles: ["blind"] }),
  ];
  const elsewhere = await addMember(birch, { roles: [] });
  const give = (by: string, member: string, role: string) => ask(by, "core.role.give", { member, role });
  assert.deepEqual(await give(lead, ben, "agent"), {
    ...{ ok: false, code: "access.not_held", message: "You can only hand out and take away what you have yourself." },
    missing: [{ right: "team.create", fields: ["name"] }],
  });
  const notFound = {
    ...{ ok: false, code: "data.not_found", message: "There is no such record: member.", fields: ["member"] },
  };
  for (const [by, member] of [
    [owner, elsewhere],
    [owner, uuid("404")],
    // They may give roles, and read no member.
    [blind, ben],
  ] as const) {
    assert.deepEqual(await give(by, member, "reader"), notFound);
  }
  for (const role of ["public", "agnt", "test.all"]) {
    const answer = await give(owner, ben, role);
    assert.equal("code" in answer && answer.code, "input.invalid", role);
  }
  const last = await ask(owner, "core.role.take", { member: owner, role: "owner" });
  assert.equal("code" in last && last.code, "access.last_owner");
  assert.deepEqual([await entries(), reports], [[0, 0], []]);
  assert.deepEqual(await give(lead, ben, "reader"), changed(true));
});
