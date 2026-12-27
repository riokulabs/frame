import "../scripts/check/containers/in-container.ts";
// The window of an app in development, at a terminal and with real signals (RFC 54 rules 2 to 6 and 8, S-103.2).
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { finishMigration, planMigration } from "@unpublished/database";
import { lockApp } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";

const main = join(import.meta.dirname, "../packages/core/cli/dist/command.js");
const inTime = { timeout: 30_000 };
const env = { ...process.env, APP__CORE__ENVIRONMENT: "development" };
const [pausing, goingOn, ctrlC] = ["\u0013", "\u0011", "\u0003"];

/** An app with one plugin, which says the number of its process and that of the window first. */
async function appWith({ before = "", start = "", stop = "" }): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "window-"));
  const own = join(folder, "node_modules/survey");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(folder, "app.config.json"), '{ "app": "helpdesk", "plugins": ["survey"] }');
  writeFileSync(join(own, "package.json"), '{ "type": "module" }');
  writeFileSync(
    join(own, "plugin.manifest.json"),
    '{ "format": 1, "framework": "~0.0.0", "key": "survey", "module": "./index.js" }',
  );
  writeFileSync(
    join(own, "index.js"),
    `import { writeFileSync } from "node:fs";
    console.log("app=" + process.pid + " window=" + process.ppid + ".");
    ${before}
    export default { key: "survey", async start() { ${start} }, async stop() { ${stop} } };`,
  );
  assert.ok((await lockApp(folder)).ok);
  return folder;
}

/** What is shown, and the numbers of both processes once they are there. */
class Shown {
  text = "";
  readonly ended: Promise<number | null>;
  readonly child: ChildProcess;

  constructor(child: ChildProcess) {
    this.child = child;
    for (const output of [child.stdout, child.stderr]) {
      output?.setEncoding("utf8").on("data", (text: string) => {
        this.text += text;
      });
    }
    this.ended = once(child, "close").then(([code]) => code);
  }

  async until(what: RegExp): Promise<RegExpExecArray> {
    for (;;) {
      const found = what.exec(this.text);
      if (found !== null) {
        return found;
      }
      assert.equal(this.child.exitCode, null, this.text);
      await pause(5);
    }
  }

  async numbers(): Promise<{ app: number; window: number }> {
    const [, app, window] = await this.until(/app=(\d+) window=(\d+)\./u);
    return { app: Number(app), window: Number(window) };
  }
}
/** `script` gives the program a terminal. What is typed there comes over its input. No shell stands between them. */
const atTerminal = (folder: string) =>
  new Shown(
    spawn("script", ["--quiet", "--return", "--command", `exec ${process.execPath} ${main} start`, "/dev/null"], {
      cwd: folder,
      env,
    }),
  );
const withoutTerminal = (folder: string, more: object = {}) =>
  new Shown(
    spawn(process.execPath, [main, "start"], {
      ...{ cwd: folder, env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] },
    }),
  );
const isThere = (id: number) => {
  try {
    return process.kill(id, 0);
  } catch {
    return false;
  }
};
async function gone(id: number): Promise<void> {
  while (isThere(id)) {
    await pause(5);
  }
}
const isRunning = /helpdesk is running at http:\/\/localhost:3000, after \d+\.\d seconds\r?\n/u;

test(
  "S-103.2: while the terminal takes nothing, 100 requests are answered, and the app ends on a stop",
  inTime,
  async () => {
    // One process alone would stand still at the first of these lines.
    const window = atTerminal(await appWith({ start: 'setInterval(() => console.log("tick"), 10);' }));
    const numbers = await window.numbers();
    await window.until(isRunning);
    window.child.stdin?.write(pausing);
    let before = "";
    while (before !== window.text) {
      before = window.text;
      await pause(200);
    }
    for (let count = 0; count < 100; count += 1) {
      const answer = await fetch("http://localhost:3000/.ready", { signal: AbortSignal.timeout(2_000) });
      assert.equal(answer.status, 200);
      await answer.text();
    }
    assert.equal(window.text, before, "The terminal was not paused.");
    process.kill(numbers.window, "SIGTERM");
    await gone(numbers.app);
    window.child.stdin?.write(goingOn);
    assert.equal(await window.ended, 0);
  },
);

test("RFC 54 rules 4 and 6: the app gets each Ctrl+C once, and its exit code is that of start", inTime, async () => {
  const heard = 'process.on("SIGINT", () => console.log("heard"));';
  const once = atTerminal(await appWith({ start: heard }));
  await once.until(isRunning);
  once.child.stdin?.write(ctrlC);
  assert.equal(await once.ended, 0);
  assert.equal(once.text.match(/heard/gu)?.length, 1);

  const quick = atTerminal(await appWith({}));
  await quick.until(isRunning);
  quick.child.stdin?.write(ctrlC + ctrlC);
  assert.equal(await quick.ended, 0, quick.text);

  // The second one cuts off a plugin that has not finished, which is a problem (RFC 11 rule 19).
  const twice = atTerminal(
    await appWith({ start: heard, stop: 'console.log("stopping"); await new Promise(() => {});' }),
  );
  await twice.until(isRunning);
  twice.child.stdin?.write(ctrlC);
  await twice.until(/stopping/u);
  await pause(100);
  twice.child.stdin?.write(ctrlC);
  const code = await twice.ended;
  assert.deepEqual([code, twice.text.match(/heard/gu)?.length], [1, 2], twice.text);
});

/** The app has a collection, and nobody listens at the port of its database. */
async function withDatabase(folder: string) {
  mkdirSync(join(folder, "schema"));
  const name = { id: "fld_name", name: "name", type: "string", required: true, personal: false };
  const ticket = { format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", fields: [name] };
  writeFileSync(join(folder, "schema/ticket.json"), JSON.stringify(ticket));
  const read = await readModel(folder);
  assert.ok(read.ok);
  await planMigration(folder, read.value.model, read.value.packages);
  await finishMigration(folder, { slug: "first" });
  return {
    ...{ APP__CORE__DATABASE_ENGINE: "postgres", APP__CORE__DATABASE_NAME: "helpdesk", APP__CORE__DATABASE_PORT: "1" },
    ...{ APP__CORE__DATABASE_USER: "helpdesk_app", APP__CORE__DATABASE_HOST: "127.0.0.1" },
  };
}
const isWaiting = /^waiting database\.unavailable\n/mu;

test(
  "RFC 54 rule 5: when the window is killed, the app stops as after SIGTERM, also while it waits",
  inTime,
  async () => {
    const folder = await appWith({ stop: 'writeFileSync("stopped", "");' });
    const window = withoutTerminal(folder);
    const { app } = await window.numbers();
    await window.until(isRunning);
    window.child.kill("SIGKILL");
    await gone(app);
    assert.ok(existsSync(join(folder, "stopped")), "The plugin was not stopped.");

    const waits = await appWith({});
    const waiting = withoutTerminal(waits, await withDatabase(waits));
    const numbers = await waiting.numbers();
    await waiting.until(isWaiting);
    waiting.child.kill("SIGKILL");
    await gone(numbers.app);
  },
);

test(
  "RFC 54 rule 6: a signal that ends the app is a problem, and none after a stop that was passed on",
  inTime,
  async () => {
    const kills = 'process.kill(process.pid, "SIGKILL");';
    const killed = withoutTerminal(await appWith({ start: `setTimeout(() => { ${kills} }, 200);` }));
    await killed.until(isRunning);
    assert.equal(await killed.ended, 1);
    assert.ok(
      killed.text.endsWith(`error app.process_ended
  The signal SIGKILL ended the app.
  Fix: look at what the app printed last. This signal often means that memory was missing.
`),
      killed.text,
    );

    const stopped = withoutTerminal(await appWith({ stop: kills }));
    await stopped.until(isRunning);
    stopped.child.kill("SIGTERM");
    assert.equal(await stopped.ended, 0);
    assert.doesNotMatch(stopped.text, /error/u);
  },
);

test(
  "RFC 54 rule 4: SIGTERM is passed on too, also while the app loads or waits for its database",
  inTime,
  async () => {
    const loads = await appWith({ before: "await new Promise((done) => setTimeout(done, 20_000));" });
    const waits = await appWith({});
    const variables = await withDatabase(waits);
    for (const [folder, more, moment] of [
      [await appWith({}), {}, isRunning],
      [loads, {}, /app=/u],
      [waits, variables, isWaiting],
    ] as const) {
      const window = withoutTerminal(folder, more);
      const { app } = await window.numbers();
      await window.until(moment);
      window.child.kill("SIGTERM");
      assert.equal(await window.ended, 0, window.text);
      assert.equal(isThere(app), false);
    }
  },
);
