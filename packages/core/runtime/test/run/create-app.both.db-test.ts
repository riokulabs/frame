// An app with a database that is opened inside a program: its connections, its requests and its data are its own.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { openDatabase } from "@unpublished/database";
import { type AppError, createApp } from "@unpublished/runtime";
import { AppLife } from "../../src/run/app-life.ts";
import { OpenedApp } from "../../src/run/create-app.ts";
import { ProgramReporter } from "../../src/run/reporter.ts";
import { ana, joined } from "../support/app-with-rest.ts";
import { atEnd } from "../support/at-end.ts";
import { example, migrated } from "../support/example-app.ts";
import { databaseWithJournal } from "../support/newer-release.ts";
import { envFile, heard, listeningIn, pluginApp, talking } from "../support/opened-app.ts";
import { addressFor } from "../support/started-app.ts";
import { setup } from "../support/watched-server.ts";

const { "app.config.json": _, ...schema } = example;
const files = {
  ...schema,
  "actions/ticket.ts": `import { defineAction } from "@unpublished/sdk";
    export const leak = defineAction("ticket.leak", {
      summary: "A test", input: {}, output: {}, risk: "low", writes: ["ticket"],
      async run() { throw new Error("The password is hunter2"); },
    });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const rights = ["ticket.create", "ticket.read", "ticket.leak"];
    export const agent = defineRole("agent", { grants: rights.map((right) => allow(right)) });`,
};
/** Answers at `/api/probe/<what>`. */
const probe = `${talking("probe")}, async answer(ctx, { path: [what], method }) {
    if (what === "throws") throw new Error("The password is hunter2");
    if (what === "slow") { globalThis.heard.push("slow begins"); await globalThis.slowMayEnd; }
    if (what === "leak") await ctx.run("ticket.leak", {});
    if (what === "pieces") return { status: 200, body: (async function* () {
      try {
        while (true) {
          const { records } = await ctx.find({ from: "ticket" }).catch(() => ({ records: ["none"] }));
          yield Buffer.from(String(records.length));
        }
      } finally { globalThis.heard.push("pieces end"); }
    })() };
    if (method === "POST") await ctx.run("ticket.create", { name: what });
    const { records } = await ctx.find({ from: "ticket" });
    return { status: 200, body: records.map(({ name }) => name).join() };
  }`;

/** An app in a folder and a database of its own. */
async function place(t: TestContext) {
  heard.length = 0;
  const { folder } = await pluginApp({ plugins: { probe }, manifest: { answers: ["/api/probe"] }, files });
  await linkSdk(folder);
  const address = await addressFor(t, await migrated(folder));
  const env = join(folder, ".env");
  await writeFile(env, (await readFile(env, "utf8")) + envFile(address.variables));
  return { folder, ...address };
}
async function linkSdk(folder: string): Promise<void> {
  await mkdir(join(folder, "node_modules/@unpublished"), { recursive: true });
  await symlink(join(import.meta.dirname, "../../../../public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
}

/** As `createApp` opens it, but whoever asks says who they are: the token is the ID of the user. */
async function listeningLife(folder: string) {
  const entries: { event: string }[] = [];
  const target = { write: (line: string) => entries.push(JSON.parse(line)) };
  const life = new AppLife(folder, {
    reporterFor: (prepared) => ProgramReporter.for(prepared, target),
    listensFirst: false,
    whoAsks: async ({ bearer }) =>
      bearer === undefined ? { kind: "nobody", code: "auth.required" } : { kind: "user", user: bearer },
  });
  assert.deepEqual(await life.start(), { state: "running" });
  const app = new OpenedApp(life);
  try {
    await app.listen();
  } catch (error) {
    await app.close();
    throw error;
  }
  return { app, entries };
}
async function opened(t: TestContext, { folder, name, workspaces }: Awaited<ReturnType<typeof place>>) {
  const { port, started } = await listeningIn(folder, () => listeningLife(folder));
  const { app, entries } = started;
  atEnd(t, () => app.close());
  const [workspace = assert.fail("no workspace")] = await workspaces();
  const database = await openDatabase({ ...setup, name });
  atEnd(t, () => database.close());
  await joined(database, workspace.id, ana, "agent");
  const ask = (what: string, method = "GET") =>
    fetch(`http://localhost:${port}/api/probe/${what}`, { method, headers: { Authorization: `Bearer ${ana}` } });
  return { port, app, entries, ask };
}

/** The other end of a connection hears of its end a moment later. One that was left open stays, and the test fails. */
async function allClosed({ seen }: Awaited<ReturnType<typeof place>>): Promise<void> {
  assert.ok(seen.opened > 0, "There was no connection at all.");
  for (let attempt = 0; seen.open > 0 && attempt < 200; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual([seen.open, seen.goodbyes], [0, seen.opened]);
}

test("close, also when it is called again, lets a request that runs end with its answer, and then closes the rest", async (t) => {
  const where = await place(t);
  const { app, ask } = await opened(t, where);
  const slow = Promise.withResolvers<void>();
  Object.assign(globalThis, { slowMayEnd: slow.promise });
  const answer = ask("slow");
  while (!heard.includes("slow begins")) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  const closing = Promise.all([app.close(), app.close()]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(!heard.includes("probe stops"), "A plugin was stopped while a request was running.");
  slow.resolve();
  assert.equal((await answer).status, 200);
  await closing;
  assert.equal(heard.at(-1), "probe stops");
  await allClosed(where);
});

test("(S) two apps in one program have two databases, and neither gives a record of the other", async (t) => {
  const [blue, green] = [await opened(t, await place(t)), await opened(t, await place(t))];
  await Promise.all([blue.ask("Blue", "POST"), green.ask("Green", "POST")]);
  const names = async ({ ask }: typeof blue) => (await ask("all")).text();
  assert.deepEqual([await names(blue), await names(green)], ["Blue", "Green"]);
  await blue.app.close();
  assert.equal(await names(green), "Green");
});

test("(S) an app whose release became too old while it ran stops by itself, and close says why", async (t) => {
  const { folder, variables } = await place(t);
  const { name, contractNewer } = await databaseWithJournal(t, folder);
  const env = join(folder, ".env");
  const settings = (await readFile(env, "utf8")).replace(variables.APP__CORE__DATABASE_NAME, name);
  await writeFile(env, settings);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const events: string[] = [];
  const app = await createApp({ folder, log: { write: (line: string) => events.push(JSON.parse(line).event) } });
  const closed = async () => {
    while (!heard.includes("probe stops")) {
      await new Promise((go) => setTimeout(go, 10));
    }
  };
  await contractNewer();
  t.mock.timers.tick(15_000);
  await closed();
  await assert.rejects(app.close(), ({ code, problems }: AppError) => {
    assert.deepEqual([code, problems.map((one) => one.code)], ["app.not_stopped", ["migration.release_too_old"]]);
    return true;
  });
  assert.equal(events.filter((event) => event === "app.release_too_old").length, 1);
});
