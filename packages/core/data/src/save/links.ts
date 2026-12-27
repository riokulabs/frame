// What a record that is made or changed points to: whether each who does it may read that, and what a rule asks about the
// records around it (RFC 24 rules 5 to 7).
import { type Access, decide, type Principal, type Rule } from "@unpublished/access";
import { holds, type Loaded, type Params, type Plain } from "@unpublished/conditions";
import { type Session, type Table, whereOf } from "@unpublished/database";
import { collectionIn, type Model } from "@unpublished/schema";
import { notFound } from "../error.ts";
import { askedOf, type Related, relatedIn, wayOf, wholeOf } from "./loaded.ts";
import { tableIn } from "./places.ts";
import { outOfReach } from "./reach.ts";
import {
  type Answer,
  type Answers,
  isAnything,
  isItself,
  type Link,
  linksAlong,
  linksOf,
  loadedNext,
  type NextRecord,
} from "./rights.ts";
import type { NamedRecord } from "./save.ts";

interface Place {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  readonly session: Session;
}

/**
 * Comes before every condition: whoever may not read a customer would otherwise learn from the refusal what stands in it.
 * It names the relations, and not whether the target is hidden, deleted or unknown. Those that `isKnown` were looked up before.
 */
export async function checkLinks(
  place: Place,
  readers: readonly Principal[],
  record: NextRecord,
  isKnown: (one: NamedRecord) => boolean,
): Promise<void> {
  const links = [...linksOf(record).filter(({ isGiven }) => isGiven), ...namedIn(record)];
  // A record that is there is looked up like any other, also if it points to itself.
  const others = links.filter((link) => record.wasThere === true || !isItself(record, link));
  const open = others.flatMap(({ name, target, id }) => {
    const one = { collection: collectionIn(place.model, target).name, id, readers };
    return isKnown(one) ? [] : [{ name, one }];
  });
  const named = open.map(({ one }) => one);
  const missing = (await outOfReach(place.session, place, named)).flatMap((index) => open[index]?.name ?? []);
  if (others.length < links.length && !(await isReadable(place, readers, record))) {
    missing.push(...links.filter((link) => isItself(record, link)).map(({ name }) => name));
  }
  if (missing.length > 0) {
    throw notFound([...new Set(missing)]);
  }
}

/** Also one to remove: whether it is linked is no secret only to those who may see it. */
const namedIn = ({ filled }: NextRecord): Link[] =>
  filled.flatMap(({ name, field, named = [] }) =>
    field.type === "relation" ? named.map((id) => ({ name, field, target: field.target, id, isGiven: true })) : [],
  );

/** Whether each of them may read a record that is in memory and not in its table. */
export async function isReadable(place: Place, readers: readonly Principal[], record: NextRecord): Promise<boolean> {
  const rule = place.access.ruleOf(readers, `${record.collection.name}.read`);
  const loaded = await loadedWithLinks(place, readers, record, rule);
  return decide({ rule, reading: "new record", record: loaded, after: "no change", fields: [] }).ok;
}

/** The record with all that `rule` asks about those around it: one statement for each question. */
export async function loadedWithLinks(
  place: Place,
  readers: readonly Principal[],
  record: NextRecord,
  rule: Rule,
): Promise<Loaded> {
  const answers: Answers = new Map();
  const question = { place, readers, record, answers, params: rule.params, loaded: loadedNext(record, rule, answers) };
  await answer(question, wholeOf(rule));
  return question.loaded;
}

interface Question {
  readonly place: Place;
  readonly readers: readonly Principal[];
  readonly record: NextRecord;
  readonly loaded: Loaded;
  readonly params: Params | undefined;
  readonly answers: Answers;
}

/** Asks for each part of `plain` that memory cannot answer. */
async function answer(question: Question, plain: Plain): Promise<void> {
  const { record, answers } = question;
  for (const related of relatedIn(plain)) {
    const links = linksAlong(record, related.relation);
    const others = links.filter((link) => !isItself(record, link));
    if (others.length < links.length) {
      await answer(question, related.some);
    }
    const key = askedOf(related.relation, related.some);
    if (answers.has(key)) {
      continue;
    }
    if ("from" in related.relation && record.wasThere === true) {
      answers.set(key, { fits: await askOthers(question, related) });
    } else if ("to" in related.relation && others.length > 0) {
      answers.set(key, await ask(question, others, await withNext(question, related.some)));
    }
  }
}

const byId = (id: string, op: "eq" | "ne"): Plain => ({ field: { system: "id" }, form: "id", value: id, op });
const isOwn = ({ collection }: NextRecord, { owner, id }: Related["collection"]) =>
  collection.owner === owner && collection.id === id;

/**
 * The state after counts, so a customer who is asked about their tickets has the new one too. It is not in the table yet:
 * where it fits, the record that it points to does as well. A changed one stands there as it was, so its row never
 * counts, and what is in memory does in its place.
 */
async function withNext(question: Question, plain: Plain): Promise<Plain> {
  if ("and" in plain) {
    return { and: await eachWithNext(question, plain.and) };
  }
  if ("or" in plain) {
    return { or: await eachWithNext(question, plain.or) };
  }
  const [related] = relatedIn(plain);
  if (!("relation" in plain) || related === undefined) {
    return plain;
  }
  const { relation, collection } = plain;
  const way = wayOf(plain);
  const { record } = question;
  const stale = record.wasThere === true && isOwn(record, collection);
  const others = await withNext(question, related.some);
  const pointed = "from" in relation ? linksAlong(record, relation).map(({ id }) => id) : [];
  const isAsked = pointed.length > 0 || (stale && "to" in relation);
  if (isAsked) {
    await answer(question, related.some);
  }
  const fits = isAsked && holds(related.some, question.loaded, question.params);
  const without: Plain = stale ? { and: [others, byId(record.id, "ne")] } : others;
  const some: Plain = fits && "to" in relation ? { or: [without, byId(record.id, "eq")] } : without;
  const old: Plain = "some" in plain ? { ...way, some } : { ...way, none: some };
  if (pointed.length === 0 || !fits) {
    return old;
  }
  const isPointed = { field: { system: "id" }, form: "id", value: pointed } as const;
  return "some" in plain ? { or: [old, { ...isPointed, op: "in" }] } : { and: [old, { ...isPointed, op: "notIn" }] };
}

async function eachWithNext(question: Question, parts: readonly Plain[]): Promise<Plain[]> {
  const all: Plain[] = [];
  for (const part of parts) {
    all.push(await withNext(question, part));
  }
  return all;
}

/** Whether one of the other records points to this one and fits. */
async function askOthers(question: Question, related: Related): Promise<boolean> {
  const { place, record, params } = question;
  const { tables, session } = place;
  const inside = await withNext(question, related.some);
  const others: Plain = isOwn(record, related.collection) ? { and: [inside, byId(record.id, "ne")] } : inside;
  const table = tableIn(tables, record.collection);
  const at = { tables, collection: table.collection, name: "t" };
  const [row] = await session.rows(
    session.build
      .selectFrom(`${table.name} as t`)
      .select(({ and }) => and([whereOf(at, { ...wayOf(related), some: others }, params)]).as("fits"))
      .where("t.workspace_id", "=", session.workspaceId)
      .where("t.id", "=", record.id),
    { fits: "boolean" },
  );
  return row?.fits === true;
}

/**
 * Whether the condition fits one of these targets. One that was given has to be readable still: another action can have hidden
 * or deleted it since the look before. One that stays as it was says nothing about who may read it.
 */
async function ask({ place, readers, params }: Question, links: readonly Link[], some: Plain): Promise<Answer> {
  const [{ name: field, target } = nothing()] = links;
  const given = links.filter(({ isGiven }) => isGiven);
  if (given.length === 0 && isAnything(some)) {
    return { fits: true };
  }
  const { model, tables, access, session } = place;
  const table = tableIn(tables, target);
  const reading = access.ruleOf(readers, `${collectionIn(model, target).name}.read`);
  const at = { tables, collection: table.collection, name: "t" };
  const rows = await session.rows(
    session.build
      .selectFrom(`${table.name} as t`)
      .select("t.id")
      .select(({ and }) => [
        and([whereOf(at, some, params)]).as("fits"),
        and([whereOf(at, reading.where, reading.params)]).as("seen"),
      ])
      .where("t.workspace_id", "=", session.workspaceId)
      .where(
        "t.id",
        "in",
        links.map(({ id }) => id),
      ),
    { id: "id", fits: "boolean", seen: "boolean" },
  );
  const there = new Map(rows.map((row) => [String(row.id), row]));
  if (given.some(({ id }) => there.get(id)?.seen !== true)) {
    throw notFound([field]);
  }
  // Of a deleted record, a target can be gone too. An empty answer is no yes.
  return { fits: rows.some(({ fits }) => fits === true), isOneGone: there.size < links.length };
}

function nothing(): never {
  throw new TypeError("Nobody said which records to ask about.");
}
