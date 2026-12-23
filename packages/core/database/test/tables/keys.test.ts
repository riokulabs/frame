import assert from "node:assert/strict";
import { test } from "node:test";
import { type StoredNames, type Table, tablesOf } from "@unpublished/database";
import type { Collection, Field, IndexPart, Ref } from "@unpublished/schema";
import { app, collection, model, modelOf, ticket } from "../fixtures/helpdesk-model.ts";

const tablesIn = (of = model, names?: StoredNames): readonly Table[] => {
  const built = tablesOf("postgres", of, names);
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables;
};
/** Without the hashes, which stand in the tests of what the RFC prints. */
const shown = (table: Table | undefined) =>
  table?.keys.map(({ name, kind, columns, target }) => {
    assert.match(name, new RegExp(`^sys_${kind}_${table.name}_[0-9a-f]{10}$`));
    return `${kind} ${columns.join(" ")}${target === undefined ? "" : ` > ${target}`}`;
  });
const keysOf = (name: string) => tablesIn().find((table) => table.name === name);

test("RFC 17 rules 10, 12 to 14 and 17: the keys of ticket and of a plugin's survey", () => {
  assert.deepEqual(shown(keysOf("ticket")), [
    "pk workspace_id id",
    "uq workspace_id number",
    "ix workspace_id team_id status updated_at id",
    "ix workspace_id requester_id created_at id",
    "ix workspace_id assignee_id id",
    "fk workspace_id requester_id > customer",
    "fk workspace_id team_id > team",
    "fk workspace_id assignee_id > sys_member",
  ]);
  assert.deepEqual(shown(keysOf("csat__survey")), [
    "pk workspace_id id",
    // The relation is unique, so it needs no other index.
    "uq workspace_id ticket_id",
    "fk workspace_id ticket_id > ticket",
  ]);
});

test("RFC 17 rules 18 and 19: the names that the RFC prints", () => {
  assert.equal(keysOf("ticket")?.keys[2]?.name, "sys_ix_ticket_17926293fb");
  assert.deepEqual(keysOf("sys_member")?.keys, [
    { name: "sys_pk_sys_member_c4af15e185", kind: "pk", columns: ["workspace_id", "id"] },
    { name: "sys_uq_sys_member_d5ec8e19d4", kind: "uq", columns: ["workspace_id", "user_id"] },
  ]);
});

const team: IndexPart = { field: app("fld_team") };
const status: IndexPart = { field: app("fld_status") };
const id: IndexPart = { system: "id" };
const indexesOf = (indexes: IndexPart[][]) =>
  shown(tablesIn(modelOf({ ...ticket, indexes }))[0])?.filter((text) => text.startsWith("ix"));

test("RFC 17 rules 12 and 14: an index ends with one id, and a relation has one index that begins with it", () => {
  const others = ["ix workspace_id requester_id id", "ix workspace_id team_id id", "ix workspace_id assignee_id id"];
  const [requester, ofTeam, assignee] = others;
  assert.deepEqual(indexesOf([]), others);
  assert.deepEqual(indexesOf([[team], [team, id]]), [ofTeam, requester, assignee]);
  assert.deepEqual(indexesOf([[status, team]]), ["ix workspace_id status team_id id", ...others]);
  assert.deepEqual(indexesOf([[id, team]]), ["ix workspace_id id team_id", ...others]);
  const system: IndexPart[] = (["version", "createdAt", "createdBy", "updatedAt", "updatedBy"] as const).map(
    (name) => ({
      system: name,
    }),
  );
  assert.deepEqual(indexesOf([system]), [
    "ix workspace_id version created_at created_by updated_at updated_by id",
    ...others,
  ]);
});

test("RFC 17 rules 3 and 17: keys use the first names, and a collection can point to itself", () => {
  const parent: Field = {
    ...{ ...app("fld_parent"), name: "parent", type: "relation", target: app("col_ticket"), global: false },
    ...{ onDelete: "restrict", required: false, unique: false },
  };
  const first = new Map([
    ["col_ticket", "request"],
    ["fld_parent", "above"],
  ]);
  const names: StoredNames = (ofCollection, field) => first.get((field ?? ofCollection).id);
  const [request] = tablesIn(modelOf(collection(app("col_ticket"), "ticket", [parent])), names);
  assert.deepEqual(shown(request), [
    "pk workspace_id id",
    "ix workspace_id above_id id",
    "fk workspace_id above_id > request",
  ]);
});

test("RFC 17 rule 17: an ID counts together with its owner", () => {
  const csat = (id: string): Ref => ({ owner: "csat", id });
  const relation = (ref: Ref, name: string, target: Ref): Field => ({
    ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict" },
    ...{ required: false, unique: false },
  });
  const [first] = tablesIn(
    modelOf(
      collection(app("col_a"), "first", [
        relation(app("fld_a"), "own", app("col_a")),
        relation(csat("fld_a"), "other", csat("col_a")),
      ]),
      collection(csat("col_a"), "csat.second", []),
    ),
  );
  assert.deepEqual(
    shown(first)?.filter((text) => text.startsWith("fk")),
    ["fk workspace_id own_id > first", "fk workspace_id other_id > csat__second"],
  );
});

/** With a relation, a unique field and a number, which always has an index, so that each kind of index counts. */
function withIndexes(count: number, ref: Ref = app("col_big")): Collection {
  const field = (id: string) => ({ ...app(`fld_${id}`), name: id });
  const plain = Array.from({ length: count - 3 }, (_, index): Field => {
    const settings = { required: false, unique: false } as const;
    return { ...field(`f${index}`), type: "integer", ...settings };
  });
  const three: Field[] = [
    { ...field("number"), type: "number", unique: false },
    { ...field("code"), type: "integer", required: false, unique: true },
    {
      ...{ ...field("member"), type: "relation", target: { owner: "core", id: "col_member" }, global: false },
      ...{ onDelete: "restrict", required: false, unique: false },
    },
  ];
  const indexes = plain.map(({ owner, id: of }): IndexPart[] => [{ field: { owner, id: of } }]);
  return collection(ref, "big", [...plain, ...three], { indexes });
}

test("RFC 17 rule 15: a table has 63 indexes beside its primary key, and not 64, on both servers", () => {
  for (const engine of ["postgres", "mariadb"] as const) {
    assert.equal(tablesOf(engine, modelOf(withIndexes(63))).ok, true);
    assert.deepEqual(tablesOf(engine, modelOf(withIndexes(64))), {
      ok: false,
      problems: [
        {
          code: "database.too_many_indexes",
          message:
            "The collection big needs 64 indexes, and a table has at most 63. Each relation, unique field and number needs one too.",
          where: [{ place: "big: indexes" }],
          fix: "Remove relations or indexes, or split the collection.",
        },
      ],
    });
  }
});

/** So many fields of each type. */
function withFields(
  counts: Partial<Record<"string" | "text" | "enum" | "state" | "integer" | "zonedDatetime", number>>,
): Collection {
  const settings = { required: false, unique: false } as const;
  const fields = Object.entries(counts).flatMap(([type, count]) =>
    Array.from({ length: count }, (_, index) => {
      const name = `${type.toLowerCase()}${index}`;
      return { ...app(`fld_${name}`), name, type, max: 40, initial: app("st_a"), ...settings } as unknown as Field;
    }),
  );
  return collection(app("col_wide"), "wide", fields);
}

test("RFC 17 rule 27: the fields of a table weigh at most 7,900, on both servers", () => {
  const fitting = [{ string: 192 }, { text: 109, integer: 141 }, { string: 92, integer: 172 }, { zonedDatetime: 141 }];
  const tooLarge: [counts: Parameters<typeof withFields>[0], weight: number][] = [
    [{ string: 192, text: 1 }, 7913],
    [{ text: 109, integer: 143 }, 7901],
    [{ zonedDatetime: 142 }, 7952],
    [{ enum: 193 }, 7913],
    [{ state: 193 }, 7913],
  ];
  for (const engine of ["postgres", "mariadb"] as const) {
    for (const counts of fitting) {
      assert.equal(tablesOf(engine, modelOf(withFields(counts))).ok, true, JSON.stringify(counts));
    }
    for (const [counts, weight] of tooLarge) {
      assert.deepEqual(tablesOf(engine, modelOf(withFields(counts))), {
        ok: false,
        problems: [
          {
            code: "database.row_too_large",
            message:
              `The fields of wide weigh ${weight}, and those of a table at most 7900. ` +
              "A field with text weighs 41, a zonedDatetime 56 and any other 24.",
            where: [{ place: "wide: fields" }],
            fix: "Move fields to a collection of their own.",
          },
        ],
      });
    }
  }
});
