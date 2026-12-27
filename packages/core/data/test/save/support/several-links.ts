// Services that run on several devices: the model, who may see which device, and a short way to save.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import {
  allow,
  type CatalogAction,
  defineRestriction,
  defineRole,
  type RuleFunction,
  type RuleRecord,
  related,
  type Seen,
} from "@unpublished/contracts";
import { type Database, openDatabase, type Session, stored } from "@unpublished/database";
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";
import { remove } from "../../../src/delete/delete.ts";
import { makeFinder } from "../../../src/find/find.ts";
import { giveOut } from "../../../src/give-out/give-out.ts";
import { restore } from "../../../src/restore/restore.ts";
import { historyOf } from "../../../src/run/history-of.ts";
import { savesOf } from "../../../src/save/save.ts";
import { databaseFor } from "../../support/database.ts";
import { acme, birch, now } from "./desk.ts";
import { rowsIn } from "./everything.ts";
import { provenChanges } from "./proven.ts";

const app = (id: string) => ({ owner: "app", id });
const text = (name: string): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "string", max: 20, required: false, unique: false },
});
const devices: Field = {
  ...{ ...app("fld_devices"), name: "devices", type: "relation", many: true, target: app("col_device") },
  ...{ global: false, onDelete: "restrict" },
};
const parts: Field = { ...devices, ...app("fld_parts"), name: "parts", target: app("col_service") };
const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
  states: [
    { id: "st_open", name: "open", category: "active", effects: [] },
    { id: "st_shut", name: "shut", category: "done", effects: ["locked"] },
  ],
};
const collection = (name: string, fields: Field[], more: Partial<Collection> = {}): Collection => ({
  ...{ ...app(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes: [], pointedAtBy: [], ...more },
});
const pointing = (from: string, { owner, id }: Field) => ({ collection: app(`col_${from}`), field: { owner, id } });
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [coreMember] },
  collections: [
    collection("device", [text("team")], { pointedAtBy: [pointing("report", devices), pointing("service", devices)] }),
    collection("report", [devices], { mode: "append-only" }),
    collection("service", [text("name"), devices, parts, status], { pointedAtBy: [pointing("service", parts)] }),
  ],
};

const all = ["name", "devices", "parts", "status"];
const given = ["name", "devices", "parts"];
const isRed: RuleFunction = ({ record }) => record.team.eq("red");
const isFlat: RuleFunction = ({ record }) => record.team.ne("high");
const reads = allow("service.read", { fields: all });
const saves = [allow("service.create", { fields: given }), allow("service.update", { fields: given })];
const seesAll = allow("device.read", { fields: ["team"] });
const roles = {
  editor: [
    ...[...saves, reads, seesAll, allow("device.delete")],
    ...[allow("report.create"), allow("report.read"), allow("report.update")],
  ],
  /** Sees only the devices of the team red. */
  "of-red": [
    ...[...saves, reads, allow("device.read", { fields: ["team"], where: isRed })],
    allow("report.read", { fields: ["devices"] }),
  ],
  /** Reads nothing but the links. */
  "sees-links": [allow("service.read", { fields: ["devices"] }), seesAll],
  "of-the-flat": [...saves, reads, allow("device.read", { fields: ["team"], where: isFlat })],
  /** May change the links, and not read them. */
  blind: [...saves, allow("service.read", { fields: ["name", "status"] }), seesAll],
  /** Reads the links only while the service is called open. */
  "blind-when-shut": [
    ...[...saves, seesAll, allow("service.read", { fields: ["name", "status"] })],
    allow("service.read", { fields: ["devices"], where: ({ record }) => record.name.eq("open") }),
  ],
  /** Sees only the services with this name. */
  "sees-mail": [allow("service.read", { fields: all, where: ({ record }) => record.name.eq("mail") }), seesAll],
  /** May change a service only while all its devices are of the team red. */
  "keeps-red": [
    ...["service.create", "service.update"].map((right) =>
      allow(right, {
        fields: given,
        where: ({ record }) => record.devices.every((one: RuleRecord) => one.team.eq("red")),
      }),
    ),
    ...[reads, seesAll],
  ],
  /** May change a draft, and any other service only while all its devices are of the team red. */
  "drafts-or-red": [
    allow("service.update", {
      fields: given,
      where: ({ record }) =>
        related(record, "devices")
          .every((one) => one.team.eq("red"))
          .or(record.name.eq("draft")),
    }),
    ...[reads, seesAll],
  ],
  /** May change a service as long as it has no part, or none that shares one with it is called shut. */
  "keeps-open": [
    allow("service.update", {
      fields: given,
      where: ({ record }) =>
        record.parts
          .none((part: RuleRecord) => related(part, "service.parts").some((one) => one.name.eq("shut")))
          .or(record.parts.isEmpty()),
    }),
    ...[reads, seesAll],
  ],
  namer: [allow("service.update", { fields: ["name"] }), reads, seesAll],
  "of-mail": [
    allow("service.update", { fields: given, where: ({ record }) => record.name.eq("mail") }),
    reads,
    seesAll,
  ],
};
export type Role = keyof typeof roles;
const kept = defineRestriction("service.update", {
  ...{ must: ({ record }) => record.name.ne("kept"), message: "This service stays as it is." },
});

const action = (name: string, more: Partial<CatalogAction> = {}): CatalogAction => ({
  ...{
    name,
    owner: "app",
    source: "collection",
    version: 1,
    summary: "One",
    input: {},
    output: {},
    takesVersion: false,
  },
  ...{ systemWorkspaceOnly: false, writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {} },
  ...{ calls: [], emits: [], permissions: [name], risk: "low", ...more },
});
const catalog: CatalogAction[] = [
  ...["device.create", "device.delete", "report.create", "service.create"].map((name) => action(name)),
  action("report.update", { changes: ["report"] }),
  action("service.update", { changes: ["service"] }),
  action("service.sweep", { source: "code", changes: ["service"], writes: ["service"] }),
];

const uuid = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;
/** The IDs of devices: 1 to 3 are of the team red, and 11 to 13 of blue. */
export const idOf = uuid;
export const service = uuid(500);
const ana = uuid(900);
export const by = (...names: Role[]): Principal[] =>
  names.map((name) => ({ kind: "member", member: ana, roles: [name] }));

function accessOf() {
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [
      ...Object.entries(roles).map(([name, grants]) => ({
        ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
      })),
      { file: "access/kept.ts", name: "kept", value: kept },
    ],
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}

type Save = ReturnType<ReturnType<typeof savesOf>>;
interface As {
  readonly bearers?: readonly Principal[];
  /** Absent: the request itself asks for the action of the model. */
  readonly action?: string;
}

/** A company with devices, and none of its services has a link yet. In another one, there is the device 99. */
export async function serviceDesk(t: TestContext, foreignKeys = true) {
  const { database, tables, options } = await databaseFor(t, model, { foreignKeys });
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  const access = accessOf();
  const finder = makeFinder({ model, tables, access });
  const begin = savesOf({ model, tables, access, catalog }, { remove, restore, giveOut, historyOf });
  let next = 1000;
  const inAction = <T>(
    { bearers = by("editor"), action: name = "service.update" }: As,
    work: (data: ReturnType<Save["part"]>["data"], session: Session, save: Save) => Promise<T>,
    on: Database = database,
  ) =>
    on.transaction(acme, async (session) => {
      const head = { id: uuid(next++), now, newId: () => uuid(next++), action: name, member: ana };
      const save = begin(session, { ...head, cause: "request", caller: "member:1" });
      const isAsked = name === "service.sweep" ? {} : ({ asked: true } as const);
      const { data } = save.part({ name, by: { kind: "member", member: ana }, ...isAsked }, bearers);
      const answer = await work(data, session, save);
      await save.end([]);
      return answer;
    });
  const addDevices = (workspace: string, numbers: readonly number[], team: (number: number) => string) =>
    database.transaction(workspace, async ({ build, run }) => {
      const same = { workspace_id: workspace, version: 1, edit_version: 1 };
      const at = { created_at: stored("datetime", now), updated_at: stored("datetime", now) };
      const rows = numbers.map((number) => ({ ...same, ...at, id: uuid(number), team: team(number) }));
      await run(build.insertInto("device").values(rows));
      const live = { workspace_id: workspace, collection: "app.col_device", state: "live" };
      await run(build.insertInto("sys_record").values(numbers.map((number) => ({ ...live, id: uuid(number) }))));
    });
  await addDevices(acme, [1, 2, 3, 11, 12, 13], (number) => (number < 10 ? "red" : "blue"));
  await addDevices(birch, [99], () => "red");
  const linkTables = tables.filter(({ links }) => links?.id === "fld_devices");
  const [linkTable] = linkTables.filter(({ collection: { id } }) => id === "col_service").map(({ name }) => name);
  assert.ok(linkTable);

  const make = (values: object, as: As = {}) =>
    inAction({ action: "service.create", ...as }, (data) =>
      data("service").create({ id: service, name: "mail", ...values }),
    );
  const change = (values: object, seen?: Seen, ...bearers: Role[]) =>
    inAction({ bearers: by(...(bearers.length === 0 ? (["editor"] as const) : bearers)) }, (data) =>
      data("service").update(service, { ...values }, seen),
    );
  /** The numbers of the devices, with both versions of the service. */
  const now_ = () =>
    database.read(acme, async ({ build, rows }) => {
      const links = build.selectFrom(linkTable).select("target").where("workspace_id", "=", acme);
      const own = await rows(links.where("record", "=", service), { target: "id" });
      const versions = build.selectFrom("service").select(["version", "edit_version"]).where("workspace_id", "=", acme);
      const [row] = await rows(versions.where("id", "=", service), { version: "integer", edit_version: "integer" });
      const numbers = own.map(({ target }) => Number(String(target).slice(-12))).sort((a, b) => a - b);
      return { links: numbers, version: row?.["version"], edit: row?.["edit_version"] };
    });
  /** The entries of the service: what went, what came, and whether a whole list was given. */
  const entries = () =>
    database.read(acme, async (session) => {
      const found = await rowsIn(session, tables);
      const raw = (found["sys_change"] ?? []) as Record<string, unknown>[];
      const plain = raw.map((row) => {
        const fields = Object.entries(Object(row["fields"])).map(([key, one]) => [key, Object(one)["hash"] ?? one]);
        return { ...row, fields: Object.fromEntries(fields) };
      });
      const isWhole = (version: unknown) =>
        raw.some(
          (row) =>
            row["record"] === service &&
            row["version"] === version &&
            Object(Object(row["fields"])["app.fld_devices"])["whole"] === true,
        );
      return provenChanges({ ...found, sys_change: plain })
        .filter(({ record }) => record === service)
        .map(({ version, values }) => {
          const [old, come] = (values?.["app.fld_devices"] ?? []) as [string[]?, string[]?];
          const numbers = (ids?: string[]) => ids?.map((id) => Number(id.slice(-12)));
          return {
            ...{ version, gone: numbers(old), come: numbers(come) },
            ...(isWhole(version) && { whole: true }),
          };
        });
    });
  /** Past `data`, as nobody can. */
  const link = (numbers: readonly number[]) =>
    database.transaction(acme, ({ build, run }) =>
      run(
        build
          .insertInto(linkTable)
          .values(numbers.map((number) => ({ workspace_id: acme, record: service, target: uuid(number) }))),
      ),
    );
  const set = (values: object) =>
    database.transaction(acme, ({ build, run }) =>
      run(build.updateTable("service").set(values).where("workspace_id", "=", acme).where("id", "=", service)),
    );
  /** What a question from outside gets. */
  const ask = (question: object, ...bearers: Role[]) =>
    finder.find(database, acme, question, {
      ...{ asker: { kind: "member", member: ana }, bearers: by(...bearers), now, zone: "UTC" },
    });
  /** What code reads with these roles. */
  const reading = <T>(
    work: (data: ReturnType<Save["part"]>["data"], session: Session) => Promise<T>,
    ...some: Role[]
  ) => inAction({ bearers: by(...some), action: "service.sweep" }, work);
  const place = { model, tables, access };
  return {
    place,
    ...{ ask, reading, database, elsewhere, tables, inAction, addDevices, make, change, now: now_, entries, link, set },
  };
}
