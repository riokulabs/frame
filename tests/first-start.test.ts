// What tests/support/first-start/README.md tells a reader, without following it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { preparationOf, readGuide, runIn } from "./support/guide.ts";

const folder = join(import.meta.dirname, "support/first-start");
const { blocks, unseen } = await readGuide("../../tests/support/first-start/README.md");
const [preparation, environment, compose] = blocks;

test("the page has no code block that this test does not see, and prepares the app as this test does", async () => {
  assert.deepEqual(unseen, []);
  const { content } = await preparationOf("help-desk");
  const copies = "cp -R tests/fixtures/guide-data help-desk\ncp -R tests/support/first-start/. help-desk\n";
  assert.equal(preparation?.content, content.replace("mkdir help-desk\n", copies));
  assert.equal(compose?.content, "docker compose up --detach\n");
});

test("(S) the database of the page is for this computer alone, has limits, and its password is in no file of git", async () => {
  const file = await readFile(join(folder, "compose.yaml"), "utf8");
  for (const line of ['ports: ["127.0.0.1:55432:5432"]', "cpus: 2", "mem_limit: 1g", "\nvolumes:\n  data:\n"]) {
    assert.ok(file.includes(line), line);
  }
  assert.deepEqual(file.match(/PASSWORD.*/gu), ["PASSWORD: ${" + "DB_PASSWORD:?Write the file .env first}"]);
  assert.match(environment?.content ?? "", /^DB_PASSWORD=\$\(openssl rand -hex 24\)$/mu);
  const ignored = await runIn(folder, "git check-ignore .env .env.cookies");
  assert.deepEqual(ignored, { output: ".env\n.env.cookies\n", exitCode: 0 });
});
