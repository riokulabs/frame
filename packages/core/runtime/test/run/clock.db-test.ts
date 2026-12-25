// An app on a computer whose clock is wrong: what it saves has the time of the database.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { hostname } from "node:os";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, started } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";

const hour = 3_600_000;
const secret = "secret-that-stripe-has";
const files = {
  "schema/note.json": {
    ...{ format: 1, id: "col_note", name: "note", plural: "notes", scope: "workspace" },
    fields: [{ id: "fld_note_name", name: "name", type: "string", required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: [allow("note.create"), allow("note.read")] });`,
  "routes/late.ts": `import { gt, lt, now, route } from "@unpublished/sdk";
    export const late = route("GET /later", { handle: async ({ data }) =>
      ({ before: await data.note!.count({ createdAt: lt(now()) }), after: await data.note!.count({ createdAt: gt(now()) }) }) });`,
  "routes/hook.ts": `import { route, signed, stripe, unchecked } from "@unpublished/sdk";
    export const hook = route("POST /hook", {
      from: signed(stripe, { secret: "env:HOOK_SECRET" }), body: unchecked(), handle: () => ["taken"],
    });`,
};

/** The clock of this computer, which somebody moves. The counter of the process runs on evenly. */
function movable(t: TestContext) {
  const RealDate = Date;
  let offMs = 0;
  class MovedDate extends RealDate {
    constructor(...given: readonly unknown[]) {
      super(...((given.length === 0 ? [RealDate.now() + offMs] : given) as [number]));
    }
    static override now(): number {
      return RealDate.now() + offMs;
    }
  }
  globalThis.Date = MovedDate as DateConstructor;
  t.after(() => {
    globalThis.Date = RealDate;
  });
  const move = (ms: number) => {
    offMs = ms;
  };
  return { move, trueNow: () => RealDate.now() };
}

test("(S) on servers that are an hour ahead and an hour behind, records have the right time and stand in their order", async (t) => {
  const { move, trueNow } = movable(t);
  const app = await started(t, undefined, { HOOK_SECRET: secret }, files);
  const cookie = await app.link();
  await addMember(app.database, app.workspace, { user: ana, roles: ["lead"], known: ["lead"] });
  const names: string[] = [];
  let last = 0;
  for (const [index, off] of [0, hour, -hour, hour, -hour, 0].entries()) {
    move(off); // As if the next server took the request.
    const name = `note ${index}`;
    const before = trueNow();
    const { status, json } = await app.send("POST", "/api/v1/notes", { as: ana, body: { name } });
    assert.equal(status, 201, JSON.stringify(json));
    const { json: note } = await app.send("GET", `/api/v1/notes/${json.id}`, { as: ana });
    const made = Date.parse(String(note.createdAt));
    // The database runs on this computer too, so its time is the true one.
    assert.ok(
      made >= before - 1000 && made <= trueNow() + 1000,
      `${name}, with a clock that is ${off} ms off: ${made - before}`,
    );
    const inId = Number.parseInt(String(json.id).slice(0, 13).replace("-", ""), 16);
    assert.ok(Math.abs(inId - made) < 1000, `the time in the ID of ${name}: ${inId - made}`);
    assert.ok(made >= last, name);
    last = made;
    names.push(name);
    // A filter goes by the same time.
    const { json: counts } = await app.send("GET", "/later", { as: ana });
    assert.deepEqual([counts.before, counts.after], [index + 1, 0], name);
    // So does the age of a message that another program has signed. It counts for 5 minutes.
    for (const [minutes, wanted] of [
      [4, 200],
      [6, 401],
    ] as const) {
      const time = Math.floor(trueNow() / 1000) - minutes * 60;
      const signature = createHmac("sha256", secret).update(`${time}.{}`).digest("hex");
      const signed = { "Content-Type": "application/json", "Stripe-Signature": `t=${time},v1=${signature}` };
      const answer = await get(app.port, "/hook", { ...cookie, ...signed }, "POST", "{}");
      assert.equal(answer.status, wanted, `${name}, a message of ${minutes} minutes ago`);
    }
  }
  const { json } = await app.send("GET", "/api/v1/notes", { as: ana });
  assert.deepEqual(
    json.records.map((one: { name: string }) => one.name),
    names,
  );
});

test("a server that runs has its row, with all that the app knows of it", async (t) => {
  const { database, workspace } = await started(
    t,
    undefined,
    { APP__CORE__DATABASE_CONNECTIONS: "4", HOOK_SECRET: secret },
    files,
  );
  const [row, ...others] = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_process").select(["role", "name", "connections", "form"]), {
      ...{ role: "text", name: "text", connections: "integer", form: "integer" },
    } as const),
  );
  assert.deepEqual([row, others], [{ role: "web", name: hostname(), connections: 5, form: 1 }, []]);
});
