// The file that `writeTypes` writes, read by TypeScript.
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeTypes } from "@unpublished/runtime";
import { appWith, example } from "./support/example-app.ts";
import { compile, withSdk } from "./support/typescript.ts";

const use = `import type { DataAccess } from "@unpublished/sdk";
declare const data: DataAccess;
export const right = [data("ticket"), data("core.member")];
export const wrong = data("custmer");
`;

test("RFC 46 rules 3 and 6: with the written file, TypeScript refuses a name that no collection has", async () => {
  const app = await appWith({ ...example, "use.ts": use });
  await withSdk(app);
  assert.deepEqual(await compile(app), []);
  assert.deepEqual(await writeTypes(app), { ok: true, value: { written: true } });
  assert.deepEqual(await compile(app), [
    "use.ts(4,27): error TS2345: Argument of type '\"custmer\"' is not assignable to parameter of type " +
      '\'"core.member" | "customer" | "message" | "team" | "ticket"\'.',
  ]);
});
