// Somebody without an app makes one, and does only what `create` prints, until a first record is saved (RFC 26 rules 42 to
// 46). Then what comes later: another start, and another field. Two steps need the network, and are done in its place.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { runIn } from "./support/guide.ts";
import { freePort } from "./support/help-desk/client.ts";
import { engine, install, rightsOfApp, startDatabase } from "./support/new-app.ts";

const main = join(import.meta.dirname, "../packages/core/cli/dist/main.js");

/** The end of its input is Ctrl+C for the app. So nothing here sends a signal. */
const listener = `if (/fw-dev$/.test(process.argv[1])) process.stdin.resume().once("end", () => process.emit("SIGINT"));`;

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
      await once(this.#child.stdout, "data", { signal: AbortSignal.timeout(20_000) });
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
  /** What a terminal remembers: its folder and its variables. */
  #before: string[] = [];

  constructor(t: TestContext, above: string, port: number) {
    this.t = t;
    this.above = above;
    this.app = join(above, "Help Desk");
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
      await install(this.t, this.app);
      return "";
    }
    if (line === "docker compose up --detach --wait") {
      await startDatabase(this.t, this.app);
      return "";
    }
    const all = [...this.#before, line].join("\n");
    if (line.endsWith(" start")) {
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
  const newcomer = new Newcomer(t, above, await freePort());
  const made = await runIn(above, `${process.execPath} ${main} create "Help Desk" --engine=${engine}`);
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
  const { id } = JSON.parse(outputs.at(-1) ?? "");
  assert.match(id, /^[0-9a-f-]{36}$/u, outputs.join("\n"));

  // The names of the example are right for TypeScript too.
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
  for (const step of ["migrate plan", "migrate finish --name=note", "migrate expand", "start"]) {
    await newcomer.inApp(`${call} ${step}`);
  }
  const cookies = "--silent --cookie .env.cookies --cookie-jar .env.cookies";
  for (const line of ["LINK=", `APP="\${LINK%%/.try/*}"`, `curl ${cookies} "$LINK"`]) {
    await newcomer.inApp(line);
  }
  const { records } = JSON.parse(await newcomer.inApp(`curl ${cookies} "$APP/api/v1/tickets"`));
  assert.deepEqual(
    records.map((record: Record<string, unknown>) => [
      record["id"],
      record["subject"],
      record["priority"],
      record["note"],
    ]),
    [[id, "The door does not close", "normal", null]],
  );
});
