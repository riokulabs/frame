import assert from "node:assert/strict";
import { test } from "node:test";
import { CallerLeft } from "@unpublished/actions";
import { databaseForRequest } from "../../src/run/request-database.ts";

test("whoever leaves after the last question before an action never has it begin", async () => {
  const reason = new Error("The caller left.");
  const leaving = new AbortController();
  const own = databaseForRequest({ engine: "postgres", read: async () => assert.fail() } as never, leaving.signal);
  const before = own.beforehand({} as never, { workspaceId: "A", asker: { kind: "member", member: "ana" } });
  await before.end();
  leaving.abort(reason);
  await assert.rejects(before.end(), (error) => error instanceof CallerLeft && error.cause === reason);
});
