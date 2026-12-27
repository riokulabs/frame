// What a route may state, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the type
// check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  around,
  Decimal,
  html,
  id,
  integer,
  redirect,
  reply,
  route,
  type StandardSchema,
  signed,
  string,
  stripe,
  unchecked,
} from "@unpublished/contracts";

test("the compiler knows the parts of an address, and refuses what a route cannot state", () => {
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
  // @ts-expect-error: whoever reads changes nothing.
  route("GET /hello", { writes: ["project"], handle: () => "" });
  around("/projects/:project/*", async ({ params, data, ...others }, next) => {
    const project: string = params.project;
    // @ts-expect-error: a rule may stand around an open route, which has no records.
    data.project;
    // @ts-expect-error: nothing gives code a log yet, so it must not look as if something did.
    others.log;
    return [project, (await next()).status];
  });
  // @ts-expect-error: a limit is for a minute, an hour or a day.
  around("*", { limit: "60 per week" });
});

test("the compiler knows what comes in behind the ? and in the body, also from a schema of another library", () => {
  const added = route("POST /notes", {
    roles: ["owner"],
    query: { page: integer({ default: 1 }), search: string() },
    body: {} as StandardSchema<{ note: string }>,
    handle({ query, body }) {
      const [page, search, note]: [number, string | undefined, string] = [query.page, query.search, body.note];
      // @ts-expect-error: it may be absent.
      const text: string = query.search;
      return [page, search, note, text];
    },
  });
  assert.equal(added.name, "POST /notes");
  // @ts-expect-error: a request with GET has no body.
  route("GET /hello", { body: { note: string() }, handle: () => "" });
  route("GET /hello", {
    handle({ body }) {
      const nothing: undefined = body;
      return nothing;
    },
  });
  route("GET /hello", {
    from: "anyone",
    who: "optional",
    handle({ who }) {
      // @ts-expect-error: there may be nobody.
      const id: string = who.id;
      return id + (who?.name ?? "");
    },
  });
  // @ts-expect-error: a route for members knows who asks, and the rights of the member count.
  route("GET /hello", { who: "optional", handle: () => "" });
  // @ts-expect-error: only a page is for whoever comes by.
  route("POST /hello", { from: "anyone", who: "optional", handle: () => "" });
});

test("the compiler lets only a route with writes change records, and knows that its answer is saved with them", () => {
  const close = route("POST /projects/:project/close", {
    writes: ["project"],
    action: "project.close",
    runsAs: "clerk",
    calls: ["project.note"],
    async handle({ params, data, run, newId, now }) {
      await data.project.update(params.project, { closedAt: now });
      await run("project.note", { note: newId() });
      return { id: params.project };
    },
  });
  assert.equal(close.name, "POST /projects/:project/close");
  route("POST /projects", {
    roles: ["owner"],
    handle({ data, run }) {
      const nothing: undefined = run;
      // @ts-expect-error: without writes, records are only read.
      return [nothing, data.project.create];
    },
  });
  const change = { writes: ["project"], action: "project.close" } as const;
  // @ts-expect-error: nobody knows what is in a Response before it is sent.
  route("POST /projects", { ...change, handle: () => new Response("") });
  // @ts-expect-error: the same, once somebody waited for it.
  route("POST /projects", { ...change, handle: async () => new Response("") });
  // @ts-expect-error: the name of the action is only for a change.
  route("POST /projects", { roles: ["owner"], action: "project.close", handle: () => "" });
  for (const value of ["", 1, true, null, undefined, { id: 1 }, [1], html`<p>`, reply(1), redirect("/")]) {
    route("POST /projects", { ...change, handle: () => value });
  }
});

test("the compiler lets code see a signed body only as far as it is checked, and only read as a role", () => {
  const from = signed(stripe, { secret: "env:STRIPE_SECRET" });
  const paid = route("POST /webhooks/stripe", {
    from,
    body: { invoice: string({ required: true }) },
    // @ts-expect-error: nobody has checked it yet.
    ignore: ({ body }) => body.invoice === "",
    workspace: ({ body }) => body.invoice,
    once: ({ body }) => body.invoice,
    runsAs: "payments",
    action: "project.pay",
    writes: ["project"],
    handle: ({ body, data }) => [body.invoice, data.project.update],
  });
  assert.equal(paid.name, "POST /webhooks/stripe");
  route("POST /webhooks/stripe", {
    from,
    body: unchecked<{ type: string }>(),
    ignore: ({ body }) => body.type === "ping",
    handle: () => "",
  });
  // @ts-expect-error: the secret itself never stands in the code.
  signed(stripe, { secret: "whsec_1" });
  route("GET /quote", {
    rounds: { net: { digits: 2, rule: "half to even" } },
    handle({ round }) {
      // @ts-expect-error: it is not in `rounds`.
      return [round(Decimal.from("1"), "net"), round(Decimal.from("1"), "tax")];
    },
  });
  // @ts-expect-error: only a signed message has a company of its own.
  route("POST /hello", { from: "anyone", workspace: () => "", handle: () => "" });
  route("GET /numbers", {
    from: "anyone",
    runsAs: "reporter",
    handle({ data }) {
      // @ts-expect-error: a role reads here, and changes nothing.
      return [data.project.find, data.project.create];
    },
  });
});

test("only a GET for members can hand on changes, and nothing of them can be read", () => {
  const live = route("GET /live", { handle: ({ data }) => data.project?.changes({ where: { name: "a" } }) });
  assert.equal(live.name, "GET /live");
  route("GET /live", {
    handle({ data }) {
      const changes = data.project?.changes();
      // @ts-expect-error: they have no records.
      return changes?.records;
    },
  });
  // @ts-expect-error: only where, as in find.
  route("GET /live", { handle: ({ data }) => data.project?.changes({ limit: 5 }) });
  // @ts-expect-error: nobody is there whose rights would count.
  route("GET /live", { from: "anyone", handle: ({ data }) => data.project?.changes() });
  // @ts-expect-error: a page listens with a GET.
  route("POST /live", { writes: [], handle: ({ data }) => data.project?.changes() });
});
