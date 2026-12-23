// Sends each request of docs/guides/call-your-app-over-rest.md in its order, so that the page stays true.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import { readGuide } from "./support/guide.ts";
import { mia, toms } from "./support/help-desk/help-desk.ts";
import { type HelpDesk, startHelpDesk } from "./support/help-desk/start.ts";

const { blocks, unseen } = await readGuide("call-your-app-over-rest.md");
const start = "node tests/support/help-desk/start.ts\n";
const address = "http://127.0.0.1:3000/api/v1";

/** Another program can have the port, so it tries a few. */
async function startAnywhere(tries = 5): Promise<{ helpDesk: HelpDesk; port: number }> {
  const port = randomInt(20_000, 32_000);
  try {
    return { helpDesk: await startHelpDesk(port), port };
  } catch (error) {
    if (tries === 1) {
      throw error;
    }
    return startAnywhere(tries - 1);
  }
}

/** Each run has new IDs and numbers. Mia and the ticket of Tom are always the same. */
const withoutNew = (text: string) =>
  text
    .replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => ([mia, toms].includes(id) ? id : "<new ID>"))
    .replaceAll(/"request":\s*"[0-9a-f]{32}"/g, '"request": "<number>"');

const inEveryAnswer = /^(?:x-content-type-options|cache-control|content-length|date|connection|keep-alive): .*\n/gim;

test("the page has no code block that this test does not see", () => {
  assert.deepEqual(unseen, []);
  assert.deepEqual(
    blocks.filter(({ language, content }) => language === "sh" && !content.startsWith("curl ")),
    [start, `API=${address}\n`].map((content) => ({ file: undefined, language: "sh", content })),
  );
});

test("each request of the page gets the answer that the page shows", async (t) => {
  const { helpDesk, port } = await startAnywhere();
  t.after(() => helpDesk.stop());
  const env = { ...process.env, API: address.replace("3000", String(port)) };
  const seen = [start, `API=${address}\n`];
  for (const [index, { language, content }] of blocks.entries()) {
    if (language !== "sh" || seen.includes(content)) {
      const before = blocks[index - 1];
      assert.ok(language === "sh" || before?.content.startsWith("curl "), `nothing checks this block:\n${content}`);
      continue;
    }
    const { stdout } = await promisify(execFile)("sh", ["-c", content], { env, timeout: 20_000 });
    const next = blocks[index + 1];
    if (next?.language === "json") {
      assert.deepEqual(JSON.parse(withoutNew(stdout)), JSON.parse(withoutNew(next.content)));
    } else {
      const answer = stdout.replaceAll("\r", "").replaceAll(inEveryAnswer, "").trimEnd();
      assert.deepEqual(
        { language: next?.language, content: next && withoutNew(next.content) },
        {
          language: "text",
          content: `${withoutNew(answer)}\n`,
        },
      );
    }
  }
});
