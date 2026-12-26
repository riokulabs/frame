import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type KnownAsker,
  makeMeantWorkspace,
  makeNamedWorkspace,
  splitWorkspace,
  type WorkspaceWays,
} from "../../src/checks/workspace.ts";
import { readRequest } from "../../src/request/request.ts";

const acme = "0193a1c0-0000-7000-8000-0000000000a1";
const birch = "0193a1c0-0000-7000-8000-0000000000b2";
const ids: Readonly<Record<string, string>> = { acme, birch, app: birch };

type Asker = string;
/** Ana belongs to Acme alone. */
const ana: KnownAsker<Asker> = { kind: "user", user: "ana" };
const tokenOf = (workspaceId: string): KnownAsker<Asker> => ({ kind: "token", asker: "a token", workspaceId });
const asAna = { ok: true, workspaceId: acme, asker: "member of ana" };
const asToken = { ok: true, workspaceId: acme, asker: "a token" };
const notFound = { ok: false, code: "workspace.not_found" };

function setUp(settings: Partial<WorkspaceWays<Asker>> = {}) {
  const [looked, reported]: [unknown[], unknown[]] = [[], []];
  const meant = makeMeantWorkspace<Asker>({
    ...{ workspaces: "many", workspaceHost: "*.example.com", publicUrl: "https://app.example.com" },
    workspaceHeader: true,
    async find(by) {
      looked.push(by);
      const id = by === "only" ? acme : "id" in by ? Object.values(ids).find((one) => one === by.id) : ids[by.name];
      return id === undefined ? undefined : { id };
    },
    memberOf: async (user, workspaceId) => (user === "ana" && workspaceId === acme ? "member of ana" : undefined),
    report: (entry) => reported.push(entry),
    ...settings,
  });
  /** `host` names no workspace, unless it is given. */
  const ask = (who: KnownAsker<Asker>, sent: { path?: string; host?: string; header?: string } = {}) => {
    const { path = "/api", host = "app.example.com", header } = sent;
    const rawHeaders = ["Host", host, ...(header === undefined ? [] : ["X-Workspace", header])];
    const read = readRequest({ method: "GET", url: path, rawHeaders });
    return read.ok ? meant(read.request, who) : assert.fail(read.where);
  };
  return { ask, looked, reported };
}

/** Each way that a request itself has, for a workspace with this name. */
const ways = (name: string) => ({
  path: { path: `/w/${name}/api` },
  host: { host: `${name}.example.com` },
  header: { header: name },
});

test("RFC 36 rule 14: each way alone names the workspace", async () => {
  const { ask, reported } = setUp();
  for (const [way, sent] of Object.entries(ways("acme"))) {
    assert.deepEqual(await ask(ana, sent), asAna, way);
  }
  assert.deepEqual(await ask(tokenOf(acme)), asToken);
  assert.deepEqual(reported, []);
});

test("RFC 36 rules 15 and 16: two ways have to mean the same workspace, and none wins", async () => {
  const [here, there] = [Object.entries(ways("acme")), Object.entries(ways("birch"))];
  for (const [one, first] of here) {
    for (const [other, second] of there.filter(([way]) => way !== one)) {
      const { ask, looked } = setUp();
      assert.deepEqual(await ask(ana, { ...first, ...ways("acme")[other as "path"] }), asAna, `${one}, ${other}`);
      looked.length = 0;
      assert.deepEqual(await ask(ana, { ...first, ...second }), notFound, `${one}, ${other}`);
      assert.equal(looked.length, 2);
    }
    const { ask } = setUp();
    assert.deepEqual(await ask(tokenOf(acme), first), asToken, `token, ${one}`);
    assert.deepEqual(await ask(tokenOf(birch), first), notFound, `token, ${one}`);
  }
});

test("RFC 36 rules 15 and 16: all four ways at once", async () => {
  const { path, host, header } = ways("acme");
  const { ask, looked } = setUp();
  assert.deepEqual(await ask(tokenOf(acme), { ...path, ...host, ...header }), asToken);
  assert.equal(looked.length, 4);
  for (const other of Object.values(ways("birch"))) {
    assert.deepEqual(await ask(tokenOf(acme), { ...path, ...host, ...header, ...other }), notFound);
  }
});

test("RFC 36 rule 16: none, unknown and somebody else's get the same answer, and every way was looked up", async () => {
  const { ask, looked } = setUp();
  assert.deepEqual(await ask(ana), notFound);
  for (const name of ["nobody", "birch"]) {
    for (const [way, sent] of Object.entries(ways(name))) {
      assert.deepEqual(await ask(ana, sent), notFound, `${name}, ${way}`);
    }
  }
  assert.deepEqual(await ask({ kind: "user", user: "ben" }, ways("acme").path), notFound);
  assert.deepEqual(await ask(tokenOf("0193a1c0-0000-7000-8000-0000000000ff")), notFound);
  // One that is there does not make up for one that is not.
  assert.deepEqual(await ask(ana, { ...ways("acme").path, header: "nobody" }), notFound);
  assert.deepEqual(await ask(tokenOf(acme), ways("nobody").path), notFound);
  looked.length = 0;
  assert.deepEqual(await ask(ana, { ...ways("nobody").path, ...ways("acme").host, header: "" }), notFound);
  assert.deepEqual(looked, [{ name: "nobody" }, { name: "acme" }, { name: "" }]);
});

test("(S) RFC 36 rule 16: the server hears when somebody with a sign-in means no single workspace", async () => {
  const heard: string[] = [];
  let now = "";
  const { ask } = setUp({ noneMeant: () => void heard.push(now) });
  for (const [what, who, sent] of [
    ["no name", ana, {}],
    ["an unknown one", ana, { path: "/w/nobody/api" }],
    ["two that differ", ana, { path: "/w/acme/api", header: "birch" }],
    ["her own", ana, { path: "/w/acme/api" }],
    ["a token", tokenOf(acme), { path: "/w/nobody/api" }],
  ] as const) {
    now = what;
    await ask(who, sent);
  }
  assert.deepEqual(heard, ["no name", "an unknown one", "two that differ"]);
});

test("RFC 36 rule 14: the header counts for nothing while it is off", async () => {
  const { ask } = setUp({ workspaceHeader: false });
  assert.deepEqual(await ask(ana, ways("acme").header), notFound);
  assert.deepEqual(await ask(ana, { ...ways("acme").path, header: "birch" }), asAna);
});

test("RFC 36 rule 14: the host names a workspace by the one part in place of the *", async () => {
  const { ask } = setUp();
  for (const host of ["acme.example.com:8443", "ACME.Example.com"]) {
    assert.deepEqual(await ask(ana, { host }), asAna, host);
  }
  for (const host of ["example.com", "a.acme.example.com", "acme.example.com.evil.example", "acme.example.org"]) {
    assert.deepEqual(await ask(ana, { host }), notFound, host);
    assert.deepEqual(await ask(ana, { host, header: "acme" }), asAna, host);
  }
  const { ask: without } = setUp({ workspaceHost: undefined as never });
  assert.deepEqual(await without(ana, ways("acme").host), notFound);
});

test("RFC 36 rule 14: the common address names no workspace, also if one has that name", async () => {
  const { ask, looked } = setUp();
  assert.deepEqual(await ask(ana, { host: "app.example.com:443", ...ways("acme").path }), asAna);
  assert.deepEqual(await ask(tokenOf(acme), { host: "app.example.com" }), asToken);
  assert.deepEqual(looked, [{ name: "acme" }, { id: acme }]);
  // Such a workspace is reached by its path.
  assert.deepEqual(await ask(tokenOf(birch), { path: "/w/app/api" }), { ...asToken, workspaceId: birch });
});

test("RFC 36 rule 13: with one workspace, no way is looked at", async () => {
  const { ask, looked } = setUp({ workspaces: "one" });
  assert.deepEqual(await ask(ana, { ...ways("birch").path, ...ways("birch").host, header: "birch" }), asAna);
  assert.deepEqual(looked, ["only"]);
  assert.deepEqual(await ask(tokenOf(acme)), asToken);
  // The asker of a token belongs to the workspace of the token, and to no other.
  assert.deepEqual(await ask(tokenOf(birch)), notFound);
});

test("RFC 36 rule 17: a token for another workspace is reported once, with both IDs, and the answer does not say so", async () => {
  const { path, host, header } = ways("acme");
  const { ask, reported } = setUp();
  assert.deepEqual(await ask(tokenOf(birch), { ...path, ...host, ...header }), notFound);
  assert.deepEqual(reported, [{ event: "workspace.mismatch", token: birch, named: acme }]);
  reported.length = 0;
  await ask(tokenOf(birch), { ...ways("nobody").path, ...host });
  assert.deepEqual(reported, [{ event: "workspace.mismatch", token: birch, named: acme }]);
  reported.length = 0;
  // Not for a name that nobody has, and not for two ways that differ without a token.
  await ask(tokenOf(birch), ways("nobody").path);
  await ask(ana, { ...path, ...ways("birch").host });
  assert.deepEqual(reported, []);
});

test("RFC 36 rule 12, step 8: without the list of workspaces it is workspace.unavailable, and another error stays one", async () => {
  const away = Object.assign(new Error("away"), { code: "workspace.unavailable" });
  const find = async (by: unknown) => (JSON.stringify(by).includes("nobody") ? undefined : Promise.reject(away));
  const { ask } = setUp({ find });
  assert.deepEqual(await ask(ana, ways("acme").path), { ok: false, code: "workspace.unavailable" });
  // Nobody knows yet whether the other one is there.
  assert.deepEqual(await ask(ana, { ...ways("nobody").path, ...ways("acme").host }), {
    ...{ ok: false, code: "workspace.unavailable" },
  });
  const broken = Object.assign(new Error("a fault"), { code: "ECONNRESET" });
  const { ask: failing } = setUp({ memberOf: () => Promise.reject(broken) });
  await assert.rejects(failing(ana, ways("acme").path), broken);
});

test("RFC 36 rule 14: /w/<name> stands in front of the address of the edge, but not with one workspace", () => {
  assert.deepEqual(splitWorkspace(["w", "acme", "api", "ticket"], "many"), { name: "acme", rest: ["api", "ticket"] });
  assert.deepEqual(splitWorkspace(["w", "acme"], "many"), { name: "acme", rest: [] });
  for (const path of [["w"], ["api", "w", "acme"], []]) {
    assert.deepEqual(splitWorkspace(path, "many"), { rest: path });
  }
  assert.deepEqual(splitWorkspace(["w", "acme", "api"], "one"), { rest: ["w", "acme", "api"] });
});

test("a request for an open route names its workspace in the same ways, and nobody has to be signed in", async () => {
  const byName: WorkspaceWays<Asker>["find"] = async (by) => {
    const id = by !== "only" && "name" in by ? ids[by.name] : undefined;
    return id === undefined ? undefined : { id };
  };
  const away = async () => Promise.reject(Object.assign(new Error("away"), { code: "workspace.unavailable" }));
  const asked = async (url: string, workspaces: "one" | "many", find: WorkspaceWays<Asker>["find"]) => {
    const read = readRequest({ method: "GET", url, rawHeaders: ["Host", "app.example.com"] });
    return read.ok
      ? makeNamedWorkspace({ workspaces, workspaceHeader: false, find })(read.request)
      : assert.fail(read.where);
  };
  assert.deepEqual(await asked("/w/acme/page", "many", byName), { ok: true, workspaceId: acme });
  assert.deepEqual(await asked("/w/nobody/page", "many", byName), notFound);
  assert.deepEqual(await asked("/page", "many", byName), notFound);
  assert.deepEqual(await asked("/w/acme/page", "many", away), { ok: false, code: "workspace.unavailable" });
  assert.deepEqual(await asked("/page", "one", async () => ({ id: acme })), { ok: true, workspaceId: acme });
});
