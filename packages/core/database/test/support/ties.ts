// Statements that keep to one workspace (RFC 16 rules 52 to 55, 60, 61 and 65). In the test databases both workspaces have
// records with the same IDs.
import type { Builder, Statement } from "./statements.ts";

export const acme = "0193a1c0-0000-7000-8000-0000000000a1";
export const birch = "0193a1c0-0000-7000-8000-0000000000b2";

/** The rows of Acme in one table, ready for more. */
export const own = (build: Builder, table: string) => build.selectFrom(table).where(`${table}.workspace_id`, "=", acme);

const oneTable = (build: Builder): Record<string, Statement> => {
  const tickets = own(build, "ticket").select("ticket.id");
  return {
    "one table": build.selectFrom("ticket").select("id").where("workspace_id", "=", acme).orderBy("n").limit(5),
    "another name": build.selectFrom("ticket as t").select("t.id").where("t.workspace_id", "=", acme),
    "the value first": build
      .selectFrom("ticket")
      .select("id")
      .where((e) => e(e.val<unknown>(acme), "=", e.ref("workspace_id"))),
    "beside an or": tickets.where((e) => e.or([e("a", "=", 1), e("b", "=", 2)])),
    "in brackets with and": build
      .selectFrom("ticket")
      .select("id")
      .where((e) => e.parens(e.and([e("workspace_id", "=", acme), e("a", "=", 1)]))),
  };
};

const joined = (build: Builder): Record<string, Statement> => {
  return {
    "an inner join": own(build, "message")
      .innerJoin("ticket", (join) =>
        join.onRef("ticket.workspace_id", "=", "message.workspace_id").onRef("ticket.id", "=", "message.ticket_id"),
      )
      .select("ticket.id"),
    "an inner join that ties the first table": build
      .selectFrom("message")
      .innerJoin("ticket", (join) =>
        join.on("message.workspace_id", "=", acme).onRef("ticket.workspace_id", "=", "message.workspace_id"),
      )
      .select("ticket.id"),
    "a left join": own(build, "message")
      .leftJoin("ticket", (join) =>
        join.onRef("ticket.workspace_id", "=", "message.workspace_id").onRef("ticket.id", "=", "message.ticket_id"),
      )
      .select("ticket.id"),
    "a left join, tied by where": own(build, "message")
      .leftJoin("ticket", "ticket.id", "message.ticket_id")
      .select("ticket.id")
      .where("ticket.workspace_id", "=", acme),
    "a chain, last link first": own(build, "team")
      .innerJoin("ticket", "ticket.team_id", "team.id")
      .innerJoin("message", (join) => join.onRef("message.workspace_id", "=", "team.workspace_id"))
      .whereRef("ticket.workspace_id", "=", "message.workspace_id")
      .select("team.id"),
  };
};

const inside = (build: Builder): Record<string, Statement> => {
  const tickets = own(build, "ticket").select("ticket.id");
  const teams = own(build, "team").select("team.id");
  return {
    "exists, tied to the query around it": tickets.where((e) =>
      e.exists(
        e.selectFrom("message").select("message.id").whereRef("message.workspace_id", "=", "ticket.workspace_id"),
      ),
    ),
    "the same table inside, under another name": tickets.where((e) =>
      e.exists(e.selectFrom("ticket as u").select("u.id").whereRef("u.workspace_id", "=", "ticket.workspace_id")),
    ),
    "in an inner query": tickets.where("ticket.team_id", "in", teams),
    "a list beside a tie": tickets.where("ticket.workspace_id", "in", [acme]),
    "no table": build.selectNoFrom((e) => e.val(1).as("one")),
  };
};

const asTable = (build: Builder): Record<string, Statement> => {
  const tickets = own(build, "ticket").select("ticket.id");
  const teams = own(build, "team").select("team.id");
  return {
    "an inner query as a table": build.selectFrom(tickets.as("x")).select("x.id"),
    "a table tied to an inner query": build
      .selectFrom(own(build, "ticket").select(["ticket.workspace_id", "ticket.team_id"]).as("x"))
      .innerJoin("team", (join) =>
        join.onRef("team.workspace_id", "=", "x.workspace_id").onRef("team.id", "=", "x.team_id"),
      )
      .select("team.id"),
    "a table tied through two inner queries": build
      .selectFrom(
        build.selectFrom(own(build, "ticket").select("ticket.workspace_id").as("y")).select("y.workspace_id").as("x"),
      )
      .innerJoin("team", (join) => join.onRef("team.workspace_id", "=", "x.workspace_id"))
      .select("team.id"),
    "a table tied to a union": build
      .selectFrom(
        own(build, "ticket")
          .select(["ticket.workspace_id", "ticket.id"])
          .union(own(build, "team").select(["team.workspace_id", "team.id"]))
          .as("x"),
      )
      .innerJoin("message", (join) => join.onRef("message.workspace_id", "=", "x.workspace_id"))
      .select("message.id"),
    "a union, with the same table in both halves": tickets.union(tickets),
    "intersect and except": tickets.intersect(teams).except(teams),
    "a sum in groups": own(build, "ticket")
      .select((e) => e.fn.countAll().as("count"))
      .groupBy("ticket.team_id"),
    "a value that looks like a part of a statement": tickets.where("ticket.data", "=", { kind: "TableNode" }),
  };
};

const changes = (build: Builder): Record<string, Statement> => {
  const teams = own(build, "team").select("team.id");
  return {
    "two rows": build.insertInto("ticket").values([
      { workspace_id: acme, id: "1" },
      { workspace_id: acme, id: "2" },
    ]),
    "a row with an inner query": build.insertInto("ticket").values({ workspace_id: acme, id: "1", team_id: teams }),
    update: build.updateTable("ticket").set({ n: 1 }).where("workspace_id", "=", acme).where("id", "=", "1"),
    "update with an inner query": build
      .updateTable("ticket")
      .set({ team_id: teams })
      .where("ticket.workspace_id", "=", acme),
    delete: build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", "=", "1"),
  };
};

export const tied = (build: Builder): Record<string, Statement> => ({
  ...oneTable(build),
  ...joined(build),
  ...inside(build),
  ...asTable(build),
  ...changes(build),
});
