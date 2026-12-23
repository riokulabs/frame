// The tables of the framework that saving a record needs (RFC 24), the one for repeat keys (RFC 23), and those of the
// trash (RFC 25). And those that say who has which role (RFC 38).
import type { Engine } from "../connect/connect.ts";
import { type Column, id, moment, type Typed, text } from "./columns.ts";
import { key, type Table } from "./keys.ts";

/** They are no collections (RFC 24 rule 42): no model has an ID like these, and no column belongs to a field. */
export function savingTables(engine: Engine): Table[] {
  const short = text(engine, "varchar(16)");
  const name = text(engine, "varchar(190)");
  const digest = text(engine, "varchar(71)");
  const at = moment(engine);
  const whole: Typed = { form: "integer", type: "bigint" };
  const json: Typed = { form: "json", type: engine === "postgres" ? "jsonb" : "json" };

  return [
    table("sys_record", ["id"], [["leads_to", "id"]], {
      ...{ id, collection: name, state: short },
      leads_to: optional(id),
      marks: optional(json),
    }),
    // It names a collection and a field, each by owner and ID, which takes more than 190 characters.
    table("sys_counter", ["field"], [], { field: text(engine, "varchar(300)"), last: whole }),
    table("sys_commit", ["id"], [], {
      ...{ id, at, action: name, cause: short },
      member: optional(id),
      ...{ parts: json, form: whole },
    }),
    table("sys_change", ["record", "version"], [["commit", "record"]], {
      ...{ record: id, version: whole, commit: id, part: whole },
      ...{ collection: name, kind: short, fields: json },
    }),
    table("sys_change_values", ["record", "version"], [["at", "record"]], {
      ...{ record: id, version: whole, at, values: json },
    }),
    table("sys_change_large", ["record", "field", "digest"], [["at", "record"]], {
      ...{ record: id, field: name, digest, at, value: json },
    }),
    table("sys_made", ["record"], [["at", "record"]], {
      ...{ record: id, collection: name, at, caller: name, hash: digest, form: whole },
    }),
    table("sys_outbox", ["commit"], [], { commit: id, at, events: json, form: whole }),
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

/** `members` is the table of the members. The key to it has the workspace in it, so nobody has a role in another one. */
export function accessTables(engine: Engine, members: string): Table[] {
  const name = "sys_member_role";
  const roles = table(name, ["member_id", "role"], [["role"]], {
    ...{ member_id: id, role: text(engine, "varchar(40)") },
    given_by: optional(id), // left out when a role comes from the command line
    given_at: moment(engine),
  });
  return [
    { ...roles, keys: [...roles.keys, key("fk", name, ["workspace_id", "member_id"], members)] },
    table("sys_access", [], [], { version: { form: "integer", type: "bigint" } }),
  ];
}

type MaybeEmpty = Typed & { readonly required?: false };
const optional = (typed: Typed): MaybeEmpty => ({ ...typed, required: false });

/** The workspace is the first column, and the first of the primary key and of each index, so that nobody can leave it out. */
function table(
  name: string,
  primary: readonly string[],
  indexes: readonly (readonly string[])[],
  columns: Readonly<Record<string, MaybeEmpty>>,
): Table {
  const all = Object.entries({ workspace_id: id, ...columns });
  return {
    name,
    collection: { owner: "core", id: name },
    columns: all.map(([column, typed]): Column => ({ name: column, required: true, ...typed })),
    keys: [
      key("pk", name, ["workspace_id", ...primary]),
      ...indexes.map((index) => key("ix", name, ["workspace_id", ...index])),
    ],
  };
}
