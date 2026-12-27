// A stop with open pages takes as long as one without: they end when the server takes no new connection any more.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, known, started } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";
import { changeOf, listening, messagesOf, type Page, ready, until } from "./support/page.ts";

const files = {
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: ["ticket.create", "ticket.read"].map((right) => allow(right)) });`,
  "routes/live.ts": `import { route } from "@unpublished/sdk";
    export const live = route("GET /live", { handle: ({ data }) => data.ticket!.changes() });
    export const crash = route("GET /crash", { handle: () => { setImmediate(() => { throw new Error("lost"); }); return ""; } });`,
};

const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };

async function withPages(t: TestContext, settings: Readonly<Record<string, string>> = {}) {
  const app = await started(t, known, settings, files);
  await addMember(app.database, app.workspace, { user: ana, roles: ["lead"], known: ["lead"] });
  // The browser of one more takes nothing at all.
  const silent = connect(app.port, "127.0.0.1").pause();
  t.after(() => silent.destroy());
  silent
    .on("error", () => {})
    .write(`GET /live HTTP/1.1\r\nHost: localhost:${app.port}\r\nAuthorization: Bearer ${ana}\r\n\r\n`);
  await once(silent, "connect");
  const pages: Page[] = [];
  while (pages.length < 100) {
    const some = Array.from({ length: 20 }, () => listening(t, app.port, "/live", { Authorization: `Bearer ${ana}` }));
    pages.push(...(await Promise.all(some)));
  }
  const save = async () =>
    String((await app.send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" } })).json.id);
  const haveHeard = (id: string) =>
    until(
      () => pages.every(({ heard }) => heard.text.includes(id)),
      () => pages.map(({ heard }) => heard.text),
    );
  /** In milliseconds, until the process has ended. */
  const stopped = async (from: number, code = 0) => {
    const { status, stderr } = await app.ended;
    assert.deepEqual([status, /broken_off|look_failed|unexpected/u.test(stderr)], [code, false], stderr);
    return performance.now() - from;
  };
  const areWhole = () => pages.every(({ heard }) => heard.isWhole);
  return { ...app, pages, save, haveHeard, stopped, areWhole };
}

test("in development, 100 open pages end at once and whole", async (t) => {
  const { pages, tell, stopped, save, haveHeard, areWhole } = await withPages(t);
  const id = await save();
  await haveHeard(id);
  const from = performance.now();
  tell("SIGTERM");
  assert.ok((await stopped(from)) < 3000);
  assert.ok(areWhole());
  assert.ok(pages.every((page) => messagesOf(page).join() === [ready, changeOf(id)].join()));
});

test("in production they go on hearing until the server takes nothing new, and end then", async (t) => {
  const { pages, tell, stopped, save, haveHeard, areWhole } = await withPages(t, inProduction);
  const from = performance.now();
  tell("SIGTERM");
  const id = await save();
  await haveHeard(id);
  assert.ok(pages.every(({ heard }) => !heard.isOver));
  const took = await stopped(from);
  assert.ok(areWhole());
  assert.ok(took > 4500 && took < 8000, String(took));
});

test("in production too, a second stop does not wait for them", async (t) => {
  const { tell, stopped } = await withPages(t, inProduction);
  const from = performance.now();
  tell("SIGTERM");
  tell("SIGTERM");
  assert.ok((await stopped(from)) < 3000);
});

test("in production too, they end at once after an error that nobody caught", async (t) => {
  const { send, stopped, areWhole } = await withPages(t, inProduction);
  const from = performance.now();
  await send("GET", "/crash", { as: ana }).catch(() => {});
  assert.ok((await stopped(from, 1)) < 3000);
  assert.ok(areWhole());
});
