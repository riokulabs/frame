// A test opens an app in a database of its own (RFC 33 rules 3, 5, 7 to 9, 13 to 15).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { before, test } from "node:test";
import { inspect } from "node:util";
import type { ServiceDefinition } from "@unpublished/contracts";
import { fake, type TestApp, testApp } from "@unpublished/testing";
import { folderWith, packages, setups, temporary } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

const rental = {
  ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
  fields: [
    { id: "fld_name", name: "name", type: "string", required: true, personal: true },
    { id: "fld_due", name: "due", type: "date", required: true, personal: false },
  ],
};
const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": rental,
  "actions/overdue.ts": `import { boolean, defineAction, text } from "@unpublished/sdk";
    export const check = defineAction("rental.check", { summary: "Says whether a rental is late", risk: "low",
      input: { rental: text({ required: true }) }, output: { late: boolean({ required: true }) },
      async run(ctx, { rental }) {
        const { due } = await ctx.data.rental.get(rental);
        return { late: due < ctx.now.slice(0, 10) };
      } });
    export const fail = defineAction("rental.fail", { summary: "Has a mistake", input: {}, output: {}, risk: "low",
      async run() { throw new Error("hidden"); } });`,
  "access/rules.ts": `import { defineRestriction } from "@unpublished/sdk";
    export const named = defineRestriction("rental.create", {
      must: ({ record }) => record.name.ne("Nobody"), message: "A rental needs a real name." });`,
};

const appWith = (more: Readonly<Record<string, unknown>> = {}) => folderWith({ ...files, ...more });

const errorOf = async (run: () => Promise<unknown>): Promise<Error & { code?: string }> => {
  const error = await run().then(
    () => assert.fail("It did not fail."),
    (thrown: unknown) => thrown,
  );
  assert.ok(error instanceof Error);
  const shown = inspect(error, { depth: 10 });
  assert.equal(
    [setup.password, encodeURIComponent(setup.password)].some((secret) => shown.includes(secret)),
    false,
    "The password",
  );
  return error;
};

let shared: TestApp;
before(async () => {
  shared = await testApp(await appWith());
});

test("a stand-in takes the place of a service in its own app, and another app of the same folder keeps the real one", async (t) => {
  const folder = await appWith({
    "services/lateness.ts": `import { service } from "@unpublished/sdk";
      export const lateness = service("lateness", ({ data }) => ({
        async isLate(rental: string, today: string) { return (await data.rental.get(rental)).due as string < today; } }));
      Object.assign(globalThis, { lateness });`,
    "actions/late.ts": `import { boolean, defineAction, text } from "@unpublished/sdk"; import { lateness } from "../services/lateness.ts";
      export const late = defineAction("rental.late", { summary: "Says whether a rental is late", risk: "low",
        input: { rental: text({ required: true }) }, output: { late: boolean({ required: true }) },
        async run(ctx, { rental }) { return { late: await ctx.use(lateness).isLate(rental, ctx.now.slice(0, 10)) }; } });`,
  });
  const isLate = async () => true;
  for (const [fakes, expected] of [
    [() => [], false],
    // The first app has loaded the file, so the service is there.
    [() => [fake((globalThis as unknown as { lateness: ServiceDefinition<object> }).lateness, { isLate })], true],
    [() => [], false],
  ] as const) {
    const app = await testApp(folder, { fakes: fakes() });
    t.after(() => app.close());
    const { system } = await app.workspace();
    const { id } = await system.run("rental.create", { name: "Zoé", due: "2999-01-05" });
    assert.deepEqual(await system.run("rental.late", { rental: id }), { late: expected });
  }
});

test("RFC 33 rules 13 and 15: system runs actions in a new workspace, and another one sees nothing of it", async () => {
  const [acme, birch] = [await shared.workspace(), await shared.workspace()];
  assert.notEqual(acme.id, birch.id);
  const { id } = await acme.system.run("rental.create", { name: "Zoé", due: "2020-01-05" });
  const later = await acme.system.run("rental.create", { name: "Ben", due: "2999-01-05" });
  assert.deepEqual(await acme.system.run("rental.check", { rental: id }), { late: true });
  assert.deepEqual(await acme.system.run("rental.check", { rental: later.id }), { late: false });
  const answer = await birch.system.tryRun("rental.check", { rental: id });
  assert.equal(answer.ok ? "found" : answer.code, "data.not_found");
});

test("(S) RFC 33 rule 7: the database that the settings of the app name is never reached, and needs no secret", async (t) => {
  let reached = 0;
  const other = createServer((socket) => {
    reached += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  t.after(() => other.close());
  const address = other.address();
  assert.ok(typeof address === "object" && address !== null);
  const core = {
    ...{
      host: "0.0.0.0",
      databaseEngine: setup.engine === "postgres" ? "mariadb" : "postgres",
      databaseHost: "127.0.0.1",
    },
    ...{ databasePort: address.port, databaseName: "live", databaseUser: "live", databaseTls: false },
    ...{ databasePassword: "env:NOT_THERE", databaseCa: "env:NOT_THERE", appKey: "env:NOT_THERE" },
    ...{ databaseMigrationUser: "owner", databaseMigrationPassword: "env:NOT_THERE" },
  };
  // A variable counts more than the file, so the kit has to win over both.
  const variables = { APP__CORE__DATABASE_PORT: String(address.port), APP__CORE__DATABASE_PASSWORD: "env:NOT_THERE" };
  Object.assign(process.env, variables);
  t.after(() => {
    for (const name of Object.keys(variables)) {
      delete process.env[name];
    }
  });
  const app = await testApp(await appWith({ "app.config.json": { ...files["app.config.json"], settings: { core } } }));
  const { system } = await app.workspace();
  await system.run("rental.create", { name: "Zoé", due: "2020-01-05" });
  await app.close();
  assert.equal(reached, 0);
});

test("(S) S-055.3 a test prints what an error of the app says and its line, but no secret, and the caller hears neither", async (t) => {
  const secret = "key-of-the-mail-company";
  process.env["MAIL_KEY"] = secret;
  t.after(() => delete process.env["MAIL_KEY"]);
  const app = await testApp(
    await appWith({
      "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
        export const reader = defineRole("reader", { grants: [allow("rental.read")] });`,
      "services/mail.ts": `import { singleton } from "@unpublished/sdk";
        export const mail = singleton("mail", { secrets: { key: "env:MAIL_KEY" }, create: ({ key }) => ({ key }) });`,
      "routes/wrong.ts": `import { route } from "@unpublished/sdk"; import { mail } from "../services/mail.ts";
        export const throws = route("GET /throws", { from: "anyone", handle() {
          throw new Error("no letter for today"); } });
        export const asks = route("GET /asks", { from: "anyone", runsAs: "reader",
          handle: ({ data }) =>
            data.rental.count({ due: undefined as never }) });
        export const leaks = route("GET /leaks", { from: "anyone", handle({ use }) {
          throw new Error("refused: " + use(mail).key.reveal()); } });`,
    }),
  );
  let printed = "";
  t.mock.method(process.stderr, "write", (text: string) => {
    printed += text;
    return true;
  });
  const { stranger } = await app.workspace();
  for (const path of ["/throws", "/asks", "/leaks"] as const) {
    const answer = await stranger.get(path);
    assert.equal(answer.status, 500);
    assert.doesNotMatch(await answer.text(), /letter|undefined|wrong\.ts|refused/u);
  }
  assert.match(printed, /routes\/wrong\.ts:3:.*\n {2}The error says: no letter for today/u);
  assert.match(printed, /routes\/wrong\.ts:6:.*\n {2}The error says: due is undefined/u);
  assert.match(printed, /routes\/wrong\.ts:8:/u);
  assert.equal(printed.includes(secret), false);
});

test("RFC 33 rule 3: a setup whose database is not empty is refused, and nothing is made", async () => {
  const known = await databasesOfTheKit();
  const used = join(temporary, "used.json");
  const main = { postgres: known[0], mariadb: "mysql" }[setup.engine];
  writeFileSync(used, JSON.stringify([{ ...setup, database: main }]));
  process.env.APP_TEST_SETUPS_FILE = used;
  try {
    const folder = await appWith();
    assert.equal((await errorOf(() => testApp(folder))).code, "conformance.not_empty");
    assert.deepEqual(await databasesOfTheKit(), known);
  } finally {
    process.env.APP_TEST_SETUPS_FILE = setups;
  }
});

/** Runs a test file of an author, as `node --test` would. It has to end by itself. */
async function runFile(folder: string, code: string) {
  const file = join(folder, "app.test.ts");
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(packages, "public/testing"), join(folder, "node_modules/@unpublished/testing"));
  writeFileSync(file, `import { test } from "node:test"; import { testApp } from "@unpublished/testing"; ${code}`);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const child = spawn(process.execPath, [file], { env, timeout: 30_000 });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (data) => {
      output += data;
    });
  }
  const [status, signal] = await once(child, "close");
  return { status, signal, output };
}

test("without close, the process of a test ends by itself, and its database is gone, also when a test fails", async () => {
  const known = await databasesOfTheKit();
  const open = 'const app = await testApp(import.meta.dirname); test("a", async () => { await app.workspace(); });';
  const good = await runFile(await appWith(), open);
  assert.deepEqual([good.status, good.signal], [0, null], good.output);
  const bad = await runFile(await appWith(), `${open} test("b", () => { throw new Error("no"); });`);
  assert.deepEqual([bad.status, bad.signal], [1, null], bad.output);
  assert.deepEqual(await databasesOfTheKit(), known);
});
