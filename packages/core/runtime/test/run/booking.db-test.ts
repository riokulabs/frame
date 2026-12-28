// One tent for one booking in a running app: what somebody hears who asks for a tent that is taken, hidden or not there.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, kim, restPlugin, started, tom } from "../support/app-with-rest.ts";
import { addressFor, freePort, get } from "../support/started-app.ts";
import { untilQuiet } from "../support/until-quiet.ts";
import { engine } from "../support/watched-server.ts";
import { appOf } from "./support/people-app.ts";
import { browserAt, ofAna, signedUp, signUpOn, started as startedFor, textOf } from "./support/signing-up.ts";
import { collection, twoCompanies } from "./support/two-companies.ts";

const usual = { personal: false } as const;
const files = {
  "app.config.json": {
    ...{
      app: "helpdesk",
      plugins: ["@unpublished/edge-rest", "desk"],
      mayUse: { desk: ["tent.read"] },
      mayWrite: { desk: ["booking"] },
    },
  },
  "schema/tent.json": {
    ...{ format: 1, id: "col_tent", name: "tent", plural: "tents", scope: "workspace" },
    fields: [{ id: "fld_tent_name", name: "name", type: "string", required: true, ...usual }],
  },
  "schema/pool.json": {
    ...{ format: 1, id: "col_pool", name: "pool", plural: "pools", scope: "workspace" },
    fields: [{ id: "fld_pool_size", name: "size", type: "integer", required: true, ...usual }],
  },
  "schema/loan.json": {
    ...{ format: 1, id: "col_loan", name: "loan", plural: "loans", scope: "workspace" },
    fields: [
      { id: "fld_ln_pool", name: "pool", type: "relation", target: "pool", required: true, ...usual },
      { id: "fld_ln_period", name: "period", type: "period", required: true, ...usual },
      { id: "fld_ln_chairs", name: "chairs", type: "integer", min: 1, required: true, ...usual },
    ],
    takes: [{ id: "tak_ln_chair", thing: "pool", during: "period", of: "size", amount: "chairs" }],
  },
  "schema/part.json": {
    ...{ format: 1, id: "col_part", name: "part", plural: "parts", scope: "workspace" },
    fields: [
      { id: "fld_pt_code", name: "code", type: "string", max: 5, required: true, unique: true, ...usual },
      { id: "fld_pt_pool", name: "pool", type: "relation", target: "pool", ...usual },
    ],
  },
  "schema/booking.json": {
    ...{ format: 1, id: "col_booking", name: "booking", plural: "bookings", scope: "workspace" },
    fields: [
      { id: "fld_bk_tent", name: "tent", type: "relation", target: "tent", required: true, ...usual },
      { id: "fld_bk_period", name: "period", type: "period", required: true, ...usual },
      { id: "fld_bk_note", name: "note", type: "string", ...usual },
      {
        ...{ id: "fld_bk_status", name: "status", type: "state", initial: "open", ...usual },
        states: [
          { id: "st_bk_open", name: "open", category: "active" },
          { id: "st_bk_off", name: "off", category: "canceled" },
        ],
        transitions: [
          { action: "cancel", from: ["open"], to: "off" },
          { action: "reopen", from: ["off"], to: "open" },
        ],
      },
    ],
    takes: [{ id: "tak_tent", thing: "tent", during: "period" }],
  },
  // Kim sees only tents that she has made, and may change every booking. Tom may not book.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const booking = ["create", "read", "update", "delete", "restore", "cancel", "reopen"].map((verb) => allow("booking." + verb));
    const orders = ["booking.order", "booking.promise", "desk.note.quick"].map((name) => allow(name));
    export const lead = defineRole("lead", { grants: [allow(["tent.create", "tent.read", "tent.update", "pool.create", "pool.read"]), allow("core.token.create"),
      allow(["loan.create", "loan.read", "loan.update"]), allow(["part.create", "part.read", "part.update", "part.twice", "pool.delete"]), ...booking, ...orders] });
    export const clerk = defineRole("clerk", { grants: [...booking, ...orders, allow("tent.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });
    export const reader = defineRole("reader", { grants: [allow(["tent.read", "booking.read"])] });`,
  "features/orders.ts": `import { allow, defineAction, id, job, string } from "@unpublished/sdk";
    const input = { tent: id("tent", { required: true }), start: string({ required: true }), end: string({ required: true }) };
    export const promised = job("booking.promise", { input, writes: ["booking"],
      async run({ input: { tent, start, end }, data }) { await data.booking!.create({ tent, period: { start, end } }); } });
    export const order = defineAction("booking.order", { summary: "Books", input: { ...input, later: string() }, output: {},
      risk: "low", writes: ["booking"],
      async run({ data, later }, { tent, start, end, later: how }) {
        if (how === "yes") later(promised, { tent, start, end });
        else await data.booking!.create({ tent, period: { start, end } });
        // Its job is written after all is given out, and right before the end.
        if (how === "also") later(promised, { tent, start: "2098-01-01T08:00:00Z", end: "2098-01-01T09:00:00Z" });
        return {};
      } });`,
  "features/parts.ts": `import { defineAction, string } from "@unpublished/sdk";
    export const twice = defineAction("part.twice", { summary: "Adds", input: { code: string({ required: true }) }, output: {},
      risk: "low", writes: ["part"],
      async run({ data }, { code }) {
        await data.part!.create({ code }).catch((error) => console.error("the code heard " + error.code + " of " + error.fields));
        return {};
      } });`,
  "node_modules/desk/package.json": { type: "module" },
  "node_modules/desk/plugin.manifest.json": {
    ...{ format: 1, framework: "~0.0.0", key: "desk", module: "./index.js", schema: ["desk.note"] },
    runsAs: { role: "desk.system", grants: ["tent.read"] },
    routes: [{ name: "POST /desk/bookings", action: "desk.note.quick", writes: ["booking"] }],
  },
  "node_modules/desk/schema/note.json": {
    ...{ format: 1, id: "col_note", name: "desk.note", plural: "notes", scope: "workspace" },
    fields: [{ id: "fld_note_text", name: "text", type: "string", ...usual }],
  },
  "node_modules/desk/index.js": `import { definePlugin, route, string } from "@unpublished/sdk";
    export default definePlugin({ key: "desk", contributes: [route("POST /desk/bookings", {
      action: "desk.note.quick", writes: ["booking"], body: { tent: string(), start: string(), end: string() },
      handle: async ({ body: { tent, ...period }, data }) => { await data.booking.create({ tent, period }); return []; } })] });`,
};

/** From and to an hour of one day. */
const hours = (from: number, to: number) => ({
  start: new Date(Date.UTC(2099, 0, 10, from)).toISOString(),
  end: new Date(Date.UTC(2099, 0, 10, to)).toISOString(),
});
const taken = [409, "allocation.taken", ["tent", "period"]];

async function desk(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  const { database, workspace, send } = app;
  for (const [user, role] of Object.entries({ [ana]: "lead", [kim]: "clerk", [tom]: "reader" })) {
    await addMember(database, workspace, { user, roles: [role], known: ["lead", "clerk", "reader"] });
  }
  /** The status, the code and the fields. */
  const ask = async (method: string, path: string, body?: object, as = ana, headers = {}) => {
    const { status, json } = await send(method, path, { as, ...(body && { body }), headers });
    return status < 300 ? json : [status, json.code, json.fields];
  };
  const tent = async (as = ana) => String((await ask("POST", "/api/v1/tents", { name: "Lodge" }, as)).id);
  const book = (one: string, from: number, to: number, as = ana, headers = {}) =>
    ask("POST", "/api/v1/bookings", { tent: one, period: hours(from, to) }, as, headers);
  const count = () =>
    database.read(workspace, async ({ build, rows }) => {
      const all = (table: string, name: string) =>
        build.selectFrom(table).select(name).where("workspace_id", "=", workspace);
      const [saved, given] = [
        await rows(all("booking", "id"), { id: "id" }),
        await rows(all("sys_taken", "record"), { record: "id" }),
      ];
      return [saved.length, given.length];
    });
  return { ...app, ask, tent, book, count };
}

test("(S) taken is said with the fields that were sent, over each way that an app has, and nothing is saved", async (t) => {
  const { ask, tent, book, count, database, workspace, output } = await desk(t);
  const lodge = await tent();
  const key = { "Idempotency-Key": '"once"' };
  const first = await book(lodge, 8, 10, ana, key);
  assert.deepEqual(await book(lodge, 8, 10, ana, key), first, "the same request again has the first answer");
  const { id, version } = await book(lodge, 10, 12);
  assert.deepEqual(await count(), [2, 2]);

  assert.deepEqual(await book(lodge, 9, 11), taken);
  const at = `/api/v1/bookings/${id}`;
  const seen = (of: number) => ({ "If-Match": `"${of}"` });
  assert.deepEqual(await ask("PATCH", at, { period: hours(9, 11) }, ana, seen(version)), [
    409,
    "allocation.taken",
    ["period"],
  ]);
  const order = { tent: lodge, ...hours(9, 11) };
  assert.deepEqual(await ask("POST", "/api/v1/bookings/order", order), [409, "allocation.taken", ["tent"]]);
  assert.deepEqual(await ask("POST", "/desk/bookings", order), [409, "allocation.taken", ["tent"]]);
  assert.deepEqual(await count(), [2, 2]);

  // A job that finds the tent taken has failed at once: it would hear the same in its next try.
  await ask("POST", "/api/v1/bookings/order", { ...order, later: "yes" });
  const jobs = () =>
    database.read(workspace, async ({ build, rows }) => {
      const all = build.selectFrom("sys_job").select(["state", "code", "try"]).where("workspace_id", "=", workspace);
      return (await rows(all, { state: "text", code: "text", try: "integer" })).map((row) => [
        row.state,
        row.code,
        Number(row.try),
      ]);
    });
  for (const end = Date.now() + 10_000; (await jobs())[0]?.[0] !== "failed"; await pause(50)) {
    assert.ok(Date.now() < end, output.stderr);
  }
  assert.deepEqual(await jobs(), [["failed", "allocation.taken", 1]]);

  // Without a field that was sent, none is named. A restore names those of the booking that was asked for.
  await ask("POST", `${at}/cancel`, {}, ana, seen(version));
  const other = await book(lodge, 11, 12);
  assert.deepEqual(await ask("POST", `${at}/reopen`, {}, ana, seen(version + 1)), [409, "allocation.taken", undefined]);
  await ask("DELETE", `/api/v1/bookings/${other.id}`);
  await book(lodge, 10, 12);
  assert.deepEqual(await ask("POST", `/api/v1/bookings/${other.id}/restore`), taken);
});

test("S-055.1 whoever sends what the database refuses hears which field it was, and nothing of it is saved", async (t) => {
  const { ask, holdAt, database, workspace, output } = await desk(t);
  const pool = async () => String((await ask("POST", "/api/v1/pools", { size: 1 })).id);
  await ask("POST", "/api/v1/parts", { code: "one" });
  const { id } = await ask("POST", "/api/v1/parts", { code: "two", pool: await pool() });
  const change = (body: object, seen = 1) =>
    ask("PATCH", `/api/v1/parts/${id}`, body, ana, { "If-Match": `"${seen}"` });
  const make = (body: object) => ask("POST", "/api/v1/parts", body);
  /** Somebody deletes the pool after it was looked up, and right before the part is written. */
  const withPoolGone = async (send: typeof make, code: string) => {
    const gone = await pool();
    const held = holdAt(code);
    const answer = send({ code, pool: gone });
    const letGo = await held;
    await ask("DELETE", `/api/v1/pools/${gone}`);
    letGo();
    return answer;
  };
  const takenCode = [409, "data.conflict", ["code"]];
  const goneTarget = [404, "data.not_found", ["pool"]];
  const tooLong = [422, "input.invalid", ["code"]];
  const cases: Readonly<Record<string, readonly [answer: () => Promise<unknown>, wanted: readonly unknown[]]>> = {
    "a new record with a value that is taken": [() => make({ code: "one" }), takenCode],
    "a change to a value that is taken": [() => change({ code: "one" }), takenCode],
    "a new record whose target has just gone": [() => withPoolGone(make, "new-1"), goneTarget],
    "a change whose target has just gone": [() => withPoolGone(change, "new-2"), goneTarget],
    "a new record with a value that is too long": [() => make({ code: "longer" }), tooLong],
    "a change to a value that is too long": [() => change({ code: "longer" }), tooLong],
    "a change of an old version": [() => change({ code: "three" }, 7), [412, "data.version_conflict", undefined]],
    "code that goes on after it was refused": [() => ask("POST", "/api/v1/parts/twice", { code: "one" }), takenCode],
  };
  for (const [name, [answer, wanted]] of Object.entries(cases)) {
    assert.deepEqual(await answer(), wanted, name);
  }
  // It hears it where it asked, and not only after its end.
  assert.match(output.stderr, /the code heard data\.conflict of code/);
  const codes = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("part").select("code").where("workspace_id", "=", workspace).orderBy("code"), {
      code: "text",
    }),
  );
  assert.deepEqual(codes, [{ code: "one" }, { code: "two" }]);
});

test("(S) a tent that is hidden, of another company or not there gives one answer, taken or free", async (t) => {
  const { ask, tent, book, count, database, workspace } = await desk(t);
  const [free, busy, foreign, foreignBusy] = [await tent(), await tent(), randomUUIDv7(), randomUUIDv7()];
  const booking = await book(busy, 8, 10);
  const other = randomUUIDv7();
  await database.transaction(other, async ({ build, run }) => {
    const now = stored("datetime", "2026-12-26T10:00:00.000Z");
    for (const id of [foreign, foreignBusy]) {
      const always = { version: 1, edit_version: 1, created_at: now, updated_at: now };
      await run(
        build.insertInto("sys_record").values({ workspace_id: other, id, collection: "app.col_tent", state: "live" }),
      );
      await run(build.insertInto("tent").values({ workspace_id: other, id, ...always, name: "Lodge" }));
    }
    const row = {
      workspace_id: other,
      record: randomUUIDv7(),
      entry: "app.tak_tent",
      thing: foreignBusy,
      counts_with: "thing",
      amount: 1,
    };
    await run(build.insertInto("sys_taken").values({ ...row, starts_at: null, ends_at: null }));
  });
  const nobodys = await book(randomUUIDv7(), 8, 10, kim);
  assert.deepEqual(nobodys.slice(0, 2), [404, "data.not_found"]);
  for (const one of [free, busy, foreign, foreignBusy]) {
    assert.deepEqual(await book(one, 8, 10, kim), nobodys);
    assert.deepEqual((await book(one, 8, 10, tom)).slice(0, 2), [403, "access.denied"]);
  }
  // Kim does not see the tent, and may change its booking all the same. She hears only of what she has sent.
  await book(busy, 12, 14);
  const change = { period: hours(9, 13) };
  assert.deepEqual(await ask("PATCH", `/api/v1/bookings/${booking.id}`, change, kim, { "If-Match": '"1"' }), [
    409,
    "allocation.taken",
    ["period"],
  ]);
  assert.deepEqual(await count(), [2, 2]);
  assert.equal(workspace === other, false);
});

test("S-056.1 while many book one tent without a pause, whoever only looks at the tents does not wait with them", async (t) => {
  const { send, tent } = await desk(t);
  const lodge = await tent();
  const waits = { book: [] as number[], look: [] as number[] };
  const timed = async (kind: "book" | "look", asked: () => ReturnType<typeof send>) => {
    const before = performance.now();
    const { status } = await asked();
    waits[kind].push(performance.now() - before);
    return status;
  };
  let isOver = false;
  let booked = 0;
  // More than there are connections, each for an hour of its own, so all wait for the tent and get it.
  const booking = Array.from({ length: 60 }, async () => {
    while (!isOver) {
      booked += 1;
      const body = { tent: lodge, period: hours(booked, booked + 1) };
      await timed("book", () => send("POST", "/api/v1/bookings", { as: ana, body }));
    }
  });
  const lists: Promise<number | undefined>[] = [];
  for (let count = 0; count < 60; count += 1) {
    lists.push(timed("look", () => send("GET", "/api/v1/tents", { as: tom })));
    await pause(50);
  }
  const statuses = new Set(await Promise.all(lists));
  isOver = true;
  await Promise.all(booking);
  assert.deepEqual([...statuses], [200]);
  const half = (all: readonly number[]) => all.toSorted((one, other) => one - other)[Math.floor(all.length / 2)] ?? 0;
  // Compared with each other, because a slow computer makes both slower. In one line, they waited for almost the same time.
  assert.ok(half(waits.look) * 4 < half(waits.book), `${half(waits.look)} ms to look, ${half(waits.book)} ms to book`);
});

/**
 * What goes to the database and is answered, also for the beginning, the end and the cleaning of each transaction. Without this test,
 * every request can get dearer and nobody notices. Whoever makes one cheaper lowers its number here.
 */
const messages = {
  postgres: {
    token: { nothing: 1, list: 2, change: 5, booking: 10 },
    cookie: { nothing: 4, list: 5, change: 10, booking: 13 },
  },
  mariadb: {
    token: { nothing: 1, list: 2, change: 6, booking: 11 },
    cookie: { nothing: 5, list: 6, change: 12, booking: 15 },
  },
}[engine];
type Counted = keyof typeof messages.token;

test("a request sends exactly so many messages to the database, with a token and with a cookie", async (t) => {
  const { "app.config.json": config, ...others } = files;
  const nothing = `import { route } from "@unpublished/sdk"; export const nothing = route("GET /nothing", { handle: () => ["nothing"] });`;
  const texts = Object.entries({ ...others, "routes/nothing.ts": nothing, ...restPlugin() }).map(([file, content]) => [
    file,
    typeof content === "string" ? content : JSON.stringify(content),
  ]);
  const withPeople = { ...config, plugins: [...config.plugins, "people"], providers: { "core.auth": "people" } };
  const app = await appOf(withPeople, undefined, Object.fromEntries(texts));
  const place = { ...(await addressFor(t, app)), app, port: await freePort() };
  const running = await startedFor(t, place, {
    ...signUpOn,
    ...{ APP__CORE__SIGN_UP_ROLE: "lead", APP__CORE__JOB_PLACES: "0" }, // Whoever takes jobs asks at any time.
  });
  const browser = await browserAt(place.port, running);
  await signedUp(browser, running, "ana@example.com", ofAna);
  const page = `localhost:${place.port}`;
  const cookie = { Cookie: textOf(browser.cookies), Origin: `http://${page}`, Host: page };
  const send = async (
    who: Readonly<Record<string, string>>,
    method: string,
    path: string,
    body?: object,
    more = {},
  ) => {
    const headers = { ...who, ...more, ...(body && { "Content-Type": "application/json" }) };
    const answer = await get(place.port, path, headers, method, body === undefined ? "" : JSON.stringify(body));
    assert.ok(answer.status === 200 || answer.status === 201, `${method} ${path}: ${answer.status} ${answer.body}`);
    return JSON.parse(answer.body);
  };
  const { secret } = await send(cookie, "POST", "/api/v1/core/token/create", { name: "till", scope: "everything" });
  const tents: string[] = [];
  for (let count = 0; count < 20; count += 1) {
    tents.push((await send(cookie, "POST", "/api/v1/tents", { name: `Lodge ${count}` })).id);
  }
  const [tent = assert.fail()] = tents;
  let version = 1;
  let hour = 0;
  // A request that is refused would send fewer.
  const requests: Record<Counted, (who: Readonly<Record<string, string>>) => Promise<void>> = {
    nothing: async (who) => assert.deepEqual(await send(who, "GET", "/nothing"), ["nothing"]),
    list: async (who) => assert.equal((await send(who, "GET", "/api/v1/tents?limit=20")).records.length, 20),
    async change(who) {
      const seen = { "If-Match": `"${version}"` };
      const changed = await send(who, "PATCH", `/api/v1/tents/${tent}`, { name: `Pier ${version}` }, seen);
      assert.equal(changed.version, version + 1);
      version = changed.version;
    },
    async booking(who) {
      hour += 1;
      const booked = await send(who, "POST", "/api/v1/bookings", { tent, period: hours(hour, hour + 1) });
      assert.equal(booked.version, 1);
    },
  };
  const { statements } = place;
  /** The app also asks something by itself now and then. So a number counts once two requests in a row have it. */
  const countOf = async (ask: () => Promise<void>) => {
    await ask(); // The first one may have more to find out.
    let last = -1;
    for (let time = 0; time < 6; time += 1) {
      const [before, from] = [await untilQuiet(statements), place.texts().length];
      await ask();
      const count = (await untilQuiet(statements)) - before; // The end of a transaction comes behind the answer.
      if (count === last) {
        return { count, sent: place.texts().slice(from) };
      }
      last = count;
    }
    return assert.fail("No two requests in a row sent the same number.");
  };
  const counted = { token: { ...messages.token }, cookie: { ...messages.cookie } };
  for (const [how, who] of [
    ["token", { Authorization: `Bearer ${secret}` }],
    ["cookie", cookie],
  ] as const) {
    for (const name of Object.keys(requests) as Counted[]) {
      const { count, sent } = await countOf(() => requests[name](who));
      if (count !== messages[how][name]) {
        t.diagnostic(`${name} with a ${how} sent:\n${sent.join("\n")}`);
      }
      counted[how][name] = count;
    }
  }
  assert.deepEqual(counted, messages);
});

// Poor sees the projects below 3, and no amount.
const poor = `import { allow, defineRole } from "@unpublished/sdk";
  export const poor = defineRole("poor", { grants: [
    allow("project.read", { fields: ["name"], where: ({ record }) => record.amount.lt(3) })] });`;
const listed = "api/v1/projects?sort=createdAt&select=name,amount&limit=9";

/** The roles of the one member with a token, changed past the app. */
async function rolesOfToken(change: Awaited<ReturnType<typeof twoCompanies>>["change"]) {
  const [row] = await change("acme", ({ build, rows, workspaceId }) =>
    rows(build.selectFrom("sys_token").select("member_id").where("workspace_id", "=", workspaceId), {
      member_id: "id",
    }),
  );
  const member = String(row?.member_id);
  const give = (role: string) =>
    change("acme", ({ build, run, workspaceId }) => {
      const given = { workspace_id: workspaceId, member_id: member, role };
      return run(
        build
          .insertInto("sys_member_role")
          .values({ ...given, given_at: stored("datetime", "2026-12-28T10:00:00.000Z") }),
      );
    });
  const take = (role: string) =>
    change("acme", ({ build, run, workspaceId }) =>
      run(
        build
          .deleteFrom("sys_member_role")
          .where("workspace_id", "=", workspaceId)
          .where("member_id", "=", member)
          .where("role", "=", role),
      ),
    );
  return { give, take };
}

// Small sees the projects below 3. Both may change all that they see.
const changers = `import { allow, defineRole } from "@unpublished/sdk";
  export const small = defineRole("small", { grants: [
    allow("project.read", { where: ({ record }) => record.amount.lt(3) }), allow("project.update")] });
  export const full = defineRole("full", { grants: [allow("project.read"), allow("project.update")] });`;

test("(S) S-055.1 with a token, each change goes by the roles of that moment: whoever lost them saves nothing, and whoever just got them does", async (t) => {
  // The statement that says who asks gives the whole record too, whatever its fields are called.
  const named = { id: "fld_project_who", name: "fwWho", type: "string", personal: false };
  const own = { "access/changers.ts": changers, "schema/project.json": JSON.stringify(collection("project", named)) };
  const { ask, tokenFor, change, projects } = await twoCompanies(t, {}, own);
  const token = await tokenFor("acme");
  const { give, take } = await rolesOfToken(change);
  const [small = "", large = ""] = [projects.acme[0], projects.acme[4]];
  const rename = async (id: string, version: number) => {
    const sent = {
      method: "PATCH",
      token,
      body: { name: `after ${version}` },
      headers: { "If-Match": `"${version}"` },
    };
    const { status, json } = await ask(`/w/acme/api/v1/projects/${id}`, sent);
    return status === 200 ? json.version : [status, json.code];
  };
  const nobodys = [404, "data.not_found"];
  const steps: readonly (readonly [string, () => Promise<unknown>, () => Promise<unknown>, unknown])[] = [
    ["for the first time", () => give("full"), () => rename(large, 1), 2],
    ["with the roles of last time", async () => {}, () => rename(large, 2), 3],
    ["an old version", async () => {}, () => rename(large, 2), [412, "data.version_conflict"]],
    [
      "hidden by now",
      async () => [await take("lead"), await take("full"), await give("small")],
      () => rename(large, 3),
      nobodys,
    ],
    ["hidden as last time", async () => {}, () => rename(large, 3), nobodys],
    ["not there at all", async () => {}, () => rename(randomUUIDv7(), 3), nobodys],
    ["one that they see", async () => {}, () => rename(small, 1), 2],
    ["a role given a moment ago", () => give("full"), () => rename(large, 3), 4],
    [
      "it was taken away",
      async () => [await take("full"), await take("small")],
      () => rename(large, 4),
      [403, "access.denied"],
    ],
    ["and again", async () => {}, () => rename(large, 4), [403, "access.denied"]],
  ];
  for (const [what, happens, asks, wanted] of steps) {
    await happens();
    assert.deepEqual(await asks(), wanted, what);
  }
  const saved = await change("acme", ({ build, rows, workspaceId }) => {
    const all = build.selectFrom("project").select(["name", "version"]).where("workspace_id", "=", workspaceId);
    return rows(all.where("id", "in", [small, large]).orderBy("version"), { name: "text", version: "integer" });
  });
  assert.deepEqual(saved, [
    { name: "after 1", version: 2 },
    { name: "after 3", version: 4 },
  ]);
});

test("(S) with a token, each list goes by the roles of that moment, and is empty for whoever may not ask any more", async (t) => {
  const { ask, tokenFor, change } = await twoCompanies(t, {}, { "access/poor.ts": poor });
  // Of one person. Each is remembered by itself, so both questions meet the roles of last time.
  const [first, second] = [await tokenFor("acme"), await tokenFor("acme")];
  const asked = async (token: string, more = "") => {
    const { status, json } = await ask(`/w/acme/${listed}${more}`, { token });
    return status === 200 ? json.records.map((one: object) => Object.values(one).slice(2)) : [status, json.code];
  };
  /** All, and then only P5, which gives an empty list to some. */
  const seen = async () => [await asked(first), await asked(second, "&filter[name]=P5")];
  const { give, take } = await rolesOfToken(change);
  const suspend = () =>
    change("acme", ({ build, run, workspaceId }) =>
      run(build.updateTable("sys_member").set({ state: "suspended" }).where("workspace_id", "=", workspaceId)),
    );
  const all = [[1, 2, 3, 4, 5].map((amount) => [`P${amount}`, amount]), [["P5", 5]]];
  const few = [
    [
      ["P1", ["amount"]],
      ["P2", ["amount"]],
    ],
    [],
  ];
  const refused = (status: number, code: string) => Array(2).fill([status, code]);
  const steps: readonly (readonly [string, () => Promise<unknown>, unknown])[] = [
    ["at first", async () => {}, all],
    ["another role in its place", async () => [await take("lead"), await give("poor")], few],
    ["one more role", () => give("worker"), all],
    ["one role less", () => take("worker"), few],
    ["no role", () => take("poor"), refused(403, "access.denied")],
    ["a role again", () => give("worker"), all],
    ["suspended", suspend, refused(401, "auth.principal_inactive")],
  ];
  for (const [what, happens, wanted] of steps) {
    await happens();
    // The first one finds other roles than last time, and the second one the same.
    assert.deepEqual([await seen(), await seen()], [wanted, wanted], what);
  }
});

test("(S) two companies ask the same with the same role, one right after the other, and each gets its own", async (t) => {
  const { ask, tokenFor } = await twoCompanies(t, { APP__CORE__DATABASE_CONNECTIONS: "1" });
  const [acme, birch] = [await tokenFor("acme"), await tokenFor("birch")];
  const amounts = async (company: string, token: string) =>
    (await ask(`/w/${company}/${listed}`, { token })).json.records.map(({ amount }: { amount: number }) => amount);
  for (const time of ["the first time", "with what is known by then"]) {
    assert.deepEqual(await amounts("acme", acme), [1, 2, 3, 4, 5], time);
    assert.deepEqual(await amounts("birch", birch), [10, 20, 30, 40, 50], time);
  }
});
