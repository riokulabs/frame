// The steps for the table of a field that points to several records, as text. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareModels } from "../../src/plan/plan.ts";
import { storedTables } from "../../src/run/stored-tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { hiddenIn } from "../support/hidden-fields.ts";
import { device, devices, ofDevices, ofRooms, rooms, service } from "../support/several-links.ts";
import { migrationOf, type State, stepsFor } from "../support/steps.ts";

const having = (...fields: Parameters<typeof service>): State => ({ model: [device, service(...fields)] });
const steps = (before: State, after: State) => {
  const migration = migrationOf(before, after);
  const [one, other] = (["postgres", "mariadb"] as const).map((engine) => {
    const { expand, contract } = stepsFor(engine, before, migration);
    const namesOf = (some: typeof expand) => some.map(({ name }) => name.replace(/(_fk_\w+)_[0-9a-f]{10}$/, "$1"));
    return { expand: namesOf(expand), contract: namesOf(contract) };
  });
  assert.deepEqual(one, other);
  const costs = migration.changes.map(({ change, cost, runs }) => [change, cost.postgres, cost.mariadb, ...runs]);
  return { ...one, costs };
};
const keysOf = (table: string, what: "add" | "drop") => Array(2).fill(`${what}-foreign-key sys_fk_${table}`);

test("a new field makes its table at once, whatever its collection holds, and a removed one leaves nothing that holds a record back", () => {
  assert.deepEqual(steps(having(), having(devices)), {
    expand: [`create-table ${ofDevices}`, ...keysOf(ofDevices, "add")],
    contract: [],
    costs: [["add", "instant", "instant", "expand"]],
  });
  assert.deepEqual(steps(having(devices), having()), {
    expand: keysOf(ofDevices, "drop"),
    contract: [`forget ${ofDevices}`, `drop-table ${ofDevices}`],
    costs: [["remove", "removes", "removes", "expand", "contract"]],
  });
});

test("with a whole collection, the links go before it, at whichever end it was", () => {
  const { contract } = steps(having(devices), { model: [device] });
  assert.deepEqual(contract, ["forget service", `drop-table ${ofDevices}`, "drop-table service"]);
  const target = steps(having(devices), { model: [service()] });
  assert.deepEqual(target.expand, keysOf(ofDevices, "drop"));
  assert.deepEqual(target.contract, [
    "forget device",
    `forget ${ofDevices}`,
    `drop-table ${ofDevices}`,
    "drop-table device",
  ]);
});

test("while its plugin is disabled, the links stay without their keys, and those come back only after all were looked at", () => {
  const away: State = { ...having(devices), hiddenFields: hiddenIn(service(), rooms) };
  assert.deepEqual(steps(having(devices, rooms), away), {
    expand: keysOf(ofRooms, "drop"),
    contract: [],
    costs: [["hide", "instant", "instant", "expand"]],
  });
  assert.deepEqual(steps(away, having(devices, rooms)), {
    expand: [],
    contract: [...Array(2).fill(`find-broken sys_fk_${ofRooms}`), ...keysOf(ofRooms, "add")],
    costs: [["show", "every-record", "every-record", "contract"]],
  });
});

test("a new database gets the table of a disabled plugin without its keys to others", () => {
  const { model } = migrationOf(having(), having(devices));
  const away = { model, hidden: [], hiddenFields: hiddenIn(service(), rooms) };
  const stored = storedTables("postgres", away, model, () => undefined);
  assert.ok(stored.ok);
  const kinds = stored.tables.flatMap(({ name, links, keys }) =>
    links ? [[name, ...keys.map(({ kind }) => kind)]] : [],
  );
  assert.deepEqual(kinds, [
    [ofDevices, "pk", "ix", "fk", "fk"],
    [ofRooms, "pk", "ix"],
  ]);
});

test("one link does not become several, or the other way round", () => {
  const { many: _, ...alone } = devices as Extract<typeof devices, { many: true }>;
  const one = { ...alone, required: false, unique: false } as typeof devices;
  for (const [before, after] of [
    [one, devices],
    [devices, one],
  ] as const) {
    const stored = { model: modelOf(device, service(before)), hidden: [] };
    const compared = compareModels(stored, modelOf(device, service(after)), new Set());
    assert.ok(!compared.ok);
    assert.equal(compared.problems[0]?.code, "migration.unsupported_change");
  }
});
