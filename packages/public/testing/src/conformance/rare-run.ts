// The process that saves the rare values of each collection and asks for them, on one database (RFC 33 rule 32).
import type { ActionAnswer, CatalogAction, CatalogField, Question } from "@unpublished/contracts";
import type { AppProblem } from "@unpublished/runtime";
import type { Collection, Field } from "@unpublished/schema";
import { ActionError, type AnswerHeard, answers, openWorld, type TestClient, type World } from "../app/app.ts";
import { NoInput, type Records, rareValues, recordsOf } from "../inputs/inputs.ts";
import { comparisonsFor, wholeList } from "./rare-questions.ts";
import { type RareJob, type RareTold, rareVariable } from "./rare-told.ts";
import { Recorder } from "./record.ts";
import { writeLine } from "./told.ts";

const job: RareJob = JSON.parse(process.env[rareVariable] ?? "");
delete process.env[rareVariable];
const tell = (told: RareTold) => writeLine(told);

const recorder = new Recorder();
/** What is written down now. Absent while records are made that only have to be there. */
let running: string | undefined;
answers.subscribe((heard) => recorder.hear(heard as AnswerHeard, running));

/** A refusal is an answer, and is written down like every other one. */
async function pageOf(client: TestClient, question: Question) {
  try {
    return await client.find(question);
  } catch (error) {
    if (error instanceof ActionError) {
      return undefined;
    }
    throw error;
  }
}

interface Trying {
  readonly client: TestClient;
  readonly collection: Collection;
  readonly field: Field;
  readonly create: CatalogAction;
  /** One for each record. */
  readonly inputs: readonly Readonly<Record<string, unknown>>[];
  readonly values: readonly unknown[];
}

const idOf = (answer: ActionAnswer): readonly string[] =>
  answer.ok && typeof answer.output["id"] === "string" ? [answer.output["id"]] : [];

async function tryField({ client, collection: { name: from }, collection, field, create, inputs, values }: Trying) {
  const ids: string[] = [];
  for (const input of inputs) {
    ids.push(...idOf(await client.tryRun(create.name, input)));
  }
  for (const id of ids) {
    const where = { field: "id", op: "eq", value: id };
    await pageOf(client, { from, where, limit: 1, ...("many" in field ? {} : { select: [field.name] }) });
  }
  // Only the IDs: a text can be so long that it would fill every answer.
  for (const where of comparisonsFor(collection, field, values, ids)) {
    await pageOf(client, { from, where, select: ["id"], limit: wholeList });
  }
  for (const direction of ["", "-"]) {
    const question = { from, sort: [`${direction}${field.name}`], select: [field.name] };
    await pageOf(client, { ...question, limit: wholeList });
    let page = await pageOf(client, { ...question, limit: 2 });
    while (page?.next !== undefined) {
      page = await pageOf(client, { ...question, limit: 2, after: page.next });
    }
  }
}

/** Each value once, and one of them in three records. */
function withThreeAlike(values: readonly unknown[]): readonly unknown[] {
  const alike = values.find((value) => value !== null && value !== "");
  return alike === undefined ? values : [...values, alike, alike];
}

/** The framework gives a number and a state itself, so for them three records only have to be there. */
async function valuesOf(records: Records, field: Field, given: CatalogField | undefined): Promise<readonly unknown[]> {
  if (given === undefined) {
    return [];
  }
  if (given.type !== "id") {
    return rareValues(field, ["", ""]);
  }
  const target = String(given.settings["collection"]);
  return rareValues(field, [await records.make(target), await records.make(target)]);
}

async function prepared(world: World, number: number, collection: Collection, field: Field): Promise<Trying> {
  const { catalog } = world.prepared.actions;
  const create = catalog.find(({ name }) => name === `${collection.name}.create`);
  if (create === undefined) {
    throw new NoInput("no action creates a record");
  }
  const workspace = world.numbered(number);
  const records = recordsOf(catalog, workspace);
  const given = create.input[field.name];
  const values = await valuesOf(records, field, given);
  const own = given === undefined ? [{}, {}, {}] : withThreeAlike(values).map((value) => ({ [field.name]: value }));
  const inputs: Readonly<Record<string, unknown>>[] = [];
  for (const one of own) {
    inputs.push({ ...(await records.inputFor(create, "needed")), ...one });
  }
  return { client: workspace.system, collection, field, create, inputs, values };
}

/** The records that are only needed are made before anything is written down. */
async function tryAndTell(world: World, number: number, collection: Collection, field: Field): Promise<void> {
  const { owner } = collection;
  const name = `${collection.name}.${field.name}`;
  try {
    const trying = await prepared(world, number, collection, field);
    recorder.begin(name);
    running = name;
    await tryField(trying);
    running = undefined;
    const written = await recorder.end(name);
    if (written !== undefined) {
      const isUnique = "unique" in field && field.unique === true;
      tell({ field: { owner, name, collection: collection.name, isUnique }, written });
    }
  } catch (error) {
    if (!(error instanceof NoInput)) {
      throw error;
    }
    tell({ untested: { owner, name, why: `rare values: ${error.why}` } });
  }
}

async function run(world: World): Promise<void> {
  // It is a part of every ID, so a field has the same one also when only some of the collections run.
  let number = 0;
  for (const collection of world.prepared.model.collections) {
    const fields = collection.fields.filter(({ type }) => type !== "file");
    const first = number + 1;
    number += fields.length;
    if (job.skip.includes(collection.name) || job.only?.includes(collection.name) === false) {
      continue;
    }
    tell({ begins: collection.name });
    for (const [index, field] of fields.entries()) {
      await tryAndTell(world, first + index, collection, field);
    }
    tell({ ends: collection.name });
  }
}

try {
  const world = await openWorld(job.folder);
  try {
    await run(world);
  } finally {
    await world.close();
  }
  tell({ over: true });
} catch (error) {
  const { problems } = error as { readonly problems?: readonly AppProblem[] };
  if (problems === undefined) {
    throw error;
  }
  tell({ refused: problems });
}
