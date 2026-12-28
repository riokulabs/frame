// A trial, not for main: fields and collections with the names that our own statements use beside the columns.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stored } from "@unpublished/database";
import { readModel } from "@unpublished/runtime";
import { appWith } from "../support/example-app.ts";
import { engine } from "../support/watched-server.ts";
import { twoCompanies } from "./support/two-companies.ts";

const texts = "fwWho fwPart fwProof fwOpen fwRows0 part value0 value1 grant0 target0 place0 place who more seen fits roles member token key count currency n0 moment counted numbered size t related0 sort0".split(" ");
const field = (name: string, more: object = {}) => ({ id: `fld_${name.toLowerCase()}`, name, type: "string", max: 60, personal: false, ...more });
const collection = (name: string, plural: string, fields: object[]) => JSON.stringify({ format: 1, id: `col_${name}`, name, plural, scope: "workspace", fields });
const files = {
  "schema/w0.json": collection("w0", "links", [...texts.map((name) => field(name)), field("value0size", { type: "text", max: undefined }), field("total", { type: "integer", max: undefined }), field("parent", { type: "relation", target: "who", max: undefined }), field("target", { type: "relation", target: "who", max: undefined, many: true, onDelete: "unlink", inverse: "grants" })]),
  "schema/who.json": collection("who", "numbereds", [field("name", { id: "fld_whoname" }), field("value0", { id: "fld_whovalue" })]),
  "access/names.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["read", "create", "update", "delete", "restore"]; const both = ["who.read", "who.create"];
    export const full = defineRole("full", { grants: [allow([...all.map((one) => "w0." + one), ...both])] });
    export const some = defineRole("some", { grants: [allow(both), allow("w0.read", { fields: ["value0", "who", "total"], where: ({ record }) => record.total.lt(3) }), allow("w0.read", { where: ({ record }) => record.total.gte(3) })] });`,
  "routes/names.ts": `import { route } from "@unpublished/sdk";
    export const along = route("GET /along", { handle: ({ data }) => data.w0.find({ include: { parent: true, target: true }, sort: ["total"] }) });
    export const back = route("GET /back", { handle: ({ data }) => data.who.find({ include: { links: { limit: 2, sort: ["total"] } }, sort: ["name"] }) });
    export const sums = route("GET /sums", { handle: async ({ data }) => [await data.w0.sum("total"), await data.w0.count({ value0: "value0-1" })] });`,
};

test("names that our statements use", { timeout: 150_000 }, async (t) => {
  const model = await readModel(await appWith({ "app.config.json": { app: "helpdesk", plugins: [] }, "schema/w0.json": files["schema/w0.json"], "schema/who.json": files["schema/who.json"] }));
  assert.ok(model.ok, `\nTRIAL schema: ${JSON.stringify(model.ok ? "" : model.problems).slice(0, 3000)}`);
  const { ask, tokenFor, signIn, change, output } = await twoCompanies(t, {}, files);
  const lines: string[] = [];
  const [token, cookie] = [await tokenFor("acme"), await signIn("ana")];
  const members = await change("acme", ({ build, rows, workspaceId }) => rows(build.selectFrom("sys_member").select("id").where("workspace_id", "=", workspaceId), { id: "id" }));
  const setRole = async (role: string) => {
    await change("acme", ({ build, run, workspaceId }) => run(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspaceId)));
    for (const { id } of members) await change("acme", ({ build, run, workspaceId }) => run(build.insertInto("sys_member_role").values({ workspace_id: workspaceId, member_id: id, role, given_at: stored("datetime", "2026-12-28T10:00:00.000Z") } as never)));
  };
  let good = 0;
  const same = (what: string, found: unknown, wanted: unknown) => { try { assert.deepEqual(found, wanted); good += 1; } catch { lines.push(`WRONG ${what}: ${JSON.stringify(found)?.slice(0, 260)} and not ${JSON.stringify(wanted)?.slice(0, 160)}`); } };
  const api = "/w/acme/api/v1";
  await setRole("full");
  const parents: string[] = [];
  for (const name of ["a", "b"]) { const r = await ask(`${api}/numbereds`, { token, body: { name, value0: `of ${name}` } }); parents.push(r.json?.id); if (r.status !== 201) lines.push(`who ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`); }
  const wantedOf = (i: number) => Object.fromEntries(texts.map((name) => [name, `${name}-${i}`]));
  const ids: string[] = [];
  for (let i = 0; i < 6; i += 1) { const r = await ask(`${api}/links`, { token, body: { ...wantedOf(i), value0size: `long-${i} ${"x".repeat(300)}`, total: i, parent: parents[i % 2], target: parents } }); ids.push(r.json?.id); if (r.status !== 201) lines.push(`create ${r.status} ${JSON.stringify(r.json).slice(0, 400)}`); }
  const pick = (record: any) => Object.fromEntries(texts.map((name) => [name, record?.[name]]));
  for (const [way, by] of [["token", { token }], ["cookie", { cookie }]] as const) {
    for (const round of ["first", "again"]) {
      const list = await ask(`${api}/links?sort=total`, by);
      same(`${way}, ${round}: list ${list.status} ${list.json?.code ?? ""}`, list.json?.records?.map(pick), ids.map((_, i) => wantedOf(i)));
      const one = await ask(`${api}/links/${ids[3]}`, by);
      same(`${way}, ${round}: one ${one.status} ${one.json?.code ?? ""}`, pick(one.json), wantedOf(3));
      same(`${way}, ${round}: its text`, one.json?.value0size?.length, 307);
    }
    for (const name of texts) {
      const sorted = await ask(`${api}/links?sort=-${name}&select=${name}&limit=3`, by);
      same(`${way}: sorted by ${name} ${sorted.status} ${sorted.json?.code ?? ""}`, sorted.json?.records?.map((one: any) => one[name]), [5, 4, 3].map((i) => `${name}-${i}`));
      const next = sorted.json?.next && (await ask(`${api}/links?sort=-${name}&select=${name}&limit=3&after=${encodeURIComponent(sorted.json.next)}`, by));
      same(`${way}: next page by ${name} ${next?.status} ${next?.json?.code ?? ""}`, next?.json?.records?.map((one: any) => one[name]), [2, 1, 0].map((i) => `${name}-${i}`));
      const found = await ask(`${api}/links?filter[${name}]=${name}-2`, by);
      same(`${way}: filter by ${name} ${found.status} ${found.json?.code ?? ""}`, found.json?.records?.map((one: any) => one.id), [ids[2]]);
    }
    const along = await ask("/w/acme/along", by);
    same(`${way}: include ${along.status} ${along.json?.code ?? ""}`, along.json?.map?.((one: any) => [pick(one), one.parent?.name, one.parent?.value0, one.target?.map((each: any) => each.name).toSorted()]), ids.map((_, i) => [wantedOf(i), "ab"[i % 2], `of ${"ab"[i % 2]}`, ["a", "b"]]));
    const back = await ask("/w/acme/back", by);
    const listed = (value: any) => value?.records ?? value;
    same(`${way}: include of the other side ${back.status} ${back.json?.code ?? ""} ${JSON.stringify(back.json)?.slice(0, 200)}`, back.json?.map?.((one: any) => listed(one.links)?.map(pick)), [[0, 2], [1, 3]].map((two) => two.map(wantedOf)));
    const sums = await ask("/w/acme/sums", by);
    same(`${way}: sum and count ${sums.status} ${sums.json?.code ?? ""}`, sums.json, ["15", 1]);
  }
  for (const [way, by] of [["token", { token }], ["cookie", { cookie }], ["token again", { token }]] as const) {
    const r = await ask(`${api}/links/${ids[4]}`, { ...by, method: "PATCH", body: { fwWho: `by ${way}`, value0: "new" }, headers: { "If-Match": `"${1 + ["token", "cookie", "token again"].indexOf(way)}"` } });
    const after = await ask(`${api}/links/${ids[4]}`, by);
    same(`change by ${way}: ${r.status} ${r.json?.code ?? ""}`, pick(after.json), { ...wantedOf(4), fwWho: `by ${way}`, value0: "new" });
  }
  await setRole("some");
  for (const [way, by] of [["token", { token }], ["cookie", { cookie }]] as const) {
    for (const round of ["first", "again"]) {
      const list = await ask(`${api}/links?sort=total`, by);
      const wanted = [0, 1, 2, 3, 5].map((i) => (i < 3 ? { value0: `value0-${i}`, who: `who-${i}` } : wantedOf(i)));
      const seen = list.json?.records?.filter((one: any) => one.total !== 4).map((one: any) => Object.fromEntries(Object.entries(pick(one)).filter(([, value]) => typeof value === "string")));
      same(`${way}, ${round}: only some fields ${list.status} ${list.json?.code ?? ""}`, seen, wanted);
    }
  }
  if (/system.unexpected/.test(output.stderr)) lines.push(`the app says: ${output.stderr.slice(output.stderr.indexOf("error system.unexpected")).slice(0, 900).replaceAll("\n", " / ")}`);
  assert.fail(`\nTRIAL ${engine}: ${good} right, ${lines.length} not${lines.map((line) => `\nTRIAL ${engine}: ${line}`).slice(0, 40).join("")}`);
});
