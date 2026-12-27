// The pages of a list in an app that runs, over REST: each leads to the next, also after a new start (RFC 27 rules 20 to
// 25, RFC 31 rules 6 and 12, RFC 37 rule 22).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appWith, example, migrated, noServer, production } from "../support/example-app.ts";
import { freePort, run } from "../support/started-app.ts";

test("in production, an app without a safe secret does not start, and makes none by itself (S)", async (t) => {
  const { APP__CORE__APP_KEY: _, KEY_OF_THE_APP: _key, ...without } = production;
  const folder = await migrated(await appWith(example));
  for (const [variables, why] of [
    [without, "core.appKey has no value"],
    [{ ...production, KEY_OF_THE_APP: "short" }, "core.appKey is too short to be safe"],
  ] as const) {
    const all = { ...noServer, ...variables, APP__CORE__ENVIRONMENT: "production" };
    const { status, stdout, stderr } = await run(t, folder, await freePort(), all).ended;
    const { time: _time, ...entry } = JSON.parse(stdout); // One entry, and nothing else.
    assert.equal(status, 1);
    assert.deepEqual(entry, {
      ...{ level: "error", event: "run.problem", release: "unknown" },
      error: { code: "security.unsafe_start", at: "not known" },
    });
    assert.match(stderr, /security\.unsafe_start/);
    assert.ok(stderr.includes(why), stderr);
    assert.equal(existsSync(join(folder, ".run")), false);
  }
});
