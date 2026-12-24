// What a route may state, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the type
// check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { id, integer, route } from "@unpublished/contracts";

test("the parts of an address have the types of their fields, and others are texts", () => {
  const lines = route("GET /projects/:project/lines/:line/:word", {
    params: { project: id("project"), line: integer() },
    handle({ params, data }) {
      const [project, line, word]: [string, number, string] = [params.project, params.line, params.word];
      // @ts-expect-error: no such part.
      const unknown = params.colour;
      return [project, line, word, unknown, data];
    },
  });
  assert.equal(lines.name, "GET /projects/:project/lines/:line/:word");
  // @ts-expect-error: a field that is no part of the address.
  route("GET /projects", { params: { project: id("project") }, handle: () => "" });
});

test("an open route has no records and no roles", () => {
  route("GET /hello", {
    from: "anyone",
    handle({ data }) {
      const nothing: never = data;
      return nothing;
    },
  });
  // @ts-expect-error: whoever is not signed in has no role.
  route("GET /hello", { from: "anyone", roles: ["owner"], handle: () => "" });
  // @ts-expect-error: a list without a role lets nobody in.
  route("GET /hello", { roles: [], handle: () => "" });
  // @ts-expect-error: a route cannot state this yet, so it must not look as if it could.
  route("GET /hello", { writes: ["project"], handle: () => "" });
});
