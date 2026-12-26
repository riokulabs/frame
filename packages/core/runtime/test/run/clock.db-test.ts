// An app on a computer whose clock is wrong: what it saves and shows goes by the time of the database.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { hostname } from "node:os";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, known, started } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";
import { engine } from "../support/watched-server.ts";

const hour = 3_600_000;
const secret = "secret-that-stripe-has";
/** The look at the state of the app asks how old something is, in words that begin in the same way. */
const questionForTime = {
  postgres: "EXTRACT(EPOCH FROM clock_timestamp())",
  mariadb: "TIMESTAMPDIFF(MICROSECOND, '1970-01-01', UTC_TIMESTAMP(3))",
}[engine];
const files = {
  "schema/note.json": {
    ...{ format: 1, id: "col_note", name: "note", plural: "notes", scope: "workspace" },
    fields: [{ id: "fld_note_name", name: "name", type: "string", required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: [allow("note.create"), allow("note.read")] });`,
  "routes/late.ts": `import { gt, lt, now, route } from "@unpublished/sdk";
    export const late = route("GET /later", { handle: async ({ data }) => ({
      before: await data.note!.count({ createdAt: lt(now()) }),
      after: await data.note!.count({ createdAt: gt(now()) }),
      ofComputer: Date.now(),
    }) });`,
  "routes/hook.ts": `import { route, signed, stripe, unchecked } from "@unpublished/sdk";
    export const hook = route("POST /hook", {
      from: signed(stripe, { secret: "env:HOOK_SECRET" }), body: unchecked(), handle: () => ["taken"],
    });`,
};

/** The app is a process of its own, so its clock is moved in there. A line on its input says by how much. */
const withMovedClock = `const RealDate = Date;
  let offMs = 0;
  let moves = 0;
  globalThis.Date = class extends RealDate {
    constructor(...given) { super(...(given.length === 0 ? [RealDate.now() + offMs] : given)); }
    static now() { return RealDate.now() + offMs; }
  };
  process.stdin.on("data", (line) => {
    const [, ms] = /^move (-?[0-9]+)$/.exec(String(line).trim()) ?? [];
    if (ms !== undefined) {
      offMs = Number(ms);
      moves += 1;
      console.log("The clock was moved: " + moves + ".");
    }
  });
  ${known}`;

async function open(t: TestContext) {
  const app = await started(t, withMovedClock, { HOOK_SECRET: secret }, files);
  const cookie = await app.link();
  await addMember(app.database, app.workspace, { user: ana, roles: ["lead"], known: ["lead"] });
  let moves = 0;
  const move = async (ms: number) => {
    moves += 1;
    app.tell(`move ${ms}`);
    await app.said(`The clock was moved: ${moves}.`);
  };
  const create = (name: string) => app.send("POST", "/api/v1/notes", { as: ana, body: { name } });
  const names = async () => {
    const { json } = await app.send("GET", "/api/v1/notes", { as: ana });
    return json.records.map((one: { name: string }) => one.name);
  };
  /** A message that another program signed so long ago. */
  const message = async (minutes: number) => {
    const time = Math.floor(Date.now() / 1000) - minutes * 60;
    const signature = createHmac("sha256", secret).update(`${time}.{}`).digest("hex");
    const signed = { "Content-Type": "application/json", "Stripe-Signature": `t=${time},v1=${signature}` };
    const answer = await get(app.port, "/hook", { ...cookie, ...signed }, "POST", "{}");
    return { ...answer, json: JSON.parse(answer.body) };
  };
  return { ...app, move, create, names, message, later: () => app.send("GET", "/later", { as: ana }) };
}

test("(S) on servers that are an hour ahead and an hour behind, records have the right time and stand in their order", async (t) => {
  const { move, create, names, message, later, send } = await open(t);
  const made: string[] = [];
  let last = 0;
  for (const [index, off] of [0, hour, -hour, hour, -hour, 0].entries()) {
    await move(off); // As if the next server took the request.
    const name = `note ${index}`;
    const before = Date.now();
    const { status, json } = await create(name);
    assert.equal(status, 201, JSON.stringify(json));
    const { json: note } = await send("GET", `/api/v1/notes/${json.id}`, { as: ana });
    const at = Date.parse(String(note.createdAt));
    // The database runs on this computer too, so its time is the true one.
    assert.ok(at >= before - 1000 && at <= Date.now() + 1000, `${name}, with a clock ${off} ms off: ${at - before}`);
    const inId = Number.parseInt(String(json.id).slice(0, 13).replace("-", ""), 16);
    assert.ok(Math.abs(inId - at) < 1000, `the time in the ID of ${name}: ${inId - at}`);
    assert.ok(at >= last, name);
    last = at;
    made.push(name);
    // A filter goes by the same time, although the app itself believes its wrong clock.
    const { json: counts } = await later();
    assert.deepEqual([counts.before, counts.after], [index + 1, 0], name);
    assert.ok(Math.abs(counts.ofComputer - Date.now() - off) < 5000, `the clock of the app: ${counts.ofComputer}`);
    // So does the age of a message that another program has signed. It counts for 5 minutes.
    assert.deepEqual([(await message(4)).status, (await message(6)).status], [200, 401], name);
  }
  assert.deepEqual(await names(), made);
});

test("(S) after a jump of the clock, nobody gets an answer by a wrong time while the database does not say what time it is", async (t) => {
  const { move, create, names, message, later, holdAt, port } = await open(t);
  assert.equal((await create("first")).status, 201);
  // This list has begun before the jump, and only its question is still on the way.
  const question = JSON.stringify({ where: { field: "createdAt", op: "lt", value: { now: true } } });
  const headers = { Authorization: `Bearer ${ana}`, "Content-Type": "application/json", Expect: "100-continue" };
  const path = "/api/v1/notes/.query";
  const asking = request({ host: "127.0.0.1", port, path, method: "POST", agent: false, headers });
  const listed = once(asking, "response");
  asking.flushHeaders();
  await once(asking, "continue");

  const held = holdAt(questionForTime);
  await move(-hour);
  asking.end(question);
  const others = Promise.all([create("second"), later(), message(1)]);
  const letGo = await held;
  const [list] = await listed;
  const heard = JSON.parse((await list.setEncoding("utf8").toArray()).join(""));
  assert.deepEqual(codeOf({ status: list.statusCode, json: heard }), [503, "system.busy"]);
  assert.deepEqual((await others).map(codeOf), Array(3).fill([503, "system.busy"]));

  letGo();
  assert.deepEqual(await names(), ["first"]);
  assert.equal((await create("third")).status, 201);
  const { json: counts } = await later();
  assert.deepEqual([counts.before, counts.after, (await message(1)).status], [2, 0, 200]);
});

test("a server that starts tells the database what its computer is called", async (t) => {
  const { hasSent } = await started(t, undefined, { HOOK_SECRET: secret }, files);
  assert.ok(hasSent(hostname()));
});
