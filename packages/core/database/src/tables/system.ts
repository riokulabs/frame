// The tables of the framework that saving a record needs (RFC 24), the one for repeat keys (RFC 23), and those of the
// trash (RFC 25). And those that say which workspaces there are (RFC 35), who has which role (RFC 38) and which tokens
// (RFC 39), and who can sign in (RFC 45), and how often somebody tried (RFC 52). And jobs (RFC 43).
import type { Engine } from "../connect/connect.ts";
import { type Column, id, moment, type Typed, text } from "./columns.ts";
import { type Key, key, type Table } from "./keys.ts";

/** What one or several actions changed, in the order in which their commits were made. */
export const changesByCommit = key("ix", "sys_change", ["workspace_id", "commit", "record"]);

/** They are no collections (RFC 24 rule 42): no model has an ID like these, and no column belongs to a field. */
export function savingTables(engine: Engine): Table[] {
  const short = text(engine, "varchar(16)");
  const name = text(engine, "varchar(190)");
  const digest = text(engine, "varchar(71)");
  const at = moment(engine);
  const whole: Typed = { form: "integer", type: "bigint" };
  const json: Typed = { form: "json", type: engine === "postgres" ? "jsonb" : "json" };

  return [
    table(
      "sys_record",
      ["id"],
      [
        ["leads_to", "id"],
        ["ended_at", "id"],
      ],
      {
        ...{ id, collection: name, state: short },
        turn: { ...whole, default: 0 }, // rises whenever somebody asks for this record, as for a room
        leads_to: optional(id),
        marks: optional(json),
        // Of a deleted one, when it was deleted. Its row goes once nothing of its history is left, and not
        // before. By the index, a night finds these rows without reading those of all records.
        ended_at: optional(at),
      },
    ),
    // What each record takes, such as a booking its room, and from when to when. An empty start or end: it has none.
    // `counts_with` is `thing`, or the field of the thing that says how many there are, such as chairs, or the entry that gives
    // out the `value`, such as a seat.
    table("sys_taken", ["record", "entry"], [["thing", "counts_with", "value", "ends_at"]], {
      ...{
        record: id,
        entry: name,
        thing: id,
        counts_with: name,
        value: optional(text(engine, "varchar(512)")),
        amount: whole,
        starts_at: optional(at),
        ends_at: optional(at),
      },
    }),
    // It names a collection and a field, each by owner and ID, which takes more than 190 characters.
    table("sys_counter", ["field"], [], { field: text(engine, "varchar(300)"), last: whole }),
    // The history, split by month: a whole month can go at once. The rows of one change have the same time, so they stand in
    // the same month, and one finds the other without a search.
    byMonth("sys_commit", ["id", "at"], [], {
      ...{ id, at, action: name, cause: short },
      member: optional(id),
      ...{ parts: json, events: json, form: whole },
    }),
    byMonth("sys_change", ["record", "version", "at"], [["commit", "record"]], {
      ...{ record: id, version: whole, at, commit: id, part: whole },
      ...{ collection: name, kind: short, fields: json },
    }),
    byMonth("sys_change_values", ["record", "version", "at"], [], {
      ...{ record: id, version: whole, at, values: json },
    }),
    // By the first day of the month: a long text stands there once for each month in which a change has it.
    byMonth("sys_change_large", ["record", "field", "digest", "month"], [], {
      ...{ record: id, field: name, digest, month: { form: "date", type: "date" }, value: json },
    }),
    // Which month of each of these four was emptied last, and when, so that one goes in a night, however many servers run. It has
    // four rows at most. The app only reads it: the procedure that empties a month writes here.
    shared("sys_emptied", ["split"], [], { split: name, month: { form: "date", type: "date" }, at }),
    table("sys_made", ["record"], [["at", "record"]], {
      ...{ record: id, collection: name, at, caller: name, hash: digest, form: whole },
    }),
    table("sys_request_key", ["caller", "action", "key"], [["saved_at"]], {
      ...{ caller: name, action: name, key: name, input_hash: digest },
      answer: optional(json),
      ...{ form: whole, saved_at: at },
    }),
    table(
      "sys_trash",
      ["record"],
      [
        ["deletion", "record"],
        ["at", "record"],
      ],
      {
        ...{ record: id, collection: name, deletion: id },
        along_with: optional(id),
        ...{ at, version: whole, values: json },
        columns: optional(json),
        form: whole,
      },
    ),
    table("sys_trash_link", ["deletion", "target", "record", "field"], [["field", "record"]], {
      ...{ deletion: id, target: id, record: id, field: name, version: whole },
    }),
  ];
}

/**
 * What the names in `sys_member_role` mean. It stands in each row of `sys_access`, so a release sees whether it knows them. In
 * form 1, `core.owner` is the role that every app has. Before that it was called `owner`, and there was no such number.
 */
export const accessForm = 1;

/** `members` is the table of the members. */
export function accessTables(engine: Engine, members: string): Table[] {
  const at = moment(engine);
  const version: Typed = { form: "integer", type: "bigint" };
  const days: Typed = { form: "integer", type: "integer" };
  const roles = table("sys_member_role", ["member_id", "role"], [["role"]], {
    ...{ member_id: id, role: text(engine, "varchar(40)") },
    given_by: optional(id), // left out when a role comes from the command line
    given_at: at,
  });
  const tokens = table("sys_token", ["id"], [["member_id"]], {
    ...{ id, version, member_id: id, name: text(engine, "varchar(80)"), scope: text(engine, "varchar(20)") },
    ...{ days, made_at: at, ends_at: at },
    ...{ stopped_at: optional(at), stopped_by: optional(id) },
  });
  const secrets = table("sys_token_secret", ["id"], [["token_id"]], {
    ...{ id, token_id: id, hash: text(engine, "varchar(71)"), first: text(engine, "varchar(12)"), made_at: at },
    ends_at: optional(at), // left out when it ends with its token
    used_at: optional(at),
  });
  return [
    pointing(roles, "member_id", members),
    table("sys_access", [], [], { version, form: { form: "integer", type: "smallint" } }),
    pointing(tokens, "member_id", members),
    pointing(secrets, "token_id", tokens.name),
  ];
}

/** The key has the workspace in it, so nothing here belongs to a member or a token of another one. */
const pointing = (from: Table, column: string, target: string): Table => ({
  ...from,
  keys: [...from.keys, key("fk", from.name, ["workspace_id", column], target)],
});

const user = "sys_user";

/**
 * A person has one account for all workspaces, so these have no `workspace_id`: no session can read them (RFC 16 rule
 * 52). They keep the hash of a secret, and never the secret.
 */
export function accountTables(engine: Engine): Table[] {
  const realm = text(engine, "varchar(40)");
  const address = text(engine, "varchar(254)");
  const at = moment(engine);
  const digest = text(engine, "varchar(71)");
  const ofUser = (table: string) => key("fk", table, ["user_id"], user);
  const [passwords, signIns, links] = ["sys_user_password", "sys_sign_in", "sys_link"] as const;
  const tries = "sys_try";
  return [
    shared(user, ["id"], [key("uq", user, ["realm", "address"])], { id, realm, address, made_at: at }),
    shared(passwords, ["user_id"], [ofUser(passwords)], { user_id: id, hash: text(engine, "varchar(500)") }),
    shared(signIns, ["hash"], [key("ix", signIns, ["user_id"]), ofUser(signIns)], {
      ...{ hash: digest, user_id: id, made_at: at, ends_at: at },
    }),
    // One row for each address, so only the newest link counts (rule 8).
    shared(links, ["realm", "kind", "address"], [key("uq", links, ["hash"])], {
      ...{ realm, kind: text(engine, "varchar(20)"), address, hash: digest, ends_at: at },
    }),
    // Names nobody, and no user (RFC 52 rule 5).
    shared(tries, ["id"], [key("ix", tries, ["about", "ends_at"]), key("ix", tries, ["ends_at"])], {
      ...{ id, about: text(engine, "varchar(43)"), ends_at: at },
    }),
  ];
}

const [job, jobName, jobCount] = ["sys_job", "sys_job_name", "sys_job_count"] as const;
const schedule = "sys_schedule";
/** For what is due. */
export const schedulesByTime = key("ix", schedule, ["name", "next"]);
/** For those that no release has any more. */
export const schedulesByEnd = key("ix", schedule, ["gone_at"]);
/**
 * They begin with the state and not with the workspace, because what is due is looked for in all workspaces (RFC 43
 * rule 31).
 */
export const jobIndexes = {
  byWorkspace: key("ix", job, ["state", "workspace_id", "at", "id"]),
  byTime: key("ix", job, ["state", "at"]),
  countsByTime: key("ix", jobCount, ["at"]),
};

/** Promised work (RFC 43). What a release knows of it belongs to no workspace. */
export function jobTables(engine: Engine): Table[] {
  const plan = text(engine, "varchar(71)");
  const name = text(engine, "varchar(190)");
  const at = moment(engine);
  const whole: Typed = { form: "integer", type: "bigint" };
  const json: Typed = { form: "json", type: engine === "postgres" ? "jsonb" : "json" };
  return [
    shared(job, ["workspace_id", "id"], [jobIndexes.byWorkspace, jobIndexes.byTime], {
      ...{ workspace_id: id, id, name, state: text(engine, "varchar(16)"), at, first_due: at },
      ...{ input: json, asker: json },
      secret: optional(id), // only when a token asked
      request: text(engine, "varchar(32)"),
      chain: optional(json), // only when another job started it: how often each name was on the way to it
      up_to: optional(whole), // only when its definition, or that of one before it in the chain, allows more jobs than usual
      token: optional(id), // of the try that has it, or that failed last
      ...{ try: whole, lost: whole },
      code: optional(name), // of the last failure
      reason: optional(text(engine, "varchar(200)")), // only when its code gave up, as it stands in that code
      form: whole,
    }),
    shared(jobName, ["name"], [], { name, known: at }),
    // How many jobs the jobs of one request have started, and when they did it last. A row that is old goes.
    shared(jobCount, ["workspace_id", "request"], [jobIndexes.countsByTime], {
      ...{ workspace_id: id, request: text(engine, "varchar(32)"), count: whole, at },
    }),
    // Work at fixed times: one row for each company and schedule.
    shared(
      schedule,
      ["workspace_id", "name"],
      [schedulesByTime, schedulesByEnd, key("ix", schedule, ["failed_since"])],
      {
        ...{ workspace_id: id, name, says: text(engine, "varchar(1000)") },
        next: at,
        gone_at: optional(at), // since when the release that decides does not have it
        latest: optional(at),
        run: optional(id), // the last one, whether it is over or not
        ...{ due_first: optional(at), due_last: optional(at), began: optional(at) },
        left_out: whole, // since this run was made
        // Written when a new run takes the place of one that has failed. Empty again when it takes the place of one that is done.
        ...{ failed_since: optional(at), failed_code: optional(name) },
      },
    ),
    // Each release with its schedules that ever ran here, and which of them decides now.
    shared("sys_plan", ["plan"], [], { plan, first: at, list: json }),
    shared("sys_plan_now", ["one"], [], {
      one: { form: "integer", type: "smallint" }, // always 1
      plan,
      is_done: { form: "boolean", type: "boolean" }, // every company has the rows of this plan
    }),
  ];
}

export const tokenKeyTable = "sys_token_key";

/**
 * The list of all workspaces (RFC 35). It has no `workspace_id`, so no session can read it. With many it is filled in a
 * control database, and empty beside the records. The one row with the names of both databases says in the control database
 * to whom it belongs, and beside the records where their list went. The keys for the seals of all tokens of the app stand
 * beside the list as well (RFC 39 rule 2).
 */
export function directoryTables(engine: Engine): Table[] {
  const name = text(engine, "varchar(63)");
  const server = text(engine, "varchar(64)");
  const directory = shared("sys_directory", ["id"], [key("uq", "sys_directory", ["name"])], {
    ...{ id, name },
    database: optional(name), // left out for the shared one
    placement: optional(name), // the server it lies on, left out for the main one
    ...{ state: text(engine, "varchar(16)"), epoch: { form: "integer", type: "bigint" }, created_at: moment(engine) },
  });
  const one: Typed = { form: "integer", type: "smallint" }; // always 1
  const home = shared("sys_directory_home", ["one"], [], {
    one,
    ...{ directory: server, shared: server, move: text(engine, "varchar(8)"), mark: text(engine, "varchar(32)") },
  });
  const tokenKey = shared(tokenKeyTable, ["id"], [], {
    ...{ id, key: text(engine, "varchar(43)"), made_at: moment(engine) },
    ends_at: optional(moment(engine)), // left out for the newest
  });
  return [directory, home, tokenKey];
}

/** Has one row for each workspace whose records stand in this database (RFC 35 rule 15). */
export const workspaceTable = (engine: Engine): Table =>
  table("sys_workspace", [], [], {
    ...{ state: text(engine, "varchar(16)"), epoch: { form: "integer", type: "bigint" } },
    home: optional(text(engine, "varchar(64)")), // left out in the shared one
  });

type MaybeEmpty = Typed & { readonly required?: false; readonly default?: number };
type Columns = Readonly<Record<string, MaybeEmpty>>;
const optional = (typed: Typed): MaybeEmpty => ({ ...typed, required: false });

/** The workspace is the first column, and the first of the primary key and of each index, so that nobody can leave it out. */
function table(
  name: string,
  primary: readonly string[],
  indexes: readonly (readonly string[])[],
  columns: Columns,
): Table {
  const others = indexes.map((index) => key("ix", name, ["workspace_id", ...index]));
  return shared(name, ["workspace_id", ...primary], others, { workspace_id: id, ...columns });
}

const byMonth = (...given: Parameters<typeof table>): Table => ({ ...table(...given), splitBy: given[1].at(-1) ?? "" });

/** One that belongs to no workspace by itself. */
function shared(name: string, primary: readonly string[], others: readonly Key[], columns: Columns): Table {
  return {
    name,
    collection: { owner: "core", id: name },
    columns: Object.entries(columns).map(([column, typed]): Column => ({ name: column, required: true, ...typed })),
    keys: [key("pk", name, primary), ...others],
  };
}
