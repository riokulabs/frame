// Runs in a container beside the database. "fill" puts something of every kind into a new database, and writes down what the app says of
// it. "read" brings that database to the version of today, and looks whether the app still says the same.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { ask, run, signUp, startApp, url } from "../trials/support/app-process.ts";
import { type Kept, keptFile, laterBy } from "./kept.ts";

const [, , command = "", what] = process.argv;
const person = { address: "ana@example.com", password: "a password for this database alone", role: "accountant" };

interface Call {
  readonly method?: string;
  readonly body?: object;
  readonly headers?: Readonly<Record<string, string>>;
}
/** As a program does it, with a token. */
async function call(token: string, path: string, { method = "GET", body, headers = {} }: Call = {}) {
  const answer = await fetch(new URL(path, url), {
    ...{ method, ...(body && { body: JSON.stringify(body) }) },
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }), ...headers },
  });
  const text = await answer.text();
  return { status: answer.status, body: text === "" ? null : JSON.parse(text) };
}
async function made(token: string, path: string, body?: object, headers = {}) {
  const answer = await call(token, path, { method: "POST", ...(body && { body }), headers });
  assert.ok(answer.status < 300, `${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
}

async function fill(): Promise<Kept["said"]> {
  // The tents came into this app later, so it has a migration of its own.
  run(command, "migrate", "plan");
  run(command, "migrate", "finish", "--name=tents");
  run(command, "migrate", "expand");
  const app = startApp(command);
  await signUp(command, app, person);
  const { secret: token } = await ask("/api/v1/core/token/create", { name: "kept", scope: "everything" });
  const customer = await made(token, "/api/v1/customers", { name: "Zoë Müller 🙂", email: "zoe@example.com" });
  const project = await made(token, "/api/v1/projects", { name: "Harbor", customer: customer.id });
  await made(token, "/api/v1/times", { project: project.id, minutes: 90, day: "2026-12-01" });
  const repeated = { key: "kept-1", body: { project: project.id, due: "2027-01-31" }, answer: {} };
  repeated.answer = await made(token, "/invoices/drafts", repeated.body, { "Idempotency-Key": repeated.key });
  const { id: invoice } = repeated.answer as { id: string };
  await made(token, `/invoices/${invoice}/send`);
  await made(token, `/projects/${project.id}/invoices/next-week`, { due: "2027-02-28" }); // In an hour, in this app.
  const tent = await made(token, "/api/v1/tents", { name: "Lodge" });
  await made(token, "/api/v1/bookings", {
    ...{ tent: tent.id, period: { start: "2099-07-04T10:00:00.000Z", end: "2099-07-06T10:00:00.000Z" } },
  });
  const deleted = await made(token, "/api/v1/projects", { name: "In the trash", customer: customer.id });
  const paths = [
    ...["customers", "projects", "times", "invoices", "tents", "bookings"].map((plural) => `/api/v1/${plural}`),
    ...[`/invoices/${invoice}/history`, `/projects/${project.id}/summary`],
  ];
  const inTrash = (await call(token, `/api/v1/projects/${deleted.id}`)).body;
  const gone = await call(token, `/api/v1/projects/${deleted.id}`, {
    method: "DELETE",
    headers: { "If-Match": `"${deleted.version}"` },
  });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  const answers: Record<string, unknown> = {};
  for (const path of paths) {
    const { status, body } = await call(token, path);
    assert.equal(status, 200, `${path}: ${JSON.stringify(body)}`);
    answers[path] = body;
  }
  const { data: member } = await ask("/.auth/me");
  await app.stop();
  return { token, answers, repeated, inTrash, member };
}

type Listed = { readonly records: readonly { readonly id: string }[] };
/** A job of the old version can have added a record by now, and that one is looked for by itself. */
function onlyKnown(now: unknown, before: unknown): unknown {
  const [{ records: some }, { records: known }] = [now as Partial<Listed>, before as Partial<Listed>];
  if (some === undefined || known === undefined) {
    return now;
  }
  const ids = new Set(known.map(({ id }) => id));
  return { ...(now as object), records: some.filter(({ id }) => ids.has(id)) };
}

async function read({ said, movedBy }: Kept & { readonly movedBy: number }): Promise<void> {
  const { token, answers, repeated, inTrash, member } = laterBy(said, movedBy);
  run(command, "resolve"); // As everybody does it who updates an app: its lock file names the plugins of the old version.
  run(command, "migrate", "expand");
  const app = startApp(command);
  await ask(await app.find(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
  for (const [path, before] of Object.entries(answers)) {
    const { status, body } = await call(token, path);
    assert.deepEqual(
      { status, body: onlyKnown(body, before) },
      { status: 200, body: before },
      `${path} says something else`,
    );
  }
  const again = await made(token, "/invoices/drafts", repeated.body, { "Idempotency-Key": repeated.key });
  assert.deepEqual(again, repeated.answer, "A request with its old key was done a second time");
  const { tent, period } =
    (answers["/api/v1/bookings"] as { records: { tent: string; period: object }[] }).records[0] ?? {};
  const second = await call(token, "/api/v1/bookings", { method: "POST", body: { tent, period } });
  assert.equal(second.body.code, "allocation.taken", "A tent that somebody has was given out again");

  const path = `/api/v1/projects/${(inTrash as { id: string }).id}`;
  assert.equal((await call(token, path)).status, 404, "What was deleted is there");
  await made(token, `${path}/restore`);
  const { name, customer } = (await call(token, path)).body;
  const { name: nameBefore, customer: customerBefore } = inTrash as Record<string, unknown>;
  assert.deepEqual(
    { name, customer },
    { name: nameBefore, customer: customerBefore },
    "It came back from the trash as something else",
  );

  const billed = async () => {
    const { records } = (await call(token, "/api/v1/invoices")).body as { records: { due: string }[] };
    return records.filter(({ due }) => due === "2027-02-28").length;
  };
  for (const end = Date.now() + 60_000; (await billed()) === 0; await pause(500)) {
    assert.ok(Date.now() < end, "A job that waited in the old version never ran");
  }
  await ask("/.auth/sign-in", { address: person.address, password: person.password });
  assert.deepEqual((await ask("/.auth/me")).data, member, "Somebody else is signed in, or nobody");
  assert.equal(await billed(), 1, "A job that waited in the old version ran twice");
  await app.stop();
}

if (what === "fill") {
  writeFileSync(keptFile, JSON.stringify(await fill()));
} else {
  await read(JSON.parse(readFileSync(keptFile, "utf8")));
}
