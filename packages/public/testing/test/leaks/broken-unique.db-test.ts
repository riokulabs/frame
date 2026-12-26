// The leak test finds a mistake of the framework itself: in a copy, a unique value is unique over all workspaces (S-024.2).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { replace } from "../support/copy.ts";
import { reportWith } from "./support/broken-copy.ts";
import { foundIn } from "./support/desk.ts";

test("(S) S-024.2: without the workspace in the key of a unique field, the leak test fails", async () => {
  const breakIt = (database: string) =>
    replace(
      join(database, "tables/keys.js"),
      'key("uq", table, ["workspace_id", ...namesOf(field)])',
      'key("uq", table, namesOf(field))',
    );
  const found = foundIn(await reportWith(breakIt));
  assert.ok(
    found.some(([code, name]) => code === "leak.found" && name === "ticket.create"),
    JSON.stringify(found),
  );
});
