// `migrate contract` with an older release that still runs or wants to start again, and what --try shows of what is open.
// It runs once: what differs between the servers is tested in the package database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { production, running, startAnywhere, startOnServer } from "./support/starting.ts";
import { appWithReleases, text } from "./support/two-releases.ts";

const first = ({ stdout }: { readonly stdout: string }) => stdout.split("\n", 1)[0];

test("(S) an older release goes on after a refusal, and cannot start any more once its migration is finished", async (t) => {
  const { old, variables, made, age, journal, contract, target } = await appWithReleases(t, [text("note")]);
  const [, file = ""] = made;
  const yes = `--target=${target}`;
  await age(file, 25);
  const before = await journal();
  const ended = await startOnServer(old, variables, async () => {
    const [tried, refused] = [await contract(["--try"]), await contract([yes])];
    assert.deepEqual([tried.status, refused.status, first(refused)], [0, 1, "error migration.still_in_use"]);
    assert.match(
      tried.stdout,
      /Not now, migration\.still_in_use: .*\n.*\nNo older release .*\nNothing was changed\.\n/u,
    );
  });
  assert.deepEqual(ended, running);
  await age(file, 1);
  assert.equal(first(await contract([yes])), "error migration.too_early");
  await age(file, 25);
  assert.deepEqual((await journal()).lease, before.lease, "no run began");
  assert.deepEqual(await startOnServer(old, variables), running);

  const done = await contract([yes]);
  assert.deepEqual(done, {
    ...{ status: 0, stderr: "" },
    stdout: `Finished:\n  ${file}\nThis database counts as production.\n`,
  });
  const late = await startAnywhere(old, { ...production, ...variables });
  assert.equal(late.code, 1);
  assert.match(late.stderr, /migration\.release_too_old[\s\S]*Start a newer release/iu);
  const again = await contract([yes]);
  assert.deepEqual([again.status, first(again)], [0, "Nothing to do: every migration is finished."]);
});
