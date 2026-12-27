// Measures what an app answers with 1, 2, 4 and 8 processes. The app, the database and the callers each have processors of their
// own, and all rows have the same number of connections. So the difference between two rows comes from the processes.
import { randomBytes } from "node:crypto";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { type Change, command, copyExample, nodeImage, prepareApp, removeApp, repository } from "../support/app.ts";
import { type Container, TrialContainers } from "../support/containers.ts";
import { type Engine, startDatabase } from "../support/database.ts";
import { folderOfTrials, inProduction, publicHost, serverPort } from "../support/servers.ts";
import { type Heard, type Kind, kinds, names, type Order } from "./callers.ts";

const counts = [1, 2, 4, 8] as const;
type Count = (typeof counts)[number];
/** Of all processes together. */
const connections = 40;
const people = 128;
/** The first seconds after a start are slower, because Node.js has not seen the code yet. */
const secondsBefore = 8;
const seconds = 8;

export interface ProcessesOptions {
  readonly engine: Engine;
  /** How often each number of processes is measured. */
  readonly rounds: number;
  readonly report: (line: string) => void;
  readonly onOpen: (close: () => Promise<void>) => void;
}
interface Measured extends Heard {
  readonly count: Count;
  readonly kind: Kind;
  /** How many processors worked on average. */
  readonly work: { readonly app: number; readonly database: number; readonly callers: number };
}

const changes: readonly Change[] = [
  {
    file: "access/roles.ts",
    from: 'allow("tent.create"),',
    to: 'allow("tent.create"),\n    allow("tent.update"),\n    allow("core.token.create"),',
  },
];
/** An address without a record. The limit is so high that nobody reaches it. */
const hello = `import { route } from "@unpublished/sdk";

export const hello = route("GET /hello", { from: "anyone", limit: "100000000 per minute", handle: () => ({ hello: "you" }) });
`;

/** A core has one or two processors. The app gets half of the cores, and the database and the callers a quarter each. */
function processorsFor() {
  const siblings = globSync("/sys/devices/system/cpu/cpu[0-9]*/topology/thread_siblings_list");
  const cores = [...new Set(siblings.map((file) => readFileSync(file, "utf8").trim()))].sort(
    (a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10),
  );
  const [half, quarter] = [Math.floor(cores.length / 2), Math.floor(cores.length / 4)];
  if (quarter === 0) {
    throw new Error("This measurement needs a computer with 4 cores at least, and one with 16 for all rows.");
  }
  const bound = (from: number, to: number) => {
    const boundTo = cores.slice(from, to).join(",");
    return { boundTo, processors: (cpus().length / cores.length) * (to - from), cores: to - from };
  };
  return { app: bound(0, half), database: bound(half, half + quarter), callers: bound(half + quarter, cores.length) };
}
type Processors = ReturnType<typeof processorsFor>;
type Place = Omit<Processors["app"], "cores">;
const placeOf = ({ cores: _, ...place }: Processors["app"]): Place => place;

/** Gives the lines of its output, one for each call. */
class Lines {
  readonly #lines: string[] = [];
  #hear = Promise.withResolvers<void>();

  readonly add = (line: string) => {
    this.#lines.push(line);
    this.#hear.resolve();
    this.#hear = Promise.withResolvers();
  };
  async next(): Promise<string> {
    while (this.#lines.length === 0) {
      await this.#hear.promise;
    }
    return this.#lines.shift() ?? "";
  }
}

const secret = () => randomBytes(24).toString("hex");

export async function measureProcesses(options: ProcessesOptions): Promise<void> {
  const { engine, rounds, report, onOpen } = options;
  const trial = `processes-${engine}-${randomBytes(4).toString("hex")}`;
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
    copyExample("tent-rental", app, changes);
    mkdirSync(join(app, "routes"), { recursive: true });
    writeFileSync(join(app, "routes/hello.ts"), hello);
    const processors = processorsFor();
    const { database, container, version } = await startDatabase(containers, engine, app, {
      ...placeOf(processors.database),
      memory: "4g",
    });
    report(`${version} is there`);
    const environment = { ...database.settings, APP__CORE__APP_KEY: "env:APP_KEY", APP_KEY: secret() };
    const token = await prepareApp(containers, app, environment, "clerk");
    const measuring = new Measuring({ containers, app, environment, token, processors, database: container, report });
    const all: Measured[] = [];
    for (let round = 0; round < rounds; round += 1) {
      // The tables grow meanwhile. So every second round goes the other way, and no row has the small tables alone.
      for (const count of round % 2 === 0 ? counts : counts.toReversed()) {
        all.push(...(await measuring.measure(count)));
      }
    }
    writeFileSync(join(folder, "measured.json"), JSON.stringify(all, undefined, 2));
    const { cores: ofApp } = processors.app;
    console.log(`\n${version}, ${connections} connections, ${people} people, ${rounds} rounds of ${seconds} seconds`);
    console.log(
      `${cpus()[0]?.model}: ${ofApp} cores for the app, ${processors.database.cores} for the database, ${processors.callers.cores} for the callers`,
    );
    for (const kind of kinds) {
      console.log(`\n${kind}`);
      console.table(tableOf(all.filter((one) => one.kind === kind)));
    }
    console.log(`Every number is in ${folder}`);
  } finally {
    await close();
  }
}

interface MeasuringOptions extends Pick<ProcessesOptions, "report"> {
  readonly containers: TrialContainers;
  readonly app: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly token: string;
  readonly processors: Processors;
  readonly database: Container;
}
class Measuring {
  readonly #options: MeasuringOptions;
  readonly #callers: Container;
  readonly #heard = new Lines();
  readonly #ended: Promise<never>;
  #starts = 0;
  #isPrepared = false;

  constructor(options: MeasuringOptions) {
    this.#options = options;
    const { containers, token, processors } = options;
    this.#callers = containers.start({
      ...{ name: "callers", image: nodeImage, memory: "4g", folder: repository },
      ...placeOf(processors.callers),
      command: ["node", join(import.meta.dirname, "callers.ts")],
      volumes: [`${repository}:${repository}:ro`],
      environment: {
        ...{ [names.token]: token, [names.host]: publicHost },
        ...{ [names.port]: String(serverPort), [names.people]: String(people) },
      },
      onLine: this.#heard.add,
    });
    this.#ended = this.#callers.ended.then(({ code, errors }) => {
      throw new Error(`The callers ended with ${code}: ${errors}`);
    });
    this.#ended.catch(() => {}); // At the end, they are removed.
  }

  /** One start of the app with so many processes, and each kind of request once. */
  async measure(count: Count): Promise<readonly Measured[]> {
    const { containers, database, report } = this.#options;
    const app = await this.#start(count);
    const { address } = app;
    if (!this.#isPrepared) {
      await this.#order({ address, seconds: 1 });
      this.#isPrepared = true;
    }
    const measured: Measured[] = [];
    for (const kind of kinds) {
      await this.#order({ address, kind, seconds: secondsBefore });
      const watched = [app, database, this.#callers];
      const workNow = () => Promise.all(watched.map((one) => containers.secondsOfWork(one)));
      const [before, begun] = [await workNow(), performance.now()];
      const heard = await this.#order({ address, kind, seconds });
      const [after, took] = [await workNow(), (performance.now() - begun) / 1000];
      const [ofApp = 0, ofDatabase = 0, callers = 0] = after.map((one, index) => (one - (before[index] ?? 0)) / took);
      measured.push({ ...heard, count, kind, work: { app: ofApp, database: ofDatabase, callers } });
      report(`${count} processes, ${kind}: ${Math.round(heard.answers)} in a second ${JSON.stringify(heard.refused)}`);
    }
    await containers.stop(app);
    return measured;
  }

  async #order(order: Order): Promise<Heard> {
    this.#callers.write(JSON.stringify(order));
    return JSON.parse(await Promise.race([this.#heard.next(), this.#ended]));
  }

  async #start(count: Count): Promise<Container> {
    const { containers, app, environment, processors } = this.#options;
    this.#starts += 1;
    const lines = new Lines();
    const container = containers.start({
      ...{ name: `app-${this.#starts}`, image: nodeImage, memory: "8g", folder: app },
      ...placeOf(processors.app),
      command: ["node", command, "start"],
      environment: {
        ...{ ...environment, ...inProduction, APP__CORE__PROCESSES: String(count) },
        APP__CORE__DATABASE_CONNECTIONS: String(connections),
      },
      volumes: [`${repository}:${repository}:ro`],
      onLine: lines.add,
    });
    const ended = container.ended.then(({ code, output, errors }) => {
      throw new Error(`The app ended with ${code}:\n${output}\n${errors}`);
    });
    ended.catch(() => {}); // It is stopped after its turn.
    for (let running = 0; running < count; ) {
      const line = await Promise.race([lines.next(), ended]);
      running += line.includes('"event":"app.running"') ? 1 : 0;
    }
    return container;
  }
}

const middle = (all: readonly number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;

/** The middle of all rounds. The aim is that each process brings at least 80 of 100 parts of the first one. */
function tableOf(all: readonly Measured[]) {
  const middleOf = (count: Count, of: (one: Measured) => number) =>
    middle(all.filter((one) => one.count === count).map(of));
  const first = middleOf(1, ({ answers }) => answers);
  const rounded = (value: number, digits = 1) => Number(value.toFixed(digits));
  return counts.map((count) => {
    const answers = middleOf(count, (one) => one.answers);
    return {
      processes: count,
      "answers in a second": Math.round(answers),
      "each process, first = 100": Math.round((answers / count / first) * 100),
      "half within ms": rounded(middleOf(count, ({ half }) => half)),
      "95 % within ms": rounded(middleOf(count, ({ most95 }) => most95)),
      "processors: app": rounded(middleOf(count, ({ work }) => work.app)),
      database: rounded(middleOf(count, ({ work }) => work.database)),
      callers: rounded(middleOf(count, ({ work }) => work.callers)),
      refused: all
        .filter((one) => one.count === count)
        .flatMap(({ refused }) => Object.values(refused))
        .reduce((sum, some) => sum + some, 0),
    };
  });
}
