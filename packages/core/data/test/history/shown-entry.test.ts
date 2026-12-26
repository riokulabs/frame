// What of an entry somebody sees, without a server (RFC 25 rules 31 to 35, 49, 50, 56 and 57).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asker } from "@unpublished/access";
import type { Json } from "@unpublished/contracts";
import {
  readerOf,
  type StoredEntry,
  type StoredValues,
  shownEntry,
  targetsIn,
  visibleIn,
} from "../../src/history/shown-entry.ts";
import { anaId, idOf, model } from "../save/support/desk.ts";

const [collection] = model.collections;
assert.ok(collection?.name === "ticket");
const reader = readerOf(collection, { title: "a", restricted: ["secret"] });
const [title, secret, status, customer] = ["title", "secret", "status", "customer"].map(
  (name) => `app.fld_${name}`,
) as [...[string, string, string, string]];
const at = "2026-12-23T10:00:00.000Z";
const entryWith = (more: Partial<StoredEntry>): StoredEntry => ({
  ...{ at, version: 2, kind: "update", keys: [title], cause: "request", parts: [{ name: "ticket.raise" }], part: 0 },
  ...{ form: 1, ...more },
});
const saved = (values: Readonly<Record<string, readonly [Json, Json]>>): StoredValues =>
  Object.fromEntries(
    Object.entries(values).map(([key, [old, now]]) => [key, [{ value: old }, { value: now }, "marked salt"]]),
  );
function shown(more: Partial<StoredEntry>, values?: StoredValues, there: readonly string[] = []) {
  const visible = visibleIn(reader, entryWith(more));
  return visible && shownEntry(reader, visible, values, ({ id }) => there.includes(id));
}

test("(S) an entry names who made it and what caused it, and nothing else that is stored of them", () => {
  const more = { scope: "marked", secret: "marked", roles: ["marked"] };
  const [token, agent] = [idOf(7), idOf(8)];
  const cases: readonly [stored: object, author: object][] = [
    [
      { kind: "member", member: anaId },
      { kind: "member", member: anaId },
    ],
    [
      { kind: "token", token, member: anaId },
      { kind: "token", token, member: anaId },
    ],
    [
      { kind: "agent", agents: [agent], member: anaId },
      { kind: "agent", agents: [agent], member: anaId },
    ],
    [
      { kind: "service", service: "sync", token },
      { kind: "service", service: "sync", token },
    ],
    [{ kind: "system", role: "marked" }, { kind: "system" }],
  ];
  for (const [stored, author] of cases) {
    const by = { ...stored, ...more } as unknown as Asker;
    const parts = [
      { name: "ticket.raise", by },
      { name: "sla.watch", by, causedBy: 0 },
    ];
    const { by: own, causedBy, action } = shown({ parts, part: 1 }) ?? {};
    assert.deepEqual([own, action], [author, "sla.watch"]);
    assert.deepEqual(causedBy, { action: "ticket.raise", by: author, cause: "request" });
  }
  assert.equal("by" in (shown({}) ?? {}), false);
});

test("(S) a hidden field is not named, and whether its values are kept is not said", () => {
  const both = { keys: [title, secret] };
  assert.deepEqual(shown(both, saved({ [title]: ["a", "b"] })), {
    ...{ at, version: 2, kind: "update", action: "ticket.raise", cause: "request", kept: true },
    fields: [{ field: "title", old: "a", new: "b" }],
  });
  const lost = shown(both, saved({ [secret]: ["marked", "marked"] }));
  assert.deepEqual([lost?.kept, lost?.fields], [false, [{ field: "title" }]]);
  assert.equal(shown({ keys: [secret] }), undefined);
  // That the record was made is no secret for whoever may read it.
  assert.deepEqual(shown({ kind: "create", keys: [secret] })?.fields, []);
});

test("a field that nobody here knows gives `other`, and so does an entry in the form of a newer release", () => {
  const unknown = shown({ keys: ["csat.fld_skip", secret] }, saved({ "csat.fld_skip": ["marked", "marked"] }));
  assert.deepEqual([unknown?.other, unknown?.kept, unknown?.fields], [true, true, []]);
  assert.deepEqual(shown({ form: 2, keys: [title] }, saved({ [title]: ["marked", "marked"] })), {
    ...{
      at,
      version: 2,
      kind: "update",
      action: "ticket.raise",
      cause: "request",
      other: true,
      kept: true,
      fields: [],
    },
  });
});

test("an append-only record has its values itself, and nothing says what a later change of it was", () => {
  const fixed = { ...reader, isAppendOnly: true };
  const fieldsOf = (kind: StoredEntry["kind"]) => {
    const visible = visibleIn(fixed, entryWith({ kind }));
    assert.ok(visible);
    const { kept, fields } = shownEntry(fixed, visible, undefined, () => false);
    return [kept, fields];
  };
  assert.deepEqual(fieldsOf("create"), [true, [{ field: "title", old: null, new: "a" }]]);
  assert.deepEqual(fieldsOf("update"), [false, [{ field: "title" }]]);
});

test("(S) a state has its name, and a link that the reader cannot follow is unavailable", () => {
  const values = saved({ [status]: ["st_ok", null], [customer]: [idOf(1), idOf(2)] });
  const keys = [status, customer];
  assert.deepEqual(shown({ keys }, values, [idOf(2)])?.fields, [
    { field: "status", old: "approved", new: null },
    { field: "customer", old: { unavailable: true }, new: idOf(2) },
  ]);
  const visible = visibleIn(reader, entryWith({ keys }));
  assert.ok(visible);
  assert.deepEqual(
    targetsIn(reader, visible, values).map(({ id }) => id),
    [idOf(1), idOf(2)],
  );
});
