// `dev`, or `start`, in a folder of its own, for the tests in a container (RFC 55). Its app has no collection, so it needs no database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { lockApp } from "@unpublished/kernel";

const root = join(import.meta.dirname, "../..");
export const main = join(root, "packages/core/cli/dist/command.js");
const url = "http://localhost:3000";
export const hello = "routes/hello.ts";

/** Each process says its number. `GET /slow` answers after the milliseconds in its address. */
export const routes = (text: string, more = "") => `import { setTimeout } from "node:timers/promises";
import { route } from "@unpublished/sdk";
import { word } from "../shared/word.ts";
console.log("app=" + process.pid + ".");
${more}
export const hello = route("GET /hello", { from: "anyone", limit: "100000 per minute", handle: () => "${text}" + word });
export const slow = route("GET /slow/:ms", {
  from: "anyone", limit: "1000 per minute",
  handle: async ({ params }) => { await setTimeout(Number(params.ms)); return "${text}"; },
});
`;
const files: Readonly<Record<string, string>> = {
  "app.config.json": '{ "app": "helpdesk", "plugins": [] }',
  "package.json": '{ "type": "module" }',
  ".env": "APP__CORE__ENVIRONMENT=development\n",
  "shared/word.ts": 'export const word = "";\n',
  [hello]: routes("one"),
};

/** The app is locked, as after `resolve`. */
export async function appToWorkOn(more: Readonly<Record<string, string>> = {}): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "dev-"));
  mkdirSync(join(folder, "node_modules"));
  symlinkSync(join(root, "node_modules/@unpublished"), join(folder, "node_modules/@unpublished"));
  for (const [path, text] of Object.entries({ ...files, ...more })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  assert.ok((await lockApp(folder)).ok);
  return folder;
}

interface StartOptions {
  /** Without it, `dev`. */
  readonly command?: "start";
  /** For a test that types something. */
  readonly atTerminal?: boolean;
  /** More files, or others, by their path. */
  readonly more?: Readonly<Record<string, string>>;
  /** For Node.js itself, such as `--inspect`. */
  readonly nodeOptions?: readonly string[];
}

export class Dev {
  readonly folder: string;
  text = "";
  #child: ReturnType<typeof spawn>;
  #ended: Promise<number | null>;
  #cookie = "";
  readonly #command: string;
  readonly #nodeOptions: readonly string[];

  static async started(t: TestContext, { atTerminal, more, command, nodeOptions }: StartOptions = {}): Promise<Dev> {
    const dev = new Dev(await appToWorkOn(more), atTerminal === true, command, nodeOptions);
    t.after(() => dev.#child.kill("SIGKILL"));
    return dev;
  }

  constructor(folder: string, atTerminal: boolean, command = "dev", nodeOptions: readonly string[] = []) {
    this.folder = folder;
    this.#command = command;
    this.#nodeOptions = nodeOptions;
    [this.#child, this.#ended] = this.#run(atTerminal);
  }

  #run(atTerminal: boolean): [ReturnType<typeof spawn>, Promise<number | null>] {
    const words = [process.execPath, ...this.#nodeOptions, main, this.#command];
    const [command = "", ...args] = atTerminal
      ? ["script", "--quiet", "--return", "--command", `exec ${words.join(" ")}`, "/dev/null"]
      : words;
    const child = spawn(command, args, { cwd: this.folder, env: { PATH: process.env["PATH"] } });
    for (const output of [child.stdout, child.stderr]) {
      output.setEncoding("utf8").on("data", (text: string) => {
        this.text += text;
      });
    }
    return [child, once(child, "close").then(([code]) => code)];
  }

  again(): void {
    [this.#child, this.#ended] = this.#run(false);
  }

  write(path: string, text: string): void {
    mkdirSync(dirname(join(this.folder, path)), { recursive: true });
    writeFileSync(join(this.folder, path), text);
  }

  /** As it was at the beginning. A file that was not there goes. */
  writeRight(path: string): void {
    const right = files[path];
    right === undefined ? rmSync(join(this.folder, path)) : this.write(path, right);
  }

  /** Waits until it is so. After 15 seconds, it says what it waited for, and what the window had shown by then. */
  async so(what: string, isSo: () => boolean): Promise<void> {
    const limit = performance.now() + 15_000;
    while (!isSo()) {
      const living = this.living().join();
      assert.ok(performance.now() < limit, `Not so: ${what}. The app has the processes "${living}".\n${this.text}`);
      await pause(5);
    }
  }

  /** Waits for a text behind the place `from`. */
  async until(what: RegExp, from = 0): Promise<RegExpExecArray> {
    let found: RegExpExecArray | null = null;
    await this.so(String(what), () => {
      found = what.exec(this.text.slice(from));
      return found !== null || this.#child.exitCode !== null;
    });
    return found ?? assert.fail(`dev has ended without ${what}:\n${this.text}`);
  }

  /** Runs, and this visitor is inside. */
  async runs(): Promise<void> {
    const [, link = ""] = await this.until(/(http:\S+\/\.try\/\S+)/u);
    await this.until(/helpdesk is running at/u);
    const opened = await fetch(link, { redirect: "manual" });
    this.#cookie = opened.headers.getSetCookie()[0]?.split(";", 1)[0] ?? "";
  }

  /** Saves, and waits for what the window says then. */
  async saves(path: string, text: string, says = /is running again, after \d+\.\d seconds/u): Promise<string> {
    const from = this.text.length;
    this.write(path, text);
    await this.until(says, from);
    return this.text.slice(from);
  }

  async get(path = "/hello", headers: Readonly<Record<string, string>> = {}): Promise<string> {
    const signal = AbortSignal.timeout(/^\/(?:slow|hang)/u.test(path) ? 40_000 : 5_000);
    const answer = await fetch(url + path, { signal, headers: { Cookie: this.#cookie, ...headers } });
    return answer.text();
  }

  /** The one of the link, and the one of the cookie. */
  secrets = () => [/\/\.try\/(\S+)/u.exec(this.text)?.[1] ?? "", this.#cookie.split("=")[1] ?? ""];
  type = (text: string) => this.#child.stdin?.write(text);
  signal = (signal: NodeJS.Signals) => this.#child.kill(signal);
  ended = () => this.#ended;
  /** The processes of the app that are there now. */
  living = () => [...new Set(this.text.matchAll(/app=(\d+)\./gu).map(([, id]) => Number(id)))].filter(isThere);
  sockets = () => readdirSync(join(this.folder, ".run")).filter((name) => name.endsWith(".sock"));
}

export function isThere(id: number): boolean {
  try {
    // One that has ended and that nobody has fetched yet is gone too.
    return !/^State:\s+Z/mu.test(readFileSync(`/proc/${id}/status`, "utf8"));
  } catch {
    return false;
  }
}
