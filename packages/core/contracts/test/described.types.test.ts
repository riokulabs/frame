// What the compiler takes and refuses in an edge that describes itself (RFC 37 rule 27). When a line below
// `@ts-expect-error` begins to compile, the type check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Described, type Description, definePlugin } from "@unpublished/contracts";

const about: Described = {
  actions: [],
  collections: [
    {
      ...{ name: "ticket", owner: "app", plural: "tickets" },
      fields: {
        subject: {
          ...{ type: "string", settings: { max: 200 }, required: true, nullable: false, notEmpty: true },
          ...{ personal: true, compares: ["eq", "in"], sorts: true },
        },
      },
      relations: { requester: { collection: "customer", single: true } },
    },
  ],
  settings: { off: [] },
};

test("RFC 37 rule 27: an edge describes what it offers, from what it hears about the app", () => {
  const edge = definePlugin({
    key: "list",
    describe({ actions, collections, settings }) {
      if (!Array.isArray(settings.off)) {
        return { ok: false, problems: [{ code: "list.wrong_off", message: "off is no list.", fix: "write a list." }] };
      }
      const fields = collections.flatMap(({ name, fields }) =>
        Object.entries(fields).flatMap(([field, { personal, compares }]) =>
          personal ? [] : [`${name}.${field}: ${compares.join()}`],
        ),
      );
      return {
        ok: true,
        offers: [...actions.map(({ name }) => name), ...collections.map(({ name }) => `${name}.read`)],
        documents: { "fields.json": JSON.stringify(fields) },
        routes: collections.map(({ name, plural }) => ({ address: `GET /${plural}`, offers: `${name}.read` })),
      };
    },
  });
  assert.deepEqual(edge.describe?.(about), {
    ok: true,
    offers: ["ticket.read"],
    documents: { "fields.json": "[]" },
    routes: [{ address: "GET /tickets", offers: "ticket.read" }],
  });
});

/** Never called: only the compiler reads it. */
export function refused(given: Described): Description[] {
  const [action] = given.actions;
  const [collection] = given.collections;
  const field = collection?.fields.subject;
  if (action === undefined || collection === undefined || field === undefined) {
    return [];
  }
  // @ts-expect-error: the list of actions belongs to the app.
  given.actions.push(action);
  // @ts-expect-error: the same for an action.
  action.summary = "";
  // @ts-expect-error: and for its input.
  action.input.more = field;
  // @ts-expect-error: the list of collections.
  given.collections.pop();
  // @ts-expect-error: a collection.
  collection.plural = "";
  // @ts-expect-error: its fields.
  collection.fields.more = field;
  // @ts-expect-error: a field that was personal stays so.
  field.personal = false;
  // @ts-expect-error: its comparisons.
  field.compares.push("contains");
  // @ts-expect-error: its relations.
  collection.relations.more = { collection: "ticket", single: true };
  // @ts-expect-error: the settings.
  given.settings.off = [];
  return [
    // @ts-expect-error: the routes are missing.
    { ok: true, offers: [], documents: {} },
    // @ts-expect-error: a document is a text.
    { ok: true, offers: [], documents: { "a.json": {} }, routes: [] },
    // @ts-expect-error: a problem says how to correct it.
    { ok: false, problems: [{ code: "list.wrong_off", message: "off is no list." }] },
  ];
}
