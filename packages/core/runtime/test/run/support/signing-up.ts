// An app that runs as a process of its own, a browser in which somebody signs up, and what the window shows.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { addressFor, development, freePort, get, run, runs } from "../../support/started-app.ts";

/** A line on its input stops it like a signal. */
export const script = `import { runApp } from "@unpublished/runtime";
  process.stdin.setEncoding("utf8").on("data", (line) => process.emit(line.trim()));
  await runApp(process.argv[1]);`;
export const signUpOn = { APP__CORE__SIGN_UP: "true" };
export const [ana, ben] = ["ana@example.com", "ben@example.com"];
export const [ofAna, ofBen] = ["the password of Ana", "the password of Ben"];

export type Place = Pick<Awaited<ReturnType<typeof addressFor>>, "variables" | "name" | "workspaces" | "away"> & {
  readonly app: string;
  readonly port: number;
};
export async function placeFor(t: TestContext, app: string): Promise<Place> {
  return { ...(await addressFor(t, app)), app, port: await freePort() };
}

export async function started(t: TestContext, place: Place, more: Readonly<Record<string, string>> = signUpOn) {
  const { app, port, variables } = place;
  const running = run(t, app, port, { ...development, ...variables, ...more }, script);
  await running.said(runs);
  return {
    ...running,
    async stop() {
      running.tell("SIGTERM");
      assert.equal((await running.ended).status, 0);
    },
  };
}
export type App = Pick<ReturnType<typeof run>, "output" | "ended">;

/** Keeps its cookies like a browser, and says from which page it asks. Without `page`, that is one of the app itself. */
export async function browserAt(
  port: number,
  { output }: App,
  cookies = new Map<string, string>(),
  page = `http://localhost:${port}`,
) {
  const keep = (set: readonly string[] = []) => {
    for (const one of set) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(one) ?? [];
      value === "" ? cookies.delete(name) : cookies.set(name, value);
    }
  };
  const [link = assert.fail(output.stderr)] = /\/\.try\/\S+/.exec(output.stderr) ?? [];
  keep((await get(port, link, { Cookie: textOf(cookies) })).headers["set-cookie"]);
  async function post(path: string, body: object = {}) {
    const headers = {
      ...{ Cookie: textOf(cookies), Origin: page, Host: `localhost:${port}` },
      "Content-Type": "application/json",
    };
    const answer = await get(port, path, headers, "POST", JSON.stringify(body));
    keep(answer.headers["set-cookie"]);
    const { data, code } = JSON.parse(answer.body);
    return [answer.status, data ?? code];
  }
  return { post, cookies, signIn: () => cookies.get(`sign-in-${port}`) };
}
export const textOf = (cookies: ReadonlyMap<string, string>) =>
  [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
export type Browser = Awaited<ReturnType<typeof browserAt>>;

/** What the window shows from here on, once `text` is in it. A process that never shows it ends after its time. */
export async function shown({ output, ended }: App, from: number, text: string): Promise<string> {
  let isOver = false;
  ended.then(() => {
    isOver = true;
  });
  while (!output.stderr.includes(text, from)) {
    assert.equal(isOver, false, `It ended without "${text}": ${output.stderr}`);
    await new Promise((goOn) => setImmediate(goOn));
  }
  return output.stderr.slice(from);
}
/** Asks to sign up, and gives the code that the window shows. */
export async function codeFor({ post }: Browser, app: App, address: string): Promise<string> {
  const before = app.output.stderr.length;
  assert.deepEqual(await post("/.auth/sign-up", { address }), [200, { sent: true }]);
  const mail = await shown(app, before, "7 days.\n");
  const [, code = assert.fail(mail)] = /^ {2}Your code: ([A-Za-z0-9_-]{43})$/m.exec(mail) ?? [];
  assert.equal(mail, `Mail to ${address}: Sign up for helpdesk\n  Your code: ${code}\n  It counts once, for 7 days.\n`);
  return code;
}
export async function signedUp(browser: Browser, app: App, address: string, password: string): Promise<string> {
  const link = await codeFor(browser, app, address);
  const [status, data] = await browser.post("/.auth/finish", { link, password });
  assert.equal(status, 200);
  return data.user;
}
export const door = "/api/door";
/** A user who is known and no member yet. */
export const known = [404, "workspace.not_found"];
export const unknown = [401, "auth.required"];
