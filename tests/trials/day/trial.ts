// A trial of the connections and the database: people use the app, connections are cut, also between "save this" and the answer, and the
// database is killed or away. Then the count says whether something was lost or done twice.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { nodeImage, repository } from "../support/app.ts";
import type { Container } from "../support/containers.ts";
import type { DatabaseWanted } from "../support/database.ts";
import type { CutMoment, CutOrder, LineSaid } from "../support/line.ts";
import { ListFile } from "../support/list-file.ts";
import type { EndedEntry, FaultEntry, SentEntry } from "../support/lists.ts";
import { randomFrom } from "../support/people.ts";
import { inTrial, RunningApp, serverNames, type TrialOptions, type TrialPlace } from "../support/running.ts";
import { countDay, type DayCount, type Lowest } from "./count.ts";
import { dayFiles, readDay, writeStored } from "./files.ts";
import { beforePlan, planOf, type Step } from "./plan.ts";
import { type PlantedFault, volumesOf } from "./planted.ts";

export interface DayOptions extends TrialOptions {
  readonly fault?: PlantedFault;
}
export interface DayResult {
  readonly count: DayCount;
  readonly folder: string;
  readonly database: string;
  /** The settings that say whether a confirmed change survives a crash of the database. */
  readonly savesWith: string;
  readonly cuts: Readonly<Partial<Record<CutMoment, number>>>;
  /** For each kill of the database, how many milliseconds before it a change was confirmed, and how long until it answered again. */
  readonly kills: readonly { readonly confirmedMs: number; readonly backMs: number }[];
}

/** So near to a kill, a change that the database had only in its memory would be gone. */
const nearMs = 100;
const lowest: Lowest = {
  ...{ notSaved: 5, newLost: 5, changeLost: 1 },
  faults: { "connection cut while saving": 10, "connection cut": 5, "database killed": 5, "database away": 4 },
};
const lowestNear = 5;

export const runDay = (options: DayOptions): Promise<DayResult> => {
  const { fault, report } = options;
  const database: Partial<DatabaseWanted> = { isKept: true, ...(fault?.losesLast && { losesLast: true }) };
  return inTrial(options, { database }, async (place) => {
    const { folder, version } = place;
    const savesWith = await place.database.howItSaves();
    report(`the database saves with ${savesWith}`);
    const breaker = await Breaker.start(options, place);
    const { app } = breaker;
    await app.begin(options);
    await breaker.inTurn();
    await app.rest(options);
    await app.servers.stopAll();
    breaker.end();
    writeStored(folder, await app.stored());
    app.end();
    const count = countDay(readDay(folder), lowest);
    const kills = confirmedBefore(readDay(folder).requests, breaker.kills);
    const isNear = kills.filter(({ confirmedMs }) => confirmedMs <= nearMs).length >= lowestNear;
    const result = count.result === "passed" && !isNear ? "not shown" : count.result;
    if (result === "failed" && fault === undefined) {
      writeFileSync(join(folder, "database.sql"), await place.database.copy());
    }
    return { count: { ...count, result }, folder, database: version, savesWith, cuts: breaker.cuts, kills };
  });
};

interface Kill {
  /** When the first connection broke. The signal needs a moment before that. */
  readonly at: number;
  readonly backAt: number;
}

function confirmedBefore(requests: Iterable<SentEntry | EndedEntry>, kills: readonly Kill[]): DayResult["kills"] {
  const confirmed = confirmedAt(requests);
  return kills.map(({ at, backAt }) => {
    const last = confirmed.findLast((one) => one <= at) ?? Number.NEGATIVE_INFINITY;
    return { confirmedMs: at - last, backMs: backAt - at };
  });
}

/** When somebody heard that a change was saved, in the order of the time. */
function confirmedAt(requests: Iterable<SentEntry | EndedEntry>): readonly number[] {
  const reads = new Set<string>();
  const found: number[] = [];
  for (const entry of requests) {
    if (entry.event === "sent") {
      if (entry.kind === "customer.read" || entry.kind === "customer.search") {
        reads.add(entry.request);
      }
    } else if ((entry.status ?? 500) < 400 && !reads.delete(entry.request)) {
      found.push(entry.at);
    }
  }
  return found;
}

class Breaker {
  readonly app: RunningApp;
  readonly cuts: Partial<Record<CutMoment, number>> = {};
  readonly kills: Kill[] = [];
  readonly #options: DayOptions;
  readonly #place: TrialPlace;
  readonly #line: Container;
  readonly #heard: Heard;
  readonly #faults: ListFile<FaultEntry>;

  /** The servers only know the address of the line, which stays when the database is gone. */
  static async start(options: DayOptions, place: TrialPlace): Promise<Breaker> {
    const { containers, database, databaseContainer } = place;
    const port = database.settings["APP__CORE__DATABASE_PORT"] ?? "";
    const heard = new Heard();
    const line = containers.start({
      ...{ name: "line", image: nodeImage, processors: 1, memory: "256m", folder: repository },
      command: [
        "node",
        join(import.meta.dirname, "../support/line.ts"),
        options.engine,
        databaseContainer.address,
        port,
      ],
      volumes: [`${repository}:${repository}:ro`],
      onLine: (text) => heard.hear(JSON.parse(text)),
    });
    await heard.next("ready", 30_000);
    const { fault } = options;
    const planted = fault === undefined ? {} : { volumes: (folder: string) => volumesOf(fault, folder) };
    const app = await RunningApp.start(options, place, planted, { APP__CORE__DATABASE_HOST: line.address });
    return new Breaker(options, place, { app, line, heard });
  }

  constructor(
    options: DayOptions,
    place: TrialPlace,
    { app, line, heard }: { readonly app: RunningApp; readonly line: Container; readonly heard: Heard },
  ) {
    this.app = app;
    this.#options = options;
    this.#place = place;
    this.#line = line;
    this.#heard = heard;
    this.#faults = new ListFile(place.folder, dayFiles.faults);
  }

  async inTurn(): Promise<void> {
    const { minutes, seed, fault } = this.#options;
    const steps = planOf(minutes, randomFrom(seed), fault !== undefined);
    await pause(beforePlan);
    for (const { step, restMs } of steps) {
      await (step.what === "cut" ? this.#cut(step.order) : this.#breakDatabase(step));
      await pause(restMs);
    }
  }

  async #cut(order: CutOrder): Promise<void> {
    const heard = this.#heard.next("cut", 20_000);
    this.#line.write(order);
    const { at, server: address, moment, words } = await heard;
    const kind = moment === "unheard" || moment === "unanswered" ? "connection cut while saving" : "connection cut";
    this.cuts[moment] = (this.cuts[moment] ?? 0) + 1;
    this.#faults.add({ kind, at, until: at, servers: [this.app.servers.nameAt(address)], about: words ?? moment });
  }

  async #breakDatabase({ what, forMs }: Extract<Step, { forMs: number }>): Promise<void> {
    const { containers, database, databaseContainer } = this.#place;
    const isKilled = what === "database killed";
    if (isKilled) {
      this.app.order({ do: "press" });
      await pause(2000);
    }
    const at = Date.now();
    // One that ends in an orderly way says goodbye first, and then the servers close the connections.
    const lost = isKilled ? this.#heard.next("lost", 60_000) : undefined;
    this.app.order({ do: "break" });
    await containers.endKept(databaseContainer, isKilled ? "kill" : "stop");
    this.app.order({ do: "gone" });
    await pause(forMs);
    await containers.startAgain(databaseContainer);
    await database.untilReady();
    const until = Date.now();
    this.app.order({ do: "mend" });
    this.#faults.add({ kind: what, at, until, servers: serverNames });
    if (isKilled) {
      this.kills.push({ at: (await lost)?.at ?? at, backAt: until });
    }
    this.#options.report(`${what}, and back after ${((until - at) / 1000).toFixed(1)} seconds`);
  }

  end(): void {
    this.#faults.close();
  }
}

/** What the line says, for whoever waits for the next one of its kind. */
class Heard {
  readonly #waiting = new Map<string, (what: LineSaid) => void>();

  hear(what: LineSaid): void {
    this.#waiting.get(what.said)?.(what);
    this.#waiting.delete(what.said);
  }

  next<Said extends LineSaid["said"]>(said: Said, longestMs: number): Promise<Extract<LineSaid, { said: Said }>> {
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error(`The line did not say "${said}" in time.`)), longestMs);
      this.#waiting.set(said, (what) => {
        clearTimeout(late);
        resolve(what as Extract<LineSaid, { said: Said }>);
      });
    });
  }
}
