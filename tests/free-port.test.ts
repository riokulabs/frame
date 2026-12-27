// The helper with which tests start an app: another program that takes the port meanwhile makes no test fail.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { freePort } from "./shared/free-port.ts";

test("a port that a test has chosen goes to no other one until that test ends, also if it is killed", async () => {
  const helper = JSON.stringify(new URL("shared/free-port.ts", import.meta.url).href);
  const other = spawn(process.execPath, [
    ...["--input-type=module", "--eval"],
    `import { freePort } from ${helper}; console.log(await freePort()); setInterval(() => {}, 1_000);`,
  ]);
  const port = Number(String((await once(other.stdout, "data"))[0]));
  const from = (choices: number[]) => freePort(async () => choices.shift() ?? assert.fail());
  const [free, later] = [await freePort(), await freePort()];
  assert.notEqual(await from([port, free, later, 19_999]), port);
  other.kill("SIGKILL");
  await once(other, "exit");
  // The first one finds what was left behind, and the next one gets the port.
  assert.equal(await from([port, port]), port);
});
