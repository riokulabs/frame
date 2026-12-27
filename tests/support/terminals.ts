// The two terminals of somebody who follows a page: one where the app runs, and one for everything else.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type Block, runIn } from "./guide.ts";

/** The first terminal: `window` is what stands there. The app also stops when this test is gone, because its input ends. */
class Terminal {
  #shown = "";
  readonly #child;
  readonly #ended;
  #isOver = false;

  /** `program`: the file that Node.js runs, and what stands behind it. */
  constructor(app: string, program: string) {
    // `fw-dev start` and `fw-dev dev` hand this on to the process of the app, which has no input. Only the one in the terminal hears Ctrl+C.
    const listener = `if (!process.argv[1].endsWith("-in-child.js"))
      process.stdin.resume().once("end", () => process.emit("SIGINT"));`;
    const command = `exec "$0" --import "$1" ${program} 2>&1`;
    const args = ["-c", command, process.execPath, `data:text/javascript,${encodeURIComponent(listener)}`];
    this.#child = spawn("sh", args, { cwd: app, timeout: 60_000 });
    this.#child.stdout.setEncoding("utf8").on("data", (text: string) => {
      this.#shown += text;
    });
    this.#ended = once(this.#child, "close").then(([code]) => {
      this.#isOver = true;
      return code;
    });
  }

  /** Without the lines of the requests: each comes when its answer is over, and the pages do not show them. */
  get window(): string {
    return this.#shown.replaceAll(/^\d\d:\d\d:\d\d {2}[A-Z]+ {2}.*\n/gmu, "");
  }

  /** After a test that failed. */
  cut(): void {
    this.#child.kill();
  }

  /** What came after `from`, once it ends with one of `ends`, or the app has ended. */
  async until(ends: readonly string[], from = 0): Promise<string> {
    while (!this.#isOver && !(this.window.length > from && endsWithOne(this.window, ends))) {
      await nextTurn();
    }
    return this.window.slice(from);
  }

  /** What Ctrl+C does. Nothing more may stand in the window after it than that the app stops. */
  async stop(): Promise<void> {
    const before = this.window;
    this.#child.stdin.on("error", () => {}).end();
    const code = await this.#ended;
    assert.equal(code, endsWithOne(before, [isRunning, isWaiting, mailEnd]) ? 0 : 1, this.window);
    assert.match(this.window.slice(before.length), /^(?:\S+ stops\n)?(?:\S+ has stopped\n)?$/u);
  }
}
const isRunning = " seconds\n";
const isWaiting = "Expand the database with the files of this release.\n";
const mailEnd = "7 days.\n";
const endsWithOne = (text: string, ends: readonly string[]) => ends.some((end) => text.endsWith(end));

/** Each is the ID in the answer before it. */
const namesOfIds = ["CUSTOMER", "PROJECT", "TENT", "BOOKING", "STOCK", "REPAIR"];
const idIn = (answer: string) => /"id":"([^"]+)"/u.exec(answer)?.[1];
/** What is another one in each run gets the same name here and on the page. */
const plain = (text = "") =>
  text
    .replaceAll(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gu, "<id>")
    .replaceAll(/(?<=\/\.try\/|Your code: )[\w-]{43}/gu, "<secret>")
    .replaceAll(/(?<="request":")[0-9a-f]{32}/gu, "<number>")
    .replaceAll(/\b\d{14}(?=-)/gu, "<time>")
    .replaceAll(/(?<=^Database: ).*$/gmu, "<database>") // The name is shown only at a terminal.
    .replaceAll(/(?<=localhost:)\d+/gu, "<port>")
    .replaceAll(/(?<=, after )\d+\.\d(?= seconds$)/gmu, "<seconds>")
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<moment>")
    .trimEnd();

/** The page spreads JSON over several lines. The app sends it in one. */
const shownBy = (block: Block | undefined) =>
  block?.language === "json" ? JSON.stringify(JSON.parse(block.content)) : block?.content;

export interface Start {
  /** As it stands on the page. */
  readonly typed: string;
  readonly program: string;
}

/** Both terminals of the reader. */
export class Reader {
  readonly app: string;
  readonly #start: Start;
  terminal: Terminal | undefined;
  #seen = 0;
  #last = "";

  constructor(app: string, start: Start) {
    this.app = app;
    this.#start = start;
  }

  /** A line such as `CODE=…` on the page is another one for each reader. */
  #valueOf(name: string, onPage: string): string {
    const window = this.terminal?.window ?? "";
    const found = {
      APP: /http:\/\/localhost:\d+/u.exec(window)?.[0],
      LINK: /http:\/\/localhost:\d+\/\.try\/\S+/u.exec(window)?.[0],
      CODE: [...window.matchAll(/Your code: (\S+)/gu)].at(-1)?.[1],
      ...Object.fromEntries(namesOfIds.map((one) => [one, idIn(this.#last)])),
    }[name];
    assert.ok(found, `nothing gives ${name}=${onPage}`);
    return found;
  }

  async does(content: string): Promise<{ output: string; exitCode: number }> {
    if (content === this.#start.typed) {
      await this.terminal?.stop();
      this.terminal = new Terminal(this.app, this.#start.program);
      const output = await this.terminal.until([isRunning, isWaiting]);
      this.#seen = output.length;
      return { output, exitCode: endsWithOne(output, [isRunning, isWaiting]) ? 0 : 1 };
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
  async news(): Promise<string> {
    const text = (await this.terminal?.until([isRunning, mailEnd], this.#seen)) ?? "";
    this.#seen += text.length;
    return text;
  }
}

/** Compares each output with the page. Gives each command that did not end with 0. */
export async function follow(reader: Reader, page: readonly Block[]): Promise<string[]> {
  const failed: string[] = [];
  let expected: Block | undefined;
  for (const [index, block] of page.entries()) {
    const { file, language, content } = block;
    if (file !== undefined) {
      await mkdir(dirname(join(reader.app, file)), { recursive: true });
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
      assert.equal(plain(await reader.news()), plain(content));
    }
  }
  return failed;
}
