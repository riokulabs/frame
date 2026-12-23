// Follows tests/support/first-start/README.md on each server (RFC 20 rules 36 and 42, RFC 45). It takes the link, the code
// and the ID from what the app says, as a reader does. Nothing here sends a signal: the app calls its own listeners when
// the test says so.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, readFile, writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { promisify } from "node:util";
import { addMember } from "@unpublished/control-plane";
import { type DatabaseOptions, makeTestDatabase, openDatabase, openDirectory } from "@unpublished/database";
import { type Block, placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";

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

async function freePort(): Promise<number> {
  const taken = createServer().listen(0, "127.0.0.1");
  await once(taken, "listening");
  const free = (taken.address() as AddressInfo).port;
  await promisify(taken.close.bind(taken))();
  return free;
}

/** The first terminal: `window` is what stands there. The app also stops when this test is gone, because its input ends. */
class Terminal {
  window = "";
  readonly #child;
  readonly #ended;
  #isOver = false;

  constructor(app: string) {
    const listener = `process.stdin.resume().once("end", () => process.emit("SIGINT"));`;
    const command = 'exec "$0" --import "$1" run.ts 2>&1';
    const args = ["-c", command, process.execPath, `data:text/javascript,${encodeURIComponent(listener)}`];
    this.#child = spawn("sh", args, { cwd: app, timeout: 60_000 });
    this.#child.stdout.setEncoding("utf8").on("data", (text: string) => {
      this.window += text;
    });
    this.#ended = once(this.#child, "close").then(([code]) => {
      this.#isOver = true;
      return code;
    });
  }

  /** After a test that failed. */
  cut(): void {
    this.#child.kill();
  }

  /** What came after `from`, once it ends with `end`, or the app has ended. */
  async until(end: string, from = 0): Promise<string> {
    while (!this.#isOver && !(this.window.length > from && this.window.endsWith(end))) {
      await nextTurn();
    }
    return this.window.slice(from);
  }

  /** What Ctrl+C does. Nothing more may stand in the window after it. */
  async stop(): Promise<void> {
    const before = this.window;
    this.#child.stdin.on("error", () => {}).end();
    const code = await this.#ended;
    assert.deepEqual(
      [code, this.window],
      before.endsWith(isRunning) || before.endsWith(mailEnd) ? [0, before] : [1, before],
    );
  }
}
const isRunning = "is running\n";
const mailEnd = "7 days.\n";

/** What is another one in each run gets the same name here and on the page. */
const plain = (text = "") =>
  text
    .replaceAll(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gu, "<id>")
    .replaceAll(/(?<=\/\.try\/|Your code: )[\w-]{43}/gu, "<secret>")
    .replaceAll(/(?<="request":")[0-9a-f]{32}/gu, "<number>")
    .replaceAll(/(?<=migrations\/)\d{14}/gu, "<time>")
    .replaceAll(/(?<=localhost:)\d+/gu, "<port>")
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<moment>")
    .trimEnd();

/** The page spreads JSON over several lines. The app sends it in one. */
const shownBy = (block: Block | undefined) =>
  block?.language === "json" ? JSON.stringify(JSON.parse(block.content)) : block?.content;

/** Both terminals of the reader. */
class Reader {
  readonly app: string;
  terminal: Terminal | undefined;
  #seen = 0;
  #last = "";

  constructor(app: string) {
    this.app = app;
  }

  /** A line such as `CODE=…` on the page is another one for each reader. */
  #valueOf(name: string, onPage: string): string {
    const window = this.terminal?.window ?? "";
    const found = {
      APP: /http:\/\/localhost:\d+/u.exec(window)?.[0],
      LINK: /http:\/\/localhost:\d+\/\.try\/\S+/u.exec(window)?.[0],
      CODE: [...window.matchAll(/Your code: (\S+)/gu)].at(-1)?.[1],
      CUSTOMER: /"id":"([^"]+)"/u.exec(this.#last)?.[1],
    }[name];
    assert.ok(found, `nothing gives ${name}=${onPage}`);
    return found;
  }

  async does(content: string): Promise<{ output: string; exitCode: number }> {
    if (content === "node run.ts\n") {
      await this.terminal?.stop();
      this.terminal = new Terminal(this.app);
      const output = await this.terminal.until(isRunning);
      this.#seen = output.length;
      return { output, exitCode: output.endsWith(isRunning) ? 0 : 1 };
    }
    const lines = content.split("\n");
    const others = lines.filter((line) => {
      const [, name, value = ""] = /^([A-Z]+)=(.*)$/u.exec(line) ?? [];
      if (name !== undefined) {
        process.env[name] = this.#valueOf(name, value);
      }
      return name === undefined;
    });
    const { output, exitCode } = await runIn(this.app, others.join("\n"));
    this.#last = output;
    return { output, exitCode };
  }

  /** What the first terminal shows since it was looked at last. */
  async mail(): Promise<string> {
    const text = (await this.terminal?.until(mailEnd, this.#seen)) ?? "";
    this.#seen += text.length;
    return text;
  }
}

/** Compares each output with the page. Gives each command that did not end with 0. */
async function follow(reader: Reader, page: readonly Block[]): Promise<string[]> {
  const failed: string[] = [];
  let expected: Block | undefined;
  for (const [index, block] of page.entries()) {
    const { file, language, content } = block;
    if (file !== undefined) {
      await writeFile(join(reader.app, file), content);
    } else if (language === "sh") {
      const { output, exitCode } = await reader.does(content);
      const next = page[index + 1];
      expected = next?.language === "sh" || next?.file !== undefined ? undefined : next;
      assert.equal(plain(output), plain(shownBy(expected)), content);
      if (exitCode !== 0) {
        failed.push(`${content.trim()}: ${output.split("\n")[0]}`);
      }
    } else if (block !== expected) {
      assert.equal(plain(await reader.mail()), plain(content));
    }
  }
  return failed;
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
  for (const line of ['ports: ["127.0.0.1:55432:5432"]', "cpus: 2", "mem_limit: 1g"]) {
    assert.ok(file.includes(line), line);
  }
  assert.deepEqual(file.match(/PASSWORD.*/gu), ["PASSWORD: ${" + "DB_PASSWORD:?Write the file .env first}"]);
  assert.match(environment?.content ?? "", /^DB_PASSWORD=\$\(openssl rand -hex 24\)$/mu);
  const ignored = await runIn(folder, "git check-ignore .env .env.cookies");
  assert.deepEqual(ignored, { output: ".env\n.env.cookies\n", exitCode: 0 });
});

test(`${engine}: each command of the page gives what the page shows, and nobody else sees the ticket`, async (t) => {
  const app = await placeForApp(t, "help-desk");
  await cp(join(import.meta.dirname, "fixtures/guide-data"), app, { recursive: true });
  await cp(folder, app, { recursive: true, filter: (path) => !path.endsWith(".md") });
  const first = { postgres: "postgres", mariadb: "mysql" }[engine];
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  t.after(remove);
  const line = await between(t);
  const reader = new Reader(app);
  t.after(() => reader.terminal?.cut());

  assert.deepEqual(await runIn(app, environment?.content ?? ""), { output: "", exitCode: 0 });
  const own = { ENGINE: engine, PORT: line.port, NAME: name, USER: user };
  const written = (await readFile(join(app, ".env"), "utf8"))
    .replaceAll(/(?<=^APP__CORE__DATABASE_(ENGINE|PORT|NAME|USER)=).*/gmu, (_, key: keyof typeof own) => `${own[key]}`)
    .replace(/(?<=^DB_PASSWORD=)[0-9a-f]{48}$/mu, password);
  await writeFile(join(app, ".env"), `${written}APP__CORE__PORT=${await freePort()}\n`);

  assert.deepEqual(await follow(reader, steps), [
    "node run.ts: error migration.not_applied",
    "node run.ts: error migration.missing",
    "node run.ts: error migration.not_applied",
  ]);

  // Tom signs up in a browser of his own, and is no member. As a member without a role, he may do nothing.
  const curl = "curl --silent --cookie .env.tom --cookie-jar .env.tom";
  const toms = async (command: string) => JSON.parse((await runIn(app, `${curl} ${command}`)).output);
  await runIn(app, `${curl} --output /dev/null "$LINK"`);
  await toms(`"$APP/.auth/sign-up" --json '{ "address": "tom@example.com" }'`);
  const [, code] = /Your code: (\S+)/u.exec(await reader.mail()) ?? [];
  const { data } = await toms(`"$APP/.auth/finish" --json '{ "link": "${code}", "password": "the password of Tom" }'`);
  assert.equal((await toms('"$APP/api/v1/tickets"')).code, "workspace.not_found");
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close());
  const directory = await openDirectory({ ...setup, name });
  const [{ id: workspace } = assert.fail()] = await directory.list().finally(directory.close);
  const members = () =>
    database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom("sys_member").select("id").where("workspace_id", "=", workspace), { id: "id" }),
    );
  await addMember(database, workspace, { user: data.user, roles: [], known: [] });
  assert.equal((await toms('"$APP/api/v1/tickets"')).code, "access.denied");

  // An address that nobody has, and a role that is none: nothing is written.
  const before = await members();
  assert.deepEqual(await runIn(app, "node add-member.ts nobody@example.com agent"), {
    ...{ output: "Nobody has signed up with this address. Nothing was changed.\n", exitCode: 1 },
  });
  assert.deepEqual(await runIn(app, "node add-member.ts tom@example.com boss"), {
    output: 'error input.invalid\n  "boss" is no role that a member can have in this app.\n  Nothing was changed.\n',
    exitCode: 1,
  });
  assert.equal(before.length, 2);
  assert.deepEqual(await members(), before);

  await reader.terminal?.stop();
  await line.allClosed();
  assert.equal(line.seen.goodbyes, line.seen.opened);
});
