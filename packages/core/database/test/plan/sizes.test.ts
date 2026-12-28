// RFC 18 rule 22: until contracting, the old columns and indexes stand beside the new ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field, IndexPart } from "@unpublished/schema";
import { storedNames } from "../../src/plan/names.ts";
import { tooLargeAlone, tooLargeTogether, tooLargeWith } from "../../src/plan/sizes.ts";
import { app, collection, csat, modelOf } from "../fixtures/helpdesk-model.ts";

const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const string = (n: number, max = 512): Field => ({
  ...{ ...app(`fld_s${n}`), name: `s${n}`, type: "string", max, required: false, unique: false },
});
const text = (n: number): Field => ({ ...app(`fld_t${n}`), name: `t${n}`, type: "text", required: false });
const flag = (n: number): Field => ({ ...app(`fld_f${n}`), name: `f${n}`, type: "boolean", required: false });
const ticketOf = (fields: Field[], indexes: IndexPart[][] = []) =>
  collection(app("col_ticket"), "ticket", fields, { indexes });
const together = (before: Collection, after: Collection) =>
  tooLargeTogether({ model: modelOf(before), hidden: [] }, modelOf(after), () => undefined);

const tooLarge = (place: string, message: string) => [
  {
    ...{ code: "migration.too_large", message, where: [{ place }] },
    fix: "Remove the old ones now and contract. Then add the new ones in a later migration.",
  },
];
const start = "Until contracting, what this plan removes from ticket stands beside what it adds. ";

test("S-023.1: ten of 31 texts are replaced", () => {
  const before = ticketOf(numbers(1, 31).map((n) => string(n)));
  assert.deepEqual(
    together(before, ticketOf(numbers(11, 41).map((n) => string(n)))),
    tooLarge(
      "ticket: fields",
      `${start}Together these are 41 fields, which weigh 84050. At most 250 are possible, and they can weigh at most 65000.`,
    ),
  );
  assert.deepEqual(
    together(before, ticketOf(numbers(11, 31).map((n) => string(n)))),
    [],
    "Only removing them is possible.",
  );
});

test("rule 22: 250 fields together are possible, and 251 are not", () => {
  const before = ticketOf(numbers(1, 200).map(flag));
  assert.deepEqual(together(before, ticketOf(numbers(51, 250).map(flag))), []);
  assert.deepEqual(
    together(before, ticketOf(numbers(51, 251).map(flag))),
    tooLarge(
      "ticket: fields",
      `${start}Together these are 251 fields, which weigh 6024. At most 250 are possible, and they can weigh at most 65000.`,
    ),
  );
});

test("rule 22: the columns of a table weigh 7900 together, and not more", () => {
  const before = ticketOf(numbers(1, 100).map(text));
  assert.deepEqual(together(before, ticketOf(numbers(93, 192).map(text))), []); // 192 * 41 = 7872
  assert.deepEqual(
    together(before, ticketOf(numbers(94, 193).map(text))),
    tooLarge("ticket: fields", `${start}Together the columns weigh 7913. At most 7900 is possible.`),
  );
});

test("RFC 19 rule 28: what several earlier migrations left counts together, each field once", () => {
  const stored = (from: number, to: number) => ({
    model: modelOf(ticketOf(numbers(from, to).map((n) => string(n)))),
    hidden: [],
  });
  const next = (to: number) => modelOf(ticketOf(numbers(11, to).map((n) => string(n))));
  const codes = (to: number) =>
    tooLargeWith([stored(1, 20), stored(11, 20)], next(to), () => undefined).map(({ code }) => code);
  assert.deepEqual(codes(31), []);
  assert.deepEqual(codes(32), ["migration.too_large"]);
});

const indexOf = (n: number): IndexPart[] => [{ field: app(`fld_s${n}`) }];
test("rule 22: 63 indexes together are possible, and 64 are not", () => {
  const fields = numbers(1, 20).map((n) => string(n));
  // Three kinds for each field: alone, with "createdAt" and with "updatedAt".
  const all = numbers(1, 20).flatMap((n) => [
    indexOf(n),
    [...indexOf(n), { system: "createdAt" } as const],
    [...indexOf(n), { system: "updatedAt" } as const],
  ]);
  const more: IndexPart[][] = numbers(1, 4).map((n) => [...indexOf(n), { system: "version" }]);
  const before = ticketOf(fields, all);
  assert.deepEqual(together(before, ticketOf(fields, [...all.slice(10), ...more.slice(0, 3)])), []);
  assert.deepEqual(
    together(before, ticketOf(fields, [...all.slice(10), ...more])),
    tooLarge("ticket: indexes", `${start}Together these are 64 indexes. At most 63 are possible.`),
  );
});

test("rule 22: a unique index stands beside the ordinary one of its relation", () => {
  const link = (n: number, unique: boolean): Field => ({
    ...{ ...app(`fld_r${n}`), name: `r${n}`, type: "relation", target: { owner: "core", id: "col_member" } },
    ...{ global: false, onDelete: "restrict", required: false, unique },
  });
  const links = (unique: boolean, count: number) => ticketOf(numbers(1, 40).map((n) => link(n, unique && n <= count)));
  assert.deepEqual(together(links(false, 0), links(true, 23)), []);
  assert.deepEqual(
    together(links(false, 0), links(true, 24)),
    tooLarge("ticket: indexes", `${start}Together these are 64 indexes. At most 63 are possible.`),
  );
});

test("rule 22: a plugin that comes back in a newer version is compared with what is hidden", () => {
  const survey = (fields: Field[]) => collection(csat("col_survey"), "csat.survey", fields);
  const before = { model: modelOf(), hidden: [survey(numbers(1, 31).map((n) => string(n)))] };
  const [problem, ...others] = tooLargeTogether(
    before,
    modelOf(survey(numbers(2, 32).map((n) => string(n)))),
    () => undefined,
  );
  assert.deepEqual([problem?.where, others], [[{ place: "csat.survey: fields" }], []]);
});

test("rule 22: what is too large by itself is not a matter of what goes", () => {
  const columns = ticketOf(numbers(1, 193).map(text));
  assert.deepEqual(together(ticketOf([text(1)]), columns), []);
  const parts = ["id", "version", "createdAt", "createdBy", "updatedAt"] as const;
  const indexes = numbers(1, 13).flatMap((n) => parts.map((system) => [...indexOf(n), { system }]));
  const fields = numbers(1, 13).map((n) => string(n));
  assert.deepEqual(together(ticketOf(fields), ticketOf(fields, indexes)), []);
});

test("a collection that is too large by itself is said once, although it fits on neither database", () => {
  const alone = (one: Collection) => tooLargeAlone(modelOf(one), () => undefined);
  assert.deepEqual(alone(ticketOf(numbers(1, 192).map(text))), []); // 7,872
  assert.deepEqual(alone(ticketOf(numbers(1, 193).map(text))), [
    {
      code: "migration.too_large",
      message:
        "The fields of ticket weigh 7913, and those of a table at most 7900. " +
        "A field with text weighs 41, a zonedDatetime 56 and any other 24.",
      where: [{ place: "ticket: fields" }],
      fix: "Move fields to a collection of their own.",
    },
  ]);
  const unique = numbers(1, 64).map(
    (n): Field => ({ ...app(`fld_i${n}`), name: `i${n}`, type: "integer", required: false, unique: true }),
  );
  assert.deepEqual(
    alone(ticketOf(unique)).map(({ code, where }) => [code, where]),
    [["migration.too_large", [{ place: "ticket: indexes" }]]],
  );
  assert.deepEqual(alone({ ...ticketOf([]), scope: "global" }), [], "That is no question of size.");
});

test("S-012.1 planning refuses what would stop halfway, because a column stays as wide as its text ever was", () => {
  const all = (max: number) => numbers(1, 31).map((n) => string(n, max));
  /** After these versions of the collection, one after the other. */
  const planned = (before: readonly Collection[], after: Collection) => {
    const finished = before.map((one) => ({ migration: { model: modelOf(one), hidden: [] } }));
    const last = finished.at(-1)?.migration ?? assert.fail();
    return tooLargeTogether(last, modelOf(after), storedNames({ finished })).map(({ where, message }) => [
      where,
      message,
    ]);
  };
  const lowered = [ticketOf(all(512)), ticketOf(all(60))];
  const more = numbers(32, 41).map((n) => string(n, 120));
  assert.deepEqual(planned([ticketOf(all(60))], ticketOf([...all(60), ...more])), []);
  const [[place, message] = [], ...others] = planned(lowered, ticketOf([...all(60), ...more]));
  assert.deepEqual([place, others], [[{ place: "ticket: fields" }], []]);
  assert.match(String(message), /that is so for "?s1"?, .*Together these are 41 fields, which weigh 68690\./u); // 31 * 2050 + 10 * 514

  // An index over two that were long once, and one that goes while its texts get longer.
  const both = [...indexOf(1), ...indexOf(2)];
  const refused = [[[{ place: "ticket: indexes" }], true]];
  const ofIndex = (found: ReturnType<typeof planned>) =>
    found.map(([where, text]) => [where, /The index over .* weigh(s|) 4104 /u.test(String(text))]);
  assert.deepEqual(ofIndex(planned(lowered, ticketOf(all(60), [both]))), refused);
  assert.deepEqual(ofIndex(planned([ticketOf(all(60), [both])], ticketOf(all(512)))), refused);
});
