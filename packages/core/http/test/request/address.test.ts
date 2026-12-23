import assert from "node:assert/strict";
import { test } from "node:test";
import { readAddress } from "../../src/request/address.ts";

const refused = (address: string, where: string) =>
  assert.deepEqual(readAddress(address), { ok: false, where }, JSON.stringify(address));

test("RFC 36 rules 7 and 27: an address gives its parts, each decoded once", () => {
  const cases: [address: string, path: string[]][] = [
    ["/", []],
    ["/?a=1", []],
    ["/api/ping", ["api", "ping"]],
    ["/w/acme/API/a%20b+c", ["w", "acme", "API", "a b+c"]],
    ["/caf%C3%A9/%F0%9F%8E%AB", ["café", "🎫"]],
    ["/%252e%252e/%252f/%2500", ["%2e%2e", "%2f", "%00"]],
    ["/.ready", [".ready"]],
    ["/.../..a/a;b=c/%23/%3F", ["...", "..a", "a;b=c", "#", "?"]],
    ["/__proto__/constructor", ["__proto__", "constructor"]],
    // Never the address in front of the #.
    ["/api/ping#x", ["api", "ping#x"]],
    ["/api/ping#?a=1", ["api", "ping#"]],
  ];
  for (const [address, path] of cases) {
    const read = readAddress(address);
    assert.deepEqual(read.ok && read.path, path, address);
  }
});

test("RFC 36 rule 7: an address that does not begin with / is refused", () => {
  for (const address of ["", "*", "api/ping", "http://example.com/api/ping", "example.com:443", "?a=1", "\\api"]) {
    refused(address, "address");
  }
});

test("RFC 36 rule 7: a part that two readers could take for something else is refused, with its place", () => {
  const empty = ["//", "//evil.example.com/api", "/api//ping", "/api/ping/", "/api/ping/?a=1"];
  const places = [1, 1, 2, 3, 3];
  empty.forEach((address, index) => {
    refused(address, `address, part ${places[index]}`);
  });
  const parts = [
    ...[".", "..", "%2e", "%2E", "%2e%2e", "%2E%2E", ".%2e", "%2e.", "%2E%2e"],
    ...["a%2fb", "%2F", "a%5cb", "%5C", "a\\b", "..\\"],
    ...["%00", "a%0d%0ab", "%1F", "%7f", "\u007f", "%C2%85"],
    ...["%", "%z", "%zz", "%2", "%ff", "%C3", "%C0%AE", "%ED%A0%80"],
  ];
  for (const part of parts) {
    refused(`/api/${part}`, "address, part 2");
    refused(`/${part}/ping?a=1`, "address, part 1");
  }
});

test("RFC 36 rule 7: what has to be written with % in an address is refused without it", () => {
  // Node.js hands on each byte as one character. A program in front may read them as UTF-8.
  for (const text of ["caf\u00c3\u00a9", "a b", "a\u0000"]) {
    refused(`/api/${text}`, "address, part 2");
    refused(`/api?a=${text}`, "address, behind the ?");
  }
});

test("RFC 36 rule 27: the names and values behind the ? in their order, also one that stands twice", () => {
  const cases: [text: string, query: [string, string][]][] = [
    ["", []],
    ["?", []],
    ["?a", [["a", ""]]],
    ["?a=", [["a", ""]]],
    ["?=b", [["", "b"]]],
    [
      "?a&&b&",
      [
        ["a", ""],
        ["b", ""],
      ],
    ],
    [
      "?b=2&a=1&b=1",
      [
        ["b", "2"],
        ["a", "1"],
        ["b", "1"],
      ],
    ],
    ["?a+b=c+d%2Be", [["a b", "c d+e"]]],
    ["?a=b=c?d/../e", [["a", "b=c?d/../e"]]],
    ["?a%3Db%26=%252e", [["a=b&", "%2e"]]],
    ["?a=1=2#b", [["a", "1=2#b"]]],
    ["?__proto__=1", [["__proto__", "1"]]],
  ];
  for (const [text, query] of cases) {
    assert.deepEqual(readAddress(`/api${text}`), { ok: true, path: ["api"], query }, text);
  }
});

test("RFC 36 rule 7: a name or value behind the ? that cannot be decoded is refused", () => {
  for (const text of ["a=%zz", "%zz=a", "a=1&b=%", "a=%ff", "a=%C0%AE"]) {
    refused(`/api?${text}`, "address, behind the ?");
  }
});
