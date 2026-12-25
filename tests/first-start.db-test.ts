// Follows tests/support/first-start/README.md on each server (RFC 20 rules 36 and 42, RFC 45). It takes the link, the code
// and the ID from what the app says, as a reader does. Nothing here sends a signal: the app calls its own listeners when
// the test says so.
import assert from "node:assert/strict";
import { once } from "node:events";
import { cp, readFile, writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { promisify } from "node:util";
import { addMember } from "@unpublished/control-plane";
import { type DatabaseOptions, makeTestDatabase, openDatabase, openDirectory } from "@unpublished/database";
import { placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";
import { freePort } from "./support/help-desk/client.ts";
import { follow, Reader } from "./support/terminals.ts";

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
const [preparation, environment, compose, ...others] = blocks;
const steps = others.slice(0, -1); // Before the cleaning up.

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

test("the page has no code block that this test does not see, and prepares the app as this test does", async () => {
  assert.deepEqual(unseen, []);
  const { content } = await preparationOf("help-desk");
  const copies = "cp -R tests/fixtures/guide-data help-desk\ncp -R tests/support/first-start/. help-desk\n";
  assert.equal(preparation?.content, content.replace("mkdir help-desk\n", copies));
  assert.equal(compose?.content, "docker compose up --detach\n");
});

test("(S) the database of the page is for this computer alone, has limits, and its password is in no file of git", async () => {
  const file = await readFile(join(folder, "compose.yaml"), "utf8");
  for (const line of ['ports: ["127.0.0.1:55432:5432"]', "cpus: 2", "mem_limit: 1g", "\nvolumes:\n  data:\n"]) {
    assert.ok(file.includes(line), line);
  }
  assert.deepEqual(file.match(/PASSWORD.*/gu), ["PASSWORD: ${" + "DB_PASSWORD:?Write the file .env first}"]);
  assert.match(environment?.content ?? "", /^DB_PASSWORD=\$\(openssl rand -hex 24\)$/mu);
  const ignored = await runIn(folder, "git check-ignore .env .env.cookies");
  assert.deepEqual(ignored, { output: ".env\n.env.cookies\n", exitCode: 0 });
});

/** The app of the page, with its `.env` for the database of this test. */
async function helpDesk(t: TestContext, at: { readonly PORT: number; readonly NAME: string }): Promise<string> {
  const app = await placeForApp(t, "help-desk");
  await cp(join(import.meta.dirname, "fixtures/guide-data"), app, { recursive: true });
  await cp(folder, app, { recursive: true, filter: (path) => !path.endsWith(".md") });
  assert.deepEqual(await runIn(app, environment?.content ?? ""), { output: "", exitCode: 0 });
  const own = { ENGINE: engine, USER: user, ...at };
  const written = (await readFile(join(app, ".env"), "utf8"))
    .replaceAll(/(?<=^APP__CORE__DATABASE_(ENGINE|PORT|NAME|USER)=).*/gmu, (_, key: keyof typeof own) => `${own[key]}`)
    .replace(/(?<=^DB_PASSWORD=)[0-9a-f]{48}$/mu, password);
  await writeFile(join(app, ".env"), `${written}APP__CORE__PORT=${await freePort()}\n`);
  return app;
}

test(`${engine}: each command of the page gives what the page shows, and nobody else sees the ticket`, async (t) => {
  const first = { postgres: "postgres", mariadb: "mysql" }[engine];
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  t.after(remove);
  const line = await between(t);
  const app = await helpDesk(t, { PORT: line.port, NAME: name });
  const reader = new Reader(app, { typed: "node run.ts\n", program: "run.ts" });
  t.after(() => reader.terminal?.cut());

  // With tables, but before the first start: an address that nobody has makes no workspace either.
  const expand = steps.findIndex(({ content }) => content === "node expand.ts\n");
  const expanded = expand + 2;
  const failed = await follow(reader, steps.slice(0, expand));
  await reader.terminal?.stop(); // While it waits. It ends at once, so its connection has no goodbye.
  await line.allClosed();
  const cutOff = line.seen.opened - line.seen.goodbyes;
  failed.push(...(await follow(reader, steps.slice(expand, expanded))));
  const nobody = await runIn(app, "node add-member.ts nobody@example.com agent");
  assert.deepEqual(nobody, { output: "Nobody has signed up with this address. Nothing was changed.\n", exitCode: 1 });
  const directory = await openDirectory({ ...setup, name });
  t.after(() => directory.close());
  assert.deepEqual(await directory.list(), []);

  failed.push(...(await follow(reader, steps.slice(expanded))));
  assert.deepEqual(failed, ["node run.ts: error migration.missing"]);
  assert.equal((await runIn(app, "ls -l .env .env.cookies | cut -c 1-10")).output, "-rw-------\n".repeat(2));

  // Tom signs up in a browser of his own, and is no member. As a member without a role, he may do nothing.
  const curl = "curl --silent --cookie .env.tom --cookie-jar .env.tom";
  const toms = async (command: string) => JSON.parse((await runIn(app, `${curl} ${command}`)).output);
  await runIn(app, `${curl} --output /dev/null "$LINK"`);
  await toms(`"$APP/.auth/sign-up" --json '{ "address": "tom@example.com" }'`);
  const [, code] = /Your code: (\S+)/u.exec(await reader.news()) ?? [];
  const { data } = await toms(`"$APP/.auth/finish" --json '{ "link": "${code}", "password": "the password of Tom" }'`);
  assert.equal((await toms('"$APP/api/v1/tickets"')).code, "workspace.not_found");
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close());
  const [{ id: workspace } = assert.fail()] = await directory.list();
  const members = () =>
    database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom("sys_member").select("id").where("workspace_id", "=", workspace), { id: "id" }),
    );
  await addMember(database, workspace, { user: data.user, roles: [], known: [] });
  assert.equal((await toms('"$APP/api/v1/tickets"')).code, "access.denied");

  // A role that is none: nothing is written.
  const before = await members();
  assert.deepEqual(await runIn(app, "node add-member.ts tom@example.com boss"), {
    output: 'error input.invalid\n  "boss" is no role that a member can have in this app.\n  Nothing was changed.\n',
    exitCode: 1,
  });
  // Tom is a member already: no role is added, and nothing says that one was.
  const again = await runIn(app, "node add-member.ts tom@example.com agent");
  assert.match(again.output, /^This person is a member\..* an earlier one keeps the roles from before\.\n$/u);
  assert.equal((await toms('"$APP/api/v1/tickets"')).code, "access.denied");
  assert.equal(before.length, 2);
  assert.deepEqual(await members(), before);

  await reader.terminal?.stop();
  await line.allClosed();
  assert.equal(line.seen.goodbyes + cutOff, line.seen.opened);
});
