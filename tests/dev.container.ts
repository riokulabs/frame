import "../scripts/check/containers/in-container.ts";
// The app starts again when a file is saved (RFC 55 rules 2, 3, 14 and 21 to 26). dev-stop.container.ts shows how it ends.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync } from "node:fs";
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
    const [short, long] = [dev.get("/slow/1500"), dev.get("/slow/30000").catch(() => "cut off")];
    await dev.saves(hello, routes("two"));
    assert.equal(await short, "one", "it had begun before");
    assert.equal(await long, "cut off", "an answer has 2 seconds then");
    await dev.so("the new app answers", () => answers.at(-1) === "two");
    isOver = true;
    await Promise.all(askers);
    assert.deepEqual(
      [...new Set(answers)],
      ["one", "two"],
      "each answer is one of the two, and no old one comes later",
    );
    assert.ok(answers.indexOf("two") > 0 && !answers.slice(answers.indexOf("two") + 2).includes("one"));
    assert.ok(longest < 500, `${longest} milliseconds`);

    // (S) Other programs of this computer can read the arguments and the variables of each process.
    const secrets = dev.secrets();
    assert.ok(secrets.length === 2 && secrets.every((one) => /^[\w-]{43}$/u.test(one)));
    for (const id of dev.living()) {
      const seen = ["cmdline", "environ"].map((name) => readFileSync(`/proc/${id}/${name}`, "utf8")).join("");
      assert.ok(seen.includes("app-in-child") && !secrets.some((one) => seen.includes(one)));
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
    await dev.so("the old app has gone", () => dev.living().length === 1);
  },
);

test("S-090.2: a file with a mistake is named, and the old app answers until it is right again", inTime, async (t) => {
  const dev = await Dev.started(t);
  await dev.runs();
  const asBefore = /The app answers as before\./u;
  const word = "shared/word.ts";
  for (const [path, wrong, says] of [
    [hello, "export const broken = ;", /app\.load_failed\n[\s\S]*routes\/hello\.ts[\s\S]*Fix: /u],
    [hello, routes("no", 'throw new Error("not today");'), /not today\n[\s\S]*routes\/hello\.ts/u],
    [hello, routes("no", "process.exit(0);"), /error /u],
    ["schema/ticket.json", '{ "format": 1, "fields": [] }', /schema\/ticket\.json[\s\S]*Fix: /u],
    ["app.config.json", "{ no json", /app\.config\.json[\s\S]*Fix: /u],
    [".env", "APP__CORE__ENVIRONMENT=development\nAPP__CORE__PORT=none\n", /APP__CORE__PORT[\s\S]*Fix: /u],
  ] as const) {
    const said = await dev.saves(path, wrong, asBefore);
    assert.match(said, says);
    assert.equal(await dev.get(), "one", path);
    const from = dev.text.length;
    dev.writeRight(path);
    await dev.until(/running again/u, from);
  }
  // A file that another one imports is gone.
  const from = dev.text.length;
  rmSync(join(dev.folder, word));
  await dev.until(asBefore, from);
  assert.match(dev.text.slice(from), /word\.ts/u);
  assert.equal(await dev.get(), "one");
  await dev.saves(word, 'export const word = " more";\n');
  assert.equal(await dev.get(), "one more");
  // Code that never ends says nothing. The next save takes its place.
  const count = dev.living().length;
  dev.write(hello, routes("no", "for (;;) {}"));
  await dev.so("the next one loads", () => dev.living().length > count);
  assert.equal(await dev.get(), "one more");
  await dev.saves(hello, routes("two"));
  assert.equal(await dev.get(), "two more");
});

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
        "node_modules/own-port/plugin.manifest.json": '{ "format": 1, "key": "own-port", "module": "./index.js" }',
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
