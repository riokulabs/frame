// What the tests of the pages in site/ share: reading the code of a page, and doing what it says.
import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { freePort } from "../shared/free-port.ts";
import { placeForApp, runIn } from "./guide.ts";

const root = join(import.meta.dirname, "../..");
export const site = join(root, "site");
export const tsc = `'${join(root, "node_modules/.bin/tsc")}' --project .`;

export interface Block {
  readonly language: string;
  /** The file that the block is. */
  readonly title: string | undefined;
  readonly content: string;
}
export async function blocksOf(page: string): Promise<Block[]> {
  const text = await readFile(join(site, page), "utf8");
  return [...text.matchAll(/^```(\w+)(?: title="([^"]+)")?\n(.*?)^```$/gmsu)].map(
    ([, language = "", title, content = ""]) => ({ language, title, content }),
  );
}
/** Those of our app. The introduction shows files of NestJS as well. */
export const filesOf = (blocks: readonly Block[]) =>
  blocks.flatMap(({ title, content }) =>
    title === undefined || title.startsWith("nestjs/") ? [] : [[title, content] as const],
  );
export async function write(app: string, files: readonly (readonly [string, string])[]): Promise<void> {
  for (const [path, content] of files) {
    await mkdir(dirname(join(app, path)), { recursive: true });
    await writeFile(join(app, path), content);
  }
}
export async function does(app: string, line: string): Promise<string> {
  const { output, exitCode } = await runIn(app, line);
  assert.equal(exitCode, 0, `${line}\n${output}`);
  return output;
}

/** Makes an app beside the others of this test, as `create` in the page does. */
export async function createApp(t: TestContext, engine: string): Promise<string> {
  process.env["APP__CORE__PORT"] = String(await freePort()); // 3000 can be taken.
  process.env["npm_config_update_notifier"] = "false";
  const app = await placeForApp(t, "my-app");
  const clone = dirname(app);
  await symlink(join(root, "node_modules/.bin"), join(clone, "node_modules/.bin"));
  await symlink(join(root, "node_modules/@types"), join(clone, "node_modules/@types"));
  await mkdir(join(clone, "empty"));
  await does(join(clone, "empty"), `npx fw-dev create '${app}' --engine=${engine}`);
  return app;
}
