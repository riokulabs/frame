// One trial on one database: three servers under load, one of them killed again and again, and then the count.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { DayCount } from "../day/count.ts";
import type { TrialDatabase } from "../support/database.ts";
import { listFiles, readLists } from "../support/lists.ts";
import { randomFrom } from "../support/people.ts";
import { inTrial, RunningApp, serverNames, type TrialOptions, type TrialPlace } from "../support/running.ts";
import { countTrial } from "./count.ts";
import { answeringEarly, type Fault } from "./faults.ts";

export interface KillingOptions extends TrialOptions {
  readonly fault?: Fault;
}
export interface TrialResult {
  readonly count: DayCount;
  readonly folder: string;
  readonly database: string;
  readonly kills: number;
}

const killEveryMs = 120_000;
const inspectAfterMs = 60_000;
const startAfterMs = 10_000;
/** A bill takes a second. One that began so shortly before is still running when the signal arrives. */
const justBegunMs = 600;
const longestAimMs = 6000;

/** When a server is killed, in milliseconds from the begin. In an hour, 27 times from minute 2 to minute 54. */
export function killTimes(minutes: number, random: () => number): readonly number[] {
  const first = Math.min(120_000, minutes * 6000);
  const last = minutes * 60_000 - Math.min(360_000, minutes * 24_000);
  const count = Math.floor((last - first) / killEveryMs) + 1;
  return Array.from({ length: count }, (_, index) => first + index * killEveryMs + Math.round(random() * 20_000));
}

export const runTrial = (options: KillingOptions): Promise<TrialResult> =>
  inTrial(options, { change: options.fault?.change }, async (place) => {
    const { fault } = options;
    const { database, folder, version } = place;
    const app = await RunningApp.start(options, place, {
      forgetsKeys: fault?.forgetsKeys,
      ...(fault?.answersEarly && { volumes: answeringEarly }),
    });
    await app.begin(options);
    const killing = new Killing(options, place, app);
    await killing.inTurn();
    await app.rest(options);
    await killing.isInspected();
    await app.servers.stopAll();
    if (fault?.losesCustomer) {
      await database.loseCustomer();
    }
    writeFileSync(join(folder, listFiles.stored), JSON.stringify(await app.stored()));
    app.end();
    const count = countTrial(readLists(folder));
    if (count.result === "failed" && fault === undefined) {
      writeFileSync(join(folder, "database.sql"), await database.copy());
    }
    return { count, kills: killing.kills, folder, database: version };
  });

class Killing {
  readonly #options: KillingOptions;
  readonly #database: TrialDatabase;
  readonly #app: RunningApp;
  readonly #inspections: Promise<void>[] = [];
  #kills = 0;

  constructor(options: KillingOptions, { database }: TrialPlace, app: RunningApp) {
    this.#options = options;
    this.#database = database;
    this.#app = app;
  }

  get kills(): number {
    return this.#kills;
  }

  async isInspected(): Promise<void> {
    await Promise.all(this.#inspections);
  }

  async inTurn(): Promise<void> {
    const random = randomFrom(this.#options.seed);
    const begun = Date.now();
    for (const time of killTimes(this.#options.minutes, random)) {
      await pause(Math.max(0, begun + time - Date.now()));
      await this.#kill(serverNames[Math.floor(random() * serverNames.length)] ?? "1");
    }
  }

  /** Waits until this server has a letter without an answer and a bill that has just begun, or the kill would meet neither. */
  async #kill(server: string): Promise<void> {
    this.#app.order({ do: "aim", server });
    await this.#app.until("the load has aimed", () => this.#app.said.delete(`aimed ${server}`), 30_000);
    const isBusy = () =>
      (this.#app.letters.get(server) ?? 0) > 0 && Date.now() - (this.#app.bills.get(server) ?? 0) < justBegunMs;
    for (const end = Date.now() + longestAimMs; !isBusy() && Date.now() < end; ) {
      await pause(10);
    }
    const met = isBusy() ? "" : ", which had no letter or no bill at that moment";
    const killedAt = Date.now();
    const address = await this.#app.servers.kill(server);
    this.#app.order({ do: "gone" });
    this.#app.letters.delete(server);
    this.#app.ready.delete(server);
    this.#kills += 1;
    this.#options.report(`kill ${this.#kills}: server ${server}${met}`);
    this.#inspections.push(this.#inspect(server, address, killedAt));
    await pause(killedAt + startAfterMs - Date.now());
    this.#app.start(server);
  }

  async #inspect(server: string, address: string, killedAt: number): Promise<void> {
    await pause(killedAt + inspectAfterMs - Date.now());
    const left = await this.#database.leftOf(address);
    this.#app.list.add({ event: "inspected", at: Date.now(), server, ...left });
  }
}
