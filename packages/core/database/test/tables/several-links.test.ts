// The table of a field that points to several records.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { app, collection, csat, modelOf } from "../fixtures/helpdesk-model.ts";
import { device, devices, ofDevices, rooms, service } from "../support/several-links.ts";

const linkTables = (names?: Parameters<typeof tablesOf>[2], ...collections: Collection[]) => {
  const built = tablesOf("postgres", modelOf(...collections), names);
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables.filter(({ links }) => links !== undefined);
};
const targetsOf = (...collections: Collection[]) =>
  linkTables(undefined, ...collections).map(({ name, keys }) => [
    name.replace(/_[0-9a-f]{10}$/, ""),
    ...keys.flatMap(({ target }) => target ?? []),
  ]);

test("it holds two IDs of one workspace, each link once, and a key to each end, on both servers", () => {
  const of = (engine: "postgres" | "mariadb") => {
    const built = tablesOf(engine, modelOf(device, service(devices)));
    assert.ok(built.ok);
    return createStatements(engine, built.tables).filter((text) => text.includes(ofDevices));
  };
  assert.deepEqual(of("postgres"), [
    `CREATE TABLE "${ofDevices}" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "target" uuid NOT NULL,
  CONSTRAINT "sys_pk_${ofDevices}_e0e1193909" PRIMARY KEY ("workspace_id", "record", "target")
)`,
    `CREATE INDEX "sys_ix_${ofDevices}_44782c1c45" ON "${ofDevices}" ("workspace_id", "target", "record")`,
    `ALTER TABLE "${ofDevices}" ADD CONSTRAINT "sys_fk_${ofDevices}_cffff6bc9d" FOREIGN KEY ("workspace_id", "record") REFERENCES "service" ("workspace_id", "id") ON DELETE RESTRICT`,
    `ALTER TABLE "${ofDevices}" ADD CONSTRAINT "sys_fk_${ofDevices}_b5112cf745" FOREIGN KEY ("workspace_id", "target") REFERENCES "device" ("workspace_id", "id") ON DELETE RESTRICT`,
  ]);
  assert.deepEqual(of("mariadb"), [
    `CREATE TABLE \`${ofDevices}\` (
  \`workspace_id\` uuid NOT NULL,
  \`record\` uuid NOT NULL,
  \`target\` uuid NOT NULL,
  CONSTRAINT \`sys_pk_${ofDevices}_e0e1193909\` PRIMARY KEY (\`workspace_id\`, \`record\`, \`target\`)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin`,
    `CREATE INDEX \`sys_ix_${ofDevices}_44782c1c45\` ON \`${ofDevices}\` (\`workspace_id\`, \`target\`, \`record\`)`,
    `ALTER TABLE \`${ofDevices}\` ADD CONSTRAINT \`sys_fk_${ofDevices}_cffff6bc9d\` FOREIGN KEY (\`workspace_id\`, \`record\`) REFERENCES \`service\` (\`workspace_id\`, \`id\`) ON DELETE RESTRICT`,
    `ALTER TABLE \`${ofDevices}\` ADD CONSTRAINT \`sys_fk_${ofDevices}_b5112cf745\` FOREIGN KEY (\`workspace_id\`, \`target\`) REFERENCES \`device\` (\`workspace_id\`, \`id\`) ON DELETE RESTRICT`,
  ]);
});

test("each such field has its own, also two with the same target, one of a plugin and one that points to its own collection", () => {
  const like = (id: string, name: string, target = app("col_device")) =>
    ({ ...devices, ...app(id), name, target }) as Field;
  const all = service(devices, like("fld_spare", "spareParts"), like("fld_needs", "needs", app("col_service")), rooms);
  assert.deepEqual(targetsOf(device, all), [
    ["sys_many_service", "service", "device"],
    ["sys_many_service", "service", "device"],
    ["sys_many_service", "service", "service"],
    ["sys_many_service", "service", "device"],
  ]);
  assert.equal(new Set(linkTables(undefined, device, all).map(({ name }) => name)).size, 4);
});

test("a new name of the collection or of the field keeps the table, and long names are cut and stay apart", () => {
  const renamed = { ...service({ ...devices, name: "machines" }), name: "offer" };
  const names = (_: unknown, field?: unknown) => (field === undefined ? "service" : "devices");
  assert.deepEqual(
    linkTables(names, renamed).map(({ name }) => name),
    [ofDevices],
  );
  const long = (end: string) =>
    collection(csat(`col_${end}`), `csat.${"a".repeat(50)}${end}`, [{ ...devices, name: `d${"b".repeat(60)}` }]);
  const cut = linkTables(undefined, device, long("x"), long("y")).map(({ name }) => name);
  assert.deepEqual(new Set(cut.map((name) => name.slice(0, -11))), new Set([`sys_many_csat__${"a".repeat(34)}`]));
  assert.equal(new Set(cut).size, 2);
});

test("it counts for no limit of its collection", () => {
  const many = Array.from(
    { length: 400 },
    (_, index) => ({ ...devices, id: `fld_${index}`, name: `devices${index}` }) as Field,
  );
  assert.equal(linkTables(undefined, device, service(...many)).length, 400);
});
