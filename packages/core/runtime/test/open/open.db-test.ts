// A prepared app and a database become one app: from the folder of an app to the rows on the server.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { type BeforeCall, type BeforeContext, refuse } from "@unpublished/contracts";
import { roleStore } from "@unpublished/data";
import { type Database, type DatabaseOptions, expand, makeTestDatabase, openDatabase } from "@unpublished/database";
import * as runtime from "@unpublished/runtime";
import { type AppReport, type OpenOptions, openApp, type PreparedApp, prepareApp } from "@unpublished/runtime";
import { partsOn, tablesFor } from "../../src/open/open.ts";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, ana] = [uuid("aa"), uuid("a1")];
const now = "2026-01-05T09:00:00.000Z";
const asker = { kind: "member", member: ana } as const;
const ask = (action: string, input: unknown) =>
  ({ workspaceId: acme, asker, action, input, cause: "request" }) as const;

const text = process.env.TEST_DATABASE ?? assert.fail("Run this test with: node --run test:db");
const { password, ...place }: Omit<DatabaseOptions, "name" | "password"> & { password: string } = JSON.parse(text);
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
  t.after(made.remove);
  const run = await expand({ database: { ...server, name: made.name }, history: app.history });
  assert.ok(run.ok, JSON.stringify(run));
  const reports: AppReport[] = [];
  const open = await openApp(app, { ...optionsFor(made.name, reports), ...more });
  t.after(() => open.close());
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

test("RFC 33 rule 10: an action of the model and one from code save, with the given clock, IDs and members", async (t) => {
  const asked: unknown[] = [];
  let requests = 0;
  const { runner, teams, reports } = await opened(t, await prepared(), {
    now: () => new Date(now),
    newIds(workspaceId) {
      requests += 1;
      const request = requests;
      let next = 0;
      return () => {
        next += 1;
        return `${workspaceId.slice(0, -4)}${request}00${next}`;
      };
    },
    async principalsOf(at, who) {
      asked.push([at.workspaceId, who]);
      return [{ kind: "member", member: ana, roles: ["agent"] }];
    },
  });
  // The first ID of a request is that of its row in the history.
  const day = "019b0000-0000-7000-8000-000000001002";
  assert.deepEqual(await runner.runAction(ask("team.create", { name: "Day" })), {
    ...{ ok: true, output: { id: day, version: 1 }, hidden: false, repeated: false },
  });
  assert.deepEqual(await runner.runAction(ask("team.found", {})), {
    ...{ ok: true, output: {}, hidden: false, repeated: false },
  });
  assert.deepEqual(await teams(), [
    { id: day, name: "Day", created_at: now, created_by: ana },
    { id: "019b0000-0000-7000-8000-000000002002", name: "Night", created_at: now, created_by: ana },
  ]);
  // Before the transaction and inside it.
  assert.deepEqual(asked, Array(4).fill([acme, asker]));
  assert.deepEqual(reports, []);
});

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

/** A connection that nobody closed stays, so this fails then, and the process of an app could not end. */
async function nothingIsOpen(): Promise<void> {
  const end = performance.now() + 2000;
  const open = () => process.getActiveResourcesInfo().filter((resource) => resource.startsWith("TCP"));
  while (open().length > 0 && performance.now() < end) {
    await setTimeout(5);
  }
  assert.deepEqual(open(), []);
}

test("close also waits for a request that does not ask the database at the moment", async (t) => {
  let next = 0;
  const { runner, close, teams } = await opened(t, await prepared(), {
    // The first ID is made after the roles were read, and before the transaction begins.
    newIds: () => () => {
      next += 1;
      void close();
      return uuid(`${next}`);
    },
  });
  assert.equal((await runner.runAction(ask("team.create", { name: "Day" }))).ok, true);
  assert.deepEqual(
    (await teams()).map(({ name }) => name),
    ["Day"],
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

test("(S) RFC 33 rule 14: an app that runs gets no way to add a member", async () => {
  const app = await prepared();
  // `runApp` works with these parts. It asks the database for nothing here.
  const parts = partsOn({} as Database, app, tablesFor(app, server.engine), optionsFor("unused"));
  assert.deepEqual(Object.keys(parts).sort(), ["data", "finder", "runner"]);
  assert.deepEqual([runtime.runApp.length, "addMember" in runtime], [1, false]);
});

test("an app that cannot open leaves no connection open", async () => {
  const app = await prepared();
  const { database, ...options } = optionsFor("nobody_made_this");
  const wrong = [{ ...database, port: 1 }, { ...database, password: { reveal: () => "wrong" } }, database];
  for (const one of wrong) {
    await assert.rejects(openApp(app, { ...options, database: one }), { name: "DatabaseError" });
    await nothingIsOpen();
  }
});

test("an app with a hook that cannot run yet does not open, and leaves no connection open", async () => {
  const app = await prepared();
  const hook = { kind: "hook", id: "app.named", on: "team.create", at: "inside", run: async () => {} };
  const options = optionsFor({ postgres: "postgres", mariadb: "mysql" }[server.engine]);
  await assert.rejects(openApp({ ...app, hooks: [{ owner: "app", place: "hooks/team.ts", hook }] }, options), {
    message:
      'This app cannot open. app.named would have to run, and the framework cannot run a hook with "at": "inside" yet. ' +
      "To fix it: take the hook out until it can.",
  });
  await nothingIsOpen();
});

test("RFC 23 rules 20 and 23: a hook before an action reads a record, changes the input, and refuses", async (t) => {
  const app = await prepared();
  const first = { id: "" };
  const run = async (ctx: BeforeContext, { input }: BeforeCall) => {
    if (input["name"] === "Evening") {
      refuse("There is no evening team.");
    }
    return first.id === "" ? undefined : { input: { name: `After ${(await ctx.data.team.get(first.id))["name"]}` } };
  };
  const hook = { kind: "hook", id: "app.named", on: "team.create", at: "before", run };
  const { runner, teams } = await opened(t, { ...app, hooks: [{ owner: "app", place: "hooks/team.ts", hook }] });
  const create = (name: string) => runner.runAction(ask("team.create", { name }));
  const made = await create("Day");
  assert.ok(made.ok, JSON.stringify(made));
  first.id = String(made.output["id"]);
  assert.equal((await create("Night")).ok, true);
  assert.deepEqual(await create("Evening"), {
    ...{ ok: false, code: "action.refused", message: "There is no evening team.", hook: "app.named" },
  });
  assert.deepEqual((await teams()).map(({ name }) => name).sort(), ["After Day", "Day"]);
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
    assert.deepEqual(reports, [{ action: "team.leak", request, error: { at: ["actions/team.ts:7:46"] } }]);
  }
});

test("what the framework cannot do yet is refused, and saves nothing", async (t) => {
  const { runner, teams } = await opened(t, await prepared());
  const create = ask("team.create", { name: "Day" });
  const codeOf = async (answer: ReturnType<typeof runner.runAction>) => {
    const given = await answer;
    return given.ok ? "saved" : given.code;
  };
  assert.equal(await codeOf(runner.runAction({ ...create, key: "k1" })), "action.not_available");
  assert.equal(await codeOf(runner.runAction({ ...create, key: "k1", cause: "job" })), "action.not_available");
  assert.equal(await codeOf(runner.dryRun(create)), "action.not_available");
  // Nothing tests the rights before and after a change yet.
  assert.notEqual(await codeOf(runner.runAction(ask("team.change", {}))), "saved");
  assert.deepEqual(await teams(), []);
});
