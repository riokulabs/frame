// Follows site/getting-started.md from top to bottom, as a reader does, on each server.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { type Block, blocksOf, createApp, does, tsc, write } from "./support/site.ts";
import { Reader } from "./support/terminals.ts";

const command = join(import.meta.dirname, "../packages/core/cli/dist/command.js");

test(`${engine}: Getting started does what it says`, { timeout: 120_000 }, async (t) => {
  const app = await createApp(t, engine);
  const blocks = await blocksOf("getting-started.md");
  const start = blocks.findIndex(({ content }) => content.startsWith("npx fw-dev resolve"));
  assert.notEqual(start, -1);
  await does(app, "npx fw-dev resolve");
  await startDatabase(t, app);
  await does(app, "npx fw-dev migrate expand");
  const reader = new Reader(app, { typed: "npx fw-dev dev\n", program: `${command} dev` });
  t.after(() => reader.terminal?.cut());
  await reader.does("npx fw-dev dev\n");

  let answered = "";
  for (const block of blocks.slice(start + 2)) {
    if (block.title !== undefined) {
      await write(app, [[block.title, block.content]]);
    } else if (block.language === "sh") {
      answered = await typeIn(reader, block.content);
    } else {
      compare(block, answered);
    }
  }
  await reader.terminal?.stop().catch(() => {}); // The window can hold a line about a route after its last start.
  await does(app, tsc);
});

async function typeIn(reader: Reader, content: string): Promise<string> {
  if (/^LINK=/mu.test(content)) {
    // Until all that was saved is in the app that answers.
    while (!/unpaid\.ts[\s\S]* is running again/u.test(reader.terminal?.window ?? "")) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  if (/^CODE=/mu.test(content)) {
    await reader.news();
  }
  const { output, exitCode } = await reader.does(content);
  assert.equal(exitCode, 0, `${content}\n${output}`);
  return output;
}

/** What the page shows as the answer to the commands before it. */
function compare({ language, content }: Block, answered: string): void {
  if (language === "text") {
    for (const line of content.trim().split("\n")) {
      assert.ok(answered.includes(line), `${line}\nis not in\n${answered}`);
    }
  } else if (content.includes('"count"')) {
    assert.deepEqual(JSON.parse(answered.slice(answered.lastIndexOf('{"count"'))), JSON.parse(content));
  } else {
    assert.equal(content, '{ "message": "Hello Ana!" }\n'); // A browser asks for it. The fixture of Routes does too.
  }
}
