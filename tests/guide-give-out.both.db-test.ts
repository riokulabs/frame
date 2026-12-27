// Follows docs/guides/give-something-out-once.md, in a copy of the example that it starts from.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { copyFile, cp, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { freePort } from "./shared/free-port.ts";
import { type Block, placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";
import { engine, startDatabase } from "./support/new-app.ts";
import { follow, Reader } from "./support/terminals.ts";

const root = join(import.meta.dirname, "..");
const start = { typed: "npx fw-dev start\n", program: join(root, "packages/core/cli/dist/command.js start") };
const { blocks, unseen } = await readGuide("give-something-out-once.md");
/** The page shows this line of a schema file by itself. */
const isLine = ({ content }: Block) => content.startsWith('"takes": ');
const [ofBooking, ofLoan, ofSeat] = blocks.filter(isLine).map(({ content }) => JSON.parse(`{${content}}`));

test(`${engine}: each command of the page gives what the page shows`, { timeout: 58_000 }, async (t) => {
  assert.deepEqual(unseen, []);
  const example = join(root, "examples/tent-rental");
  const taken = async (name: string) => {
    const { takes } = JSON.parse(await readFile(join(example, `schema/${name}.json`), "utf8"));
    return { takes };
  };
  assert.deepEqual([ofBooking, ofLoan], [await taken("booking"), await taken("loan")]);
  const { content, ...first } = await preparationOf("tent-rental");
  const inExample = content.replace("mkdir tent-rental\ncd tent-rental\n", "cd examples/tent-rental\n");
  assert.deepEqual(blocks[0], { ...first, content: inExample });

  process.env["APP__CORE__PORT"] = String(await freePort()); // 3000 can be taken.
  process.env["npm_config_update_notifier"] = "false";
  const app = await placeForApp(t, "tent-rental");
  await symlink(join(root, "node_modules/.bin"), join(dirname(app), "node_modules/.bin"));
  // As it is in a new clone, without what somebody made here for their own computer.
  await cp(example, app, {
    recursive: true,
    filter: (path) => !/\/(?:\.env|\.types|node_modules)/u.test(path.slice(example.length)),
  });
  if (engine === "mariadb") {
    await copyFile(join(app, "database-accounts.mariadb.sh"), join(app, "database-accounts.sh"));
  }

  const page = blocks
    .slice(1, -1) // Before the cleaning up.
    .filter((block) => !isLine(block))
    .map((block) => ({ ...block, content: block.content.replace("--engine=postgres", `--engine=${engine}`) }));
  const startsDatabase = page.findIndex((block) => block.content === "docker compose up --detach --wait\n");
  assert.notEqual(startsDatabase, -1);
  const reader = new Reader(app, start);
  t.after(() => reader.terminal?.cut());
  assert.deepEqual(await follow(reader, page.slice(0, startsDatabase)), []);
  await startDatabase(t, app);
  assert.deepEqual(await follow(reader, page.slice(startsDatabase + 1)), [
    "npx fw-dev migrate expand: error migration.given_out_twice",
  ]);
  await reader.terminal?.stop();

  // The line for a seat is only read on the page. The framework takes it too.
  const collection = (name: string, fields: object[], more: object = {}) =>
    writeFile(
      join(app, `schema/${name}.json`),
      JSON.stringify({ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", ...more, fields }),
    );
  await collection("event", []);
  const event = { id: "fld_t_event", name: "event", type: "relation", target: "event", onDelete: "restrict" };
  const seat = { id: "fld_t_seat", name: "seat", type: "string", max: 10 };
  await collection(
    "ticket",
    [event, seat].map((field) => ({ ...field, personal: false })),
    ofSeat,
  );
  const { output, exitCode } = await runIn(app, "npx fw-dev migrate plan");
  assert.deepEqual([exitCode, output.includes("  add ticket (app): instant\n")], [0, true], output);
});
