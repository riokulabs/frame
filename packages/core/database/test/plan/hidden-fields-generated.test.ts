// RFC 49 rules 22 to 25, generated: plugins go and come back over several migrations. The changes, applied to what was
// stored, give what is stored next, and nothing is gone without a loss in the plan.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field, HiddenField, IndexPart, Ref } from "@unpublished/schema";
import { type Change, compareModels, type Stored } from "../../src/plan/compare.ts";
import { collection, modelOf } from "../fixtures/helpdesk-model.ts";

type Pick = <T>(items: readonly T[]) => T;
/** The same for the same seed (mulberry32). */
function pickFrom(seed: number): Pick {
  let state = seed;
  return (items) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[((mixed ^ (mixed >>> 14)) >>> 0) % items.length] as (typeof items)[number];
  };
}

const yes = [true, true, true, false];
const integer = (ref: Ref, name: string, max: number): Field => ({
  ...{ ...ref, name, type: "integer", required: false, unique: false, max },
});

/** Each enabled plugin adds some of three fields, with a new limit now and then and sometimes an index. */
function withAdded(pick: Pick, holder: Collection, plugins: readonly string[]): Collection {
  const added = plugins
    .toSorted()
    .map((owner) =>
      ["a", "b", "c"]
        .filter(() => pick(yes))
        .map((name) => integer({ owner, id: `fld_${owner}_${name}` }, `${owner}_${name}`, pick([5, 9]))),
    );
  const indexes = added.flatMap(([first]): IndexPart[][] =>
    first !== undefined && pick(yes)
      ? [[{ field: { owner: first.owner, id: first.id } }, { system: "createdAt" }]]
      : [],
  );
  return { ...holder, fields: [...holder.fields, ...added.flat()], indexes };
}

function collectionsOf(pick: Pick, enabled: ReadonlySet<string>): Collection[] {
  const own = (owner: string, id: string, name: string) =>
    collection({ owner, id }, name, [integer({ owner, id: "fld_own" }, "own", 5)]);
  const all = [own("app", "col_team", "team"), own("app", "col_ticket", "ticket")].filter(() => pick(yes));
  const survey = enabled.has("csat") && pick(yes) ? [own("csat", "col_survey", "csat.survey")] : [];
  return [...survey, ...all].map((one) =>
    withAdded(
      pick,
      one,
      [...enabled].filter((key) => key !== one.owner),
    ),
  );
}

const textOf = ({ owner, id }: Ref) => `${owner} ${id}`;
const indexText = ({ owner }: Ref, parts: readonly IndexPart[]) =>
  parts
    .map((part) => ("system" in part ? { owner, id: part.system } : part.field))
    .map((one) => (one.owner === owner || one.owner === "app" ? one.id : `${one.owner}.${one.id}`))
    .join(", ");

/** All that is stored, in one form without an order: a line for each thing. */
function linesOf({ model, hidden, hiddenFields = [] }: Stored): string[] {
  const lines = (where: string) => (one: Collection) => [
    `${where} ${textOf(one)}`,
    ...one.fields.map((field) => `${textOf(one)}: field ${JSON.stringify(field)}`),
    ...one.indexes.map((parts) => `${textOf(one)}: index ${indexText(one, parts)}`),
  ];
  const ofField = (one: HiddenField) => `${textOf(one.collection)}: hidden ${JSON.stringify(one.field)}`;
  return [...model.collections.flatMap(lines("model")), ...hidden.flatMap(lines("away")), ...hiddenFields.map(ofField)];
}

/** Knows only what a change says. */
function apply(before: Stored, changes: readonly Change[]): string[] {
  const lines = new Set(linesOf(before));
  const move = (from: string, to?: string) => {
    assert.ok(lines.delete(from), `Nothing is there to change: ${from}`);
    if (to !== undefined) {
      lines.add(to);
    }
  };
  for (const { change, collection: ref, field, part, from, to } of changes) {
    const at = textOf(ref);
    const [away, there] = [change === "hide" ? "model" : "away", change === "hide" ? "away" : "model"];
    const back = change === "hide" ? "hidden" : "field";
    const value = (to as { value?: unknown } | undefined)?.value;
    const line = [...lines].find((one) => {
      const [, kind, json] = /^[^:]*: (field|hidden) (.*)$/.exec(one) ?? [];
      const isIt = json !== undefined && one.startsWith(`${at}: `) && textOf(JSON.parse(json)) === textOf(field ?? ref);
      return isIt && kind === (change === "show" ? "hidden" : "field");
    });
    if (field !== undefined && change === "add") {
      lines.add(`${at}: field ${JSON.stringify(value)}`);
    } else if (field !== undefined) {
      assert.ok(line !== undefined, `Nothing is there to ${change}: ${at} ${field.id}`);
      const json = line.slice(line.indexOf("{"));
      const next = change === "limit" ? JSON.stringify({ ...JSON.parse(json), [String(part)]: to }) : json;
      const kind = change === "limit" ? "field" : back;
      move(line, change === "remove" ? undefined : `${at}: ${kind} ${next}`);
    } else if (part !== undefined) {
      const index = `${at}: index ${part}`;
      change === "add" ? lines.add(index) : change === "remove" ? move(index) : undefined;
    } else if (change === "add") {
      const added = { model: { collections: [value as Collection] }, hidden: [] };
      linesOf(added).map((one) => lines.add(one));
    } else if (change === "remove") {
      const gone = from as unknown as Collection & { hiddenFields?: Field[] };
      const hiddenFields = (gone.hiddenFields ?? []).map((one) => ({ collection: ref, field: one }));
      const wasAway = lines.has(`away ${at}`);
      const all = { model: { collections: wasAway ? [] : [gone] }, hidden: wasAway ? [gone] : [], hiddenFields };
      linesOf(all).map((one) => move(one));
    } else {
      move(`${away} ${at}`, `${there} ${at}`);
    }
  }
  return [...lines].toSorted();
}

test("rules 22 to 25: the changes give what is stored next, and no value goes without a loss", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 300; seed++) {
    const pick = pickFrom(seed);
    let before: Stored = { model: modelOf(), hidden: [] };
    for (let step = 1; step <= 6; step++) {
      const enabled = new Set(["csat", "nps", "sla"].filter(() => pick([true, false])));
      const model = modelOf(...collectionsOf(pick, enabled));
      const outcome = compareModels(before, model, enabled);
      assert.ok(outcome.ok, `Seed ${seed}, step ${step}: ${JSON.stringify(outcome)}`);
      const { changes, ok: _, ...left } = outcome;
      const next: Stored = { model, ...left };
      assert.deepEqual(apply(before, changes), linesOf(next).toSorted(), `Seed ${seed}, step ${step}`);
      const again = compareModels(next, model, enabled);
      assert.deepEqual(again, { ok: true, changes: [], ...left }, `Seed ${seed}, step ${step}, planned again`);
      for (const one of changes) {
        const isLoss = one.change === "remove" && (one.field !== undefined || one.part === undefined);
        assert.equal(one.loss, isLoss);
        assert.ok(
          !(one.change === "remove" && one.field && !enabled.has(one.field.owner)),
          "A disabled plugin lost it.",
        );
        seen.add(`${one.change}${one.field === undefined ? "" : " field"}`);
      }
      before = next;
    }
  }
  assert.deepEqual([...seen].toSorted(), [
    ...["add", "add field", "hide", "hide field", "limit field", "remove", "remove field", "show", "show field"],
  ]);
});
