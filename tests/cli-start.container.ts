import "../scripts/check/containers/in-container.ts";
// `start` gets a real signal, so this runs in a container (RFC 26 rule 1, RFC 11 rule 31).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lockApp } from "@unpublished/kernel";

const main = join(import.meta.dirname, "../packages/core/cli/dist/command.js");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  test(`RFC 26 rule 1: start runs until ${signal}, and ends with 0`, { timeout: 30_000 }, async () => {
    const app = mkdtempSync(join(tmpdir(), "app-"));
    writeFileSync(join(app, "package.json"), '{ "version": "2027.1.3" }');
    writeFileSync(join(app, "app.config.json"), JSON.stringify({ app: "helpdesk", plugins: [] }));
    assert.ok((await lockApp(app)).ok);
    const env = {
      ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
      ...{ APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "a key for these tests alone, long" },
    };
    const child = spawn(process.execPath, [main, "start"], { cwd: app, env });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout += text;
      if (stdout.endsWith("helpdesk is running\n")) {
        child.kill(signal);
      }
    });
    assert.deepEqual(await once(child, "close"), [0, null]);
    const told = stdout.trimEnd().split("\n");
    assert.deepEqual(
      told.map((line) => (line.startsWith("{") ? JSON.parse(line).event : line)),
      [
        ...["server.listening", "start.app", "start.sign_up_off", "app.running", "helpdesk is running"],
        ...["stop.begun", "stop.done"],
      ],
    );
  });
}
