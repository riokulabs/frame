// What a route may list, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the type check
// fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { load, route } from "@unpublished/contracts";

test("the compiler knows what a load gives, and refuses a route whose address lacks a part that it needs", () => {
  const project = load("project", {
    params: ["project"],
    get: async ({ params }) => ({ id: params.project, open: 3 }),
  });
  const maybe = load("team", { get: (): string | undefined => undefined });
  const summary = route("GET /projects/:project", {
    load: [project, maybe],
    handle({ project, team, params }) {
      const [open, id]: [number, string] = [project.open, params.project];
      // @ts-expect-error: it may have found nothing.
      const name: string = team;
      return [open, id, name];
    },
  });
  assert.equal(summary.name, "GET /projects/:project");
  // @ts-expect-error: the address has no such part.
  route("GET /projects/:other", { load: [project], handle: () => "" });
  // @ts-expect-error: nothing was listed.
  route("GET /projects/:project", { handle: ({ project }) => project });
  load("project", {
    params: ["project"],
    get({ params, data, ...others }) {
      // @ts-expect-error: only the parts that it lists.
      params.line;
      // @ts-expect-error: one load fits many routes, and does not know what each of them takes.
      others.body;
      return () => [
        // @ts-expect-error: it locks nothing.
        data.project?.get(params.project, { lock: true }),
        // @ts-expect-error: it only reads.
        data.project?.create({}),
      ];
    },
  });
});
