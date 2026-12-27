// Services that run on several devices, in teams that take both along when they go.
import type { TestContext } from "node:test";
import { allow, defineRole, type Json, type RuleFunction, type RuleRecord, related } from "@unpublished/contracts";
import { type Database, stored } from "@unpublished/database";
import { acme, idOf, member } from "../../save/support/desk.ts";
import { actingFor, releaseOn } from "./acting.ts";
import { heardBy } from "./deleting.ts";
import { link, links, modelOf, state, text } from "./models.ts";

const modelWith = (onDelete: "restrict" | "unlink") =>
  modelOf(
    {
      team: [text("name")],
      device: [text("name"), link("team", "team", "cascade")],
      report: [links("devices", "device", "restrict")],
      service: [
        ...[text("name"), state("status"), link("team", "team", "cascade")],
        ...[links("devices", "device", onDelete), links("peers", "service", "unlink")],
      ],
    },
    ["report"],
  );
const fields = ["name", "devices", "peers", "team"];
const every = [
  ...["team", "device", "service"].flatMap((name) =>
    ["create", "update", "delete", "restore"].map((verb) => allow(`${name}.${verb}`)),
  ),
  allow("report.create"),
];
const reads = (more: { readonly service?: readonly string[] } = {}) => [
  ...[
    allow("team.read"),
    allow("device.read", { fields: ["name", "team"] }),
    allow("report.read", { fields: ["devices"] }),
  ],
  allow("service.read", { fields: more.service ?? [...fields, "status"] }),
];
const onRed: RuleFunction = ({ record }: { readonly record: RuleRecord }) =>
  related(record, "devices").every((one) => one.name.eq("red"));
const own = {
  all: defineRole("all", { grants: [...every, ...reads()] }),
  /** May read a service, and not what it runs on. */
  blind: defineRole("blind", { grants: [...every, ...reads({ service: ["name"] })] }),
  /** Does not know that there are services or reports. */
  devices: defineRole("devices", {
    grants: [allow("device.read"), allow("device.delete"), allow("device.restore"), allow("team.read")],
  }),
  reader: defineRole("reader", { grants: reads() }),
};
/** Reads and restores only services whose devices are all red. With such a role, every change of a device asks for more. */
export const onlyRed = defineRole("red", {
  grants: [
    ...[allow("service.read", { fields, where: onRed }), allow("service.restore", { where: onRed })],
    ...[allow("device.read"), allow("team.read")],
  ],
});
type Role = keyof typeof own | "red";
const key = "app.fld_devices";
const numberOf = (id: unknown) => Number(String(id).slice(-12));
const service = (number: number) => idOf(number);

export async function linkedDesk(
  t: TestContext,
  onDelete: "restrict" | "unlink" = "unlink",
  more: { readonly red?: typeof onlyRed } = {},
) {
  const model = modelWith(onDelete);
  const actions = { "service.sweep": ["service", "device"] };
  const roles = { ...own, ...more };
  const desk = await actingFor(t, { model, own: roles, actions });
  let sent = 0;
  const heard: Database = {
    ...desk.others,
    transaction: (workspace, work, ...more) =>
      desk.others.transaction(workspace, (session) => work(heardBy(session, () => (sent += 1))), ...more),
  };
  /** The same, over connections of their own, and with a count of what is sent. */
  const others = releaseOn({ model, own: roles, actions, database: heard, tables: desk.tables, from: 900_000 });
  const tableOf = (field: string, collection = "service") =>
    desk.tables.find((one) => one.links?.id === `fld_${field}` && one.collection.id === `col_${collection}`)?.name ??
    "";
  const devices = (numbers: readonly number[], values: object = {}, workspace = acme) =>
    desk.add(
      workspace,
      numbers.map((number) => ({ collection: "device", id: idOf(number), values: { ...values } })),
    );
  /** Past every rule, so that there can be many at once. */
  const linkAll = (
    pairs: readonly (readonly [record: number, target: number])[],
    field = "devices",
    workspace = acme,
  ) =>
    desk.others.transaction(workspace, async ({ build, run }) => {
      for (let from = 0; from < pairs.length; from += 20_000) {
        const rows = pairs
          .slice(from, from + 20_000)
          .map(([record, target]) => ({ workspace_id: workspace, record: idOf(record), target: idOf(target) }));
        await run(build.insertInto(tableOf(field)).values(rows));
      }
    });
  const services = async (
    numbers: readonly number[],
    to: readonly number[],
    values: object = {},
    workspace = acme,
  ): Promise<void> => {
    await desk.add(
      workspace,
      numbers.map((number) => ({
        collection: "service",
        id: service(number),
        values: { status: "st_open", ...values },
      })),
    );
    await linkAll(
      numbers.flatMap((number) => to.map((target) => [number, target] as const)),
      "devices",
      workspace,
    );
  };
  const change = (number: number, values: object, seen: object = {}, role: Role = "all") =>
    desk.act([member(role)], "service.update", (data) => data("service").update(service(number), { ...values }, seen));
  const remove = (collection: string, number: number, role: Role = "all") =>
    desk.act([member(role)], `${collection}.delete`, (data) => data(collection).delete(idOf(number)));
  const restore = (collection: string, number: number, role: Role = "all") =>
    desk.restore([member(role)], collection, idOf(number));
  /** What the service points to, and both of its versions. Nothing if it is not there. */
  const standing = async (number: number, field = "devices", workspace = acme) => {
    const all = await desk.rows(workspace);
    const row = all["service"]?.find(({ id }) => id === service(number));
    const own = (all[tableOf(field)] ?? []).filter(({ record }) => record === service(number));
    const numbers = own.map(({ target }) => numberOf(target)).sort((a, b) => a - b);
    return row && [numbers, row["version"], row["edit_version"]];
  };
  /** What the history has of the devices of a service, as it is stored: what went, what came. */
  const entries = async (number: number) => {
    const all = await desk.rows(acme);
    const isOwn = ({ record }: Readonly<Record<string, unknown>>) => record === service(number);
    return (all["sys_change"] ?? [])
      .filter(isOwn)
      .toSorted((a, b) => Number(a["version"]) - Number(b["version"]))
      .map(({ version, kind, fields: named }) => {
        const values = all["sys_change_values"]?.find((one) => isOwn(one) && one["version"] === version)?.["values"];
        const [old, now] = (Object(values)[key] ?? []) as { value: string[] }[];
        const isWhole = Object(Object(named)[key]).whole === true;
        return [version, kind, old?.value.map(numberOf), now?.value.map(numberOf), ...(isWhole ? ["whole"] : [])];
      });
  };
  /** As an older release left it. */
  const setTrash = (record: string, values: object) =>
    desk.others.transaction(acme, ({ build, run }) =>
      run(
        build
          .updateTable("sys_trash")
          .set({ values: stored("json", values as Json) })
          .where("workspace_id", "=", acme)
          .where("record", "=", record),
      ),
    );
  const countOf = async <T>(work: Promise<T> | (() => Promise<T>)) => {
    sent = 0;
    await (typeof work === "function" ? work() : work).catch(() => {});
    return sent;
  };
  return {
    ...desk,
    setTrash,
    others,
    tableOf,
    devices,
    linkAll,
    services,
    change,
    remove,
    restore,
    standing,
    entries,
    countOf,
  };
}
export const as = (role: Role) => [member(role)];
