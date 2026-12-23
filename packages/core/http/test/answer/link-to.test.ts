import assert from "node:assert/strict";
import { test } from "node:test";
import { makeLinkTo } from "../../src/answer/answer.ts";
import { readAddress } from "../../src/request/address.ts";

const linkTo = makeLinkTo({ edge: ["api"] });
const inAcme = makeLinkTo({ edge: ["hooks", "in"], workspace: "acme" });

test("RFC 36 linkTo: a path from the root, below the address of the edge, with /w/<name> if the request had it", () => {
  assert.equal(linkTo([]), "/api");
  assert.equal(linkTo(["ticket"]), "/api/ticket");
  assert.equal(linkTo(["ticket", "0193a1c0", "close"]), "/api/ticket/0193a1c0/close");
  assert.equal(inAcme([]), "/w/acme/hooks/in");
  assert.equal(inAcme(["ticket"], "after=k3"), "/w/acme/hooks/in/ticket?after=k3");
});

test("RFC 36 linkTo: the app reads the same parts back from the link", () => {
  const written = {
    "a b": "/api/a%20b",
    "50%": "/api/50%25",
    "%2F": "/api/%252F",
    "a?b#c": "/api/a%3Fb%23c",
    é: "/api/%C3%A9",
    "🎫": "/api/%F0%9F%8E%AB",
    "...": "/api/...",
  };
  for (const [part, link] of Object.entries(written)) {
    assert.equal(linkTo([part]), link);
    assert.deepEqual(readAddress(link), { ok: true, path: ["api", part], query: [] });
  }
});

test("RFC 36 rule 7 and linkTo: a part that no request can have makes no link", () => {
  for (const part of ["", ".", "..", "a/b", "../admin", "a\\b", "a\r\nb", "\0"]) {
    assert.throws(() => linkTo(["ticket", part]), TypeError, JSON.stringify(part));
  }
  // Half a letter cannot be encoded at all.
  assert.throws(() => linkTo(["ticket", "\ud800"]), URIError);
});

test("RFC 36 linkTo: the query stands as it was given, and nothing in it can end the header or the link", () => {
  const query = "filter[status]=open&filter[status]=a%20b&sort=-id&after=k%2B3";
  assert.equal(linkTo(["ticket"], query), `/api/ticket?${query}`);
  assert.equal(linkTo(["ticket"], ""), "/api/ticket");
  for (const wrong of ["a=b\r\nSet-Cookie: s=1", "a=b c", "a=é", "a=%", "a=b#c"]) {
    assert.throws(() => linkTo(["ticket"], wrong), TypeError, JSON.stringify(wrong));
  }
});
