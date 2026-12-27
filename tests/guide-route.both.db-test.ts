// Follows docs/guides/your-first-route.md. Its answers, and what Ben may not see, stand on the page itself.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { freePort } from "./shared/free-port.ts";
import { type Block, placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";
import { engine, startDatabase } from "./support/new-app.ts";
import { follow, Reader } from "./support/terminals.ts";

const root = join(import.meta.dirname, "..");
const start = { typed: "npx fw-dev start\n", program: join(root, "packages/core/cli/dist/command.js start") };
/** The place of the test has no types of Node.js, and the page needs none. */
const tsc = `'${join(root, "node_modules/.bin/tsc")}' --types ''`;
const { blocks, unseen } = await readGuide("your-first-route.md");
const at = (isIt: (block: Block) => boolean) => {
  const index = blocks.findIndex(isIt);
  assert.notEqual(index, -1);
  return index;
};
const creates = at(({ content }) => content.includes("fw-dev create"));
const startsDatabase = at(({ content }) => content === "docker compose up --detach --wait\n");

test(`${engine}: each command of the page gives what the page shows, and its code compiles`, async (t) => {
  assert.deepEqual(unseen, []);
  assert.deepEqual(blocks[0], await preparationOf("hello"));
  process.env["APP__CORE__PORT"] = String(await freePort()); // 3000 can be taken.
  process.env["npm_config_update_notifier"] = "false";

  const hello = await placeForApp(t, "hello");
  const clone = dirname(hello);
  await symlink(join(root, "node_modules/.bin"), join(clone, "node_modules/.bin"));
  await mkdir(hello);
  const first = new Reader(hello, start);
  t.after(() => first.terminal?.cut());
  assert.deepEqual(await follow(first, blocks.slice(1, creates)), []);
  await first.terminal?.stop();
  // This app has no tsconfig.json, so these are the options of the one that `create` writes.
  const strict = "--strict --noEmit --module nodenext --target es2024";
  assert.deepEqual(await runIn(hello, `${tsc} ${strict} routes/hello.ts .types/app.d.ts`), { output: "", exitCode: 0 });

  const create = blocks[creates]?.content.replace("--engine=postgres", `--engine=${engine}`) ?? "";
  const made = await runIn(hello, create);
  assert.equal(made.exitCode, 0, made.output);
  const invoices = join(clone, "invoices");
  const second = new Reader(invoices, start);
  t.after(() => second.terminal?.cut());
  assert.deepEqual(await follow(second, blocks.slice(creates + 1, startsDatabase)), []);
  await startDatabase(t, invoices);
  assert.deepEqual(await follow(second, blocks.slice(startsDatabase + 1, -1)), []); // Before the cleaning up.
  await second.terminal?.stop();

  assert.deepEqual(await runIn(invoices, `${tsc} --project .`), { output: "", exitCode: 0 });
});
