import assert from "node:assert/strict";
import { test } from "node:test";
import { type AroundDefinition, around, route } from "@unpublished/contracts";
import { aroundKind } from "@unpublished/routes";
import { app, foundIn, routerFor } from "../support/routed-app.ts";

const code = () => "";
/** As somebody without TypeScript can write it. */
const written = (...given: readonly unknown[]) => Reflect.apply(around, undefined, given) as AroundDefinition;
const entriesFor = (files: Readonly<Record<string, readonly AroundDefinition[]>>) =>
  Object.entries(files).flatMap(([file, rules]) =>
    rules.map((definition) => ({ kind: "around", name: definition.name, owner: "app", file, definition })),
  );
const said = (rule: AroundDefinition) => {
  const entries = entriesFor({ "routes/a.ts": [rule] });
  const [problems, notes] = [aroundKind.check(entries, app), aroundKind.notes(entries, app)];
  return [...problems, ...notes].map(({ message }) => message);
};

test("the files count by their path and a file from top to bottom, whatever the names of the exports", () => {
  const [first, second, third] = [around("*", code), around("/a", code), around("GET /:x", code)];
  const entries = entriesFor({ "routes/b.ts": [third, second], "access/z.ts": [first] });
  const { route: called } = foundIn(routerFor(route("GET /a", { handle: code })), "GET", "/a");
  const names = aroundKind
    .prepare(entries, app)
    .around(called)
    .map(({ name }) => name);
  assert.deepEqual(names, ["*", "/a", "GET /:x"]);
});

test("a rule that would do nothing at the address of a plugin is refused, and one with code alone says it", () => {
  const would = (name: string) => [
    `The rule around "${name}" would not run for: /api/v1/... (plugin rest).`,
    `The rule around "${name}" does not run for: /api/v1/... (plugin rest).`,
  ];
  for (const name of ["/api/v1/*", "DELETE /api/v1/invoices/:id", "/api/v1"]) {
    assert.deepEqual(said(around(name, code)), would(name));
  }
  for (const name of ["*", "/api/*", "/:any/:version/*", "POST *"]) {
    assert.deepEqual(said(around(name, { roles: ["owner"] })), would(name));
    assert.deepEqual(said(around(name, { limit: "100 per minute" })), would(name));
    assert.deepEqual(said(around(name, code)), would(name).slice(1));
  }
  assert.deepEqual([...said(around("/api", { roles: ["owner"] })), ...said(around("/apis/*", code))], []);
});

test("a rule with an address that no route can have, an unknown role or nothing to do is a problem", () => {
  assert.deepEqual(said(written("/a/*", { roles: ["boss"] })), [
    'The rule /a/* is for the role "boss", and the app has no such role.',
  ]);
  for (const wrong of [
    ...["", "a/*", "/a*", "/*/b", "get /a", "GET", "/a/", "/:a/:a"].map((address) => written(address, code)),
    ...["/.auth/*", "/w/harbor/*"].map((address) => written(address, code)), // No rule runs for the framework's own.
    written("/a"),
    written("/a", {}),
    written("/a", { roles: [] }),
    ...["10 per fortnight", "0 per hour", "10/min", "-1 per minute", " 1 per day", 10].map((limit) =>
      written("/a", { limit }),
    ),
    written("/a", { by: "company" }),
    written("/a", { limit: "10 per hour", by: "everybody" }),
    written("/a", code, code),
  ]) {
    assert.equal(said(wrong).length, 1, JSON.stringify(wrong));
  }
});
