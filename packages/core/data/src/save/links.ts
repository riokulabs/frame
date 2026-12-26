// What a record that is made or changed points to: whether each who does it may read that, and what a rule asks about the
// records around it (RFC 24 rules 5 to 7).
import { type Access, decide, type Principal, type Rule } from "@unpublished/access";
import { holds, type Loaded, type Params, type Plain } from "@unpublished/conditions";
import { type Session, type Table, whereOf } from "@unpublished/database";
import { collectionIn, type Model } from "@unpublished/schema";
import { notFound } from "../error.ts";
import { askedOf, type Related, relatedIn, wholeOf } from "./loaded.ts";
import { tableIn } from "./places.ts";
import { outOfReach } from "./reach.ts";
import { type Answers, isItself, type Link, linkFor, linksOf, loadedNext, type NextRecord } from "./rights.ts";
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
    const link = linkFor(record, related.relation);
    const itself = link !== undefined && isItself(record, link);
    if (itself) {
      await answer(question, related.some);
    }
    const key = askedOf(related.relation, related.some);
    if (answers.has(key)) {
      continue;
    }
    if ("from" in related.relation && record.wasThere === true) {
      answers.set(key, await askOthers(question, related));
    } else if ("to" in related.relation && link !== undefined && !itself) {
      answers.set(key, await ask(question, link, await withNext(question, related.some)));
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
  const { record } = question;
  const stale = record.wasThere === true && isOwn(record, collection);
  const others = await withNext(question, related.some);
  const isPointing = "from" in relation && linkFor(record, relation) !== undefined;
  const isAsked = isPointing || (stale && "to" in relation);
  if (isAsked) {
    await answer(question, related.some);
  }
  const fits = isAsked && holds(related.some, question.loaded, question.params);
  const without: Plain = stale ? { and: [others, byId(record.id, "ne")] } : others;
  const some: Plain = fits && "to" in relation ? { or: [without, byId(record.id, "eq")] } : without;
  const old: Plain = "some" in plain ? { relation, collection, some } : { relation, collection, none: some };
  const link = "from" in relation && fits ? linkFor(record, relation) : undefined;
  if (link === undefined) {
    return old;
  }
  return "some" in plain ? { or: [old, byId(link.id, "eq")] } : { and: [old, byId(link.id, "ne")] };
}

async function eachWithNext(question: Question, parts: readonly Plain[]): Promise<Plain[]> {
  const all: Plain[] = [];
  for (const part of parts) {
    all.push(await withNext(question, part));
  }
  return all;
}

/** Whether one of the other records points to this one and fits. */
async function askOthers(question: Question, { relation, collection, some }: Related): Promise<boolean> {
  const { place, record, params } = question;
  const { tables, session } = place;
  const inside = await withNext(question, some);
  const others: Plain = isOwn(record, collection) ? { and: [inside, byId(record.id, "ne")] } : inside;
  const table = tableIn(tables, record.collection);
  const at = { tables, collection: table.collection, name: "t" };
  const [row] = await session.rows(
    session.build
      .selectFrom(`${table.name} as t`)
      .select(({ and }) => and([whereOf(at, { relation, collection, some: others }, params)]).as("fits"))
      .where("t.workspace_id", "=", session.workspaceId)
      .where("t.id", "=", record.id),
    { fits: "boolean" },
  );
  return row?.fits === true;
}

/**
 * Reads a target that was given only if it can still be read: another action can have hidden or deleted it since the look
 * before. One that stays as it was says nothing about who may read it.
 */
async function ask({ place, readers, params }: Question, link: Link, some: Plain): Promise<boolean> {
  const { model, tables, access, session } = place;
  const name = collectionIn(model, link.target).name;
  const table = tableIn(tables, link.target);
  const reading = access.ruleOf(readers, `${name}.read`);
  const mayRead: Plain = link.isGiven ? reading.where : { and: [] };
  const at = { tables, collection: table.collection, name: "t" };
  const [row] = await session.rows(
    session.build
      .selectFrom(`${table.name} as t`)
      .select("t.id")
      .select(({ and }) => and([whereOf(at, some, params)]).as("fits"))
      .where("t.workspace_id", "=", session.workspaceId)
      .where("t.id", "=", link.id)
      .where(whereOf(at, mayRead, reading.params)),
    { id: "id", fits: "boolean" },
  );
  if (row === undefined && !link.isGiven) {
    return false; // Of a deleted record, the target can be gone too.
  }
  if (row === undefined) {
    throw notFound([link.name]);
  }
  return row.fits === true; // An empty answer is no yes.
}
