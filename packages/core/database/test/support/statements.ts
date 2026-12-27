// Builders for both servers without a connection, and statements that may run.
import {
  type CompiledQuery,
  DummyDriver,
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  type OperationNode,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";

export type Builder = Kysely<Record<string, Record<string, unknown>>>;
export interface Statement {
  compile(): CompiledQuery;
}
export const treeOf = (statement: Statement): OperationNode => statement.compile().query;

const createDriver = () => new DummyDriver();
export const builders: { postgres: Builder; mariadb: Builder } = {
  postgres: new Kysely({
    dialect: {
      createDriver,
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  }),
  mariadb: new Kysely({
    dialect: {
      createDriver,
      createAdapter: () => new MysqlAdapter(),
      createIntrospector: (db) => new MysqlIntrospector(db),
      createQueryCompiler: () => new MysqlQueryCompiler(),
    },
  }),
};

const numbered = (build: Builder): Statement =>
  build.selectFrom("ticket").select((e) => [
    "id",
    e.fn
      .agg<number>("row_number")
      .over((over) =>
        over
          .partitionBy(["team", "ticket.person"])
          .orderBy(e.case().when("n", "is", null).then(e.val(0)).else(e.val(1)).end())
          .orderBy("n", "desc")
          .orderBy("id"),
      )
      .as("place"),
  ]);

export const good = (build: Builder): Record<string, Statement> => {
  const tickets = build.selectFrom("ticket").select("id");
  const teams = build.selectFrom("team").select("id").where("name", "=", "a");
  return {
    "all columns": build.selectFrom("ticket").selectAll(),
    "all columns of one table": build.selectFrom("ticket as t").innerJoin("team", "team.id", "t.team").selectAll("t"),
    "no table": build.selectNoFrom((e) => e.val(1).as("one")),
    "other names": build.selectFrom("ticket as t").select(["t.id as x", "t.n"]),
    "two joins": tickets
      .innerJoin("team", (join) => join.onRef("team.id", "=", "ticket.team").on("team.n", ">", 1))
      .leftJoin("person as p", "p.id", "ticket.person"),
    "an inner query as a table": build
      .selectFrom(teams.as("x"))
      .innerJoin(tickets.as("y"), "x.id", "y.id")
      .select("x.id"),
    distinct: tickets.distinct(),
    "groups and sums": build
      .selectFrom("ticket")
      .select((e) => [
        ...[e.fn.countAll().as("a"), e.fn.countAll("ticket").as("b"), e.fn.count("id").as("c"), e.fn.sum("n").as("d")],
        ...[e.fn.avg("n").as("e"), e.fn.min("n").as("f"), e.fn.max("n").as("g"), e.fn.coalesce("n", e.val(0)).as("h")],
      ])
      .groupBy(["team", "person"])
      .having((e) => e.fn.count("id"), ">", 1),
    "how large a text is": tickets.select((e) => e.fn("octet_length", ["ticket.subject"]).as("size")),
    "the rows of a group, numbered": numbered(build),
    "a page": tickets.orderBy("n", "desc").orderBy("m", "asc").orderBy("id").limit(10).offset(20),
    "sets of rows": tickets
      .union(teams)
      .unionAll(teams)
      .intersect(teams)
      .except((e) => e.parens(teams)),
    "and, or, not": tickets.where((e) =>
      e.and([e("a", "=", 1), e.or([e("b", "is", null), e("c", "in", [1, 2]), e.not(e("d", "=", "x"))])]),
    ),
    "or and and in a chain": tickets.where((e) => e("a", "=", 1).or("b", "=", 2).or("c", "=", 3)),
    calculations: tickets.where((e) => e(e("n", "+", 1), "<", e("m", "*", 2))).where((e) => e("a", "=", e.lit(true))),
    "a list with a column in it": tickets.where((e) => e("n", "in", [e.ref("m"), e.val(1)])),
    "inner queries": tickets
      .where("team", "in", teams)
      .where((e) => e.exists(e.selectFrom("team").select("team.id").whereRef("team.id", "=", "ticket.team")))
      .where((e) => e.not(e.exists(teams)))
      .orderBy((e) => e.selectFrom("team").select("name").limit(1)),
    "a case": build.selectFrom("ticket").select((e) => [
      e.case().when("a", "=", 1).then("x").else("y").end().as("k"),
      e
        .case("a")
        .when(1 as never)
        .then(e.lit(null))
        .end()
        .as("l"),
    ]),
    "one row": build.insertInto("ticket").values({ id: "1", n: null, at: new Date(0) }),
    "two rows": build.insertInto("ticket").values([{ id: "1" }, { id: "2" }]),
    "a row with an inner query": build.insertInto("ticket").values({ id: "1", team: teams }),
    update: build
      .updateTable("ticket")
      .set((e) => ({ n: e("n", "+", 1), a: null, team: teams }))
      .where("id", "=", "1"),
    "update of one column": build.updateTable("ticket").set("n", 1),
    delete: build.deleteFrom("ticket").where("id", "=", "1"),
  };
};
