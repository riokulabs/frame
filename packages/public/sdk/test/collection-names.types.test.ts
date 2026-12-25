// Which names of a collection compile, before an app has listed its own and after that (RFC 46 rules 1 to 5).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Author, makeAuthor } from "./support/author.ts";

/** As the framework writes it. */
const registry = `import "@unpublished/sdk";
declare module "@unpublished/sdk" {
  interface Registry {
    "core.member": unknown;
    customer: unknown;
    ticket: unknown;
  }
}
`;
const head = `import { type CollectionName, defineAction, defineHook } from "@unpublished/sdk";
export declare const listed: CollectionName;
export declare const text: string;
export declare const both: "customer" | "ticket";
export declare const half: "customer" | "custmer";
`;
const right = ['"customer"', '"ticket"', '"core.member"', "listed", "both"];
const wrong = ['"custmer"', "text", "half"];

/** The three places where code gets `ctx.data`. Each is one line, so a line of the compiler names one use. */
const places: Readonly<Record<string, (name: string, at: number) => string>> = {
  action: (name, at) =>
    `export const a${at} = defineAction("ticket.a${at}", { summary: "A", input: {}, output: {}, risk: "low", async run(ctx) { await ctx.data[${name}].get("1"); return {}; } });`,
  before: (name, at) =>
    `export const b${at} = defineHook("app.b${at}", { on: "ticket.a", at: "before", async run(ctx) { await ctx.data[${name}].get("1"); } });`,
  inside: (name, at) =>
    `export const i${at} = defineHook("app.i${at}", { on: "ticket.a", at: "inside", async run(ctx) { await ctx.data[${name}].get("1"); } });`,
};
const usesOf = (names: readonly string[]) =>
  Object.entries(places).flatMap(([place, write]) =>
    names.map((name, at) => ({ use: `${place}: ${name}`, code: write(name, at) })),
  );
const fileOf = (names: readonly string[]) =>
  head +
  usesOf(names)
    .map(({ code }) => code)
    .join("\n");

let author: Author;
before(async () => {
  author = await makeAuthor({ "registry.d.ts": registry, "right.ts": fileOf(right), "wrong.ts": fileOf(wrong) });
});
after(() => author.remove());

test("RFC 46 rule 2: as long as an app has listed no collection, `ctx.data` has every name", async () => {
  assert.deepEqual(await author.compile(["right.ts", "wrong.ts"]), []);
});

test("RFC 46 rules 1, 3 and 4: after that it has these names and `CollectionName`, and no other", async () => {
  const errors = await author.compile(["registry.d.ts", "right.ts", "wrong.ts"]);
  const first = head.split("\n").length;
  const refused = errors.map((line) => {
    // There is no such property. Another error would say nothing about the name.
    const [, at] = /^wrong\.ts\((\d+),\d+\): error TS(?:2339|2551|7053): /.exec(line) ?? [];
    return usesOf(wrong)[Number(at) - first]?.use ?? line;
  });
  assert.deepEqual(refused, [
    ...['action: "custmer"', "action: text", "action: half"],
    ...['before: "custmer"', "before: text", "before: half"],
    ...['inside: "custmer"', "inside: text", "inside: half"],
  ]);
});
