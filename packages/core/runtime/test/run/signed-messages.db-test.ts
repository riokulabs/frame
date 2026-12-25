// Messages that another program has signed, as Stripe does: each one counts once, and nothing runs without the signature.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { codeOf, started } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";

const [ofStripe, ofShop] = ["secret-that-stripe-has", "secret-that-the-shop-has"];
const placeOfRequest = new URL("connect/place.js", import.meta.resolve("@unpublished/database")).href;
const files = {
  "schema/payment.json": {
    ...{ format: 1, id: "col_payment", name: "payment", plural: "payments", scope: "workspace" },
    fields: [{ id: "fld_payment_name", name: "name", type: "string", required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const payments = defineRole("payments", { grants: [
      ...["payment.create", "payment.read", "payment.receive", "payment.note"].map((right) => allow(right)) ] });`,
  "jobs/thank.ts": `import { defineJob } from "@unpublished/sdk";
    export const thank = defineJob("payment.thank", { summary: "Says thank you", input: {}, run: async () => {} });`,
  "routes/webhooks.ts": `import { around, refuse, route, signature, signed, stripe, unchecked } from "@unpublished/sdk";
    interface Event { id: string; type: string; company?: string; name?: string; note?: string }
    const calls: Record<string, number> = {};
    const count = (name: string) => { calls[name] = (calls[name] ?? 0) + 1; };
    export const seen = route("GET /calls", { from: "anyone", limit: "1000 per minute", handle: () => calls });
    export const page = route("GET /page", {
      from: "anyone", runsAs: "payments",
      handle: async ({ data }) => (await data.payment!.find({ where: { field: "name", op: "eq", value: "asked by a stranger" } })).records,
    });
    export const rule = around("/webhooks/*", async ({ workspace }, next) => {
      count(workspace === undefined ? "rule without a company" : "rule");
      await next();
    });
    export const receive = route("POST /webhooks/stripe", {
      from: signed(stripe, { secret: "env:STRIPE_SECRET" }),
      body: unchecked<Event>(),
      ignore: ({ body }) => { count("ignore"); return body.type === "ping"; },
      workspace: ({ body }) => { count("workspace"); return body.company; },
      once: ({ body }) => { count("once"); if (body.id === "fails") throw new Error("no ID here"); return body.id; },
      runsAs: "payments", action: "payment.receive", writes: ["payment"], later: ["payment.thank"],
      async handle({ body, data, later }) {
        count("handle");
        const { placeOfNow } = await import("${placeOfRequest}");
        count("in the queue of " + placeOfNow()?.queue);
        const { id } = await data.payment.create({ name: body.note ? "Note of " + body.note.length : body.name ?? body.id });
        await later("payment.thank", {}, { after: 3600 }); // Late, so that it still waits when the test counts.
        if (body.type === "refused") refuse("Not this one.");
        if (body.type === "broken" && calls["handle"]! < 2) throw new Error("The first one fails.");
        return [id];
      },
    });
    export const note = route("POST /webhooks/shop", {
      from: signed(signature({ header: "X-Shop", encoding: "base64" }), { secret: "env:SHOP_SECRET" }),
      body: unchecked<Event>(), once: ({ body }) => body.id,
      runsAs: "payments", action: "payment.note", writes: ["payment"],
      handle: async ({ body, data }) => [(await data.payment.create({ name: "Noted " + body.id })).id],
    });`,
};

const stamp = (body: string, { secret = ofStripe, ago = 0 } = {}) => {
  const time = Math.floor(Date.now() / 1000) - ago;
  return `t=${time},v1=${createHmac("sha256", secret).update(`${time}.${body}`).digest("hex")}`;
};

async function desk(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const app = await started(
    t,
    undefined,
    { STRIPE_SECRET: ofStripe, SHOP_SECRET: ofShop, APP__CORE__BODY_LIMIT: "2097152", ...more },
    files,
  );
  const cookie = await app.link();
  const post = async (path: string, body: string, headers: Readonly<Record<string, string>>) => {
    const all = { ...cookie, "Content-Type": "application/json", ...headers };
    const answer = await get(app.port, path, all, "POST", body);
    return { ...answer, json: answer.body === "" ? undefined : JSON.parse(answer.body) };
  };
  const message = (body: string, signed: string | undefined = stamp(body)) =>
    post("/webhooks/stripe", body, signed === undefined ? {} : { "Stripe-Signature": signed });
  const event = (more: object) => message(JSON.stringify({ type: "paid", company: app.workspace, ...more }));
  const calls = async () => JSON.parse((await get(app.port, "/calls", cookie)).body);
  /** The payments, how often the history has a change, and how many jobs wait. */
  const saved = () =>
    app.database.read(app.workspace, async ({ build, rows }) => {
      const ofCompany = (table: string, column: string) =>
        build.selectFrom(table).select(column).where("workspace_id", "=", app.workspace);
      const names = await rows(ofCompany("payment", "name").orderBy("name"), { name: "text" });
      const commits = await rows(ofCompany("sys_commit", "id"), { id: "id" });
      const jobs = await rows(ofCompany("sys_job", "id"), { id: "id" });
      return { names: names.map(({ name }) => name), commits: commits.length, jobs: jobs.length };
    });
  return { ...app, cookie, post, message, event, calls, saved };
}

test("(S) without a right signature no code of the app runs, everybody hears the same, and only the log knows why", async (t) => {
  const { message, event, calls, saved, output, said, workspace } = await desk(t);
  // A name that stands twice, spaces and another way to write é: it counts as it was signed.
  const body = `{ "type":"paid", "id": "m1","id" : "m1",  "company":"${workspace}", "name": "Ren\\u00e9" }`;
  const before = await saved();
  const refused = [
    await message(body, ""),
    await message(body, stamp(body, { secret: "another" })),
    await message(JSON.stringify(JSON.parse(body)), stamp(body)),
    await message(body, stamp(body, { ago: 301 })),
  ];
  const heard = refused.map(({ status, json: { request: _, ...others } }) => [status, others]);
  assert.deepEqual(heard, Array(4).fill(heard[0]));
  assert.deepEqual(codeOf(refused[0] ?? assert.fail()), [401, "auth.required"]);
  assert.deepEqual([await calls(), await saved()], [{}, before]);
  for (const why of ["without a signature", "whose signature is wrong", "more than 5 minutes old"]) {
    await said(why, "stderr"); // The app is another process, so its line can come after its answer.
    assert.match(output.stderr, new RegExp(`POST /webhooks/stripe refused a message.*${why}`, "u"));
  }
  assert.doesNotMatch(output.stderr, /Ren|secret-that/u);

  assert.equal((await message(body)).status, 200);
  assert.deepEqual(await calls(), {
    ...{ ignore: 1, workspace: 1, once: 1, rule: 1, handle: 1 },
    [`in the queue of ${workspace}`]: 1,
  });
  assert.deepEqual((await saved()).names, ["René"]);
  // Nobody checks this body, so the limits of a text do not hold for it. Here are too many accents in a row, and too long a text.
  for (const [id, note] of Object.entries({ m2: `e${"\u0301".repeat(31)}`, m3: "x".repeat(1_000_001) })) {
    assert.equal((await event({ id, note })).status, 200, id);
  }
  assert.deepEqual((await saved()).names, ["Note of 1000001", "Note of 32", "René"]);
});

test("(S) a message counts once, also twice at the same moment and with another count in it, and at each route by itself", async (t) => {
  const { event, post, saved, database, workspace } = await desk(t);
  const before = await saved();
  const both = await Promise.all([event({ id: "m1" }), event({ id: "m1" })]);
  const later = await event({ id: "m1", pending: 2 });
  assert.deepEqual(
    [...both, later].map(({ status }) => status),
    [200, 200, 200],
  );
  // One has the answer of the route. Of that, nothing but the status is kept: it could hold personal data.
  assert.deepEqual(both.map(({ json }) => typeof json).sort(), ["object", "undefined"]);
  assert.equal(later.body, "");
  assert.deepEqual(await saved(), { names: ["m1"], commits: before.commits + 1, jobs: before.jobs + 1 });

  const body = JSON.stringify({ id: "m1" });
  const signed = { "X-Shop": createHmac("sha256", ofShop).update(body).digest("base64") };
  const [first, second] = [await post("/webhooks/shop", body, signed), await post("/webhooks/shop", body, signed)];
  assert.deepEqual([first.status, second.status, second.body], [200, 200, ""]);
  assert.deepEqual((await saved()).names, ["Noted m1", "m1"]);
  // Each is written as saved so late that nobody deletes it too early. The shop signs no time, so its message counts for good.
  const kept = await database.read(workspace, ({ build, rows }) => {
    const query = build.selectFrom("sys_request_key").select(["action", "saved_at"]);
    const ofMessages = query.where("workspace_id", "=", workspace).where("caller", "=", "message");
    return rows(ofMessages.orderBy("action"), { action: "text", saved_at: "datetime" });
  });
  const daysAhead = (at: unknown) => Math.round((Date.parse(String(at)) - Date.now()) / 86_400_000);
  assert.deepEqual(
    kept.map(({ action, saved_at: at }) => [action, daysAhead(at) > 1_000 ? String(at).slice(0, 4) : daysAhead(at)]),
    [
      ["payment.note", "9999"],
      ["payment.receive", 29],
    ],
  );
});

test("(S) a message that came before the route got another address is still a repeat after it", async (t) => {
  const { event, post, saved, tell, ended, start, folder, port, workspace } = await desk(t);
  assert.equal((await event({ id: "m1" })).status, 200);
  const before = await saved();
  tell("SIGTERM");
  await ended;
  const moved = files["routes/webhooks.ts"].replace("POST /webhooks/stripe", "POST /webhooks/payments");
  await writeFile(join(folder, "routes/webhooks.ts"), moved);
  const { output, said } = await start();
  await said("/.try/", "stderr");
  const [link = ""] = /\/\.try\/\S+/u.exec(output.stderr) ?? [];
  const [Cookie = ""] = String((await get(port, link)).headers["set-cookie"]).split(";", 1); // Each start has its own.
  const body = JSON.stringify({ type: "paid", company: workspace, id: "m1" });
  const again = await post("/webhooks/payments", body, { Cookie, "Stripe-Signature": stamp(body) });
  assert.deepEqual([again.status, again.body], [200, ""]);
  assert.deepEqual(await saved(), before);
});

test("(S) what fails or is refused saves nothing, and the next try with the same ID counts", async (t) => {
  const { event, saved, calls } = await desk(t);
  const before = await saved();
  assert.equal((await event({ id: "m1", type: "broken" })).status, 500);
  assert.deepEqual(await saved(), before);
  assert.equal((await event({ id: "m1", type: "broken" })).status, 200);
  const { json } = await event({ id: "m2", type: "refused" });
  assert.equal(json.code, "action.refused");
  assert.deepEqual((await saved()).names, ["m1"]);
  assert.equal((await event({ id: "m2" })).status, 200);
  assert.equal((await calls()).handle, 4);
});

test("(S) a message without a usable ID or for another company saves nothing, and what nobody needs asks no database", async (t) => {
  const { event, message, saved, statements, said } = await desk(t);
  const before = await saved();
  for (const id of [undefined, "", "a".repeat(191), 7, { id: "m1" }, "fails"]) {
    const { status, json } = await event({ id });
    assert.deepEqual([status, json.code], [400, "request.invalid"], JSON.stringify(id));
  }
  await said("POST /webhooks/stripe had an error that nobody caught", "stderr");
  assert.equal((await event({ id: "m1", company: undefined })).json.code, "request.invalid");
  const other = "019b0000-0000-7000-8000-0000000000ff";
  assert.deepEqual((await event({ id: "m1", company: other })).json.code, "data.not_found");
  assert.deepEqual(await saved(), before);

  const taken: number[] = [];
  for (let time = 0; time < 5; time += 1) {
    const sent = statements();
    const { status, body } = await message(JSON.stringify({ type: "ping" }));
    assert.deepEqual([status, body], [204, ""]);
    taken.push(statements() - sent);
  }
  assert.equal(Math.min(...taken), 0); // The app has something of its own to ask now and then.
  assert.equal((await event({ id: "m1" })).status, 200);
});

test("(S) after 60 wrong signatures in a minute a sender hears that, and a right one still gets in", async (t) => {
  const { message, event } = await desk(t);
  const codes = new Set<string>();
  for (let time = 0; time < 60; time += 1) {
    codes.add((await message("{}", "")).json.code);
  }
  assert.deepEqual([...codes], ["auth.required"]);
  const { status, headers } = await message("{}", "");
  assert.equal(status, 429);
  assert.ok(Number(headers["retry-after"]) > 0);
  assert.equal((await event({ id: "m1" })).status, 200);
});

test("(S) while strangers ask for more than there is, a signed message still gets through", async (t) => {
  const { event, holdAt, port, cookie: headers } = await desk(t, { APP__CORE__DATABASE_CONNECTIONS: "2" });
  assert.equal((await event({ id: "m1" })).status, 200);
  // One of the two connections is theirs until it is let go. The other one is kept free for whoever has none.
  const held = holdAt("asked by a stranger");
  const first = get(port, "/page", headers);
  const letGo = await Promise.race([held, first.then((answer) => assert.fail(`It asked nothing: ${answer.body}`))]);
  const others = Array.from({ length: 12 }, () => get(port, "/page", headers));
  const paid = await event({ id: "m2" });
  const heard = await Promise.all(others);
  letGo();
  assert.equal(paid.status, 200);
  assert.deepEqual(
    heard.map(({ status }) => status),
    others.map(() => 503),
  );
  assert.equal((await first).status, 200);
});
