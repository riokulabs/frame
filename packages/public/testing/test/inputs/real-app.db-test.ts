// The actions that a schema gives are tried in a real app, and each update changes its record (RFC 33 rules 24 and 25).
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { testApp } from "@unpublished/testing";
import { tryActions } from "../../src/inputs/made.ts";
import { folderWith } from "../support/folder.ts";

const name = { name: "name", type: "string", required: true, personal: false };
const collection = (one: string, more: readonly object[] = []) => ({
  ...{
    format: 1,
    id: `col_${one}`,
    name: one,
    plural: `${one}s`,
    scope: "workspace",
    fields: [{ id: `fld_${one}_name`, ...name }, ...more],
  },
});
const shop = { id: "fld_shop", name: "shop", type: "relation", target: "shop", required: true, personal: false };

test("(S) S-024.2: in a real app, each update is tried with a value that it saves", async () => {
  const folder = await folderWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "rentals", plugins: [] },
    "schema/shop.json": collection("shop"),
    "schema/rental.json": collection("rental", [shop]),
  });
  const app = await testApp(folder);
  const versions = new Map<string, unknown>();
  const prepared = await prepareApp(folder, {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { tried, untested } = await tryActions(prepared.value.actions.catalog, {
    samples: new Map(),
    async workspace() {
      const place = await app.workspace();
      const { system } = place;
      const tryRun: typeof system.tryRun = async (action, input) => {
        const answer = await system.tryRun(action, input);
        versions.set(action, answer.ok ? answer.output["version"] : answer.code);
        return answer;
      };
      return { ...place, system: { ...system, tryRun } };
    },
  });
  assert.deepEqual(
    tried.map(({ action }) => action.name).filter((one) => !one.startsWith("core.")),
    [
      "rental.create",
      "rental.delete",
      "rental.restore",
      "rental.update",
      "shop.create",
      "shop.delete",
      "shop.restore",
      "shop.update",
    ],
    JSON.stringify(untested),
  );
  assert.deepEqual([versions.get("rental.update"), versions.get("shop.update")], [2, 2]);
});
