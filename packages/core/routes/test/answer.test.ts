// What the code of a route returns, and what is sent for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { html, redirect, reply } from "@unpublished/contracts";
import { routeAnswerFrom } from "../src/answer.ts";

test("(S) redirect stays in the app, however an address of another website is written", () => {
  const outside = [
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "\t//evil.example",
    "/\n/evil.example",
    "https:evil.example",
    "https://evil.example",
    "///evil.example",
    "/a/..//evil.example",
    "/%2e%2e//evil.example",
    "javascript:alert(1)",
    "evil.example",
    "",
    "/ok\r\nSet-Cookie: a=b",
  ];
  for (const to of outside) {
    assert.throws(() => routeAnswerFrom(redirect(to)), TypeError, JSON.stringify(to));
  }
  const inside = routeAnswerFrom(redirect("/projects/é?next=//evil.example#top"));
  assert.deepEqual(inside, { status: 303, headers: { location: "/projects/%C3%A9?next=//evil.example#top" } });
  for (const to of [
    "javascript:alert(1)",
    "data:text/html,x",
    "//evil.example",
    "/projects",
    "https://a.example/\r\nX: y",
  ]) {
    assert.throws(() => routeAnswerFrom(redirect(to, { outside: true })), TypeError, JSON.stringify(to));
  }
  const { status, headers } = routeAnswerFrom(redirect("https://pay.example/7", { outside: true, status: 307 }));
  assert.deepEqual([status, headers], [307, { location: "https://pay.example/7" }]);
});

test("(S) html escapes each value, and only what html made stays as it is", () => {
  const evil = `<script>"&'</script>`;
  const escaped = "&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;";
  const rows = [1, evil].map((cell) => html`<td>${cell}</td>`);
  const page = html`<p title="${evil}">${rows}${undefined}${null}${JSON.parse('{"markup":"<b>"}')}</p>`;
  assert.equal(page.markup, `<p title="${escaped}"><td>1</td><td>${escaped}</td>[object Object]</p>`);
  assert.equal(html`${{ toString: () => "<b>" }}`.markup, "&lt;b&gt;");
});

test("(S) whatever a browser shows as a page may run no script, unless the route says so itself", () => {
  const policyOf = (value: unknown) => routeAnswerFrom(value).headers["content-security-policy"];
  const withType = (type: string) => ({ headers: { "Content-Type": type } });
  const none = "script-src 'none'; object-src 'none'; base-uri 'none'";
  assert.equal(policyOf(html`<p>`), none);
  assert.equal(policyOf(reply(html`<p>`, { status: 500, headers: { "X-A": "b" } })), none);
  for (const type of [
    "TEXT/HTML; charset=utf-8",
    "application/xhtml+xml",
    "image/svg+xml",
    "application/xml",
    "text/xml",
  ]) {
    assert.equal(policyOf(reply("<p>", withType(type))), none, type);
    assert.equal(policyOf(new Response("<p>", withType(type))), none, type);
  }
  const own = { "content-type": "text/html", "Content-Security-Policy": "script-src 'self'" };
  assert.equal(policyOf(reply("<p>", { headers: own })), "script-src 'self'");
  assert.equal(policyOf({ plain: "<p>" }), undefined);
});

test("reply and Response say the status and the headers, and an answer that cannot be sent is refused", async () => {
  const cookies = ["a=1", "b=2"];
  assert.deepEqual(routeAnswerFrom(reply({ id: 7 }, { status: 201, headers: { "Set-Cookie": cookies } })), {
    status: 201,
    headers: { "content-type": "application/json", "set-cookie": cookies },
    body: '{"id":7}',
  });
  const { body, ...sent } = routeAnswerFrom(new Response(new Uint8Array([1, 2]), { status: 202 }));
  assert.deepEqual(sent, { status: 202, headers: { "content-type": "application/octet-stream" } });
  assert.deepEqual(await new Response(body ?? null).bytes(), new Uint8Array([1, 2]));
  const used = new Response("read");
  await used.text();
  for (const wrong of [used, reply(1, { status: 204 }), reply(redirect("/a")), () => 1, { count: 1n }]) {
    assert.throws(() => routeAnswerFrom(wrong), TypeError);
  }
});
