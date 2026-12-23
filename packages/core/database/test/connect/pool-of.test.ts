import assert from "node:assert/strict";
import { test } from "node:test";
import * as offered from "@unpublished/database";
import { type Database, poolOf } from "../../src/connect/connect.ts";

test("RFC 16 rule 52: no other package gets a way to send a statement without a workspace", () => {
  const names = Object.keys(offered);
  assert.ok(names.includes("openDatabase"));
  assert.deepEqual(
    names.filter((name) => ["poolOf", "openPool", "inTransaction", "onServer", "releasesInUse"].includes(name)),
    [],
  );
});

test("a database that was not opened here has no pool", () => {
  const made = { engine: "postgres" } as Database;
  assert.throws(() => poolOf(made), TypeError);
});
