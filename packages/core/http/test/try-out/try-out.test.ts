import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { readRequest } from "../../src/request/request.ts";
import { makeIsStranger, makeLink } from "../../src/try-out/try-out.ts";

/** One start of an app. `path` is the one of its link, and `cookie` what a browser sends after opening it. */
function start(port = 3000, allowOrigins: readonly string[] = []) {
  const link = makeLink(port, allowOrigins);
  const look = makeIsStranger({ port, allowOrigins, link });
  const path = /\/\.try\/[\w-]+$/m.exec(link.window())?.[0] ?? assert.fail(link.window());
  const cookie = link.answer().headers["set-cookie"]?.split(";")[0] ?? assert.fail();
  const visit = (headers: Readonly<Record<string, string>>, url = "/", method = "GET") => {
    const read = readRequest({ method, url, rawHeaders: Object.entries(headers).flat() });
    return read.ok ? look(read.request) : assert.fail(read.where);
  };
  return { link, path, cookie, visit };
}
const host = "localhost:3000";

test("RFC 31 rules 13 and 14: the link gives a cookie for this app alone, and leads to /", () => {
  const { link, path, visit } = start();
  assert.match(path, /^\/\.try\/[\w-]{43}$/);
  assert.equal(
    link.window(),
    "This app runs in development. It answers only this computer, and only through this link:\n" +
      `  http://localhost:3000${path}`,
  );
  const { status, headers } = link.answer();
  assert.deepEqual([status, headers.location, Object.keys(headers).length], [303, "/", 2]);
  assert.match(headers["set-cookie"] ?? "", /^try-3000=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);
  for (const name of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
    assert.equal(visit({ host: name }, path), "opens", name);
  }
  // It holds until the process ends.
  assert.equal(visit({ host }, path), "opens");
});

test("RFC 31 rule 13: only the whole link opens the app", () => {
  const { path, cookie, visit } = start();
  const secretOfCookie = cookie.split("=")[1];
  for (const wrong of [
    path.slice(0, -1),
    `${path}A`,
    `${path}/x`,
    "/.try",
    `/.try/${secretOfCookie}`,
    `/x${path}`,
    path.replace(".try", "try"),
  ]) {
    assert.equal(visit({ host }, wrong), "without_cookie", wrong);
  }
  assert.equal(visit({ host }, path, "POST"), "without_cookie");
  assert.equal(visit({ host }, start().path), "without_cookie");
  assert.equal(visit({ host: "evil.example:3000" }, path), "stranger");
  assert.equal(visit({ host, origin: "https://evil.example" }, path), "foreign_page");
  assert.equal(visit({ host: "evil.example:3000", origin: "https://evil.example" }, path), "stranger");
});

test("RFC 31 rules 14 and 15: whoever has the cookie of this start goes on, and nobody else", () => {
  const { path, cookie, visit } = start();
  assert.equal(visit({ host, cookie }), "known");
  assert.equal(visit({ host, cookie: `a=b; ${cookie}` }, "/api/ticket", "POST"), "known");
  // A browser sends the cookies of all ports.
  const ofOtherPort = start(3001).cookie;
  assert.equal(visit({ host, cookie: ofOtherPort }), "without_cookie");
  assert.equal(visit({ host, cookie: `${ofOtherPort}; ${cookie}` }), "known");
  const [name, value = ""] = cookie.split("=");
  const wrong = {
    none: "a=b",
    "an earlier start": start().cookie,
    "another port": `try-3001=${value}`,
    "the secret of the link": `${name}=${path.slice("/.try/".length)}`,
    "a part": cookie.slice(0, -1),
    empty: `${name}=`,
  };
  assert.equal(visit({ host }), "without_cookie");
  for (const [what, sent] of Object.entries(wrong)) {
    assert.equal(visit({ host, cookie: sent }), "without_cookie", what);
  }
});

test("RFC 31 rule 16: under another name than the three it is a stranger, also with the cookie", () => {
  const { cookie, visit } = start();
  for (const own of ["localhost:3000", "LocalHost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
    assert.equal(visit({ host: own, cookie }), "known", own);
  }
  const foreign = ["evil.example:3000", "localhost.evil.example:3000", "localhost", "localhost:3001", "::1:3000"];
  for (const other of [...foreign, "127.0.0.2:3000", "127.1:3000", "localhost.:3000", "x@localhost:3000", ""]) {
    assert.equal(visit({ host: other, cookie }), "stranger", other);
  }
  assert.equal(visit({ cookie }), "stranger");
});

test("RFC 31 rule 16: port 80 may be left out, and no other", () => {
  const { link, path, cookie, visit } = start(80);
  assert.ok(link.window().endsWith(`  http://localhost${path}`));
  for (const own of ["localhost", "localhost:80", "[::1]", "127.0.0.1"]) {
    assert.equal(visit({ host: own, cookie, origin: "http://localhost" }), "known", own);
  }
  assert.equal(visit({ host: "localhost:3000", cookie }), "stranger");
});

test("RFC 31 rule 17: a page of another address is a stranger, unless it is named", () => {
  const { cookie, visit } = start(3000, ["http://localhost:5173/"]);
  for (const origin of [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
    "http://localhost:5173",
  ]) {
    assert.equal(visit({ host, origin, cookie }), "known", origin);
    assert.equal(visit({ host, origin }), "without_cookie", origin);
  }
  const foreign = ["null", "", "https://localhost:3000", "http://localhost:5174", "http://127.0.0.1:5173"];
  for (const origin of [...foreign, "http://localhost", "http://localhost:3000.evil.example", "https://evil.example"]) {
    assert.equal(visit({ host, origin, cookie }), "foreign_page", origin);
  }
});

test("RFC 31 rule 17: the window says which link a page with another name needs", () => {
  const { link, path } = start(3000, ["http://localhost:5173", "http://127.0.0.1:5173", "https://shop.example.com"]);
  assert.deepEqual(link.window().split("\n").slice(2), [
    "For the page at http://127.0.0.1:5173, open the link with the same name:",
    `  http://127.0.0.1:3000${path}`,
    "For the page at https://shop.example.com, no link works: a browser takes it for another website.",
  ]);
});

test("RFC 31 rule 13: printed or logged, a link shows neither its secret nor the cookie", () => {
  const { link, path, cookie } = start();
  const printed = inspect(link, { depth: 9, showHidden: true }) + JSON.stringify(link) + String(link);
  assert.ok(!printed.includes(path.slice("/.try/".length)));
  assert.ok(!printed.includes(cookie.split("=")[1] ?? assert.fail()));
});

test("(S) RFC 55 rule 25: a link from before is taken as it is, and one that could be guessed gives new secrets", () => {
  const [link, cookie] = ["l".repeat(43), "c".repeat(43)];
  const secretsOf = (given: { readonly link: string; readonly cookie: string }) => {
    const made = makeLink(3000, [], given);
    const [, shown] = /\/\.try\/(\S+)/u.exec(made.window()) ?? [];
    const [, set] = /^try-3000=([^;]+);/u.exec(made.answer().headers["set-cookie"] ?? "") ?? [];
    return [shown, set];
  };
  assert.deepEqual(secretsOf({ link, cookie }), [link, cookie]);
  const missing = JSON.parse("{}");
  for (const wrong of [
    missing,
    { ...missing, link },
    { link: "", cookie },
    { link, cookie: "short" },
    { link: `${link}l`, cookie },
    { link, cookie: `${cookie.slice(1)};` },
    { link, cookie: link },
  ]) {
    const [first = "", second = ""] = secretsOf(wrong);
    assert.match(`${first} ${second}`, /^[\w-]{43} [\w-]{43}$/u, JSON.stringify(wrong));
    assert.ok(![link, cookie].includes(first) && ![link, cookie].includes(second) && first !== second);
  }
});
