// Somebody who makes an app with `create`, and does what it prints.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { freePort } from "../shared/free-port.ts";
import { runIn } from "./guide.ts";
import { engine, install, packages, startDatabase } from "./new-app.ts";
import { Running } from "./running.ts";

/** Does what is printed, line by line. What a person fills in comes from the window of the app. */
export class Newcomer {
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

  /** Everything that is printed before the app starts. */
  async preparesApp(commands: readonly string[]): Promise<void> {
    const start = commands.findIndex((command) => command.endsWith(" start"));
    for (const command of commands.slice(0, start)) {
      await this.does(command);
    }
  }

  inApp = (line: string) => this.does(`cd '${this.app}'`).then(() => this.does(line));
}

/** An app that was just made. `commands` are those that `create` printed, and nobody has done them yet. */
export async function created(t: TestContext) {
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
  return { above, packed, newcomer, commands, output: made.output };
}
