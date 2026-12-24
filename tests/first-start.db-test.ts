// Follows tests/support/first-start/README.md on each server (RFC 20 rules 36 and 42). Between two steps of the page, it
// adds a record. Nothing here sends a signal: the app calls its own listeners when the test says so.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { promisify } from "node:util";
import { type DatabaseOptions, makeTestDatabase, openDatabase, stored, tablesOf } from "@unpublished/database";
import { readModel } from "@unpublished/runtime";
import { placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";

const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
interface Server extends Pick<DatabaseOptions, "engine" | "host" | "user"> {
  readonly port: number;
  readonly password: string;
}
const { engine, host, port, user, password }: Server = JSON.parse(given);
const setup = { engine, host, port, user, tls: false, password: { reveal: () => password } } as const;

const folder = join(import.meta.dirname, "support/first-start");
const { blocks, unseen } = await readGuide("../../tests/support/first-start/README.md");
const [preparation, ...others] = blocks;
const steps = others.slice(2, -1); // Behind the two ways to start a server, and before the cleaning up.

/** The variables that the page sets for this engine. */
function variablesOfPage(): Record<string, string> {
  const own = others.slice(0, 2).filter(({ content }) => content.includes(`ENGINE=${engine}\n`));
  assert.equal(own.length, 1);
  return Object.fromEntries(
    [...(own[0]?.content ?? "").matchAll(/^export (\w+)=(.*)$/gmu)].map((line) => line.slice(1)),
  );
}

/** Between the app and the server. It counts the connections, and those that ended with the goodbye of a client. */
async function between(t: TestContext) {
  const goodbye = { postgres: Buffer.from([0x58, 0, 0, 0, 4]), mariadb: Buffer.from([1, 0, 0, 0, 1]) }[engine];
  const seen = { opened: 0, goodbyes: 0 };
  const line = createServer((client) => {
    seen.opened += 1;
    let last: Buffer = Buffer.alloc(0);
    const real = connect(port, host);
    client.on("data", (data: Buffer) => {
      last = data;
    });
    client
      .on("error", () => {})
      .on("close", () => {
        // It can come in one piece with what the client sent before.
        seen.goodbyes += last.subarray(-goodbye.length).equals(goodbye) ? 1 : 0;
        real.destroy();
      });
    real.on("error", () => {}).on("close", () => client.destroy());
    client.pipe(real).pipe(client);
  });
  await once(line.listen(0, "127.0.0.1"), "listening");
  t.after(() => line.close());
  /** The app can have ended a moment before the last connection is closed here. */
  const allClosed = async () => {
    while ((await promisify(line.getConnections.bind(line))()) > 0) {
      await nextTurn();
    }
  };
  return { seen, allClosed, port: (line.address() as AddressInfo).port };
}

async function freePort(): Promise<number> {
  const taken = createServer().listen(0, "127.0.0.1");
  await once(taken, "listening");
  const free = (taken.address() as AddressInfo).port;
  await promisify(taken.close.bind(taken))();
  return free;
}

/** Each start has another link, and this test another port than the page. */
const withoutLink = (text = "") => text.replace(/http:\/\/localhost:\d+\/\.try\/[\w-]{43}\n/u, "LINK\n");

/** Until the app says that it runs. Then it gets what Ctrl+C does. */
async function runApp(app: string): Promise<{ output: string; exitCode: number }> {
  const listener = `process.stdin.once("data", () => process.emit("SIGINT"));`;
  const child = spawn(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(listener)}`, "run.ts"],
    {
      ...{ cwd: app, timeout: 20_000 },
    },
  );
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8").on("data", (text: string) => {
      output += text;
      if (output.endsWith("is running\n")) {
        child.stdin.end("stop");
      }
    });
  }
  const [exitCode] = await once(child, "close");
  return { output, exitCode };
}

const workspace = "019b0000-0000-7000-8000-00000000000a";
/** The customers with every column that the schema has at this moment. */
async function customersIn(name: string, app: string, isNew = false) {
  const read = await readModel(app);
  const made = read.ok ? tablesOf(engine, read.value.model) : undefined;
  const table = made?.ok ? made.tables.find((one) => one.name === "customer") : undefined;
  assert.ok(table);
  const { columns } = table;
  const moment = stored("datetime", "2026-12-23T10:00:00Z");
  const database = await openDatabase({ ...setup, name });
  try {
    return await database.transaction(workspace, async ({ build, run, rows }) => {
      if (isNew) {
        const own = {
          workspace_id: workspace,
          id: "019b0000-0000-7000-8000-00000000000b",
          version: 1,
          edit_version: 1,
        };
        const times = { created_at: moment, updated_at: moment };
        await run(build.insertInto("customer").values({ ...own, ...times, name: "Mia", email: "mia@example.com" }));
      }
      const query = build
        .selectFrom("customer")
        .select(columns.map((column) => column.name))
        .where("workspace_id", "=", workspace);
      return await rows(query, Object.fromEntries(columns.map((column) => [column.name, column.form])));
    });
  } finally {
    await database.close();
  }
}

test("the page has no code block that this test does not see, and prepares the app as this test does", async () => {
  assert.deepEqual(unseen, []);
  const { content } = await preparationOf("help-desk");
  const copies = "cp -R tests/fixtures/guide-data help-desk\ncp tests/support/first-start/*.ts help-desk\n";
  assert.equal(preparation?.content, content.replace("mkdir help-desk\n", copies));
});

test(`${engine}: each command of the page gives what the page shows, and the record is kept`, async (t) => {
  const app = await placeForApp(t, "help-desk");
  await cp(join(import.meta.dirname, "fixtures/guide-data"), app, { recursive: true });
  await cp(folder, app, { recursive: true, filter: (path) => !path.endsWith(".md") });
  const first = { postgres: "postgres", mariadb: "mysql" }[engine];
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  t.after(remove);
  const line = await between(t);
  Object.assign(process.env, variablesOfPage(), {
    ...{ APP__CORE__DATABASE_PORT: String(line.port), APP__CORE__DATABASE_NAME: name },
    ...{ APP__CORE__DATABASE_USER: user, DB_PASSWORD: password, APP__CORE__PORT: String(await freePort()) },
  });

  /** The time in the name of each file, on the page and here. */
  const times = new Map<string, string>();
  const ends: string[] = [];
  let before: readonly Record<string, unknown>[] = [];
  for (const [index, { file, language, content }] of steps.entries()) {
    if (file !== undefined) {
      before = await customersIn(name, app, true);
      await writeFile(join(app, file), content);
    } else if (language === "sh") {
      const { output, exitCode } = await (content === "node run.ts\n" ? runApp(app) : runIn(app, content));
      const shown = steps[index + 1];
      const [there, here] = [shown?.content ?? "", output].map((text) => /^Finished: \D+(\d{14})-/u.exec(text)?.[1]);
      if (there !== undefined && here !== undefined) {
        times.set(there, here);
      }
      const expected = shown?.content.replace(/\d{14}/u, (time) => times.get(time) ?? time);
      assert.deepEqual([shown?.language, withoutLink(output)], ["text", withoutLink(expected)]);
      await line.allClosed();
      assert.equal(line.seen.goodbyes, line.seen.opened, content);
      ends.push(`${content.trim()}: ${exitCode} ${output.split("\n")[0]?.replace(/\d{14}/u, "TIME")}`);
    } else {
      assert.ok(language === "text" && steps[index - 1]?.language === "sh", `nothing checks this block:\n${content}`);
    }
  }
  assert.deepEqual(ends, [
    "node lock.ts: 0 The app is locked.",
    "node plan.ts: 0 Planned in migrations/next.json. Changes: 2",
    "node finish.ts first: 0 Finished: migrations/TIME-first.json",
    "node run.ts: 1 error migration.not_applied",
    "node expand.ts: 0 The database is ready.",
    "node run.ts: 0 This app runs in development. It answers only this computer, and only through this link:",
    "node run.ts: 0 This app runs in development. It answers only this computer, and only through this link:",
    "node run.ts: 1 error migration.missing",
    "node plan.ts: 0 Planned in migrations/next.json. Changes: 1",
    "node finish.ts phone: 0 Finished: migrations/TIME-phone.json",
    "node run.ts: 1 error migration.not_applied",
    "node expand.ts: 0 The database is ready.",
    "node run.ts: 0 This app runs in development. It answers only this computer, and only through this link:",
  ]);
  assert.partialDeepStrictEqual(before, [{ name: "Mia", email: "mia@example.com" }]);
  assert.deepEqual(
    await customersIn(name, app),
    before.map((customer) => ({ ...customer, phone: null })),
  );
});
