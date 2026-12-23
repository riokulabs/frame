import assert from "node:assert/strict";
import { test } from "node:test";
import { type OwnSites, sitesOf } from "../../src/checks/cross-site.ts";
import { readRequest } from "../../src/request/request.ts";

const app = "https://app.example.com";
const shop = "https://shop.example.net";
const production: OwnSites = { signInCookies: ["session"], allowOrigins: [shop], publicUrl: app };
const cookie = { cookie: "theme=dark; session=abc" };
const token = { authorization: "Bearer abc" };

type Headers = Readonly<Record<string, string>>;
function requestOf(method: string, headers: Headers) {
  const read = readRequest({ method, url: "/api/ping", rawHeaders: Object.entries(headers).flat() });
  assert.ok(read.ok, JSON.stringify(read));
  return read.request;
}
/** `passes`, or the code of the refusal. */
const answer = (method: string, headers: Headers, sites: OwnSites = production) =>
  sitesOf(sites).check(requestOf(method, { host: "app.example.com", ...headers }))?.code ?? "passes";

test("RFC 36 rule 19: with the cookie of a sign-in, each Sec-Fetch-Site with each kind of Origin", () => {
  const origins = [undefined, app, shop, "https://evil.example.org", "null", ""];
  const [yes, no] = ["passes", "auth.cross_site"];
  const table: [site: string | undefined, answers: string[]][] = [
    [undefined, [no, yes, yes, no, no, no]],
    ["same-origin", [yes, yes, yes, yes, yes, yes]],
    ["none", [yes, yes, yes, yes, yes, yes]],
    ["same-site", [no, no, yes, no, no, no]],
    ["cross-site", [no, no, yes, no, no, no]],
    // Nobody knows these. The second sign counts only if the first is absent.
    ["", [no, no, yes, no, no, no]],
    ["Same-Origin", [no, no, yes, no, no, no]],
    ["same-origin, cross-site", [no, no, yes, no, no, no]],
  ];
  for (const [site, answers] of table) {
    const got = origins.map((origin) =>
      answer("POST", {
        ...cookie,
        ...(site === undefined ? {} : { "sec-fetch-site": site }),
        ...(origin === undefined ? {} : { origin }),
      }),
    );
    assert.deepEqual(got, answers, `Sec-Fetch-Site: ${site}`);
  }
});

test("RFC 36 rules 18 and 20: who needs a sign, by the method and by what says who asks", () => {
  const foreign = { "sec-fetch-site": "cross-site", origin: "https://evil.example.org" };
  const own = { "sec-fetch-site": "same-origin" };
  const [yes, cross, both] = ["passes", "auth.cross_site", "auth.required"];
  const table: [methods: string[], given: Headers, foreign: string, own: string][] = [
    [["GET", "HEAD"], cookie, yes, yes],
    [["POST", "QUERY", "PUT", "PATCH", "DELETE", "OPTIONS", "PURGE", "get"], cookie, cross, yes],
    [["GET", "HEAD", "POST", "QUERY"], token, yes, yes],
    [["GET", "HEAD", "POST", "QUERY"], { ...cookie, ...token }, both, both],
    [["GET", "HEAD", "POST", "QUERY"], {}, yes, yes],
    [["POST", "QUERY"], { cookie: "theme=session; Session=1; session2=1" }, yes, yes],
    // A browser sends these by itself, or they are no token.
    [["POST"], { ...cookie, authorization: "Basic YTpi" }, cross, yes],
    [["POST"], { ...cookie, authorization: "Bearer a b" }, cross, yes],
    // However the cookie is written, and also if it has no value.
    [["POST"], { cookie: 'a=1;session="x"' }, cross, yes],
    [["POST"], { cookie: "a; session = ; session=2" }, cross, yes],
  ];
  for (const [methods, given, withForeign, withOwn] of table) {
    for (const method of methods) {
      assert.equal(answer(method, { ...given, ...foreign }), withForeign, `${method} ${JSON.stringify(given)}`);
      assert.equal(answer(method, { ...given, ...own }), withOwn, `${method} ${JSON.stringify(given)}`);
    }
  }
});

test("RFC 36 rule 19: without Sec-Fetch-Site, only the whole address of the app is its own", () => {
  const foreign = [
    ...["http://app.example.com", "https://app.example.com:8443", "https://app.example.com:443", "app.example.com"],
    ...["https://app.example.com.evil.com", "https://evilapp.example.com"],
    ...["https://app.example.com/", "https://app.example.com.", "https://example.com", "https://APP.example.com"],
    ...["https://app.example.com https://evil.com", "https://app.example.com, https://evil.com", " null", "*"],
    ...["https://shop.example.net.evil.com", "http://shop.example.net", "http://localhost:3000"],
  ];
  for (const origin of foreign) {
    assert.equal(answer("POST", { ...cookie, origin }), "auth.cross_site", origin);
  }
  for (const publicUrl of [app, `${app}/`, `${app}:443`, `${app}/desk?a=1`, "HTTPS://App.Example.com"]) {
    assert.equal(answer("POST", { ...cookie, origin: app }, { ...production, publicUrl }), "passes", publicUrl);
  }
  const port = { ...production, publicUrl: "https://app.example.com:8443" };
  assert.equal(answer("POST", { ...cookie, origin: "https://app.example.com:8443" }, port), "passes");
  assert.equal(answer("POST", { ...cookie, origin: app }, port), "auth.cross_site");
  const { publicUrl: _, ...nothing } = production;
  assert.equal(answer("POST", { ...cookie, origin: app }, nothing), "auth.cross_site");
});

test("RFC 36 rule 19: on the host of a workspace, only that very host is the app's own", () => {
  const sites = { ...production, workspaceHost: "*.Example.com" };
  const cases: [host: string, origin: string, answer: "passes" | "auth.cross_site"][] = [
    ["acme.example.com", "https://acme.example.com", "passes"],
    ["ACME.example.com:443", "https://acme.example.com", "passes"],
    ["acme.example.com:8443", "https://acme.example.com:8443", "passes"],
    // Another customer, and the common address, which a browser calls `same-site` too.
    ["beta.example.com", "https://acme.example.com", "auth.cross_site"],
    ["acme.example.com", app, "auth.cross_site"],
    ["acme.example.com", "http://acme.example.com", "auth.cross_site"],
    ["acme.example.com", "https://acme.example.com:8443", "auth.cross_site"],
    ["acme.example.com:8443", "https://acme.example.com", "auth.cross_site"],
    // The common address fits the pattern, and names no workspace.
    ["app.example.com", app, "passes"],
    ["app.example.com", "https://acme.example.com", "auth.cross_site"],
    // Equal, and still no host of a workspace.
    ["evil.com", "https://evil.com", "auth.cross_site"],
    ["a.b.example.com", "https://a.b.example.com", "auth.cross_site"],
    ["example.com.evil.com", "https://example.com.evil.com", "auth.cross_site"],
    ["example.com", "https://example.com", "auth.cross_site"],
    [".example.com", "https://.example.com", "auth.cross_site"],
    ["evil.com/.example.com", "https://evil.com/.example.com", "auth.cross_site"],
    ["evil/acme.example.com", "https://evil/acme.example.com", "auth.cross_site"],
    ["acmexexample.com", "https://acmexexample.com", "auth.cross_site"],
  ];
  for (const [host, origin, expected] of cases) {
    assert.equal(answer("POST", { ...cookie, host, origin }, sites), expected, `${host} ${origin}`);
  }
  const off = { ...cookie, host: "acme.example.com", origin: "https://acme.example.com" };
  assert.equal(answer("POST", off), "auth.cross_site");
});

test("RFC 36 rule 19: in development, the addresses of this computer count as well, with the port of the app", () => {
  const local = ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"];
  const sites = { signInCookies: ["session"], allowOrigins: [], inDevelopment: local };
  const host = "localhost:3000";
  for (const origin of local) {
    assert.equal(answer("POST", { ...cookie, host, origin }, sites), "passes", origin);
    assert.equal(answer("POST", { ...cookie, host, origin, "sec-fetch-site": "same-site" }, sites), "auth.cross_site");
  }
  for (const origin of ["http://localhost:5173", "http://localhost", "https://localhost:3000", "null"]) {
    assert.equal(answer("POST", { ...cookie, host, origin }, sites), "auth.cross_site", origin);
  }
});

test("RFC 36 rule 20: whoever sends both reads that only one of them may be there", () => {
  const { check } = sitesOf(production);
  assert.deepEqual(check(requestOf("POST", { ...cookie, ...token })), {
    code: "auth.required",
    message: "Send the cookie of a sign-in or a token, and not both.",
  });
  assert.deepEqual(check(requestOf("POST", cookie)), {
    code: "auth.cross_site",
    message: "This request does not come from a page of the app.",
  });
});

test("RFC 36 rule 21: the first question of a browser gets a yes only for an entry of allowOrigins", () => {
  const { preflight } = sitesOf(production);
  const asks = (origin: string, more: Headers = {}) =>
    preflight(requestOf("OPTIONS", { origin, "access-control-request-method": "PATCH", ...more }));
  const yes = {
    "access-control-allow-origin": shop,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "PATCH",
    "access-control-max-age": "600",
    vary: "Origin",
  };
  assert.deepEqual(asks(shop), { status: 204, headers: yes });
  const more = {
    "access-control-request-headers": "content-type,idempotency-key",
    "access-control-request-private-network": "true",
  };
  assert.deepEqual(asks(shop, more), {
    status: 204,
    headers: { ...yes, "access-control-allow-headers": "content-type,idempotency-key" },
  });
  for (const origin of ["https://evil.example.org", "null", "*", "", app, `${shop}.evil.com`, `${shop}/`]) {
    assert.deepEqual(asks(origin, more), { status: 204, headers: {} }, origin);
  }
  const without = requestOf("OPTIONS", { "access-control-request-method": "PATCH" });
  assert.deepEqual(preflight(without), { status: 204, headers: {} });
});

test("RFC 36 rule 21: anything else is no question of a browser", () => {
  const { preflight } = sitesOf(production);
  assert.equal(preflight(requestOf("OPTIONS", { origin: shop })), undefined);
  assert.equal(preflight(requestOf("POST", { origin: shop, "access-control-request-method": "POST" })), undefined);
});

test("RFC 36 rule 21: the answer to a page of allowOrigins names its address, and no other answer does", () => {
  const { headersFor } = sitesOf({ ...production, allowOrigins: [`${shop}:443`, "http://localhost:5173"] });
  for (const origin of [shop, "http://localhost:5173"]) {
    assert.deepEqual(headersFor(requestOf("GET", { origin })), {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      vary: "Origin",
    });
  }
  for (const headers of [{}, { origin: app }, { origin: "null" }, { origin: `${shop}:443` }]) {
    assert.deepEqual(headersFor(requestOf("GET", headers)), {});
  }
});
