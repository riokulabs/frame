// What `count`, `findOne` and `exists` take in the editor, once the fields of a collection are listed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAuthor } from "./support/author.ts";

const registry = `import type { Kinds, Unavailable } from "@unpublished/sdk";
declare module "@unpublished/sdk" {
  interface Registry {
    ticket: {
      record: { readonly id: string; readonly title: string; readonly count: number | null; readonly status: "open" | "done";
        readonly due: Kinds["datetime"] | null; readonly customer: string | Unavailable | null; readonly fee: Kinds["money"] };
      create: object; update: object; numbers: never;
    };
  }
}
`;
const head = `import { all, both, type DataAccess, empty, gte, lt, now, oneOf } from "@unpublished/sdk";
declare const data: DataAccess;
declare const status: string;
`;
const right = [
  ...["", "all()", "all(), { certain: true }", "{ title: 'a', count: 5, status: 'open' }", "{ status }"],
  ...["{ status: oneOf(['open', 'done']) }", "{ due: lt(now()), customer: empty() }", "{ count: both(gte(1), lt(5)) }"],
  ...["{ due: now(), customer: 'a' }", "{ fee: lt({ amount: '5', currency: 'EUR' }) }"],
];
const wrong = [
  ...["undefined", "{ titel: 'a' }", "{ count: null }", "{ count: '5' }", "{ count: lt('5') }"],
  ...["{ title: { isEmpty: false } }", "{ title: ['a'] }", "{ fee: { amount: '5', currency: 'EUR' } }"],
];
const fileOf = (uses: readonly string[]) => head + uses.map((use) => `void data("ticket").count(${use});`).join("\n");

test("the editor takes a value or a comparison for each field, and nothing that would fail when it runs", async (t) => {
  const author = await makeAuthor({ "registry.d.ts": registry, "right.ts": fileOf(right), "wrong.ts": fileOf(wrong) });
  t.after(() => author.remove());
  const errors = await author.compile(["registry.d.ts", "right.ts", "wrong.ts"]);
  const first = head.split("\n").length;
  const refused = errors.map((line) => wrong[Number(/^wrong\.ts\((\d+),/.exec(line)?.[1]) - first] ?? line);
  assert.deepEqual([...new Set(refused)], wrong);
});
