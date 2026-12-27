// What every trial of the example app needs: its containers, three servers, the load, and what stands in the database at the end.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { type Change, changesFor, copyApp, nodeImage, prepareApp, removeApp, repository } from "./app.ts";
import { type Container, TrialContainers } from "./containers.ts";
import { type DatabaseWanted, type Engine, startDatabase, type TrialDatabase } from "./database.ts";
import { names, type Order, receiverPort, type Said } from "./drive.ts";
import { ListFile } from "./list-file.ts";
import { listFiles, type ServerEntry, type StoredState } from "./lists.ts";
import { folderOfTrials, publicHost, serverPort, TrialServers } from "./servers.ts";

export interface TrialOptions {
  readonly engine: Engine;
  readonly minutes: number;
  readonly seed: number;
  readonly report: (line: string) => void;
  /** Hears how to remove everything at once, for whoever stops the trial. */
  readonly onOpen: (close: () => Promise<void>) => void;
}
/** What a trial does to the app and its database, mostly for a planted fault. */
export interface Planted {
  /** In the copy of the app. */
  readonly change?: Change | undefined;
  /** Files that stand in the place of those of the framework, for the servers of this trial alone. */
  readonly volumes?: (folder: string) => readonly string[];
  readonly forgetsKeys?: true | undefined;
}
export interface TrialPlace {
  readonly containers: TrialContainers;
  readonly database: TrialDatabase;
  readonly databaseContainer: Container;
  readonly version: string;
  readonly folder: string;
  readonly app: string;
  readonly receiver: string;
}

export const serverNames = ["1", "2", "3"] as const;
const longestJobsMs = 180_000;

/** Makes the containers and the copy of the app, and takes them away again, whatever happens. The lists stay. */
export async function inTrial<Result>(
  { engine, report, onOpen }: TrialOptions,
  { change, database: wanted }: { readonly change?: Change | undefined; readonly database?: Partial<DatabaseWanted> },
  work: (place: TrialPlace) => Promise<Result>,
): Promise<Result> {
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
    copyApp(app, [...changesFor(`${receiver}:${receiverPort}`), ...(change === undefined ? [] : [change])]);
    const { database, container, version } = await startDatabase(containers, engine, app, wanted);
    report(`${version} is there`);
    return await work({ containers, database, databaseContainer: container, version, folder, app, receiver });
  } finally {
    await close();
  }
}

/** Three servers and the load. A trial tells them what to do, and breaks something meanwhile. */
export class RunningApp {
  readonly servers: TrialServers;
  readonly list: ListFile<ServerEntry>;
  readonly ready = new Set<string>();
  /** How many letters of each server have no answer yet. */
  readonly letters = new Map<string, number>();
  /** When each server began its last bill. */
  readonly bills = new Map<string, number>();
  /** What the container with the load has said. */
  readonly said = new Set<string>();
  readonly #place: TrialPlace;
  readonly #token: string;
  readonly #driver: { write(line: string): void };

  /** `settings` stand in the place of those of the database, such as another address for it. */
  static async start(
    options: TrialOptions,
    place: TrialPlace,
    planted: Planted = {},
    settings: Readonly<Record<string, string>> = {},
  ): Promise<RunningApp> {
    const environment = {
      ...place.database.settings,
      ...{ APP__CORE__APP_KEY: "env:APP_KEY", APP_KEY: secret(), STRIPE_SECRET: secret(), PAYMENT_KEY: secret() },
      ...settings,
    };
    const token = await prepareApp(place.containers, place.app, environment);
    options.report("the tables and the token are there");
    return new RunningApp(options, place, planted, { environment, token });
  }

  constructor(
    { seed }: TrialOptions,
    place: TrialPlace,
    { volumes, forgetsKeys }: Planted,
    { environment, token }: { readonly environment: Readonly<Record<string, string>>; readonly token: string },
  ) {
    const { containers, folder, app, receiver } = place;
    this.#place = place;
    this.#token = token;
    this.list = new ListFile(folder, listFiles.servers);
    this.servers = new TrialServers({
      ...{ containers, app, environment, list: this.list, volumes: volumes?.(folder) ?? [] },
      onJob: (server, at) => this.bills.set(server, at),
    });
    const driver = containers.start(
      {
        ...{ name: "load", image: nodeImage, processors: 1, memory: "1g", folder: repository },
        command: ["node", join(import.meta.dirname, "drive.ts")],
        volumes: [`${repository}:${repository}:ro`, `${folder}:${folder}`],
        environment: {
          ...{ [names.folder]: folder, [names.token]: token, [names.secret]: environment["STRIPE_SECRET"] ?? "" },
          ...{ [names.seed]: String(seed), [names.port]: String(serverPort), [names.host]: publicHost },
          [names.forgetsKeys]: forgetsKeys ? "yes" : "no",
        },
        onLine: (line) => this.#hear(JSON.parse(line)),
      },
      receiver,
    );
    driver.ended.then(({ code, errors }) => {
      if (code !== 0) {
        this.said.add(`the load ended with ${code}: ${errors}`);
      }
    });
    this.#driver = driver;
  }

  /** The servers are ready, and the load begins. It goes on until `rest`. */
  async begin({ minutes, report }: TrialOptions): Promise<void> {
    for (const server of serverNames) {
      this.start(server);
    }
    await this.until("all servers are ready", () => this.ready.size === serverNames.length, 60_000);
    this.order({ do: "prepare" });
    await this.until("the first records are there", () => this.said.has("prepared"), 120_000);
    report("the load begins");
    this.order({ do: "run", seconds: minutes * 60 });
  }

  /** Every request and every job has its end, and no server runs any more. */
  async rest({ minutes }: TrialOptions): Promise<void> {
    await this.until("every request has its end", () => this.said.has("sent all"), minutes * 60_000 + 120_000);
    for (const end = Date.now() + longestJobsMs; Date.now() < end; await pause(3000)) {
      if ((await this.#place.database.jobs()).length === 0) {
        break;
      }
    }
  }

  /** The last thing: closes the lists. */
  end(): void {
    this.order({ do: "end" });
    this.list.close();
    writeFileSync(join(this.#place.folder, "servers.log"), this.servers.output);
  }

  order(order: Order): void {
    this.#driver.write(JSON.stringify(order));
  }

  #hear(what: Said): void {
    if (what.said === "ready") {
      this.ready.add(what.server);
      this.list.add({ event: "ready", at: what.at, server: what.server });
    } else if (what.said === "letters") {
      this.letters.set(what.server, what.open);
    } else {
      this.said.add(what.said === "aimed" ? `aimed ${what.server}` : what.said);
    }
  }

  start(server: string): void {
    this.servers.start(server, (address) => this.order({ do: "move", server, address }));
  }

  async until(what: string, isSo: () => boolean, longestMs: number): Promise<void> {
    for (const end = Date.now() + longestMs; !isSo(); await pause(50)) {
      const broken = [...this.said].find((one) => one.startsWith("the load ended"));
      if (broken !== undefined || Date.now() > end) {
        writeFileSync(join(this.#place.folder, "servers.log"), this.servers.output);
        throw new Error(broken ?? `This did not happen within ${longestMs / 1000} seconds: ${what}.`);
      }
    }
  }

  /** The database is read while no server runs. Then one starts, and says how many records it shows. */
  async stored(): Promise<StoredState> {
    const { containers, database } = this.#place;
    const stored = await database.stored();
    this.ready.clear();
    let address = "";
    this.servers.start("1", (its) => {
      address = its;
      this.order({ do: "move", server: "1", address: its });
    });
    await this.until("a last server is ready", () => this.ready.has("1"), 60_000);
    const { output, errors } = await containers.start({
      ...{ name: "count", image: nodeImage, processors: 1, memory: "512m", folder: repository },
      command: ["node", join(import.meta.dirname, "count-in-app.ts"), `http://${address}:${serverPort}`],
      environment: { [names.token]: this.#token },
      volumes: [`${repository}:${repository}:ro`],
    }).ended;
    const counted = /^counted (.+)$/mu.exec(output)?.[1];
    if (counted === undefined) {
      throw new Error(`The app did not say how many records there are: ${errors}`);
    }
    await this.servers.stopAll();
    return { ...stored, countedByApp: JSON.parse(counted) };
  }
}

const secret = () => randomBytes(32).toString("hex");
