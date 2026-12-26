// The process of one world: it asks for the asker, and in the full world the other workspace was there before (RFC 33
// rules 37 to 42).
import { appendFileSync, readFileSync, writeSync } from "node:fs";
import type { CatalogAction } from "@unpublished/contracts";
import { openDatabase, storedNames, tablesOf } from "@unpublished/database";
import type { AppProblem } from "@unpublished/runtime";
import { openWorld, type TestClient, type World } from "../app/app.ts";
import { counts, type Given, isEmptyUpdate, NoInput, readSamples, recordsOf, type Side } from "../inputs/inputs.ts";
import { connections, type Stored, storedIn, tablesOfWorkspaces } from "../stored.ts";
import { NoAnswer, Party } from "./party.ts";
import { asItIs, type By, type Change, changesOf } from "./requests.ts";
import { changedPlaces } from "./rows.ts";
import { type Asked, type Job, jobVariable, type Step, type Told } from "./told.ts";

const job: Job = JSON.parse(process.env[jobVariable] ?? "");
delete process.env[jobVariable];

/** At once, so it is there also when the process ends right after. */
const tell = (told: Told) => appendFileSync(job.out, `${JSON.stringify(told)}\n`);
/** The kit ends a process that says nothing for too long. Without a name, it is about no action. */
const begin = (at: Partial<Pick<CatalogAction, "name" | "owner">> = {}) =>
  writeSync(3, `\n${JSON.stringify({ at: at.name ?? "", owner: at.owner ?? "" })}\n`);

/** Each side has its number, whichever is made first, so that the asker gets the same IDs in both worlds. */
const numbers: Readonly<Record<Side, number>> = { Acme: 1, Birch: 2 };
const other: Side = job.asker === "Acme" ? "Birch" : "Acme";
const recordsOfOther = 3;
/** The framework tests its own actions itself, as in rule 33. */
const framework = "core";

type Answer = Awaited<ReturnType<Party["answerOf"]>>;
const isUnknown = (answer: Answer) => !answer.ok && answer.code === "action.unknown";
const reasonOf = (answer: Answer) => (answer.ok ? "no input" : answer.code);

/** The rows of the other workspace. */
async function watching(world: World, workspaceId: string) {
  const { database: options, prepared } = world;
  const built = tablesOf(options.engine, prepared.model, storedNames(prepared.history));
  const tables = built.ok ? tablesOfWorkspaces(built.tables) : [];
  const database = await openDatabase({ ...options, max: connections });
  return { look: (): Promise<Stored> => storedIn(database, tables, workspaceId), close: () => database.close() };
}

const notWatching = { look: async (): Promise<Stored> => new Map(), close: async () => {} };

class Asking {
  readonly #own: Party;
  readonly #member: TestClient;
  constructor(own: Party, member: TestClient) {
    this.#own = own;
    this.#member = member;
  }

  /** Makes a new input, and gives who asks with it. */
  async prepare(action: CatalogAction, by: By, needed?: true) {
    begin(action);
    const given = await this.#own.inputFor(action, needed);
    const as = "why" in given ? undefined : given.as;
    return { given, client: by === "member" ? this.#member : by === "sample" ? as : this.#own.system };
  }

  ask = (client: TestClient, action: string, input: unknown) => this.#own.answerOf(client, action, input);
}

/** The same requests as in the full world, one by one. The inputs are made here too, so that their records are there. */
async function replay(asking: Asking, catalog: ReadonlyMap<string, CatalogAction>, script: string): Promise<void> {
  for (const line of readFileSync(script, "utf8").split("\n")) {
    const told: Partial<{ asked: Asked }> = line === "" ? {} : JSON.parse(line);
    const step = told.asked?.step;
    const action = catalog.get(step?.action ?? "");
    if (step === undefined || action === undefined) {
      continue;
    }
    const { given, client } = await asking.prepare(action, step.by, step.needed);
    const answer =
      "why" in given || client === undefined || step.sent === undefined
        ? withoutInput(given)
        : await asking.ask(client, action.name, step.sent.input);
    tell({ asked: { step, answer, changed: [] } });
  }
}
const withoutInput = (given: Given) => ({ why: "why" in given ? given.why : "an input" });

/** One action in the full world. */
class Full {
  readonly #asking: Asking;
  readonly #other: Party;
  readonly #look: () => Promise<Stored>;
  constructor(asking: Asking, party: Party, look: () => Promise<Stored>) {
    this.#asking = asking;
    this.#other = party;
    this.#look = look;
  }

  /** Before the asker asks anything, so that what the app keeps of it in its memory is there. */
  async tryInOther(action: CatalogAction): Promise<void> {
    begin(action);
    for (const needed of [undefined, true] as const) {
      const given = await this.#other.inputFor(action, needed);
      const isTried =
        !("why" in given) &&
        counts(action, await this.#other.answerOf(given.as ?? this.#other.system, action.name, given.input));
      if (isTried || !this.#canNeedLess(action)) {
        return;
      }
    }
  }

  async askAll(action: CatalogAction): Promise<void> {
    const found = await this.#findInput(action);
    if ("why" in found) {
      if (found.why !== "") {
        this.#untested(action, found.why);
      }
      return;
    }
    tell({ tried: { action: action.name } });
    const { by: first, needed } = found;
    for (const by of ["system", "member", ...(first === "sample" ? ([first] as const) : [])] as const) {
      for (const change of [...(by === first ? [] : [asItIs]), ...changesOf(action)]) {
        const answer = await this.#askOnce(action, by, change, needed);
        if ("why" in answer) {
          this.#untested(action, answer.why);
        }
      }
    }
  }

  /** Whether the settings that are required alone may help (rule 24). */
  #canNeedLess(action: CatalogAction): boolean {
    return !(this.#other.hasSample(action.name) || isEmptyUpdate(action));
  }

  #untested({ owner, name }: CatalogAction, why: string): void {
    tell({ untested: { owner, name, why } });
  }

  /** Whether it can be tried, and with which input (rules 24 and 25). An empty reason: the action is not offered. */
  async #findInput(action: CatalogAction) {
    let why = "";
    for (const needed of [undefined, true] as const) {
      const { answer, by } = await this.#askFirst(action, needed);
      if (!("why" in answer) && counts(action, answer)) {
        return { by, ...(needed && { needed }) };
      }
      if (!("why" in answer) && isUnknown(answer)) {
        return { why: "" };
      }
      why = "why" in answer ? answer.why : reasonOf(answer);
      if (!this.#canNeedLess(action)) {
        break;
      }
    }
    return { why };
  }

  async #askFirst(action: CatalogAction, needed?: true) {
    const { given, client } = await this.#asking.prepare(action, "system", needed);
    const as = "why" in given ? undefined : given.as;
    const by: By = as === undefined ? "system" : "sample";
    return {
      by,
      answer: await this.#send(action, by, asItIs, needed, given, as ?? client),
    };
  }

  async #askOnce(action: CatalogAction, by: By, change: Change, needed?: true) {
    begin(action);
    const ofOther: Given = change === asItIs ? { input: undefined } : await this.#other.inputFor(action, needed);
    if ("why" in ofOther) {
      return { why: `in ${other}: ${ofOther.why}` };
    }
    if (change.isUsed) {
      await this.#other.answerOf(ofOther.as ?? this.#other.system, action.name, ofOther.input);
    }
    const { given, client } = await this.#asking.prepare(action, by, needed);
    return this.#send(action, by, change, needed, given, client, ofOther.input);
  }

  async #send(
    { owner, name }: CatalogAction,
    by: By,
    change: Change,
    needed: true | undefined,
    given: Given,
    client: TestClient | undefined,
    ofOther?: unknown,
  ): Promise<Answer | { readonly why: string }> {
    const { way, relation } = change;
    const step: Step = {
      ...{ owner, action: name, by, way },
      ...(needed && { needed }),
      ...(relation && { relation }),
    };
    if ("why" in given || client === undefined) {
      const none = withoutInput(given);
      tell({ asked: { step, answer: none, changed: [] } });
      return none;
    }
    let sent: Step["sent"];
    try {
      sent = await change.make(given.input, ofOther, (collection) => this.#other.idIn(collection));
    } catch (error) {
      if (!(error instanceof NoInput)) {
        throw error;
      }
      // Told too: the empty world has to make each input that was made here, or its next IDs would be others.
      tell({ asked: { step, answer: withoutInput(given), changed: [] } });
      return { why: `${way}: ${error.why}` };
    }
    const before = await this.#look();
    const answer = await this.#asking.ask(client, name, sent.input);
    const changed = changedPlaces(before, await this.#look());
    tell({ asked: { step: { ...step, sent }, answer, changed } });
    return answer;
  }
}

async function run(world: World): Promise<void> {
  const { catalog } = world.prepared.actions;
  const actions = catalog.filter(({ owner, name }) => owner !== framework && !job.skipped.includes(name));
  const { samples, problems } = await readSamples(job.tests, catalog);
  tell({ samples: problems });
  tell({ routes: world.prepared.entries.entries.filter(({ kind }) => kind === "route" || kind === "replace").length });
  if (actions.length === 0) {
    return; // Without a collection, there is not even a table for the members.
  }
  const partyOf = (side: Side) => {
    const workspace = world.numbered(numbers[side]);
    const party = new Party({ workspace, records: recordsOf(catalog, workspace, side), samples, limitMs: job.limitMs });
    return { workspace, party };
  };
  const asking = async () => {
    const { workspace, party } = partyOf(job.asker);
    return new Asking(party, await workspace.member({ roles: world.prepared.roles }));
  };
  if (job.script !== undefined) {
    await replay(await asking(), new Map(actions.map((action) => [action.name, action])), job.script);
    return;
  }
  const { workspace, party } = partyOf(other);
  const { look, close } = await (job.isAgain ? notWatching : watching(world, workspace.id));
  try {
    for (const { name } of world.prepared.model.collections) {
      await fill(
        party,
        name,
        actions.find((action) => action.name === `${name}.create`),
      );
    }
    const full = new Full(await asking(), party, look);
    for (const action of actions) {
      await full.tryInOther(action);
    }
    for (const action of actions) {
      await full.askAll(action);
    }
  } finally {
    await close();
  }
}

/** One of which no record can be made is not counted. Its action for that is named by itself. */
async function fill(party: Party, collection: string, create: CatalogAction | undefined): Promise<void> {
  if (create === undefined) {
    return;
  }
  begin(create);
  try {
    for (let count = 0; count < recordsOfOther; count += 1) {
      await party.idIn(collection);
    }
    tell({ tried: { collection } });
  } catch (error) {
    if (!(error instanceof NoInput)) {
      throw error;
    }
  }
}

/** With the first line of its text, or nobody could find out what happened. The report takes the secrets out of it. */
function refusedWith(error: unknown): Told {
  if (!(error instanceof Error)) {
    return { refused: { error: "something that is no error", problems: [] } };
  }
  const { code, problems = [] } = error as { readonly code?: unknown; readonly problems?: readonly AppProblem[] };
  const [text = ""] = String(error.message).split("\n", 1);
  return { refused: { error: `${typeof code === "string" ? code : error.name}: ${text}`, problems } };
}

begin();
try {
  const world = await openWorld(job.folder);
  try {
    await run(world);
  } finally {
    await world.close();
  }
  tell({ over: true });
} catch (error) {
  if (!(error instanceof NoAnswer)) {
    tell(refusedWith(error));
  }
}
process.exit(0); // Code of the app can keep the process alive.
