import assert from "node:assert/strict";
import { test } from "node:test";
import { tablesOf } from "@unpublished/database";
import type { Field, IndexPart } from "@unpublished/schema";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";

const optional = { required: false, unique: false } as const;
const names = ["a", "b", "aB", "c", "team", "teamId"];
const fields = names.map((name): Field => ({ ...app(`fld_${name}`), name, type: "integer", ...optional }));
const keysOf = (name: string, indexes: IndexPart[][]) => {
  const built = tablesOf("postgres", modelOf(collection(app("col_one"), name, fields, { indexes })));
  assert.ok(built.ok);
  return built.tables[0]?.keys ?? [];
};

test("RFC 17 rules 18 and 19: two different indexes never share a name, also in tables that begin alike", () => {
  // Every index with one, two or three different fields, in every order.
  const parts = names.map((name) => ({ field: app(`fld_${name}`) }));
  const longer = (lists: IndexPart[][]) =>
    lists.flatMap((list) => parts.filter((part) => !list.includes(part)).map((part) => [...list, part]));
  const two = longer(parts.map((part) => [part]));
  const all = [...parts.map((part) => [part]), ...two, ...longer(two)];
  const long = "a".repeat(40);
  const found = ["order", "orders", long, `${long}b`, `${long}${"c".repeat(23)}`].flatMap((table) =>
    // One table for each, because a table takes at most 63.
    all.map((index) => keysOf(table, [index]).find(({ kind }) => kind === "ix")?.name ?? assert.fail()),
  );
  assert.equal(all.length, 156);
  assert.equal(new Set(found).size, 5 * 156);
  assert.deepEqual(
    found.filter((name) => name.length > 63 || !/^sys_ix_[a-z]{1,40}_[0-9a-f]{10}$/.test(name)),
    [],
  );
});
