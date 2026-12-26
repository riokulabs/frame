// What the code of a route returns, and what is sent for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { html, redirect, reply } from "@unpublished/contracts";
import { linkToWith, routeAnswerFrom, UnsendableAnswer } from "../src/answer.ts";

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

test("a redirect stays in the company of the request, and one that names a company or another website stays as it is", () => {
  const to = (...given: Parameters<typeof redirect>) =>
    routeAnswerFrom(redirect(...given), "/w/acme").headers["location"];
  assert.deepEqual(
    [to("/projects/7?a=1#top"), to("/"), to("/w/birch/projects"), to("https://pay.example/7", { outside: true })],
    ["/w/acme/projects/7?a=1#top", "/w/acme", "/w/birch/projects", "https://pay.example/7"],
  );
});

test("(S) linkTo takes only a path of the app", () => {
  const linkTo = linkToWith({ before: "", linkTo: (path) => `https://app.example.com${path}` });
  assert.equal(linkTo("/projects/é"), "https://app.example.com/projects/%C3%A9");
  for (const wrong of [
    "//evil.example",
    "https://evil.example",
    "projects",
    "/ok\r\nX: y",
    ".evil.example",
    undefined,
  ]) {
    assert.throws(() => linkTo(wrong as string), { name: "TypeError", message: /no path of the app/u }, String(wrong));
  }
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
  // A browser takes the last type that it knows, and more of them are pages than anybody lists.
  const twice = new Response("<p>");
  twice.headers.append("content-type", "text/html");
  const types = { "content-type": ["text/plain", "text/html"] };
  for (const one of [twice, reply("<p>", { headers: types })]) {
    assert.equal(policyOf(one), none);
  }
  for (const type of [
    "text/html,x",
    "text/plain;a=b,text/html",
    "text/xsl",
    "multipart/x-mixed-replace;boundary=a",
    "a/b",
    "video/a+xml",
  ]) {
    assert.equal(policyOf(reply("<p>", withType(type))), none, type);
  }
  for (const type of ["text/plain; charset=utf-8", "IMAGE/PNG", "application/pdf"]) {
    assert.equal(policyOf(reply("<p>", withType(type))), undefined, type);
  }
  const own = { "content-type": "text/html", "Content-Security-Policy": "script-src 'self'" };
  assert.equal(policyOf(reply("<p>", { headers: own })), "script-src 'self'");
  assert.equal(policyOf({ plain: "<p>" }), undefined);
});

test("(S) of what another server answered, only what describes its body is passed on", () => {
  const passed = { "content-type": "text/html", "content-disposition": "inline", "content-language": "de" };
  const answer = new Response("<p>", {
    status: 206,
    headers: {
      ...passed,
      "content-security-policy": "default-src * 'unsafe-inline'",
      "cache-control": "public",
      "clear-site-data": '"cookies"',
      refresh: "0;url=https://evil.example",
      "set-cookie": "a=b",
      "alt-svc": 'h3="evil.example:443"',
      "strict-transport-security": "max-age=1",
      "x-any": "1",
      "content-encoding": "gzip",
      "keep-alive": "timeout=5",
      "access-control-allow-origin": "*",
    },
  });
  Object.defineProperty(answer, "url", { value: "https://other.example/" }); // Only `fetch` gives one with an address.
  const { status, headers } = routeAnswerFrom(answer);
  const policy = "script-src 'none'; object-src 'none'; base-uri 'none'";
  assert.deepEqual([status, headers], [206, { ...passed, "content-security-policy": policy }]);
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
  const named = (name: string, value: string) => reply(1, { headers: { [name]: value } });
  const refused = [named("a b", "1"), named("a", "1\r\nb: 2"), reply(1, { status: 204 }), reply(1, { status: 205 })];
  for (const wrong of [...refused, used, reply(redirect("/a")), () => 1, { count: 1n }]) {
    assert.throws(() => routeAnswerFrom(wrong), UnsendableAnswer);
  }
});
