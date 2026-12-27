// The history of a record and its relations over REST in a started app, for people and tokens of two companies.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, started, tom } from "../support/app-with-rest.ts";
import { twoCompanies } from "./support/two-companies.ts";

test("(S) people and tokens read the history page by page in their own company, and nothing of another one", async (t) => {
  const { ask, signIn, tokenFor, projects, companies } = await twoCompanies(t);
  const cookie = await signIn("ana");
  const token = await tokenFor("acme");
  const made = await ask("/w/acme/api/v1/projects", { token, body: { name: "P6", amount: 6 } });
  const at = `/w/acme/api/v1/projects/${made.json.id}/.history`;
  const { status, json, body } = await ask(at, { cookie });
  assert.equal(status, 200, body);
  const [entry] = json.entries;
  // Which scope and which secret the token had is not said.
  assert.deepEqual(Object.keys(entry.by), ["kind", "token", "member"]);
  assert.deepEqual(entry.fields, [
    { field: "name", old: null, new: "P6" },
    { field: "amount", old: null, new: 6 },
  ]);
  assert.deepEqual([entry.action, entry.kind, json.more], ["project.create", "create", false]);

  const mayOnlyRead = await tokenFor("acme", "read");
  assert.equal((await ask(at, { token: mayOnlyRead })).body, body);
  assert.deepEqual(codeOf(await ask(at)), [401, "auth.required"]);

  // Ben made both tokens. One of them asks as he does, and Ana does not hear that he has any.
  const ofBen = `/w/acme/api/v1/core/members/${entry.by.member}/.history`;
  const [own, others] = [await ask(ofBen, { token: mayOnlyRead }), await ask(ofBen, { cookie })];
  assert.deepEqual(
    [own.status, own.json?.entries.length, others.status, others.json?.entries.length],
    [200, 3, 200, 1],
  );
  const [{ fields: given }] = own.json.entries;
  assert.deepEqual(
    [given.length, given[0].field, Object.keys(given[0].new[0]).sort()],
    [1, "core.tokens", ["id", "name"]],
  );
  assert.doesNotMatch(others.body, /token/u);

  // The same answer for a project of another company, for one that nobody has, and for what is no ID.
  const unknown = [projects.birch[0], "019b0000-0000-7000-8000-000000000009", "none"];
  const answers = await Promise.all(unknown.map((id) => ask(`/w/acme/api/v1/projects/${id}/.history`, { cookie })));
  for (const one of answers) {
    const { request, ...told } = one.json;
    const { request: _, ...first } = answers[0]?.json ?? {};
    assert.deepEqual([one.status, told], [404, first]);
    assert.equal(told.code, "data.not_found");
  }
  assert.ok(companies.acme);
});

const links = (name: string, target: string) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target, many: true, onDelete: "unlink", personal: false },
});
const text = (of: string, name: string) => ({ id: `fld_${of}_${name}`, name, type: "string", personal: false });
const collection = (name: string, ...fields: readonly object[]) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: [text(name, "name"), ...fields],
});
/** A service runs on devices and stands in rooms, and an alarm watches devices. Rooms and alarms are off in REST. */
const withLinks = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
    settings: { rest: { off: ["room.read", "alarm.read"] } },
  },
  "schema/device.json": collection("device", text("device", "team")),
  "schema/room.json": collection("room"),
  "schema/service.json": collection("service", links("devices", "device"), links("rooms", "room")),
  "schema/alarm.json": collection("alarm", { ...links("devices", "device"), id: "fld_alarm_devices" }),
  "actions/ticket.ts": `import { defineAction } from "@unpublished/sdk";
    export const look = defineAction("ticket.look", { summary: "Nothing", input: {}, output: {}, risk: "low", async run() {
      return {};
    } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["device", "room", "service", "alarm"].flatMap((name) => ["create", "read", "update"].map((one) => name + "." + one));
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const red = defineRole("red", { grants: [...all.filter((right) => right !== "device.read").map((right) => allow(right)),
      allow("device.read", { where: ({ record }) => record.team.eq("red") })] });`,
};

async function linked(t: TestContext) {
  const app = await started(t, undefined, {}, withLinks);
  for (const [user, role] of [
    [ana, "red"],
    [tom, "lead"],
  ] as const) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: ["lead", "red"] });
  }
  const make = async (plural: string, body: object) => {
    const { status, json } = await app.send("POST", `/api/v1/${plural}`, { as: tom, body });
    assert.equal(status, 201, JSON.stringify(json));
    return String(json.id);
  };
  const red = await make("devices", { name: "Red", team: "red" });
  const blue = await make("devices", { name: "Blue", team: "blue" });
  const room = await make("rooms", { name: "Cellar" });
  const service = await make("services", { name: "Mail", devices: [red, blue], rooms: [room] });
  const ask = (as: string, plural: string, body: object) => app.send("QUERY", `/api/v1/${plural}`, { as, body });
  return { ...app, ask, red, blue, room, service };
}

test("(S) a device that somebody may not read shows in no answer, only that there are others", async (t) => {
  const { send, ask, red, blue, service } = await linked(t);
  const at = `/api/v1/services/${service}`;
  const whole = await send("GET", at, { as: tom });
  assert.deepEqual([whole.json.devices, whole.json.moreHidden], [[red, blue].sort(), undefined]);

  const answers = [
    await send("GET", at, { as: ana }),
    await ask(ana, "services", { include: { devices: {} } }),
    await ask(ana, "devices", { include: { services: { include: { devices: { limit: 5 } }, limit: 5 } } }),
    await send("GET", `${at}/.history`, { as: ana }),
  ];
  assert.deepEqual(
    answers.map(({ status }) => status),
    [200, 200, 200, 200],
    answers.map(({ body }) => body).join("\n"),
  );
  const [one, list, fromDevice, history] = answers.map(({ json }) => json);
  assert.deepEqual([one.devices, one.moreHidden], [[red], ["devices"]]);
  const [{ devices, moreHidden }] = list.records;
  assert.deepEqual([devices.records.map(({ id }: { id: string }) => id), moreHidden], [[red], ["devices"]]);
  assert.deepEqual(
    fromDevice.records.map(({ id }: { id: string }) => id),
    [red],
  );
  const ofDevices = history.entries[0].fields.find(({ field }: { field: string }) => field === "devices");
  assert.deepEqual(ofDevices, { field: "devices", added: [red], removed: [], unavailable: true });
  for (const { body } of answers) {
    assert.ok(!body.includes(blue) && !body.includes("Blue"), body);
  }

  // Whoever sends its ID hears the same as for one that nobody has.
  const nobody = "019b0000-0000-7000-8000-0000000000ff";
  for (const change of ["add", "remove"]) {
    for (const id of [blue, nobody]) {
      const refused = await send("PATCH", at, { as: ana, body: { devices: { [change]: [id] } } });
      assert.deepEqual(codeOf(refused), [404, "data.not_found"], `${change} ${refused.body}`);
    }
  }

  // A whole list replaces what she sees, and takes nothing away that she does not.
  const headers = { "If-Match": `"${one.version}"` };
  assert.equal((await send("PATCH", at, { as: ana, body: { devices: [] }, headers })).status, 200);
  assert.deepEqual((await send("GET", at, { as: tom })).json.devices, [blue]);
});

test("(S) nothing goes over several links to or from a collection whose reading is off", async (t) => {
  const { send, ask, room, service } = await linked(t);
  const told = async (plural: string, body: object, name: string) =>
    (await ask(tom, plural, body)).body
      .replaceAll(`include.${name}`, "%")
      .replaceAll(`include[\\"${name}\\"]`, "%")
      .replace(/"request":"\w+"/u, "");
  for (const [plural, closed, missing] of [
    ["services", "rooms", "nothing"],
    ["devices", "alarms", "nobodies"],
    ["devices", "alarm.devices", "nobody.devices"],
  ] as const) {
    for (const question of [
      (name: string) => ({ include: { [name]: {} } }),
      (name: string) => ({ include: { [name]: { select: ["name"] } } }),
    ]) {
      const refused = await told(plural, question(closed), closed);
      assert.match(refused, /"code":"input\.invalid"/u);
      assert.equal(refused, await told(plural, question(missing), missing));
    }
  }
  assert.equal((await ask(tom, "devices", { include: { services: {} } })).status, 200);

  const history = await send("GET", `/api/v1/services/${service}/.history`, { as: tom });
  const ofRooms = history.json.entries[0].fields.find(({ field }: { field: string }) => field === "rooms");
  assert.deepEqual(ofRooms, { field: "rooms", added: [], removed: [], unavailable: true });
  assert.ok(!history.body.includes(room));
});

const ofRepairs = (name: string, relations: Readonly<Record<string, object>>) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: [
    { id: `fld_${name}_name`, name: "name", type: "string", required: true, personal: false },
    ...Object.entries(relations).map(([field, more]) => ({
      ...{ id: `fld_${name}_${field}`, name: field, type: "relation", target: "repair", personal: false, ...more },
    })),
  ],
});
/** Lines and notes point to a repair, and a repair to another one. Notes are off in REST. */
const withRepairs = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
    settings: { rest: { off: ["note.read"] } },
  },
  "schema/repair.json": ofRepairs("repair", { parent: { inverse: "children" } }),
  "schema/line.json": ofRepairs("line", { repair: {} }),
  "schema/note.json": ofRepairs("note", { repair: {} }),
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
  const { database, workspace, send } = await started(t, undefined, {}, withRepairs);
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
