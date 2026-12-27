// Follows site/getting-started.md and then site/sign-in-with-curl.md from top to bottom, as a reader does, on each server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { type Block, blocksOf, createApp, does, filesOf, tsc, write } from "./support/site.ts";
import { Reader } from "./support/terminals.ts";

const command = join(import.meta.dirname, "../packages/core/cli/dist/command.js");

test(`${engine}: Getting started does what it says`, { timeout: 120_000 }, async (t) => {
  const app = await createApp(t, engine);
  const blocks = [...(await blocksOf("getting-started.md")), ...(await blocksOf("sign-in-with-curl.md"))];
  const start = blocks.findIndex(({ content }) => content.startsWith("npx fw-dev resolve"));
  assert.notEqual(start, -1);
  await does(app, "npx fw-dev resolve");
  await startDatabase(t, app);
  await does(app, "npx fw-dev migrate expand");
  const reader = new Reader(app, { typed: "npx fw-dev dev\n", program: `${command} dev` });
  t.after(() => reader.terminal?.cut());
  await reader.does("npx fw-dev dev\n");

  let answered = "";
  for (const block of blocks.slice(start + 2).filter((one) => !isLeftOut(one))) {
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

test(`${engine}: an app without the example works`, { timeout: 60_000 }, async (t) => {
  const app = await createApp(t, engine);
  const blocks = await blocksOf("getting-started.md");
  const linesOf = (start: string) => blocks.find(({ content }) => content.startsWith(start))?.content ?? "false";
  await does(app, linesOf("rm schema/ticket.json"));
  await does(app, "npx fw-dev resolve");
  await startDatabase(t, app);
  await does(app, "npx fw-dev migrate expand");
  await write(app, filesOf(blocks));
  await does(app, linesOf("npx fw-dev migrate plan"));
  await does(app, "npx fw-dev check && npm test");
  await write(app, filesOf(await blocksOf("online/inside-another-server.md")));
  await does(app, tsc);
  await runsInside(app);
});

/** The program of the page answers for itself and for the app, and ends when it is asked to. */
async function runsInside(app: string): Promise<void> {
  const program = spawn(process.execPath, ["server.ts"], { cwd: app, stdio: ["ignore", "ignore", "pipe"] });
  const ended = once(program, "exit");
  let window = "";
  program.stderr.setEncoding("utf8").on("data", (more: string) => {
    window += more;
  });
  const address = `http://localhost:${process.env["APP__CORE__PORT"]}`;
  const textAt = async (path: string) => (await fetch(address + path).catch(() => undefined))?.text();
  try {
    await isSoon(
      async () => (await textAt("/about")) === "This is my own page.\n",
      () => window,
    );
    await textAt("/.ready"); // The first request to the app writes the link.
    await isSoon(
      () => isUnpaidThere(window),
      () => window,
    );
  } finally {
    program.kill("SIGTERM");
  }
  assert.deepEqual(await ended, [0, null], window);
}

/** Only for somebody who does not want the example. The test below does that. */
const isLeftOut = ({ content }: Block) => /^(?:rm schema|docker compose down)/u.test(content);

async function typeIn(reader: Reader, content: string): Promise<string> {
  if (/^LINK=/mu.test(content)) {
    await until(reader, isUnpaidThere);
  }
  if (/^CODE=/mu.test(content)) {
    await until(reader, async (window) => window.includes("Your code: "));
  }
  const { output, exitCode } = await reader.does(content);
  assert.equal(exitCode, 0, `${content}\n${output}`);
  return output;
}

/** `dev` starts the app again after each saved file, and somebody who types slowly does not notice. */
function until(reader: Reader, isSo: (window: string) => Promise<boolean>): Promise<void> {
  const window = () => reader.terminal?.window ?? "";
  return isSoon(() => isSo(window()), window);
}
async function isSoon(isSo: () => Promise<boolean>, window: () => string): Promise<void> {
  const end = Date.now() + 30_000;
  while (!(await isSo())) {
    assert.ok(Date.now() < end, `This did not come in 30 seconds. The window:\n${window()}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Asks the app itself: its window does not name every file when many were saved. Nobody is signed in, so it says 401. */
async function isUnpaidThere(window: string): Promise<boolean> {
  const [link = "", app] = /(http:\/\/localhost:\d+)\/\.try\/\S+/u.exec(window) ?? [];
  try {
    const opened = await fetch(link, { redirect: "manual" });
    const cookie = opened.headers.getSetCookie().map((one) => one.split(";")[0]);
    const { status } = await fetch(`${app}/invoices/unpaid`, { headers: { cookie: cookie.join("; ") } });
    return status === 401;
  } catch {
    return false; // Between two starts, nobody answers.
  }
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
