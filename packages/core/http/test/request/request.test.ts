import assert from "node:assert/strict";
import { test } from "node:test";
import { readRequest } from "../../src/request/request.ts";

const reading = (rawHeaders: readonly string[], url = "/api/ping", method = "POST") =>
  readRequest({ method, url, rawHeaders });
function read(...given: Parameters<typeof reading>) {
  const outcome = reading(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.request;
}

test("RFC 36 rule 27: an edge gets the method, the parts, the names behind the ?, and the headers in lowercase", () => {
  const { method, path, query, headers } = read(
    ["Host", "example.com", "Idempotency-Key", "k1", "If-Match", '"3"'],
    "/api/ping?a=1",
    "QUERY",
  );
  assert.deepEqual({ method, path, query }, { method: "QUERY", path: ["api", "ping"], query: [["a", "1"]] });
  assert.deepEqual({ ...headers }, { host: "example.com", "idempotency-key": "k1", "if-match": '"3"' });
});

test("RFC 36 rule 7: a header that says one thing may not stand twice, in whatever capitals and also with one value", () => {
  const once = ["Host", "Authorization", "Content-Type", "Idempotency-Key", "If-Match", "Origin", "X-Workspace"];
  for (const name of once) {
    for (const again of [name, name.toLowerCase(), name.toUpperCase()]) {
      for (const [first, second] of [
        ["a", "a"],
        ["a", "b"],
        ["", "b"],
      ] as const) {
        assert.deepEqual(
          reading([name, first, "Accept", "x", again, second]),
          { ok: false, code: "request.invalid", where: `header ${name.toLowerCase()}` },
          `${name} ${first} ${again} ${second}`,
        );
      }
    }
    assert.equal(reading([name, "a", `${name}-2`, "b"]).ok, true, name);
  }
});

test("RFC 36 rule 7: a wrong address is refused with its place, and without what stood there", () => {
  const where = (url: string) => reading([], url);
  assert.deepEqual(where("/api/xyzzy%2f"), { ok: false, code: "request.invalid", where: "address, part 2" });
  assert.deepEqual(where("/a?xyzzy=%zz"), { ok: false, code: "request.invalid", where: "address, behind the ?" });
});

test("RFC 9110 section 5.3: any other header that stands twice is one list, in the order it came", () => {
  const { headers } = read([
    "Accept",
    "text/html",
    "Sec-Fetch-Site",
    "same-origin",
    "X-A",
    "1",
    "ACCEPT",
    "text/plain;q=0.5",
    "sec-fetch-site",
    "cross-site",
  ]);
  assert.deepEqual(
    { ...headers },
    { accept: "text/html, text/plain;q=0.5", "x-a": "1", "sec-fetch-site": "same-origin, cross-site" },
  );
});

test("RFC 36 rule 27: the cookie, the token and the workspace do not reach the edge, and the checks have them", () => {
  const request = read([
    "Cookie",
    "a=1",
    "AUTHORIZATION",
    "Bearer t",
    "X-Workspace",
    "acme",
    "cookie",
    "b=2",
    "A",
    "b",
  ]);
  assert.deepEqual({ ...request.headers }, { a: "b" });
  assert.deepEqual(
    [...request.received],
    [
      ["cookie", "a=1; b=2"],
      ["authorization", "Bearer t"],
      ["x-workspace", "acme"],
      ["a", "b"],
    ],
  );
});

test("RFC 36 rules 18 and 22: the cookies are read once for everybody, each as it came and in its order", () => {
  const cases: [sent: string[], cookies: [string, string][]][] = [
    [[], []],
    [["", " ; ;"], []],
    [
      ["a=1; s=2", "s=3"],
      [
        ["a", "1"],
        ["s", "2"],
        ["s", "3"],
      ],
    ],
    [
      ["a=1;s=2;\t s  =  3 "],
      [
        ["a", "1"],
        ["s", "2"],
        ["s", "3"],
      ],
    ],
    [
      ['s="a b"; t=%3D=='],
      [
        ["s", '"a b"'],
        ["t", "%3D=="],
      ],
    ],
    [
      ["sid; =t; S=1"],
      [
        ["", "sid"],
        ["", "t"],
        ["S", "1"],
      ],
    ],
    [["__proto__=1"], [["__proto__", "1"]]],
  ];
  for (const [sent, cookies] of cases) {
    assert.deepEqual(read(sent.flatMap((text) => ["Cookie", text])).cookies, cookies, sent.join(" | "));
  }
});

test("RFC 6265 section 5.2: only a space and a tab around a name are no part of it, so nobody can hide `__Host-` behind others", () => {
  // A browser protects names that begin with `__Host-`. In front of these it does not see that beginning.
  for (const other of ["\u00a0", "\u0085", "\u000b", "\u000c", "\ufeff", "\u2003"]) {
    const cookies = read([
      "Cookie",
      `a=1; ${other}__Host-s=x; __Host-s${other}=y; __Host-s= \t${other}z${other} `,
    ]).cookies;
    assert.deepEqual(cookies, [
      ["a", "1"],
      [`${other}__Host-s`, "x"],
      [`__Host-s${other}`, "y"],
      ["__Host-s", `${other}z${other}`],
    ]);
  }
});

test("RFC 36 rule 27: a header with a name that every object has is a header, and no other is there", () => {
  const { headers } = read(["__proto__", "x", "constructor", "y"]);
  assert.deepEqual(Object.entries(headers), [
    ["__proto__", "x"],
    ["constructor", "y"],
  ]);
  const none = read([]).headers;
  for (const name of ["__proto__", "constructor", "toString"]) {
    assert.equal(none[name], undefined, name);
  }
});

test("RFC 36 rule 23: a token comes from Authorization with Bearer alone, never from the address", () => {
  const bearer = (value: string) => read(["Authorization", value]).bearer;
  for (const value of ["Bearer abc.DEF-1_~+/==", "bearer abc.DEF-1_~+/==", "BEARER  abc.DEF-1_~+/=="]) {
    assert.equal(bearer(value), "abc.DEF-1_~+/==", value);
  }
  for (const value of ["", "Bearer", "Bearer ", "Bearer a b", "Bearer a, Bearer b", "Basic YTpi", "abc", "XBearer a"]) {
    assert.equal(bearer(value), undefined, value);
  }
  const url = "/api/ping?access_token=abc&authorization=Bearer+abc&token=abc";
  assert.equal(read(["X-Authorization", "Bearer abc", "Cookie", "authorization=Bearer abc"], url).bearer, undefined);
});
