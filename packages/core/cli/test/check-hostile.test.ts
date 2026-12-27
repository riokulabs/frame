// What the code of an app does to a check, and what it learns there.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appWith, plugin } from "./support/app.ts";
import { checked, runBeside } from "./support/program.ts";

const password = "hunter2";

const throwing: Record<string, [code: string, problem: string, text: string]> = {
  "when it is loaded": [`throw new Error("${password}");`, "plugin.load_failed", "left out"],
  "later, with nobody to catch it": [
    `setTimeout(() => { throw new TypeError("${password}"); }, 0); await new Promise((then) => setTimeout(then, 100));`,
    "cli.internal_error",
    "csat was loaded last",
  ],
  "as a promise that nobody waits for": [
    `Promise.reject({ code: "${password}" }); await new Promise((then) => setTimeout(then, 100));`,
    "plugin.load_failed",
    "left out",
  ],
};
for (const [when, [code, problem, text]] of Object.entries(throwing)) {
  test(`S-032.3 (S) a plugin prints and throws a password ${when}: one object, and no password`, async () => {
    const loud = `process.stdout.write("${password}"); process.stderr.write("${password}"); console.log("${password}");`;
    const app = await appWith({ csat: plugin("csat", `${loud}\n${code}`) });
    const { status, answer } = await checked(app);
    assert.deepEqual([status, answer.ok, answer.problems.length, answer.problems[0].code], [1, false, 1, problem]);
    assert.match(answer.problems[0].message, new RegExp(text, "u"));
    assert.doesNotMatch(JSON.stringify(answer), new RegExp(password, "u"));
  });
}

test("RFC 26 rule 18: (S) a plugin finds only four variables, and none from .env", async () => {
  const write = 'import { writeFileSync } from "node:fs"; writeFileSync("seen", JSON.stringify(process.env));';
  const app = await appWith({ csat: plugin("csat", write) }, { ".env": `DB_PASSWORD=${password}\n` });
  const four = { PATH: "/usr/bin", HOME: "/nowhere", TMPDIR: "/tmp", LANG: "C" };
  const others = {
    DB_PASSWORD: password,
    NODE_OPTIONS: "--no-warnings",
    APP_SETTINGS_FILE: "/nowhere/settings.json",
  };
  assert.equal((await runBeside(app, ["check"], { ...four, ...others })).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(app, "seen"), "utf8")), four);
});
