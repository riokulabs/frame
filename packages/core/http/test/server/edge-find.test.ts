// How an edge finds records, for the asker and the workspace of its request alone (RFC 36 rule 26, RFC 27).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FoundRecord } from "@unpublished/contracts";
import { context, failure, ping, running } from "../support/app.ts";

/** Stands for an error of the package that finds: `http` does not know it. */
class Refused extends Error {
  readonly code = "access.field_not_readable";
  readonly fields = ["priority"];
}
const run = () => assert.fail();
const failureOf = (error: unknown) =>
  error instanceof Refused ? { code: error.code, message: error.message, fields: error.fields } : undefined;
const found = (record: FoundRecord) => ({ records: [record], more: false });

test("RFC 36 rule 26: each person finds only in their own workspace, also when the question names another", async (t) => {
  const edge = ping(async (ctx, { path }) => {
    await new Promise(setImmediate);
    const others = { workspaceId: "ws-other", asker: "bob in ws-other" };
    const page = await Reflect.apply(ctx.find, ctx, [{ from: path[0], ...others }, others]);
    return { status: 200, body: JSON.stringify(page) };
  });
  const { ask } = await running(t, {
    edges: [edge],
    whoAsks: async ({ cookies }) => ({ kind: "user", user: cookies.s ?? assert.fail() }),
    memberOf: async (user, id) => (id === { ada: "ws-acme", bob: "ws-other" }[user] ? `${user} in ${id}` : undefined),
    contextOf: (_, { asker, workspaceId }) => ({
      ...{ ...context, run, failureOf },
      find: async (question, ...more: unknown[]) =>
        found({ id: "1", version: 1, asker, workspaceId, question: question as object as never, more: more.length }),
    }),
  });
  await Promise.all(
    Array.from({ length: 50 }, async (_, index) => {
      const [user, name, id] = index % 2 === 0 ? ["ada", "acme", "ws-acme"] : ["bob", "other", "ws-other"];
      const { body } = await ask(`GET /w/${name}/api/ping/a${index}`, [`Cookie: s=${user}`]);
      const [record] = JSON.parse(body).records;
      const { asker, workspaceId, question, more } = record;
      assert.deepEqual([asker, workspaceId, question.from, more], [`${user} in ${id}`, id, `a${index}`, 0]);
    }),
  );
});

test("RFC 36 rule 26: a refused question has its own code, caught or not, and any other error stays unknown", async (t) => {
  const refused = new Refused("You may not read a field of this filter everywhere.");
  const broken = Object.assign(new Error("ada@example.com"), { code: "access.field_not_readable" });
  const edge = ping(async (ctx, { path: [error, how] }) => {
    try {
      await ctx.find(error);
    } catch (thrown) {
      const known = ctx.failureOf(thrown);
      if (how === "caught" && known !== undefined) {
        const failed = ctx.failed(known);
        return { ...failed, headers: { ...failed.headers, "X-By": "edge" } };
      }
      throw thrown;
    }
    return assert.fail();
  });
  const { ask, reports } = await running(t, {
    edges: [edge],
    contextOf: () => ({
      ...{ ...context, run, failureOf },
      find: (name) => Promise.reject(name === "refused" ? refused : broken),
    }),
  });
  const headers = {
    ...{ "x-content-type-options": "nosniff", "cache-control": "no-store" },
    "content-type": "application/problem+json",
  };
  const answerOf = async (path: string) => failure(await ask(`GET /w/acme/api/ping/${path}`, ["Cookie: s=ada"]));
  for (const how of ["caught", "thrown"]) {
    assert.deepEqual(await answerOf(`refused/${how}`), {
      ...{ status: 403, headers: { ...headers, ...(how === "caught" ? { "x-by": "edge" } : {}) } },
      body: {
        ...{ title: refused.message, status: 403, code: "access.field_not_readable" },
        ...{ retry: false, fields: ["priority"] },
      },
    });
  }
  assert.deepEqual(faults(), []);
  for (const how of ["caught", "thrown"]) {
    assert.deepEqual(await answerOf(`broken/${how}`), {
      ...{ status: 500, headers },
      body: { title: "Something went wrong in the app.", status: 500, code: "system.unexpected", retry: false },
    });
  }
  assert.deepEqual(faults(), [broken, broken]);

  function faults() {
    return reports.flatMap((entry) => (entry.event === "system.unexpected" ? [entry.error] : []));
  }
});
