// The process that saves the rare values of each collection and asks for them, on one database (RFC 33 rule 32).
import type { ActionAnswer, CatalogAction, CatalogField } from "@unpublished/contracts";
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
async function pageOf(client: TestClient, question: Parameters<TestClient["page"]>[0]) {
  try {
    return await client.page(question);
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

/** Gives the code of a refusal if not one record could be saved. Then nothing was tried, also if each server says the same. */
async function tryField({ client, collection, field, create, inputs, values }: Trying): Promise<string | undefined> {
  const { name: from } = collection;
  const ids: string[] = [];
  let refused: string | undefined;
  for (const input of inputs) {
    const answer = await client.tryRun(create.name, input);
    ids.push(...idOf(answer));
    refused ??= answer.ok ? undefined : answer.code;
  }
  if (ids.length === 0) {
    return refused ?? "no ID in the answer";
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
  return undefined;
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
  const name = nameOf(collection, field);
  tell({ begins: { owner, name, collection: collection.name, isUnique: "unique" in field && field.unique === true } });
  try {
    const trying = await prepared(world, number, collection, field);
    recorder.begin(name);
    running = name;
    const refused = await tryField(trying);
    running = undefined;
    const written = await recorder.end(name);
    if (written !== undefined) {
      tell({ written });
    }
    if (refused !== undefined) {
      tell({ untested: `rare values: no record could be saved: ${refused}` });
    }
  } catch (error) {
    if (!(error instanceof NoInput)) {
      throw error;
    }
    tell({ untested: `rare values: ${error.why}` });
  }
  tell({ ends: true });
}

const nameOf = (collection: Collection, field: Field) => `${collection.name}.${field.name}`;

async function run(world: World): Promise<void> {
  const all = world.prepared.model.collections.flatMap((collection) =>
    collection.fields.filter(({ type }) => type !== "file").map((field) => ({ collection, field })),
  );
  // The number of the workspace is a part of every ID. So a field keeps its own one, whichever others run.
  for (const [index, { collection, field }] of all.entries()) {
    const name = nameOf(collection, field);
    if (!job.skip.includes(name) && job.only?.includes(name) !== false) {
      await tryAndTell(world, index + 1, collection, field);
    }
  }
}

try {
  const world = await openWorld(job.folder);
  tell({ open: true });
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
