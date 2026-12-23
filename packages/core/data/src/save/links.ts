// What a new record points to: whether each who makes it may read that, and what a rule asks about it (RFC 24 rules 5 to 7).
import { type Access, decide, type Principal, type Rule } from "@unpublished/access";
import { holds, type Loaded, type Params, type Plain } from "@unpublished/conditions";
import { type Session, type Table, whereOf } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { notFound } from "../error.ts";
import { askedOf, relatedIn, wholeOf } from "./loaded.ts";
import { tableIn } from "./places.ts";
import { outOfReach } from "./reach.ts";
import { type Answers, isItself, type Link, linkFor, linksOf, loadedNew, type NewRecord } from "./rights.ts";

interface Place {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  readonly session: Session;
}

/**
 * Comes before every condition: whoever may not read a customer would otherwise learn from the refusal what stands in it.
 * It names the relations, and not whether the target is hidden, deleted or unknown.
 */
export async function checkLinks(place: Place, readers: readonly Principal[], record: NewRecord): Promise<void> {
  const links = linksOf(record);
  const others = links.filter((link) => !isItself(record, link));
  const named = others.map(({ target, id }) => ({ collection: nameOf(place.model, target), id, readers }));
  const missing = (await outOfReach(place.session, place, named)).flatMap((index) => others[index]?.name ?? []);
  if (others.length < links.length && !(await isReadable(place, readers, record))) {
    missing.push(...links.filter((link) => isItself(record, link)).map(({ name }) => name));
  }
  if (missing.length > 0) {
    throw notFound(missing);
  }
}

function nameOf({ collections }: Model, { owner, id }: Link["target"]): string {
  const found = collections.find((one) => one.owner === owner && one.id === id);
  if (found === undefined) {
    throw new TypeError("A relation leads to a collection that the model does not have.");
  }
  return found.name;
}

async function isReadable(place: Place, readers: readonly Principal[], record: NewRecord): Promise<boolean> {
  const rule = place.access.ruleOf(readers, `${record.collection.name}.read`);
  const loaded = await loadedWithLinks(place, readers, record, rule);
  return decide({ rule, reading: "new record", record: loaded, after: "no change", fields: [] }).ok;
}

/** The new record with all that `rule` asks about what it points to: one statement for each question. */
export async function loadedWithLinks(
  place: Place,
  readers: readonly Principal[],
  record: NewRecord,
  rule: Rule,
): Promise<Loaded> {
  const answers: Answers = new Map();
  const question = { place, readers, record, answers, params: rule.params, loaded: loadedNew(record, rule, answers) };
  await answer(question, wholeOf(rule));
  return question.loaded;
}

interface Question {
  readonly place: Place;
  readonly readers: readonly Principal[];
  readonly record: NewRecord;
  readonly loaded: Loaded;
  readonly params: Params | undefined;
  readonly answers: Answers;
}

/** Asks for each part of `plain` that memory cannot answer. */
async function answer(question: Question, plain: Plain): Promise<void> {
  const { record, answers } = question;
  for (const related of relatedIn(plain)) {
    const link = linkFor(record, related.relation);
    if (link !== undefined && isItself(record, link)) {
      await answer(question, related.some);
    } else if (link !== undefined && "to" in related.relation) {
      const key = askedOf(related.relation, related.some);
      if (!answers.has(key)) {
        answers.set(key, await ask(question, link, await withNew(question, related.some)));
      }
    }
  }
}

/**
 * The state after counts, so a customer who is asked about their tickets has the new one too. It is not in the table yet:
 * where it fits, the record that it points to does as well.
 */
async function withNew(question: Question, plain: Plain): Promise<Plain> {
  if ("and" in plain) {
    return { and: await eachWithNew(question, plain.and) };
  }
  if ("or" in plain) {
    return { or: await eachWithNew(question, plain.or) };
  }
  const [related] = relatedIn(plain);
  if (!("relation" in plain) || related === undefined) {
    return plain;
  }
  const { relation, collection } = plain;
  const some = await withNew(question, related.some);
  const old: Plain = "some" in plain ? { relation, collection, some } : { relation, collection, none: some };
  const link = "from" in relation ? linkFor(question.record, relation) : undefined;
  if (link === undefined) {
    return old;
  }
  await answer(question, related.some);
  if (!holds(related.some, question.loaded, question.params)) {
    return old;
  }
  const byId = { field: { system: "id" }, form: "id", value: link.id } as const;
  return "some" in plain ? { or: [old, { ...byId, op: "eq" }] } : { and: [old, { ...byId, op: "ne" }] };
}

async function eachWithNew(question: Question, parts: readonly Plain[]): Promise<Plain[]> {
  const all: Plain[] = [];
  for (const part of parts) {
    all.push(await withNew(question, part));
  }
  return all;
}

/** Reads the target only if it can still be read: another action can have hidden or deleted it since the look before. */
async function ask({ place, readers, params }: Question, link: Link, some: Plain): Promise<boolean> {
  const { model, tables, access, session } = place;
  const name = nameOf(model, link.target);
  const table = tableIn(tables, link.target);
  const reading = access.ruleOf(readers, `${name}.read`);
  const at = { tables, collection: table.collection, name: "t" };
  const [row] = await session.rows(
    session.build
      .selectFrom(`${table.name} as t`)
      .select("t.id")
      .select(({ and }) => and([whereOf(at, some, params)]).as("fits"))
      .where("t.workspace_id", "=", session.workspaceId)
      .where("t.id", "=", link.id)
      .where(whereOf(at, reading.where, reading.params)),
    { id: "id", fits: "boolean" },
  );
  if (row === undefined) {
    throw notFound([link.name]);
  }
  return row.fits === true; // An empty answer is no yes.
}
