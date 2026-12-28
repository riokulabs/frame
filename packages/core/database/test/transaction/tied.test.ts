import assert from "node:assert/strict";
import { test } from "node:test";
import type { KyselyPlugin, OperationNode } from "kysely";
import { checkedStatement, forbiddenPart, stored } from "../../src/transaction/transaction.ts";
import { untied } from "../support/no-ties.ts";
import { type Builder, builders, type Statement, treeOf } from "../support/statements.ts";
import { acme, birch, own, tied } from "../support/ties.ts";

const engines = ["postgres", "mariadb"] as const;
type Given = Parameters<typeof checkedStatement>[0];
/** A statement whose tree is this one. */
const from = (tree: unknown, compile: unknown = assert.fail) => ({ toOperationNode: () => tree, compile }) as Given;
const list = builders.postgres.selectFrom("ticket").select("id").where("workspace_id", "=", acme);
const listText = 'select "id" from "ticket" where "workspace_id" = $1';

// Otherwise a case could be refused for a part that is not on the list, and would prove nothing about its tie.
test("the list of parts allows each case, so only the tie decides", () => {
  for (const engine of engines) {
    for (const cases of [tied, untied]) {
      for (const [what, statement] of Object.entries(cases(builders[engine]))) {
        assert.equal(forbiddenPart(treeOf(statement), engine), undefined, `${engine}: ${what}`);
      }
    }
  }
});

test("RFC 16 rules 53 to 55, 61 and 65: a statement in which each table is tied passes, as it was written", () => {
  for (const engine of engines) {
    for (const [what, statement] of Object.entries(tied(builders[engine]))) {
      // Without keys. By a whole one, PostgreSQL gets the workspace from a question of its own.
      const { sql, parameters } = checkedStatement(from(treeOf(statement)), engine, acme, () => []);
      const written = statement.compile();
      assert.deepEqual({ sql, parameters }, { sql: written.sql, parameters: written.parameters }, `${engine}: ${what}`);
    }
  }
});

test("RFC 16 rules 52 to 55, 60, 61 and 65: a statement with a table that is not tied is refused, without its values", () => {
  for (const engine of engines) {
    for (const [what, statement] of Object.entries(untied(builders[engine]))) {
      assert.throws(
        () => checkedStatement(from(treeOf(statement)), engine, acme),
        (error) => error instanceof TypeError && !error.message.includes(acme) && !error.message.includes(birch),
        `${engine}: ${what}`,
      );
    }
  }
});

const idsOf = (build: Builder, table: string) => own(build, table).select(`${table}.id`);
type Query = ReturnType<typeof idsOf>;
/** In each, `half` stands without brackets. The same half in an inner query passes. */
const places = (build: Builder, half: Query): Record<string, Statement> => {
  const tickets = idsOf(build, "ticket");
  return {
    "after union": tickets.union(half),
    "after intersect": tickets.intersect(half),
    "after except": tickets.except(half),
    "as the third": tickets.union(tickets).union(half),
    "in a half in brackets": tickets.union((e) => e.parens(tickets.union(half))),
    "in an inner query of from": build.selectFrom(tickets.union(half).as("x")).select("x.id"),
    "in an inner query of exists": tickets.where((e) => e.exists(idsOf(build, "message").union(half))),
  };
};

test("RFC 16 rule 63: a second half with an end of its own is refused, and passes in an inner query", () => {
  for (const engine of engines) {
    const build = builders[engine];
    const teams = idsOf(build, "team");
    const halves = {
      "an order": teams.orderBy("team.id"),
      "a limit": teams.limit(1),
      "an offset": teams.offset(1),
      "a union": teams.union(teams),
      "an intersect": teams.intersect(teams),
      "an except": teams.except(teams),
    };
    for (const [what, half] of Object.entries(halves)) {
      for (const [where, statement] of Object.entries(places(build, half))) {
        const refused = { name: "TypeError", message: /Put this half into an inner query/ };
        assert.throws(() => checkedStatement(from(treeOf(statement)), engine, acme), refused, `${what} ${where}`);
      }
      const inner = build.selectFrom(half.as("y")).select("y.id") as unknown as Query;
      for (const statement of Object.values(places(build, inner))) {
        assert.ok(checkedStatement(from(treeOf(statement)), engine, acme).sql, what);
      }
    }
  }
});

test("RFC 16 rule 67: a statement of one workspace is refused in a call for another", () => {
  assert.throws(() => checkedStatement(from(treeOf(list)), "postgres", birch), TypeError);
});

test("RFC 16 rule 56: a part that is not on the list is refused, also when each table is tied", () => {
  const locked = list.forUpdate();
  assert.throws(() => checkedStatement(from(treeOf(locked)), "postgres", acme), TypeError);
});

test("RFC 16 rule 67: the text is made from the tree that was checked, and never by the statement itself", () => {
  const compile = () => ({ sql: 'select * from "ticket"', parameters: [], query: treeOf(list) });
  assert.equal(checkedStatement(from(treeOf(list), compile), "postgres", acme).sql, listText);
});

test("RFC 16 rule 67: a tree that changes after the first look, or hides a part, changes nothing", () => {
  const tree = treeOf(list) as OperationNode & { where: unknown };
  let looks = 0;
  const changing = Object.defineProperty({ ...tree }, "where", {
    enumerable: true,
    get: () => (looks++ === 0 ? tree.where : undefined),
  });
  assert.equal(checkedStatement(from(changing), "postgres", acme).sql, listText);

  const removal = builders.postgres.deleteFrom("ticket").where("workspace_id", "=", acme);
  const { returning } = treeOf(removal.returning("id")) as OperationNode & { returning: unknown };
  assert.notEqual(returning, undefined);
  const hiding = Object.defineProperty({ ...treeOf(removal) }, "returning", { enumerable: false, value: returning });
  assert.equal(checkedStatement(from(hiding), "postgres", acme).sql, 'delete from "ticket" where "workspace_id" = $1');
});

test("RFC 16 rules 40 and 67: a value that looks like a part of a statement stays a value", () => {
  const { sql, parameters } = checkedStatement(
    list.where("data", "=", stored("json", { kind: "TableNode" })),
    "postgres",
    acme,
  );
  assert.deepEqual([sql, parameters], [`${listText} and "data" = $2`, [acme, '{"kind":"TableNode"}']]);
});

test("RFC 16 rule 69: 60,000 values pass, and one more is refused", () => {
  const withValues = (count: number) =>
    checkedStatement(
      list.where(
        "n",
        "in",
        Array.from({ length: count - 1 }, (_, n) => n),
      ),
      "mariadb",
      acme,
    );
  assert.equal(withValues(60_000).parameters.length, 60_000);
  assert.throws(() => withValues(60_001), TypeError);
});

test("RFC 16 rule 67: what is checked is the statement after the plugins of the builder", () => {
  const withoutWhere: KyselyPlugin = {
    transformQuery: ({ node }) => ({ ...node, where: undefined }) as unknown as typeof node,
    transformResult: async ({ result }) => result,
  };
  const changed = builders.postgres
    .withPlugin(withoutWhere)
    .selectFrom("ticket")
    .select("id")
    .where("workspace_id", "=", acme);
  assert.throws(() => checkedStatement(changed, "postgres", acme), TypeError);
});
