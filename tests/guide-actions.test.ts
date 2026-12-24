// Follows docs/guides/write-an-action.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { cp, mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { filesIn, followPage, placeForApp, readGuide, runIn, shownFiles } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("write-an-action.md");
const fixtures = join(import.meta.dirname, "fixtures");
const installed = join(import.meta.dirname, "../node_modules");
const settings = "tsconfig.json";
/** Its settings for TypeScript stand on the page alone. The last test writes them into its app and runs `tsc` with them. */
const example = {
  ...(await filesIn(join(fixtures, "guide-actions"))),
  [settings]: blocks.find(({ file }) => file === settings)?.content,
};

/** A clone has TypeScript and the types of Node.js beside the packages. */
async function addTypeScript(app: string): Promise<void> {
  const modules = join(app, "../node_modules");
  await mkdir(join(modules, ".bin"));
  await symlink(join(installed, "typescript/bin/tsc"), join(modules, ".bin/tsc"));
  await symlink(join(installed, "@types"), join(modules, "@types"));
}

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is, first and last", () => {
  assert.deepEqual(shownFiles(blocks), { last: example, first: example });
});

test("each command of the page gives what the page shows, in the app of the pages before", async (t) => {
  const app = await placeForApp(t, "help-desk");
  for (const before of ["guide-data", "guide-access"]) {
    await cp(join(fixtures, before), app, { recursive: true });
  }
  assert.equal((await runIn(app, "node lock.ts")).exitCode, 0);
  await addTypeScript(app);
  process.env.npm_config_update_notifier = "false"; // Otherwise npm speaks of its new version between the lines.
  assert.deepEqual(await followPage(app, blocks, ["node types.ts\n"]), [
    "warning access.wide_child 0",
    "warning access.wide_child 0",
    "warning access.wide_child 0",
    "The types are new. 0",
    "No mistake. 0",
    `actions/register.ts(10,20): error TS2345: Argument of type '"custmer"' is not assignable to parameter of type '"core.member" | "customer" | "ticket"'. 1`,
  ]);
});
