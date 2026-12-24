import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const quiet = join(import.meta.dirname, "fixtures/quiet.ts");
// Each of these lets the library say or send more, or gives it a secret of its own.
const loud = {
  BETTER_AUTH_TELEMETRY: "1",
  BETTER_AUTH_TELEMETRY_ENDPOINT: "http://127.0.0.1:9/",
  BETTER_AUTH_SECRETS: "not a list of secrets",
  BETTER_AUTH_URL: "http://elsewhere.invalid",
};

for (const mode of ["development", "production"]) {
  test(`RFC 45 rule 37: in ${mode} the library sends nothing, starts no program and writes nothing`, () => {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*", quiet], {
      env: { ...env, ...loud, NODE_ENV: mode },
      encoding: "utf8",
    });
    assert.equal(stderr, "");
    assert.deepEqual(JSON.parse(stdout), {
      answers: ["secret", null, "secret", null, "closed"],
      seen: ["makeUser"],
    });
    assert.equal(status, 0);
  });
}
