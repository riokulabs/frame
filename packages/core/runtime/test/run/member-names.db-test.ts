// Changing the name of a member over REST (RFC 50 rules 10 to 15).
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { type TestContext, test } from "node:test";
import { addMember, addOrGiveRoles } from "@unpublished/control-plane";
import { ana, codeOf, joined, kim, known, started, tom } from "../support/app-with-rest.ts";

const members = "/api/v1/core/members";
/** The hash is from another program: SHA-256 of `["fold1","sys_member"]`. */
const folds = "sys_fold1_sys_member_6609a5c022";
const roles = {
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const reads = allow("core.member.read");
    export const agent = defineRole("agent", { grants: [reads,
      allow("core.member.update", { where: ({ record, principal }) => record.id.eq(principal.member) })] });
    export const guest = defineRole("guest", { grants: [allow("core.member.update")] });
    export const lead = defineRole("lead", { grants: [reads] });`,
};

/** Ana is an agent and Tom an owner. */
async function desk(t: TestContext, other: object = {}) {
  const app = await started(t, known, {}, { ...roles, ...other });
  const { database, workspace, send } = app;
  const [anaId, tomId] = [
    await joined(database, workspace, ana, "agent", "Ana Silva"),
    await joined(database, workspace, tom, "owner", "Tom Berg"),
  ];
  const rename = async (as: string, id: string, body: object, version = 1, more = "") => {
    const headers = { "If-Match": `"${version}"` };
    return send("PATCH", `${members}/${id}${more}`, { as, body, headers });
  };
  /** The name, the folded one and the version of each member, and what the history has of them after they were added. */
  const saved = () =>
    database.read(workspace, async ({ build, rows }) => {
      const own = build
        .selectFrom("sys_member as m")
        .innerJoin(`${folds} as f`, "f.id", "m.id")
        .select(["m.id as id", "m.name as name", "f.name as folded", "m.version as version"])
        .where("m.workspace_id", "=", workspace)
        .where("f.workspace_id", "=", workspace);
      const names = (await rows(own, { id: "id", name: "text", folded: "text", version: "integer" })).map(
        ({ id, name, folded, version }) => [id, [name, folded, Number(version)]] as const,
      );
      const kept = await rows(
        build
          .selectFrom("sys_change_values as v")
          .innerJoin("sys_change as c", (join) =>
            join.onRef("c.record", "=", "v.record").onRef("c.version", "=", "v.version"),
          )
          .select(["v.record as record", "v.values as values"])
          .where("v.workspace_id", "=", workspace)
          .where("c.workspace_id", "=", workspace)
          .where("c.kind", "!=", "create"),
        { record: "id", values: "json" },
      );
      const history = kept.map(({ record, values }) => [
        record,
        // Without the salt.
        Object.entries(values as Record<string, unknown[]>).map(([field, value]) => [field, value.slice(0, 2)]),
      ]);
      return { names: Object.fromEntries(names), history };
    });
  return { ...app, anaId, tomId, rename, saved };
}

test("(S) RFC 50 rule 11: with one line in her role, Ana changes her own name and not that of Tom, and an owner changes both", async (t) => {
  const { anaId, tomId, rename, saved, output } = await desk(t);
  const before = await saved();
  assert.deepEqual(codeOf(await rename(ana, tomId, { name: "Tim" })), [403, "access.denied"], output.stderr);
  assert.deepEqual(await saved(), before);
  // The name of Tom, because a name is no proof.
  const own = await rename(ana, anaId, { name: "Tom Berg" });
  assert.deepEqual([own.status, own.json], [200, { id: anaId, version: 2 }], output.stderr);
  assert.equal((await rename(tom, anaId, { name: "Ana M\u00fcller" }, 2)).status, 200);
  assert.equal((await rename(tom, tomId, { name: null })).status, 200);
  const { names, history } = await saved();
  assert.deepEqual(names, { [anaId]: ["Ana M\u00fcller", "ana muller", 3], [tomId]: [null, null, 2] });
  const entry = (id: string, old: string, now: string | null) => [
    id,
    [["core.fld_name", [{ value: old }, { value: now }]]],
  ];
  const key = (one: unknown) => JSON.stringify(one);
  assert.deepEqual(
    history.map(key).sort(),
    [entry(anaId, "Ana Silva", "Tom Berg"), entry(anaId, "Tom Berg", "Ana M\u00fcller"), entry(tomId, "Tom Berg", null)]
      .map(key)
      .sort(),
  );
});

test("(S) RFC 50 rules 1, 8 and 13: what is refused, and that nothing of it is saved", async (t) => {
  const { anaId, tomId, rename, saved, send, database, workspace } = await desk(t);
  await joined(database, workspace, kim, "guest", "Kim");
  const elsewhere = await joined(database, randomUUIDv7(), kim, "guest", "Kim");
  const before = await saved();
  assert.deepEqual(codeOf(await rename(ana, anaId, { name: "x".repeat(513) })), [422, "input.invalid"]);
  // As a name that nobody has, word for word.
  const answers = await Promise.all(
    ["state", "user", "kind", "nothing"].map(async (field) => {
      const { status, json } = await rename(ana, anaId, { name: "Ana", [field]: "active" });
      const { request: _, ...rest } = json;
      return JSON.stringify([status, rest]).replaceAll(field, "?");
    }),
  );
  assert.deepEqual([...new Set(answers)].length, 1, answers.join("\n"));
  assert.match(answers[0] ?? "", /^\[422,.*input\.invalid/);
  assert.deepEqual(codeOf(await rename(ana, anaId, { name: "Ana" }, 7)), [412, "data.version_conflict"]);
  // Kim may change a member and read none. For an owner, one of another workspace is one that nobody has.
  for (const [as, id] of [
    [kim, tomId],
    [tom, elsewhere],
    [tom, randomUUIDv7()],
  ] as const) {
    assert.deepEqual(codeOf(await rename(as, id, { name: "Mallory" })), [404, "data.not_found"]);
  }
  const post = await send("POST", members, { as: tom, body: { name: "Mallory" } });
  const gone = await send("DELETE", `${members}/${anaId}`, { as: tom });
  assert.deepEqual(
    [codeOf(post), codeOf(gone)],
    [
      [405, "request.wrong_method"],
      [405, "request.wrong_method"],
    ],
  );
  const tried = await rename(tom, anaId, { name: "Mallory" }, 1, "/.try");
  // As for each action: no dry run is built yet, and none becomes a real one.
  assert.deepEqual(codeOf(tried), [404, "request.unknown_address"]);
  assert.deepEqual(await saved(), before);
});

test("RFC 50 rule 15: core.member.update in off has no address, and reading keeps its own", async (t) => {
  const config = {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "spy"] },
    settings: { rest: { off: ["core.member.update"] } },
  };
  const { anaId, rename, send } = await desk(t, { "app.config.json": config });
  assert.deepEqual(codeOf(await rename(ana, anaId, { name: "Ana" })), [405, "request.wrong_method"]);
  assert.equal((await send("GET", `${members}/${anaId}`, { as: ana })).status, 200);
});

test("(S) whoever may change a name and not see roles hears of no role, in the history and in a conflict", async (t) => {
  const { anaId, rename, send, database, workspace } = await desk(t);
  const known = ["agent", "guest", "lead"];
  await addMember(database, workspace, { user: kim, roles: ["guest", "lead"], known });
  await addOrGiveRoles(database, workspace, { user: ana, roles: ["lead"], known });
  const conflict = await rename(kim, anaId, { name: "Ana" });
  assert.deepEqual(codeOf(conflict), [412, "data.version_conflict"]);
  assert.doesNotMatch(conflict.body, /core\.roles|lead/u);

  const past = (as: string, id = anaId, more = "") => send("GET", `${members}/${id}/.history${more}`, { as });
  const fieldsFor = async (as: string) =>
    (await past(as)).json.entries.map(({ fields }: { fields: { field: string }[] }) =>
      fields.map(({ field }) => field),
    );
  assert.deepEqual(await fieldsFor(kim), [["name"]]);
  for (const as of [ana, tom]) {
    assert.deepEqual(await fieldsFor(as), [["core.roles"], ["name", "core.roles"]]);
  }
  const { status, json } = await past(kim, anaId, "?limit=0");
  const { json: ofNobody } = await past(kim, randomUUIDv7(), "?limit=0");
  assert.equal(status, 400);
  assert.deepEqual({ ...ofNobody, request: "" }, { ...json, request: "" });
});
