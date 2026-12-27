import "../scripts/check/containers/in-container.ts";
// The app starts again when a file is saved (RFC 55 rules 2, 3, 14 and 21 to 26). dev-stop.container.ts shows how it ends.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { appToWorkOn, Dev, hello, main, routes } from "./support/dev.ts";

const inTime = { timeout: 50_000 };

test(
  "S-090.1: a saved route answers in its new form, and the port is closed for less than half a second",
  inTime,
  async (t) => {
    const dev = await Dev.started(t);
    await dev.runs();
    const answers: string[] = [];
    let [closedAt, longest, isOver]: [number | undefined, number, boolean] = [undefined, 0, false];
    t.after(() => {
      isOver = true; // Also when this test fails. Otherwise both would ask for ever.
    });
    /** Without a pause, over a connection of its own or over one that stays open. */
    const asking = async (headers: Readonly<Record<string, string>>) => {
      while (!isOver) {
        const answer = await dev.get("/hello", headers).catch(() => undefined);
        if (answer === undefined) {
          closedAt ??= performance.now();
          await pause(1);
        } else {
          longest = Math.max(longest, performance.now() - (closedAt ?? performance.now()));
          closedAt = undefined;
          answers.push(answer);
        }
      }
    };
    const askers = [asking({}), asking({ Connection: "close" })];
    const [short, long] = [dev.get("/slow/1500"), dev.get("/slow/30000")];
    await dev.saves(hello, routes("two"));
    assert.equal(await short, "one", "it had begun before");
    assert.match(await long, /"code":\s*"system\.(?:busy|outcome_unknown)"/u, "it has 2 seconds then");
    await dev.so("the new app answers", () => answers.at(-1) === "two");
    isOver = true;
    await Promise.all(askers);
    const seen = answers.filter((answer, index) => answer !== answers[index - 1]).join("\n");
    assert.deepEqual([...new Set(answers)], ["one", "two"], `each answer is one of the two:\n${seen}`);
    const afterFirst = answers.slice(answers.indexOf("two") + 2);
    assert.ok(!afterFirst.includes("one"), `no old one comes later:\n${seen}`);
    assert.ok(longest < 500, `${longest} milliseconds`);

    // (S) Other programs of this computer can read the arguments and the variables of each process.
    await dev.so("the old app has gone", () => dev.living().length === 1);
    const secrets = dev.secrets();
    assert.ok(secrets.length === 2 && secrets.every((one) => /^[\w-]{43}$/u.test(one)));
    for (const id of dev.living()) {
      const known = ["cmdline", "environ"].map((name) => readFileSync(`/proc/${id}/${name}`, "utf8")).join("");
      assert.match(known, /dev-in-child/u);
      assert.ok(!secrets.some((one) => known.includes(one)), "a secret stands there");
    }

    // Many saves are one start, and the last one counts. The visitor is still inside, with the same link.
    const from = dev.text.length;
    for (let count = 0; count < 10; count += 1) {
      dev.write(hello, routes(`save ${count}`));
      await pause(50);
    }
    await dev.until(/running again/u, from);
    assert.equal(await dev.get(), "save 9");
    assert.equal(dev.text.slice(from).match(/running again/gu)?.length, 1);
    assert.equal(dev.text.match(/\/\.try\//gu)?.length, 1);
    // What has started is said again only if it is not the same any more.
    assert.equal(dev.text.match(/, in development$/gmu)?.length, 1);
    await dev.so("the old app has gone", () => dev.living().length === 1);
  },
);

test(
  "RFC 55 rule 57: a plugin with a port of its own gets the new code too, once the old app has gone",
  inTime,
  async (t) => {
    const plugin = `import { once } from "node:events";
    import { readFileSync } from "node:fs";
    import { createServer } from "node:http";
    let server;
    export default { key: "own-port",
      async start() { if (readFileSync("plugin.json", "utf8") === "false") throw new Error("a mistake of its own");
        server = createServer((_, answer) => answer.end("mine")); server.listen(3001, "127.0.0.1"); await once(server, "listening"); },
      stop() { server.close(); server.closeAllConnections(); } };`;
    const dev = await Dev.started(t, {
      more: {
        "app.config.json": '{ "app": "helpdesk", "plugins": ["own-port"] }',
        "node_modules/own-port/package.json": '{ "type": "module" }',
        "node_modules/own-port/plugin.manifest.json":
          '{ "format": 1, "framework": "~0.0.0", "key": "own-port", "module": "./index.js" }',
        "node_modules/own-port/index.js": plugin,
        "plugin.json": "true",
      },
    });
    await dev.runs();
    const said = await dev.saves(hello, routes("two"));
    assert.doesNotMatch(said, /error /u);
    assert.equal(await dev.get(), "two");
    assert.equal(await (await fetch("http://127.0.0.1:3001")).text(), "mine");
    // Alone, it fails again. That is said once, and nobody answers until the file is right.
    const failed = await dev.saves("plugin.json", "false", /No app runs\./u);
    assert.equal(failed.match(/plugin\.start_failed/gu)?.length, 1, failed);
    assert.match(failed, /a mistake of its own/u);
    await assert.rejects(dev.get());
    await dev.saves("plugin.json", "true");
    assert.equal(await dev.get(), "two");
  },
);

test(
  "(S) in production it does nothing at all, it ends when the app is in production, and it runs once in a folder",
  inTime,
  async (t) => {
    const run = async (folder: string, env: Readonly<Record<string, string>>) => {
      const child = spawn(process.execPath, [main, "dev"], { cwd: folder, env, stdio: ["ignore", "pipe", "ignore"] });
      let text = "";
      child.stdout.setEncoding("utf8").on("data", (more: string) => {
        text += more;
      });
      const [code] = await once(child, "close");
      return { code, text };
    };
    const empty = await appToWorkOn();
    const refused = await run(empty, { APP__CORE__ENVIRONMENT: "production" });
    assert.equal(refused.code, 1);
    assert.match(refused.text, /^error cli\.production_target\n/u);
    assert.equal(existsSync(join(empty, ".run")), false);

    const dev = await Dev.started(t);
    await dev.runs();
    const second = await run(dev.folder, {});
    assert.equal(second.code, 1);
    assert.match(second.text, /^error cli\.busy\n/u);
    assert.equal(await dev.get(), "one");
    dev.write(".env", "APP__CORE__ENVIRONMENT=production\n");
    assert.equal(await dev.ended(), 1);
    assert.match(dev.text, /error cli\.production_target\n/u);
    assert.deepEqual([dev.living(), dev.sockets()], [[], []]);
  },
);

test(
  "a debugger finds the app at its port after a file was saved too, and the old app again after a mistake",
  inTime,
  async (t) => {
    const dev = await Dev.started(t, { nodeOptions: ["--inspect=127.0.0.1:9230"] });
    /** The app that the debugger finds. Each process has a name of its own. */
    const found = async (): Promise<string | undefined> => {
      const answer = await fetch("http://127.0.0.1:9230/json/list").catch(() => undefined);
      return answer === undefined ? undefined : ((await answer.json()) as { id: string }[])[0]?.id;
    };
    await dev.runs();
    const first = await found();
    await dev.saves(hello, routes("two"));
    const second = await found();
    assert.ok(first !== undefined && second !== undefined && first !== second, dev.text);

    await dev.saves(hello, "export const = 1;", /The app answers as before\./u);
    // The window says so before the old app has its port again.
    let again = await found();
    for (const limit = performance.now() + 10_000; again === undefined && performance.now() < limit; ) {
      await pause(5);
      again = await found();
    }
    assert.notEqual(again, undefined, dev.text);
    assert.equal(await dev.get(), "two");
  },
);
