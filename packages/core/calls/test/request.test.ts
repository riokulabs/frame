import assert from "node:assert/strict";
import { test } from "node:test";
import type { CallRequest } from "@unpublished/contracts";
import { readRequest } from "../src/request.ts";

const read = (request: unknown) => readRequest(request as CallRequest, "authorization");
const marked = "hunter2";

test("RFC 48 rule 13: what goes out for a request", () => {
  assert.deepEqual(read({ path: "/a" }), {
    ...{ method: "GET", path: "/a", values: {}, search: "", headers: {}, body: undefined },
  });
  const query = { text: "a b&c=d+é", count: 3, open: false, tag: ["x", 2, true], none: [] };
  assert.equal(
    read({ path: "/a", query }).search,
    "?text=a%20b%26c%3Dd%2B%C3%A9&count=3&open=false&tag=x&tag=2&tag=true",
  );
  assert.equal(read({ path: "/a", query: { "a&b": "" } }).search, "?a%26b=");
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
    assert.equal(read({ path: "/a", method }).method, method);
  }
});

test("RFC 48 rule 13: a body is JSON, a text or bytes", () => {
  const json = read({ path: "/a", method: "POST", json: { name: "Zoë", list: [1, null] } });
  assert.equal(json.body?.toString(), '{"name":"Zoë","list":[1,null]}');
  assert.deepEqual(json.headers, { "content-type": "application/json" });
  assert.equal(read({ path: "/a", json: null }).body?.toString(), "null");
  const own = read({ path: "/a", json: 1, headers: { "Content-Type": "application/vnd.shop+json" } });
  assert.deepEqual(own.headers, { "content-type": "application/vnd.shop+json" });

  const text = read({ path: "/a", body: "Zoë" });
  assert.deepEqual([text.body?.toString(), text.headers], ["Zoë", {}]);
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const { body } = read({ path: "/a", body: bytes.subarray(1, 3) });
  bytes.fill(9);
  assert.deepEqual(body, Buffer.from([2, 3])); // What the code changes later does not go out.
});

/** What is wrong, the part that the error names. */
const mistakes: Record<string, [request: unknown, part: string]> = {
  "no object": [undefined, "The request"],
  "an unknown part": [{ path: "/a", timeout: marked }, '"timeout"'],
  "another method": [{ path: "/a", method: marked }, '"method"'],
  "a method in small letters": [{ path: "/a", method: "get" }, '"method"'],
  "no path": [{}, '"path"'],
  "a path without / at the beginning": [{ path: marked }, '"path"'],
  "a path with a line break": [{ path: `/.\n./${marked}` }, '"path"'],
  "a path with half a character": [{ path: `/\ud800${marked}` }, '"path"'],
  "a place without a value": [{ path: "/{order}", values: { other: marked } }, '"order"'],
  "a place with a name that every object has": [{ path: "/{constructor}", values: {} }, '"constructor"'],
  "a place that does not end": [{ path: "/{order", values: { order: marked } }, '"path"'],
  "values that are no object": [{ path: "/a", values: marked }, '"values"'],
  "a value of another kind": [{ path: "/{order}", values: { order: [marked] } }, '"order"'],
  "a value that is no number": [{ path: "/{order}", values: { order: Number.NaN } }, '"order"'],
  "half a character as a value": [{ path: "/{order}", values: { order: `${marked}\ud800` } }, '"order"'],
  "a query that is no object": [{ path: "/a", query: marked }, '"query"'],
  "a query with an object": [{ path: "/a", query: { q: { marked } } }, '"q"'],
  "a query with nothing": [{ path: "/a", query: { q: undefined } }, '"q"'],
  "a list in a list": [{ path: "/a", query: { q: [[marked]] } }, '"q"'],
  "headers that are no object": [{ path: "/a", headers: [marked] }, '"headers"'],
  "a header that is no text": [{ path: "/a", headers: { "x-a": 1 } }, '"x-a"'],
  "(S) a line break in a header": [{ path: "/a", headers: { "x-a": `${marked}\r\nhost: b` } }, '"x-a"'],
  "a sign that no header takes": [{ path: "/a", headers: { "x-a": `${marked}€` } }, '"x-a"'],
  "(S) a line break in the name of a header": [{ path: "/a", headers: { [`${marked}\r\nhost`]: "b" } }, '"headers"'],
  "the same header twice": [{ path: "/a", headers: { "X-A": marked, "x-a": marked } }, '"x-a"'],
  "json and body": [{ path: "/a", json: marked, body: marked }, '"json" and "body"'],
  "json that is nothing": [{ path: "/a", json: undefined }, '"json"'],
  "json that JSON cannot hold": [{ path: "/a", json: { [marked]: 1n } }, '"json"'],
  "a body of another kind": [{ path: "/a", body: { marked } }, '"body"'],
};
for (const [name, [request, part]] of Object.entries(mistakes)) {
  test(`RFC 48 rule 17: ${name} is a mistake of the code, and the error does not show the value`, () => {
    assert.throws(
      () => read(request),
      (error: unknown) => {
        assert.ok(error instanceof TypeError);
        assert.ok(error.message.includes(part), error.message);
        assert.doesNotMatch(error.message, new RegExp(marked, "u"));
        assert.equal(error.cause, undefined);
        return true;
      },
    );
  });
}

test("RFC 48 rule 14: (S) the code cannot set the header of the secret, or one of the connection", () => {
  const connection = [
    "host",
    "connection",
    "content-length",
    "transfer-encoding",
    "upgrade",
    "expect",
    "te",
    "trailer",
  ];
  for (const name of [...connection, "accept-encoding", "proxy-authorization", "proxy-x", "Authorization", "HOST"]) {
    assert.throws(() => read({ path: "/a", headers: { [name]: marked } }), {
      ...{ name: "TypeError", message: `The header "${name.toLowerCase()}" cannot be set.` },
    });
  }
  assert.deepEqual(readRequest({ path: "/a", headers: { Authorization: "b" } }).headers, { authorization: "b" });
  assert.throws(() => readRequest({ path: "/a", headers: { "x-key": "b" } }, "X-Key"), TypeError);
});
