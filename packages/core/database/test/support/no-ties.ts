// Statements that do not keep to one workspace, though the list of parts allows them (RFC 16 rules 52 to 55, 60, 61 and
// 65).
import type { Builder, Statement } from "./statements.ts";
import { acme, birch, own } from "./ties.ts";

/** What most of the cases below begin with. */
const parts = (build: Builder) => {
  const ticket = build.selectFrom("ticket").select("id");
  const tickets = own(build, "ticket").select("ticket.id");
  const team = build.selectFrom("team").select("team.id");
  const messages = own(build, "message");
  /** Every row of `team` whose workspace is what `inner` calls `workspace_id`. */
  const teamsOf = (inner: { as(name: "x"): never }) =>
    build
      .selectFrom(inner.as("x"))
      .innerJoin("team", (join) => join.onRef("team.workspace_id", "=", "x.workspace_id" as never))
      .select("team.id");
  const inner = (query: unknown) => query as { as(name: "x"): never };
  /** Each table is tied by `where`, and the first join has no `on`. */
  const withoutOn = (first: "left" | "inner") => {
    const all = messages.where("ticket.workspace_id" as never, "=", acme as never);
    const start = first === "left" ? all.leftJoin("ticket", (join) => join) : all.innerJoin("ticket", (join) => join);
    const next =
      first === "left"
        ? start.innerJoin("team", "team.id", "ticket.team_id")
        : start.leftJoin("team", "team.id", "ticket.team_id");
    return next.select("ticket.id").where("team.workspace_id", "=", acme);
  };
  return { ticket, tickets, team, messages, teamsOf, inner, withoutOn };
};

const noTie = (build: Builder): Record<string, Statement> => {
  const { ticket } = parts(build);
  return {
    // Rules 52 and 53
    "no condition": ticket,
    "only an ID": ticket.where("id", "=", "1"),
    "another workspace": ticket.where("workspace_id", "=", birch),
    "another column with the right ID": ticket.where("author", "=", acme),
    "everything but": ticket.where("workspace_id", "!=", acme),
    "a list": ticket.where("workspace_id", "in", [acme, birch]),
    "a list of one": ticket.where("workspace_id", "in", [acme]),
    "in an or": ticket.where((e) => e.or([e("workspace_id", "=", acme), e("a", "=", 1)])),
    "in a not": ticket.where((e) => e.not(e("workspace_id", "=", acme))),
    "in a case": ticket.where((e) => e(e.case().when("workspace_id", "=", acme).then("x").else("x").end(), "=", "x")),
  };
};

const noTieInJoin = (build: Builder): Record<string, Statement> => {
  const { messages, withoutOn } = parts(build);
  return {
    "tied to itself": build
      .selectFrom("ticket")
      .select("id")
      .whereRef("ticket.workspace_id", "=", "ticket.workspace_id"),
    "a join by ID": messages.innerJoin("ticket", "ticket.id", "message.ticket_id").select("ticket.id"),
    "a left join by ID": messages.leftJoin("ticket", "ticket.id", "message.ticket_id").select("ticket.id"),
    // The server could take the next condition for that of this join.
    "a left join without a condition, then an inner join": withoutOn("left"),
    "an inner join without a condition, then a left join": withoutOn("inner"),
    "a join without a condition, in an inner query": build.selectFrom(withoutOn("left").as("x")).select("x.id"),
    "two tables, one tied": build
      .selectFrom(["message", "ticket"])
      .select("ticket.id")
      .where("message.workspace_id", "=", acme),
    "tied only to each other": build
      .selectFrom("message")
      .innerJoin("ticket", (join) => join.onRef("ticket.workspace_id", "=", "message.workspace_id"))
      .select("ticket.id"),
    "an update without": build.updateTable("ticket").set({ n: 1 }).where("id", "=", "1"),
    "a delete without": build.deleteFrom("ticket").where("id", "=", "1"),
  };
};

const noTieInside = (build: Builder): Record<string, Statement> => {
  const { ticket, tickets, team, messages } = parts(build);
  return {
    // An inner query, in each place where one can stand
    "inner query in exists": tickets.where((e) => e.exists(team.whereRef("team.id", "=", "ticket.team_id" as never))),
    "inner query in the columns": own(build, "ticket").select(() => team.limit(1).as("x")),
    "inner query in the order": tickets.orderBy(() => team.limit(1)),
    "inner query in the groups": own(build, "ticket")
      .select((e) => e.fn.countAll().as("count"))
      .groupBy(() => team.limit(1)),
    "inner query in having": own(build, "ticket")
      .select("ticket.team_id")
      .groupBy("ticket.team_id")
      .having("ticket.team_id", "in", team),
    "inner query in a case": own(build, "ticket").select((e) =>
      e.case().when("ticket.team_id", "in", team).then("x").else("y").end().as("x"),
    ),
    "inner query in a join": messages
      .innerJoin("ticket", (join) =>
        join.onRef("ticket.workspace_id", "=", "message.workspace_id").on("ticket.team_id", "in", team),
      )
      .select("ticket.id"),
    "inner query as a table": build.selectFrom(ticket.as("x")).select("x.id"),
    "inner query in set": build.updateTable("ticket").set({ team_id: team }).where("ticket.workspace_id", "=", acme),
    "inner query in a row": build.insertInto("ticket").values({ workspace_id: acme, id: "1", team_id: team }),
  };
};

const noTieInHalves = (build: Builder): Record<string, Statement> => {
  const { tickets, team } = parts(build);
  return {
    "inner query tied to a table that is not": build
      .selectFrom("ticket")
      .select("ticket.id")
      .where((e) => e.exists(team.whereRef("team.workspace_id", "=", "ticket.workspace_id" as never))),
    "second half of union": tickets.union(team),
    "second half of intersect": tickets.intersect(team),
    "second half of except": tickets.except(team),
  };
};

const noTieInChanges = (build: Builder): Record<string, Statement> => {
  return {
    // Rule 54
    "a left join that ties the table before it": build
      .selectFrom("message")
      .leftJoin("ticket", (join) =>
        join.on("message.workspace_id", "=", acme).onRef("ticket.workspace_id", "=", "message.workspace_id"),
      )
      .select("message.id"),
    // Rule 55
    "a row without": build.insertInto("ticket").values({ id: "1" }),
    "a row of another workspace": build.insertInto("ticket").values([
      { workspace_id: acme, id: "1" },
      { workspace_id: birch, id: "2" },
    ]),
    "a row whose workspace is looked up": build
      .insertInto("ticket")
      .values({ workspace_id: own(build, "team").select("team.author"), id: "1" }),
    "an update that moves a record": build
      .updateTable("ticket")
      .set({ workspace_id: birch })
      .where("workspace_id", "=", acme),
    "an update that sets the same workspace": build
      .updateTable("ticket")
      .set({ workspace_id: acme })
      .where("workspace_id", "=", acme),
  };
};

const noTieByName = (build: Builder): Record<string, Statement> => {
  const { tickets } = parts(build);
  return {
    // Rule 60
    "tied in having": build
      .selectFrom("ticket")
      .select("author as workspace_id")
      .groupBy("author")
      .having("workspace_id", "=", acme),
    // Rule 61
    "two tables, no table in front": build
      .selectFrom("message")
      .innerJoin("ticket", (join) => join.onRef("ticket.workspace_id", "=", "message.workspace_id"))
      .select("ticket.id")
      .where("workspace_id", "=", acme),
    "inner query, no table in front": tickets.where((e) =>
      e.exists(e.selectFrom("secret").select("secret.id").where("workspace_id", "=", acme)),
    ),
    "a name that stands outside too": tickets.where((e) =>
      e.exists(e.selectFrom("secret as ticket").select("ticket.id").where("ticket.workspace_id", "=", acme)),
    ),
    "a name twice in one query": build
      .selectFrom(["ticket as t", "team as t"])
      .select("t.id")
      .where("t.workspace_id", "=", acme),
  };
};

const wrongColumn = (build: Builder): Record<string, Statement> => {
  const { tickets, teamsOf, inner } = parts(build);
  return {
    // Rule 65
    "another column as workspace_id": teamsOf(inner(own(build, "ticket").select("ticket.author as workspace_id"))),
    "a value as workspace_id": teamsOf(inner(own(build, "ticket").select((e) => e.val(birch).as("workspace_id")))),
    "a value without a table as workspace_id": teamsOf(
      inner(build.selectNoFrom((e) => e.val(birch).as("workspace_id"))),
    ),
    "a column from outside as workspace_id": tickets.where((e) =>
      e.exists(teamsOf(inner(build.selectNoFrom((f) => f.ref("ticket.author" as never).as("workspace_id"))))),
    ),
    "the highest author as workspace_id": teamsOf(
      inner(own(build, "ticket").select((e) => e.fn.max("ticket.author").as("workspace_id"))),
    ),
    "all columns of an inner query": teamsOf(
      inner(build.selectFrom(own(build, "ticket").select("ticket.author as workspace_id").as("y")).selectAll()),
    ),
    "another column, through two inner queries": teamsOf(
      inner(
        build.selectFrom(own(build, "ticket").select("ticket.author as workspace_id").as("y")).select("y.workspace_id"),
      ),
    ),
  };
};

const wrongHalf = (build: Builder): Record<string, Statement> => {
  const { teamsOf, inner } = parts(build);
  return {
    "workspace_id under another name": build
      .selectFrom(own(build, "ticket").select("ticket.workspace_id as w").as("x"))
      .innerJoin("team", (join) => join.onRef("team.workspace_id", "=", "x.w"))
      .select("team.id"),
    "workspace_id twice": teamsOf(
      inner(own(build, "ticket").select(["ticket.workspace_id", "ticket.author as workspace_id"])),
    ),
    // The second half has the author at the place of workspace_id.
    "all columns of a table in the second half": teamsOf(
      inner(
        own(build, "ticket")
          .select(["ticket.id", "ticket.workspace_id", "ticket.workspace_id as other"])
          .union(
            own(build, "message")
              .innerJoin(own(build, "team").select(["team.id", "team.author"]).as("y"), "y.id", "message.id")
              .selectAll("y")
              .select("message.workspace_id") as never,
          ),
      ),
    ),
    "tied from outside to an inner query without it": teamsOf(
      inner(own(build, "ticket").select("ticket.author as workspace_id")),
    ).where("x.workspace_id" as never, "=", acme as never),
    "the author in the second half": teamsOf(
      inner(
        own(build, "ticket")
          .select("ticket.workspace_id")
          .union(own(build, "message").select("message.author as workspace_id") as never),
      ),
    ),
    "halves with their columns in another order": teamsOf(
      inner(
        own(build, "ticket")
          .select(["ticket.workspace_id", "ticket.author"])
          .union(own(build, "message").select(["message.author", "message.workspace_id"]) as never),
      ),
    ),
  };
};

/** What goes wrong in each one stands in its name. */
export const untied = (build: Builder): Record<string, Statement> => ({
  ...noTie(build),
  ...noTieInJoin(build),
  ...noTieInside(build),
  ...noTieInHalves(build),
  ...noTieInChanges(build),
  ...noTieByName(build),
  ...wrongColumn(build),
  ...wrongHalf(build),
});
