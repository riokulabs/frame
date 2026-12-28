// One trial on one database: three servers under load, one of them killed again and again, and then the count.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { DayCount } from "../day/count.ts";
import { changesFor, copyApp, nodeImage, prepareApp, removeApp, repository } from "../support/app.ts";
import { TrialContainers } from "../support/containers.ts";
import { type Engine, startDatabase, type TrialDatabase } from "../support/database.ts";
import { ListFile } from "../support/list-file.ts";
import { listFiles, readLists, type ServerEntry, type StoredState } from "../support/lists.ts";
import { folderOfTrials, publicHost, serverPort, TrialServers } from "../support/servers.ts";
import { countTrial } from "./count.ts";
import { names, type Order, receiverPort, type Said } from "./drive.ts";
import { answeringEarly, type Fault } from "./faults.ts";
import { randomFrom } from "./load.ts";

export interface TrialOptions {
  readonly engine: Engine;
  readonly minutes: number;
  readonly seed: number;
  readonly fault?: Fault;
  readonly report: (line: string) => void;
  /** Hears how to remove everything at once, for whoever stops the trial. */
  readonly onOpen: (close: () => Promise<void>) => void;
}
export interface TrialResult {
  readonly count: DayCount;
  readonly folder: string;
  readonly database: string;
  readonly kills: number;
}

const serverNames = ["1", "2", "3"] as const;
const killEveryMs = 120_000;
const inspectAfterMs = 60_000;
const startAfterMs = 10_000;
/** A bill takes a second. One that began so shortly before is still running when the signal arrives. */
const justBegunMs = 600;
const longestAimMs = 6000;
const longestJobsMs = 180_000;

/** When a server is killed, in milliseconds from the begin. In an hour, 27 times from minute 2 to minute 54. */
export function killTimes(minutes: number, random: () => number): readonly number[] {
  const first = Math.min(120_000, minutes * 6000);
  const last = minutes * 60_000 - Math.min(360_000, minutes * 24_000);
  const count = Math.floor((last - first) / killEveryMs) + 1;
  return Array.from({ length: count }, (_, index) => first + index * killEveryMs + Math.round(random() * 20_000));
}

export async function runTrial(options: TrialOptions): Promise<TrialResult> {
  const { engine, report, onOpen, fault } = options;
  const trial = `trial-${engine}-${randomBytes(4).toString("hex")}`;
  const folder = join(folderOfTrials, trial);
  const app = join(folder, "app");
  mkdirSync(folder, { recursive: true });
  const containers = new TrialContainers(trial);
  const close = async () => {
    await containers.close();
    removeApp(app);
  };
  onOpen(close);
  try {
    await containers.open();
    const receiver = containers.nextAddress();
    copyApp(app, [...changesFor(`${receiver}:${receiverPort}`), ...(fault?.change ? [fault.change] : [])]);
    const { database, version } = await startDatabase(containers, engine, app);
    report(`${version} is there`);
    const running = await Running.start(options, { containers, database, folder, app, receiver });
    return { ...(await running.toTheEnd()), folder, database: version };
  } finally {
    await close();
  }
}

interface Place {
  readonly containers: TrialContainers;
  readonly database: TrialDatabase;
  readonly folder: string;
  readonly app: string;
  readonly receiver: string;
}

class Running {
  readonly #options: TrialOptions;
  readonly #place: Place;
  readonly #token: string;
  readonly #list: ListFile<ServerEntry>;
  readonly #servers: TrialServers;
  readonly #driver: { write(line: string): void };
  readonly #ready = new Set<string>();
  readonly #letters = new Map<string, number>();
  readonly #bills = new Map<string, number>();
  readonly #inspections: Promise<void>[] = [];
  /** What the container with the load has said. */
  readonly #said = new Set<string>();
  #kills = 0;

  static async start(options: TrialOptions, place: Place): Promise<Running> {
    const environment = {
      ...place.database.settings,
      ...{ APP__CORE__APP_KEY: "env:APP_KEY", APP_KEY: secret(), STRIPE_SECRET: secret(), PAYMENT_KEY: secret() },
    };
    const token = await prepareApp(place.containers, place.app, environment);
    options.report("the tables and the token are there");
    return new Running(options, place, environment, token);
  }

  constructor(options: TrialOptions, place: Place, environment: Readonly<Record<string, string>>, token: string) {
    const { containers, folder, app, receiver } = place;
    this.#options = options;
    this.#place = place;
    this.#token = token;
    this.#list = new ListFile(folder, listFiles.servers);
    this.#servers = new TrialServers({
      ...{ containers, app, environment, list: this.#list },
      volumes: options.fault?.answersEarly ? [answeringEarly(folder)] : [],
      onJob: (server, at) => this.#bills.set(server, at),
    });
    const driver = containers.start(
      {
        ...{ name: "load", image: nodeImage, processors: 1, memory: "1g", folder: repository },
        command: ["node", join(import.meta.dirname, "drive.ts")],
        volumes: [`${repository}:${repository}:ro`, `${folder}:${folder}`],
        environment: {
          ...{ [names.folder]: folder, [names.token]: token, [names.secret]: environment["STRIPE_SECRET"] ?? "" },
          ...{ [names.seed]: String(options.seed), [names.port]: String(serverPort), [names.host]: publicHost },
          [names.forgetsKeys]: options.fault?.forgetsKeys ? "yes" : "no",
        },
        onLine: (line) => this.#hear(JSON.parse(line)),
      },
      receiver,
    );
    driver.ended.then(({ code, errors }) => {
      if (code !== 0) {
        this.#said.add(`the load ended with ${code}: ${errors}`);
      }
    });
    this.#driver = driver;
  }

  async toTheEnd(): Promise<{ readonly count: DayCount; readonly kills: number }> {
    const { report, minutes, seed, fault } = this.#options;
    for (const server of serverNames) {
      this.#start(server);
    }
    await this.#until("all servers are ready", () => this.#ready.size === serverNames.length, 60_000);
    this.#order({ do: "prepare" });
    await this.#until("the first records are there", () => this.#said.has("prepared"), 120_000);
    report("the load begins");
    this.#order({ do: "run", seconds: minutes * 60 });
    await this.#killInTurn(randomFrom(seed));
    await this.#until("every request has its end", () => this.#said.has("sent all"), minutes * 60_000 + 120_000);
    await this.#untilNoJob();
    await Promise.all(this.#inspections);
    await this.#servers.stopAll();
    if (fault?.losesCustomer) {
      await this.#place.database.loseCustomer();
    }
    await this.#writeStored();
    this.#order({ do: "end" });
    this.#list.close();
    writeFileSync(join(this.#place.folder, "servers.log"), this.#servers.output);
    const count = countTrial(readLists(this.#place.folder));
    if (count.result === "failed" && fault === undefined) {
      writeFileSync(join(this.#place.folder, "database.sql"), await this.#place.database.copy());
    }
    return { count, kills: this.#kills };
  }

  #order(order: Order): void {
    this.#driver.write(JSON.stringify(order));
  }

  #hear(what: Said): void {
    if (what.said === "ready") {
      this.#ready.add(what.server);
      this.#list.add({ event: "ready", at: what.at, server: what.server });
    } else if (what.said === "letters") {
      this.#letters.set(what.server, what.open);
    } else {
      this.#said.add(what.said === "aimed" ? `aimed ${what.server}` : what.said);
    }
  }

  #start(server: string): void {
    this.#servers.start(server, (address) => this.#order({ do: "move", server, address }));
  }

  async #until(what: string, isSo: () => boolean, longestMs: number): Promise<void> {
    for (const end = Date.now() + longestMs; !isSo(); await pause(50)) {
      const broken = [...this.#said].find((one) => one.startsWith("the load ended"));
      if (broken !== undefined || Date.now() > end) {
        writeFileSync(join(this.#place.folder, "servers.log"), this.#servers.output);
        throw new Error(broken ?? `This did not happen within ${longestMs / 1000} seconds: ${what}.`);
      }
    }
  }

  async #killInTurn(random: () => number): Promise<void> {
    const begun = Date.now();
    for (const time of killTimes(this.#options.minutes, random)) {
      await pause(Math.max(0, begun + time - Date.now()));
      await this.#kill(serverNames[Math.floor(random() * serverNames.length)] ?? "1");
    }
  }

  /** Waits until this server has a letter without an answer and a bill that has just begun, or the kill would meet neither. */
  async #kill(server: string): Promise<void> {
    this.#order({ do: "aim", server });
    await this.#until("the load has aimed", () => this.#said.delete(`aimed ${server}`), 30_000);
    const isBusy = () =>
      (this.#letters.get(server) ?? 0) > 0 && Date.now() - (this.#bills.get(server) ?? 0) < justBegunMs;
    for (const end = Date.now() + longestAimMs; !isBusy() && Date.now() < end; ) {
      await pause(10);
    }
    const met = isBusy() ? "" : ", which had no letter or no bill at that moment";
    const killedAt = Date.now();
    const address = await this.#servers.kill(server);
    this.#order({ do: "gone" });
    this.#letters.delete(server);
    this.#ready.delete(server);
    this.#kills += 1;
    this.#options.report(`kill ${this.#kills}: server ${server}${met}`);
    this.#inspections.push(this.#inspect(server, address, killedAt));
    await pause(killedAt + startAfterMs - Date.now());
    this.#start(server);
  }

  async #inspect(server: string, address: string, killedAt: number): Promise<void> {
    await pause(killedAt + inspectAfterMs - Date.now());
    const left = await this.#place.database.leftOf(address);
    this.#list.add({ event: "inspected", at: Date.now(), server, ...left });
  }

  async #untilNoJob(): Promise<void> {
    for (const end = Date.now() + longestJobsMs; Date.now() < end; await pause(3000)) {
      if ((await this.#place.database.jobs()).length === 0) {
        return;
      }
    }
  }

  /** The database is read while no server runs. Then one starts, and says how many records it shows. */
  async #writeStored(): Promise<void> {
    const { containers, database, folder } = this.#place;
    const stored = await database.stored();
    this.#ready.clear();
    let address = "";
    this.#servers.start("1", (its) => {
      address = its;
      this.#order({ do: "move", server: "1", address: its });
    });
    await this.#until("a last server is ready", () => this.#ready.has("1"), 60_000);
    const { output, errors } = await containers.start({
      ...{ name: "count", image: nodeImage, processors: 1, memory: "512m", folder: repository },
      command: ["node", join(import.meta.dirname, "../support/count-in-app.ts"), `http://${address}:${serverPort}`],
      environment: { [names.token]: this.#token },
      volumes: [`${repository}:${repository}:ro`],
    }).ended;
    const counted = /^counted (.+)$/mu.exec(output)?.[1];
    if (counted === undefined) {
      throw new Error(`The app did not say how many records there are: ${errors}`);
    }
    await this.#servers.stopAll();
    const all: StoredState = { ...stored, countedByApp: JSON.parse(counted) };
    writeFileSync(join(folder, listFiles.stored), JSON.stringify(all));
  }
}

const secret = () => randomBytes(32).toString("hex");
