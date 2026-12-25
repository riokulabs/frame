// A program that has a server already hands its requests to the app: people sign in through it, and are counted by the
// address that the program names.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { accountsOf, openDatabase } from "@unpublished/database";
import { freePort } from "../../../../../tests/shared/free-port.ts";
import { AppLife } from "../../src/run/app-life.ts";
import { OpenedApp } from "../../src/run/create-app.ts";
import { ProgramReporter } from "../../src/run/reporter.ts";
import { atEnd } from "../support/at-end.ts";
import { envFile } from "../support/opened-app.ts";
import { addressFor } from "../support/started-app.ts";
import { setup } from "../support/watched-server.ts";
import { appOf } from "./support/people-app.ts";

const [ana, password] = ["ana@example.com", "the password of Ana"];
const [office, home] = ["198.51.100.7", "2001:db8::7"];

const welcome = `import { reply, route } from "@unpublished/sdk";
  export const welcome = route("GET /welcome", {
    from: "anyone", who: "optional", handle: ({ who }) => reply({ data: who ? "a member" : "nobody" }),
  });`;

/** The app of a program, with Ana as a user, and the link that lets a developer in. */
async function opened(t: TestContext) {
  const folder = await appOf(undefined, undefined, { "routes/welcome.ts": welcome });
  const { variables, name } = await addressFor(t, folder);
  const port = await freePort();
  const env = { APP__CORE__ENVIRONMENT: "development", APP__CORE__PORT: port, ...variables };
  await writeFile(join(folder, ".env"), envFile(env));
  assert.match(await readFile(join(folder, ".env"), "utf8"), /DATABASE_NAME/u);
  const windows: string[] = [];
  const life = new AppLife(folder, {
    async reporterFor(prepared) {
      const reporter = await ProgramReporter.for(prepared, { write: () => {} });
      t.mock.method(reporter, "answering", ({ window = "" }) => windows.push(window));
      return reporter;
    },
    listensFirst: false,
  });
  assert.deepEqual(await life.start(), { state: "running" });
  const app = new OpenedApp(life);
  atEnd(t, () => app.close());
  const database = await openDatabase({ ...setup, name });
  atEnd(t, () => database.close());
  const accounts = accountsOf(database);
  const user = await accounts.addUser(ana);
  await accounts.setPassword(user, createHash("sha256").update(password).digest("hex"));
  await app.fetch(new Request(`http://localhost:${port}/.ready`), { address: office });
  const link = new URL(/http:\S+/u.exec(windows[0] ?? "")?.[0] ?? assert.fail("no link"));

  /** Those of the last browser. */
  let cookies = new Map<string, string>();
  /** Keeps its cookies like a browser. */
  async function browser(address: string | undefined) {
    const own = new Map<string, string>();
    cookies = own;
    async function ask(path: string, body?: object) {
      const headers = {
        cookie: [...own].map(([key, value]) => `${key}=${value}`).join("; "),
        ...{ origin: link.origin, "content-type": "application/json" },
      };
      const init = body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) };
      const answer = await app.fetch(new Request(`${link.origin}${path}`, init), { address });
      for (const one of answer.headers.getSetCookie()) {
        const [, key = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(one) ?? [];
        value === "" ? own.delete(key) : own.set(key, value);
      }
      const text = await answer.text();
      const { data, code } = text.startsWith("{") ? JSON.parse(text) : {};
      return [answer.status, data ?? code];
    }
    await ask(link.pathname);
    return ask;
  }
  return { browser, user, cookies: () => cookies };
}
const signIn = "/.auth/sign-in";
const door = "/api/door";
const right = { address: ana, password };

test("the cookie that signing in gives makes the next request somebody, and signing out ends it", async (t) => {
  const { browser, user } = await opened(t);
  const ask = await browser(office);
  assert.deepEqual(await ask(door, {}), [401, "auth.required"]);
  assert.deepEqual(await ask(signIn, right), [200, { user }]);
  assert.deepEqual(await ask(door, {}), [404, "workspace.not_found"]); // Known, and no member of a workspace.
  assert.deepEqual(await ask("/.auth/sign-out", {}), [200, { signedOut: true }]);
  assert.deepEqual(await ask(door, {}), [401, "auth.required"]);
});

test("(S) the secret in the cookie decides who is there, and a seal that fits no key signs nobody out and lets nobody in", async (t) => {
  const { browser, user, cookies: ofBrowser } = await opened(t);
  const ask = await browser(office);
  const cookies = ofBrowser();
  assert.deepEqual(await ask(signIn, right), [200, { user }]);
  const [name = "", sealed = ""] =
    [...cookies].find(([key]) => /sign-in|session/u.test(key)) ?? assert.fail([...cookies.keys()].join());
  const secret = /^(.+)\.[\w-]{22}$/u.exec(sealed)?.[1] ?? assert.fail("no seal");
  for (const [value, answer] of [
    [secret, [404, "workspace.not_found"]],
    [`${secret}.${"A".repeat(22)}`, [404, "workspace.not_found"]], // Its key can have ended.
    [`${secret.slice(0, -4)}AAAA.${sealed.slice(-22)}`, [401, "auth.required"]],
    [`AAAA${sealed}`, [401, "auth.required"]],
    [sealed, [404, "workspace.not_found"]],
  ] as const) {
    cookies.set(name, value);
    assert.deepEqual(await ask(door, {}), answer);
  }
  // The table knows the secret without its seal, so signing out with one ends the other as well.
  assert.deepEqual(await ask("/.auth/sign-out", {}), [200, { signedOut: true }]);
  cookies.set(name, secret);
  assert.deepEqual(await ask(door, {}), [401, "auth.required"]);
});

test("(S) an open page that asks who is there answers at once, also in a browser without the cookie of the link", async (t) => {
  const { browser, user, cookies: ofBrowser } = await opened(t);
  const ask = await browser(office);
  const ofLink = [...ofBrowser().keys()];
  assert.deepEqual(await ask(signIn, right), [200, { user }]);
  for (const name of ofLink) {
    ofBrowser().delete(name);
  }
  // Nothing is known of the sign-in here yet, and its request looks twice who is there.
  const began = performance.now();
  const answers = await Promise.all(Array.from({ length: 5 }, () => ask("/welcome")));
  assert.deepEqual(
    answers,
    Array.from({ length: 5 }, () => [200, "nobody"]),
  );
  assert.ok(performance.now() - began < 5000, "it waited for itself");
});

test("(S) too many wrong passwords close the address that the program names, and no other one", async (t) => {
  const { browser, user } = await opened(t);
  const [guesser, nobodyKnows, person] = [await browser(office), await browser(undefined), await browser(home)];
  let answer: unknown[] = [];
  let tries = 0;
  for (; answer[0] !== 429 && tries < 200; tries += 1) {
    answer = await guesser(signIn, { address: `person-${tries}@example.com`, password: "wrong" });
  }
  assert.deepEqual(answer, [429, "limit.exceeded"]);
  assert.deepEqual(await guesser(signIn, right), [429, "limit.exceeded"]);
  assert.deepEqual(await nobodyKnows(signIn, right), [200, { user }]); // It counts as this computer.
  assert.deepEqual(await person(signIn, right), [200, { user }]);
});
