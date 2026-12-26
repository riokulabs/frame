// An installed app that runs in a terminal of its own, and what its window shows.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

/** The end of its input is Ctrl+C for the app. So nothing here sends a signal. */
const listener = `if (/fw-dev$/.test(process.argv[1])) process.stdin.resume().once("end", () => process.emit("SIGINT"));`;

/** The terminal where the app runs. */
export class Running {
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
