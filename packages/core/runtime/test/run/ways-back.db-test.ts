// A relation from its other side, in code and over REST: `lines` of a repair, and `children` of one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, started, tom } from "../support/app-with-rest.ts";

const collection = (name: string, relations: Readonly<Record<string, object>>) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: [
    { id: `fld_${name}_name`, name: "name", type: "string", required: true, personal: false },
    ...Object.entries(relations).map(([field, more]) => ({
      ...{ id: `fld_${name}_${field}`, name: field, type: "relation", target: "repair", personal: false, ...more },
    })),
  ],
});
const files = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
    settings: { rest: { off: ["note.read"] } },
  },
  "schema/repair.json": collection("repair", { parent: { inverse: "children" } }),
  "schema/line.json": collection("line", { repair: {} }),
  "schema/note.json": collection("note", { repair: {} }),
  // Ana may do everything. Tom sees no line that is called "Secret".
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["repair", "line", "note"].flatMap((name) => [name + ".create", name + ".read"]);
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const worker = defineRole("worker", { grants: [
      allow("repair.read"), allow("note.read"), allow("line.read", { where: ({ record }) => record.name.ne("Secret") }) ] });`,
  "routes/repairs.ts": `import { none, route, some } from "@unpublished/sdk";
    const names = ({ records }: any) => records.map(({ name }: any) => name);
    const sort = ["name"];
    export const all = route("GET /repairs", { handle: async ({ data }) => {
      const repairs = await data.repair!.find({ include: { lines: { sort }, children: { sort } }, sort });
      return {
        brought: repairs.records.map((one: any) => [one.name, names(one.lines), names(one.children)]),
        parents: names(await data.repair!.find({ where: { children: some() } , sort })),
        secret: names(await data.repair!.find({ where: { lines: some({ name: "Secret" }) }, sort })),
        without: names(await data.repair!.find({ where: { lines: none() }, sort })),
      };
    } });`,
};

test("(S) from its other side, a relation gives the right records, and only those that the caller may read", async (t) => {
  const { database, workspace, send } = await started(t, undefined, {}, files);
  for (const [user, role] of [
    [ana, "lead"],
    [tom, "worker"],
  ] as const) {
    await addMember(database, workspace, { user, roles: [role], known: ["lead", "worker"] });
  }
  const make = async (plural: string, body: object) => {
    const { status, json } = await send("POST", `/api/v1/${plural}`, { as: ana, body });
    assert.equal(status, 201, JSON.stringify(json));
    return json.id;
  };
  const bike = await make("repairs", { name: "Bike" });
  const wheel = await make("repairs", { name: "Wheel", parent: bike });
  await make("repairs", { name: "Bell", parent: bike });
  await make("repairs", { name: "Spoke", parent: wheel });
  await make("lines", { name: "Paint", repair: bike });
  await make("lines", { name: "Secret", repair: wheel });
  await make("notes", { name: "Hello", repair: bike });

  const repairs = (secret: readonly string[]) => [
    ["Bell", [], []],
    ["Bike", ["Paint"], ["Bell", "Wheel"]],
    ["Spoke", [], []],
    ["Wheel", secret, ["Spoke"]],
  ];
  const inCode = async (as: string) => (await send("GET", "/repairs", { as })).json;
  const parents = ["Bike", "Wheel"];
  assert.deepEqual(await inCode(ana), {
    ...{ brought: repairs(["Secret"]), parents, secret: ["Wheel"], without: ["Bell", "Spoke"] },
  });
  assert.deepEqual(await inCode(tom), {
    ...{ brought: repairs([]), parents, secret: [], without: ["Bell", "Spoke", "Wheel"] },
  });

  const overRest = (name: string, inside: object = { sort: ["name"] }) =>
    send("QUERY", "/api/v1/repairs", { as: tom, body: { sort: ["name"], include: { [name]: inside } } });
  const namesOf = (records: readonly { readonly name: string }[]) => records.map(({ name }) => name);
  for (const [name, expected] of [
    ["lines", [[], ["Paint"], [], []]],
    ["children", [[], ["Bell", "Wheel"], [], ["Spoke"]]],
  ] as const) {
    const { json } = await overRest(name);
    assert.deepEqual(
      json.records.map((one: Record<string, { records: { name: string }[] }>) => namesOf(one[name]?.records ?? [])),
      expected,
    );
  }
  const { status, json } = await overRest("line.repair");
  assert.deepEqual([status, json.code], [422, "input.invalid"]);
  assert.match(JSON.stringify(json), /Expected: \\"lines\\"/u);
  // Reading notes is off, so whoever asks for them hears the same as for something that is not there, by both names.
  const heard = async (name: string) => {
    const answer = await overRest(name);
    return [answer.status, JSON.stringify({ ...answer.json, request: "" }).replaceAll(name, "%")];
  };
  assert.deepEqual(await heard("notes"), await heard("nobody"));
  assert.deepEqual(await heard("note.repair"), await heard("nobody.repair"));
});
