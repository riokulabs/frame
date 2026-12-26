// Somebody without an app makes one, and does only what `create` prints, until a first record is saved (RFC 26 rules 42 to
// 46). Then what comes later: another start, another field, and somebody who clones the app (rules 53 to 56). Two steps need
// the network, and are done in its place.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { globSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { freePort } from "./shared/free-port.ts";
import { runIn } from "./support/guide.ts";
import { engine, install, packages, rightsOfApp, startDatabase, ticketsForTests } from "./support/new-app.ts";
import { visitor } from "./support/started-desk.ts";

/** The end of its input is Ctrl+C for the app. So nothing here sends a signal. */
const listener = `if (/fw-dev$/.test(process.argv[1])) process.stdin.resume().once("end", () => process.emit("SIGINT"));`;

/** A route that takes its price from another file of the app. */
const twoFiles = {
  "services/pricing.ts": `import { service } from "@riokulabs/frame";
export const pricing = service("pricing", () => ({ hour: () => "90.00" }));
`,
  "routes/price.ts": `import { route } from "@riokulabs/frame";
import { pricing } from "../services/pricing.ts";
export const price = route("GET /price", {
  from: "anyone", limit: "60 per minute", handle: ({ use }) => ({ hour: use(pricing).hour() }),
});
`,
};

const kit = `import { checkConformance, checkLeaks, showTestReport } from "@riokulabs/frame/testing";
for (const check of [checkConformance, checkLeaks]) {
  const report = await check(import.meta.dirname);
  // Conformance never says "passed" here, because only one of the two databases is there.
  const isGood = report.problems.length + report.untested.length === 0 && report.tried.requests > 0;
  console.log(isGood ? "nothing wrong" : showTestReport(report));
}
`;

/** The terminal where the app runs. */
class Running {
  window = "";
  readonly #child: ChildProcess;

  constructor(above: string, command: string, port: number) {
    const env = {
      ...process.env,
      APP__CORE__PORT: String(port), // 3000 can be taken on the computer of a developer.
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(listener)}`,
      ...{ npm_config_offline: "true", npm_config_cache: join(above, "npm-cache") },
    };
    this.#child = spawn("sh", ["-c", `{ ${command}\n} 2>&1`], { cwd: above, env, timeout: 50_000 });
    this.#child.stdout?.setEncoding("utf8").on("data", (text: string) => {
      this.window += text;
    });
  }

  /** What `what` finds, once it is there. */
  async shown(what: RegExp): Promise<string> {
    for (;;) {
      const found = what.exec(this.window)?.[1];
      if (found !== undefined) {
        return found;
      }
      assert.equal(this.#child.exitCode, null, this.window);
      assert.ok(this.#child.stdout);
      await once(this.#child.stdout, "data", { signal: AbortSignal.timeout(20_000) }).catch(() =>
        assert.fail(`Nothing came for 20 seconds, and ${what} is not there yet:\n${this.window}`),
      );
    }
  }

  async stop(): Promise<void> {
    if (this.#child.exitCode === null) {
      this.#child.stdin?.end();
      await once(this.#child, "close");
    }
    assert.equal(this.#child.exitCode, 0, this.window);
  }
}

/** Does what is printed, line by line. What a person fills in comes from the window of the app. */
class Newcomer {
  readonly above: string;
  readonly app: string;
  readonly t: TestContext;
  readonly port: number;
  running: Running | undefined;
  database: Awaited<ReturnType<typeof startDatabase>> | undefined;
  /** What a terminal remembers: its folder and its variables. */
  #before: string[] = [];

  readonly #packed: string;

  constructor(t: TestContext, above: string, port: number, packed: string, name = "Help Desk") {
    this.t = t;
    this.#packed = packed;
    this.above = above;
    this.app = join(above, name);
    this.port = port;
  }

  async #filledIn(line: string): Promise<string> {
    const [, name = ""] = /^(LINK|CODE)=/u.exec(line) ?? [];
    const what = { LINK: /(http:\/\/localhost:\d+\/\.try\/\S+)/u, CODE: /Your code: (\S+)/u }[name];
    return what === undefined ? line : `${name}='${await this.running?.shown(what)}'`;
  }

  async does(typed: string): Promise<string> {
    const line = await this.#filledIn(typed);
    if (/^(?:cd |umask |[A-Z]+=)/u.test(line)) {
      this.#before.push(line);
      return "";
    }
    if (line === "npm install") {
      await install(this.app, this.#packed);
      return "";
    }
    if (line === "docker compose up --detach --wait") {
      this.database = await startDatabase(this.t, this.app);
      return "";
    }
    const all = [...this.#before, line].join("\n");
    if (/ (?:start|dev)$/u.test(line)) {
      this.running = new Running(this.above, all, this.port);
      this.t.after(() => this.running?.stop());
      await this.running.shown(/(is running) at http:/u);
      this.#before = []; // From here on, it is the second terminal.
      return "";
    }
    const { output, exitCode } = await runIn(this.above, all);
    assert.equal(exitCode, 0, `${line}\n${output}`);
    return output;
  }

  inApp = (line: string) => this.does(`cd '${this.app}'`).then(() => this.does(line));
}

test("RFC 26 rule 44: the printed commands alone lead to a running app and a first saved record", async (t) => {
  const above = await mkdtemp(join(tmpdir(), "newcomer-"));
  t.after(() => rm(above, { recursive: true }));
  const packed = await packages(t);
  const newcomer = new Newcomer(t, above, await freePort(), packed);
  // What `npm create @riokulabs/frame` downloads and runs.
  await writeFile(join(above, "package.json"), '{ "dependencies": { "@riokulabs/create-frame": "0.0.0" } }');
  await install(above, packed);
  const made = await runIn(above, `npx --no create-frame "Help Desk" --engine=${engine}`);
  assert.equal(made.exitCode, 0, made.output);
  const commands = [...made.output.matchAll(/^ {2}(\S.*)$/gmu)].map(([, command = ""]) => command);
  const outputs: string[] = [];
  for (const command of commands) {
    outputs.push(await newcomer.does(command));
    if (command.startsWith("docker ")) {
      const none = { postgres: /^f\|f\|f\|f$/mu, mariadb: /^GRANT USAGE ON \*\.\* TO `app`@`%`[^\n]*\n$/u }[engine];
      assert.match(await rightsOfApp("helpdesk_dev"), none, "the account of the app has no right of its own");
    }
  }
  const { id } = JSON.parse(outputs.at(-3) ?? "");
  assert.match(id, /^[0-9a-f-]{36}$/u, outputs.join("\n"));
  assert.match(outputs.at(-2) ?? "", /Now they also have: "owner"/u);
  assert.match(await newcomer.does(commands.at(-2) ?? ""), /Nothing has changed/u);

  // The next one who signs up may work with tickets too, and is no owner.
  const { running = assert.fail() } = newcomer;
  const url = `http://localhost:${newcomer.port}`;
  const ben = await visitor(url, await running.shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
  await ben.ask("/.auth/sign-up", { address: "ben@example.com" });
  const link = await running.shown(/ben@example\.com[\s\S]*?Your code: (\S+)/u);
  assert.equal((await ben.ask("/.auth/finish", { link, password: "the password of Ben" })).status, 200);
  const ofBen = await ben.ask("/api/v1/tickets", { subject: "The light is out" }, { Origin: url });
  assert.equal(ofBen.status, 201);
  assert.equal((await ben.ask("/api/v1/core/members")).status, 403);
  // Nobody can install a package by a name of this repository, or a stranger could take that name.
  const written = globSync("**/*.{json,ts,yaml,md}", {
    cwd: newcomer.app,
    exclude: ["node_modules"],
    withFileTypes: true,
  });
  const texts = await Promise.all(
    written.filter((one) => one.isFile()).map((one) => readFile(join(one.parentPath, one.name), "utf8")),
  );
  assert.doesNotMatch([made.output, ...outputs, ...texts].join("\n"), /unpublished/u);

  // The last printed command has run the test of the example, with the account for tests. It notices a mistake.
  assert.match(outputs.at(-1) ?? "", /^ℹ pass 1$/mu);
  assert.match(
    await ticketsForTests(newcomer.app),
    /permission denied for table ticket|SELECT command denied to user 'tests'/u,
  );
  const report = join(newcomer.app, "actions/report.ts");
  const right = await readFile(report, "utf8");
  await writeFile(report, right.replace('priority: "high"', 'priority: "normal"'));
  const broken = await runIn(newcomer.app, "npm test");
  assert.notEqual(broken.exitCode, 0);
  assert.match(broken.output, /✖ a ticket that cannot wait has a high priority/u);
  await writeFile(report, right);
  assert.match(await newcomer.inApp("npm test"), /^ℹ pass 1$/mu);

  // What both tests of the kit look at, from the packed packages: a part that loads in another order would show here.
  await writeFile(join(newcomer.app, "kit.mjs"), kit);
  assert.equal(await newcomer.inApp("node kit.mjs"), "nothing wrong\nnothing wrong\n");

  for (const [path, text] of Object.entries(twoFiles)) {
    await mkdir(join(newcomer.app, dirname(path)), { recursive: true });
    await writeFile(join(newcomer.app, path), text);
  }
  // The names of the example and of the test are right for TypeScript too, and so is the import of a file of the app.
  await newcomer.inApp("npx --no tsc");

  const ready = async () => {
    const answer = await fetch(`http://localhost:${newcomer.port}/.ready`);
    return answer.status;
  };
  assert.equal(await ready(), 200);

  // It is stopped and started again.
  await newcomer.running?.stop();
  const start = commands.find((command) => command.endsWith(" start")) ?? "";
  await newcomer.inApp(start);
  assert.equal(await ready(), 200);
  await newcomer.running?.stop();

  // A field is added.
  const path = join(newcomer.app, "schema/ticket.json");
  const ticket = JSON.parse(await readFile(path, "utf8"));
  ticket.fields.push({ id: "fld_ticket_note", name: "note", type: "text", personal: true });
  await writeFile(path, JSON.stringify(ticket));
  const call = start.replace(/ start$/u, "");
  for (const step of ["migrate plan", "migrate finish --name=note", "migrate expand", "dev"]) {
    await newcomer.inApp(`${call} ${step}`);
  }
  const cookies = "--silent --cookie .env.cookies --cookie-jar .env.cookies";
  for (const line of ["LINK=", `APP="\${LINK%%/.try/*}"`, `curl ${cookies} "$LINK"`]) {
    await newcomer.inApp(line);
  }
  assert.deepEqual(JSON.parse(await newcomer.inApp(`curl ${cookies} "$APP/price"`)), { hour: "90.00" });
  const { records } = JSON.parse(await newcomer.inApp(`curl ${cookies} "$APP/api/v1/tickets"`));
  assert.deepEqual(
    records
      .map((record: Record<string, unknown>) => [record["id"], record["subject"], record["priority"], record["note"]])
      .toSorted(), // An ID begins with its moment.
    [
      [id, "The door does not close", "normal", null],
      [ofBen.json.id, "The light is out", "normal", null],
    ],
  );

  // What `dev` and `routes` start in a process of its own is in the package too.
  assert.match(await newcomer.inApp(`${call} routes`), /^GET \/price /mu);
  const pricing = "services/pricing.ts";
  await writeFile(join(newcomer.app, pricing), twoFiles[pricing].replace("90.00", "95.00"));
  await newcomer.running?.shown(/is (running again)/u);
  assert.deepEqual(JSON.parse(await newcomer.inApp(`curl ${cookies} "$APP/price"`)), { hour: "95.00" });
  await newcomer.running?.stop();

  // Somebody else clones the app. Git left out what .gitignore names.
  const left = ["node_modules", ".types", ".env", ".env.tests.json", ".env.cookies"];
  const clone = new Newcomer(t, above, await freePort(), packed, "Clone");
  await cp(newcomer.app, clone.app, { recursive: true, filter: (path) => !left.includes(basename(path)) });
  await clone.inApp("npm install");
  const refused = await runIn(clone.app, `${call} migrate expand`);
  assert.notEqual(refused.exitCode, 0, "without the command there is no database to go to");
  const said = await clone.inApp(`${call} env create --engine=${engine}`);
  const valuesOf = async (app: string) =>
    (await readFile(join(app, ".env"), "utf8"))
      .split("\n")
      .filter((line) => /^(?:APP_KEY|DATABASE_\w*PASSWORD|COMPOSE_PROJECT_NAME)=/u.test(line))
      .map((line) => line.split("=", 2)[1] ?? "");
  const [first, second] = [await valuesOf(newcomer.app), await valuesOf(clone.app)];
  assert.equal(new Set([...first, ...second]).size, 12, "every key, password and project is another one");
  assert.ok(!second.some((value) => said.includes(value)));
  assert.match(said, /Name a role for them in APP__CORE__SIGN_UP_ROLE/u);
  // The two would have a server each. Here there is one for both, and its accounts have the same names.
  await newcomer.database?.remove();
  for (const step of ["docker compose up --detach --wait", `${call} migrate expand`, start]) {
    await clone.inApp(step);
  }
  assert.equal((await fetch(`http://localhost:${clone.port}/.ready`)).status, 200);
  assert.match(await clone.inApp("npm test"), /^ℹ pass 1$/mu);
  await clone.running?.stop();
});
