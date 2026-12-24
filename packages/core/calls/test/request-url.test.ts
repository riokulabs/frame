import assert from "node:assert/strict";
import { test } from "node:test";
import { pathBehind, readAddress } from "../src/request-url.ts";

const at = (address: string) => {
  const url = readAddress(address);
  assert.ok(url, address);
  return url;
};

test("RFC 48 rule 5: an address has a scheme, a host, perhaps a port and a path", () => {
  const right = {
    "https://shop.example.com": "https://shop.example.com/",
    "http://shop.example.com:8080/api/v1/": "http://shop.example.com:8080/api/v1/",
    "HTTPS://Shop.Example.com/A@b": "https://shop.example.com/A@b",
    "https://[2003::1]:8443/api": "https://[2003::1]:8443/api",
    // Other ways to write a number of IPv4. The guard gets to see the usual one.
    "https://0x7f.1": "https://127.0.0.1/",
    "https://2130706433/a": "https://127.0.0.1/a",
    "https://[::ffff:127.0.0.1]": "https://[::ffff:7f00:1]/",
  };
  for (const [text, read] of Object.entries(right)) {
    assert.equal(at(text).href, read);
  }
  const wrong = [
    ...["", "shop.example.com", "ftp://shop.example.com", "https:/shop.example.com", "https:shop.example.com"],
    ...["https://", "https:///api", "https://shop.example.com:99999", "https://shop.example.com:x"],
    ...["https://user@shop.example.com", "https://user:word@shop.example.com", "https://@shop.example.com"],
    ...["https://shop.example.com?", "https://shop.example.com/a?b=1", "https://shop.example.com#", "https://a/b#c"],
    ...["https://shop.example.com\\a", "https://shop.example.com/a\\b", "https://shop.example.com/\n", "https://a b/"],
    ...[
      " https://shop.example.com",
      "https://shop.example.com ",
      "https://shop.example.com/a\tb",
      "https://10.0.0.999",
    ],
  ];
  for (const text of wrong) {
    assert.equal(readAddress(text), undefined, JSON.stringify(text));
  }
});

test("RFC 48 rule 15: the path goes behind that of the address", () => {
  const behind = (address: string, path = "/orders/17") => pathBehind(at(address), { path });
  assert.equal(behind("https://a.example.com/api"), "/api/orders/17");
  assert.equal(behind("https://a.example.com/api/"), "/api/orders/17");
  assert.equal(behind("https://a.example.com"), "/orders/17");
  assert.equal(behind("https://a.example.com/"), "/orders/17");
  assert.equal(behind("https://a.example.com/api", "/"), "/api/");
  assert.equal(behind("https://a.example.com/api", "/orders/"), "/api/orders/");
  assert.equal(behind("https://a.example.com", '/größe und "mehr"/a%2Fb'), "/gr%C3%B6%C3%9Fe%20und%20%22mehr%22/a%2Fb");
});

test("RFC 48 rule 15: a value is encoded but for letters, digits and four signs", () => {
  const address = at("https://a.example.com");
  const withValue = (id: string | number) => pathBehind(address, { path: "/a/{id}/b", values: { id } });
  const values: [string | number, string][] = [
    ["AZaz09-_.~", "AZaz09-_.~"],
    [17, "17"],
    [-1.5, "-1.5"],
    ["a/b", "a%2Fb"],
    ["\\", "%5C"],
    ["?", "%3F"],
    ["#", "%23"],
    ["!*'()", "%21%2A%27%28%29"],
    ["é€😀", "%C3%A9%E2%82%AC%F0%9F%98%80"],
    ["\r\n", "%0D%0A"],
    ["{id}", "%7Bid%7D"],
    ["$&", "%24%26"],
    ["...", "..."],
    // Encoded once more, so nobody reads it as `..`.
    ["%2e%2e", "%252e%252e"],
    [".%2E", ".%252E"],
  ];
  for (const [value, encoded] of values) {
    assert.equal(withValue(value), `/a/${encoded}/b`, JSON.stringify(value));
  }
  assert.equal(pathBehind(address, { path: "/{a}-{b}/{a}", values: { a: 1, b: "x" } }), "/1-x/1");
});

test("RFC 48 rule 16: (S) no value and no path leads out of its place", () => {
  const address = at("https://a.example.com/api");
  for (const id of ["", ".", ".."]) {
    for (const path of ["/a/{id}/b", "/a/{id}", "/a/x{id}"]) {
      assert.equal(pathBehind(address, { path, values: { id } }), undefined, `${path} ${id}`);
    }
  }
  const parts = [".", "..", "%2e", "%2E", "%2e%2e", ".%2E", "%2e.", "", "a\\b", "\\", "a?b", "a#b"];
  for (const path of parts.flatMap((part) => [`/${part}/a`, `/a/${part}/b`])) {
    assert.equal(pathBehind(address, { path }), undefined, path);
  }
  for (const path of ["/..", "/a/..", "/a/.", "/a/%2e%2E", "/a?", "/a#", "/a//", "//evil.example.com/a"]) {
    assert.equal(pathBehind(address, { path }), undefined, path);
  }
  // Put together from a part of the path and a value.
  const together = { "/%2{x}/a": "e", "/.%2{x}/a": "E", "/%{x}%2e/a": "2e" };
  for (const [path, x] of Object.entries(together)) {
    assert.equal(pathBehind(address, { path, values: { x } }), undefined, path);
  }
});
