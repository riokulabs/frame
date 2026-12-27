// A prepared app and a database become one app: from the folder of an app to the rows on the server.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { roleStore } from "@unpublished/data";
import { expand, makeTestDatabase, openDatabase } from "@unpublished/database";
import { type AppReport, type OpenOptions, openApp, type PreparedApp, prepareApp } from "@unpublished/runtime";
import { atEnd } from "../support/at-end.ts";
import { address, appWith, example, migrated } from "../support/example-app.ts";

import { testServer } from "../support/test-server.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, ana] = [uuid("aa"), uuid("a1")];
const asker = { kind: "member", member: ana } as const;
const ask = (action: string, input: unknown) =>
  ({ workspaceId: acme, asker, action, input, cause: "request" }) as const;

const { password, ...place } = testServer;
const server = { ...place, tls: false as const, password: { reveal: () => password } };

const contracts = join(import.meta.dirname, "../../../contracts");
const action = (name: string, run: string) =>
  `export const ${name} = defineAction("team.${name}", { summary: "A test", input: {}, output: {}, risk: "low",
    writes: ["team"], async run(ctx) { ${run} return {}; } });`;
/** What the actions of the app and a test tell each other. They run in one process. */
const shared: { secret?: string; begun?: () => void; mayEnd?: Promise<void> } = {};
Object.assign(globalThis, { openAppTest: shared });

/** The password of its settings is not the one of the server, so a test can choose it. */
async function prepared(secret = "not used", files: Readonly<Record<string, string>> = {}): Promise<PreparedApp> {
  const rights = ["team.create", "team.found", "team.wait", "team.leak", "team.change", "team.read"];
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "actions/team.ts": `import { defineAction } from "@unpublished/contracts"; const shared = globalThis.openAppTest;
      ${action("found", 'await ctx.data.team.create({ name: "Night" });')}
      ${action("wait", 'await ctx.data.team.create({ name: "Late" }); shared.begun(); await shared.mayEnd;')}
      ${action("leak", 'throw new Error("Cannot connect with " + shared.secret + " to it");')}
      ${action("change", 'await ctx.data.team.update("x", { name: "Day" });')}`,
    "access/roles.ts": `import { allow, defineRole } from "@unpublished/contracts";
      export const agent = defineRole("agent", { grants: ${JSON.stringify(rights)}.map((right) => allow(right)) });`,
    ...files,
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  const outcome = await prepareApp(await migrated(folder), {
    ...{ ...address, APP__CORE__DATABASE_ENGINE: server.engine },
    ...{ APP__CORE__DATABASE_PASSWORD: "env:ITS_PASSWORD", ITS_PASSWORD: secret },
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.value;
}

const optionsFor = (name: string, reports: AppReport[] = []): OpenOptions => ({
  database: { ...server, name },
  principalsOf: async () => [{ kind: "member", member: ana, roles: ["agent"] }],
  report: (entry) => reports.push(entry),
});

/** The app on a database of its own, which its migrations made. */
async function opened(t: TestContext, app: PreparedApp, more: Partial<OpenOptions> = {}) {
  const made = await makeTestDatabase({ ...server, name: { postgres: "postgres", mariadb: "mysql" }[server.engine] });
  atEnd(t, made.remove);
  const run = await expand({ database: { ...server, name: made.name }, history: app.history });
  assert.ok(run.ok, JSON.stringify(run));
  const reports: AppReport[] = [];
  const open = await openApp(app, { ...optionsFor(made.name, reports), ...more });
  atEnd(t, () => open.close());
  const teams = async () => {
    const database = await openDatabase({ ...server, name: made.name });
    try {
      return await database.read(acme, ({ build, rows }) =>
        rows(
          build
            .selectFrom("team")
            .select(["id", "name", "created_at", "created_by"])
            .where("workspace_id", "=", acme)
            .orderBy("name"),
          { id: "id", name: "text", created_at: "datetime", created_by: "id" },
        ),
      );
    } finally {
      await database.close();
    }
  };
  return { ...open, reports, teams };
}

test("close lets an action end that runs, and a request after it gets an error at once", async (t) => {
  const { runner, close, teams } = await opened(t, await prepared());
  const [begun, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  Object.assign(shared, { begun: begun.resolve, mayEnd: mayEnd.promise });
  const answer = runner.runAction(ask("team.wait", {}));
  await begun.promise;
  const ended: string[] = [];
  const closed = Promise.all([close(), close()]).then(() => ended.push("closed"));
  const refusal = { message: "This app is closed, so it takes no more requests. Open it again." };
  await assert.rejects(runner.runAction(ask("team.create", { name: "Day" })), refusal);
  await assert.rejects(runner.dryRun(ask("team.create", { name: "Day" })), refusal);
  assert.deepEqual(ended, []);
  mayEnd.resolve();
  assert.equal((await answer).ok, true);
  await closed;
  assert.deepEqual(
    (await teams()).map(({ name }) => name),
    ["Late"],
  );
});

test("(S) RFC 33 rule 14: a member that was added asks with the roles from the database, and only in their workspace", async (t) => {
  const { addMember, runner, teams, close } = await opened(t, await prepared(), {
    principalsOf: roleStore.principalsOf,
  });
  const member = await addMember(acme, { roles: ["agent"] });
  const create = async (workspaceId: string, by: string) => {
    const request = {
      ...ask("team.create", { name: "Day" }),
      workspaceId,
      asker: { kind: "member", member: by },
    } as const;
    const answer = await runner.runAction(request);
    return answer.ok ? "done" : answer.code;
  };
  assert.equal(await create(acme, member), "done");
  assert.deepEqual(
    (await teams()).map((team) => team.created_by),
    [member],
  );
  // As somebody whom no workspace knows.
  assert.deepEqual([await create(uuid("bb"), member), await create(acme, uuid("404"))], Array(2).fill("access.denied"));
  await assert.rejects(addMember(acme, { roles: ["agent", "agnt"] }), { code: "input.invalid", role: "agnt" });
  await close();
  await assert.rejects(addMember(acme, { roles: ["agent"] }), /This app is closed/);
});

test("RFC 30 rule 11: no text of an error leaves the app, so no password of its settings does", async (t) => {
  for (const secret of ["first line\nsecond line", "s3cret-".repeat(430).slice(0, 3000)]) {
    shared.secret = secret;
    const { runner, reports } = await opened(t, await prepared(secret));
    const answer = await runner.runAction(ask("team.leak", {}));
    assert.ok(!answer.ok);
    const { request, ...rest } = answer;
    assert.match(request ?? "", /^\d{12}$/);
    assert.deepEqual(rest, {
      ...{
        ok: false,
        code: "action.failed",
        fix: "Give the number in `request` to whoever runs the app. They find the reason with it.",
      },
      message: "The action failed, and nothing was saved. Tell the operator the number.",
    });
    assert.deepEqual(reports, [
      { action: "team.leak", request, code: "action.failed", error: { at: ["actions/team.ts:7:46"] } },
    ]);
  }
});
