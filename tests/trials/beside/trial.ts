// Measures the same four requests with our app, with Fastify and with NestJS: the same database and callers, the same number of
// connections, one process each, on the same processors. Before that, each app has to show that it does the same.
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { type Heard, type Kind, kinds, type Order, names as ofCallers } from "../processes/callers.ts";
import { type Change, command, copyExample, nodeImage, removeApp, repository } from "../support/app.ts";
import { type Container, TrialContainers } from "../support/containers.ts";
import { startDatabase, type TrialDatabase } from "../support/database.ts";
import { hello, Lines, middle, type Processors, placeOf, processorsFor, secret } from "../support/measuring.ts";
import { folderOfTrials, inProduction, publicHost, serverPort } from "../support/servers.ts";
import type { Report } from "./duties.ts";
import { type Order as AskedFor, names, type Tokens, tentsOf } from "./world.ts";

const sides = ["ours", "fastify", "nestjs"] as const;
type Side = (typeof sides)[number];
const connections = 40;
const people = 128;
/** The first answers after a start are slower, because Node.js has not seen the code yet. By their number, so that no app gets more. */
const answersBefore = 10_000;
const secondsAtOnce = 2;
const seconds = 8;
const comparison = join(repository, "comparisons/fastify-and-nestjs");

export interface BesideOptions {
  readonly rounds: number;
  readonly report: (line: string) => void;
  readonly onOpen: (close: () => Promise<void>) => void;
}
interface Measured extends Heard {
  readonly side: Side;
  readonly kind: Kind;
  /** Of the app, in microseconds for one answer. */
  readonly processorTime: number;
  readonly work: { readonly app: number; readonly database: number; readonly callers: number };
}

const changes: readonly Change[] = [
  {
    file: "access/roles.ts",
    from: 'allow("tent.create"),',
    to: 'allow("tent.create"),\n    allow("tent.update"),\n    allow("core.token.create"),',
  },
  {
    file: "access/roles.ts",
    from: "/** Books for themselves",
    to: 'export const visitor = defineRole("visitor", { grants: [allow("core.token.create")] });\n\n/** Books for themselves',
  },
];

/** The databases of each app. Their state before the first request is kept under another name, and each start gets a copy of it. */
const databasesOf: Readonly<Record<Side, readonly string[]>> = {
  ours: ["trial", "trial_control"],
  fastify: ["fastify"],
  nestjs: ["nestjs"],
};
/** Ours also has what the owner of a company does. */
const historyOf: Readonly<Record<Side, readonly [database: string, table: string]>> = {
  ours: ["trial", "sys_change WHERE collection IN ('app.col_tent', 'app.col_booking')"],
  fastify: ["fastify", "history"],
  nestjs: ["nestjs", "history"],
};

export async function measureBeside(options: BesideOptions): Promise<void> {
  const { rounds, report, onOpen } = options;
  const trial = `beside-${randomBytes(4).toString("hex")}`;
  const folder = join(folderOfTrials, trial);
  const [app, others] = [join(folder, "app"), join(folder, "others")];
  mkdirSync(folder, { recursive: true });
  const containers = new TrialContainers(trial);
  const close = async () => {
    await containers.close();
    removeApp(app);
    removeApp(others);
  };
  onOpen(close);
  try {
    await containers.open();
    copyExample("tent-rental", app, changes);
    mkdirSync(join(app, "routes"), { recursive: true });
    writeFileSync(join(app, "routes/hello.ts"), hello);
    await install(containers, others);
    report("The packages of the others are installed");
    const processors = processorsFor();
    const { database, container, version } = await startDatabase(containers, "postgres", app, {
      ...placeOf(processors.database),
      memory: "4g",
    });
    report(`${version} is there`);
    const password = `${secret()} for this trial`;
    const environment = {
      ...{ ...database.settings, APP__CORE__APP_KEY: "env:APP_KEY", APP_KEY: secret() },
      ...{ APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: "trial_control" },
    };
    const tokens: Record<Side, Tokens> = {
      ours: await prepareOurs({ containers, database, app, environment, password }),
      fastify: await prepareOther(database, "fastify"),
      nestjs: await prepareOther(database, "nestjs"),
    };
    for (const name of Object.values(databasesOf).flat()) {
      await database.run(`ALTER DATABASE ${name} RENAME TO ${name}_before`, "postgres");
    }
    const measuring = new Measuring({
      ...{ containers, processors, database, container, report, tokens, password },
      ...{ app, others, environment },
    });
    for (const side of sides) {
      await measuring.checkDuties(side);
    }
    const all: Measured[] = [];
    for (let round = 0; round < rounds; round += 1) {
      // Each round begins with another one, so none has the best place alone.
      for (const side of [...sides.slice(round % sides.length), ...sides.slice(0, round % sides.length)]) {
        all.push(...(await measuring.measure(side)));
      }
    }
    writeFileSync(join(folder, "measured.json"), JSON.stringify(all, undefined, 2));
    print(all, { version, rounds, processors });
    console.log(`Every number is in ${folder}`);
  } finally {
    await close();
  }
}

/** The build of NestJS checks its types too. */
const installation = [
  "npm ci --ignore-scripts",
  "node node_modules/typescript/bin/tsc --project with-packages/fastify",
  "cd with-packages/nestjs",
  "../../node_modules/.bin/nest build",
].join(" && ");
/** In a container and without the scripts of the packages. Nothing of it runs on the computer itself. */
async function install(containers: TrialContainers, folder: string): Promise<void> {
  cpSync(comparison, join(folder, "comparisons/fastify-and-nestjs"), {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)$/u.test(path),
  });
  cpSync(join(repository, "tsconfig.base.json"), join(folder, "tsconfig.base.json"));
  const own = join(folder, "comparisons/fastify-and-nestjs");
  const { ended } = containers.start({
    ...{ name: "install", image: nodeImage, processors: 4, memory: "4g", folder: own },
    command: ["sh", "-c", installation],
    volumes: [`${folder}:${folder}`],
  });
  const { code, output, errors } = await ended;
  if (code !== 0) {
    throw new Error(`The packages could not be installed:\n${output}\n${errors}`);
  }
}

async function prepareOurs({
  containers,
  database,
  app,
  environment,
  password,
}: {
  readonly containers: TrialContainers;
  readonly database: TrialDatabase;
  readonly app: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly password: string;
}): Promise<Tokens> {
  await database.run("CREATE DATABASE trial_control OWNER migrations TEMPLATE template0 ENCODING 'UTF8'", "postgres");
  const { ended } = containers.start({
    ...{ name: "companies", image: nodeImage, processors: 4, memory: "2g", folder: app },
    environment: { ...environment, [names.password]: password },
    command: ["node", join(import.meta.dirname, "companies.ts"), command],
    volumes: [`${repository}:${repository}:ro`, `${app}:${app}`],
  });
  const { code, output, errors } = await ended;
  const tokens = /^tokens (.+)$/mu.exec(output)?.[1];
  if (code !== 0 || tokens === undefined) {
    throw new Error(`Our app could not be prepared:\n${output}\n${errors}`);
  }
  return JSON.parse(tokens);
}

/** The same companies, people and tents, with one entry of the history for each tent, as ours has them. */
async function prepareOther(database: TrialDatabase, name: Side): Promise<Tokens> {
  await database.run(`CREATE DATABASE ${name} OWNER app TEMPLATE template0 ENCODING 'UTF8'`, "postgres");
  const tokens = {
    ...{ clerk: secret(), visitor: secret(), other: secret(), few: secret(), ended: secret(), leaves: secret() },
  };
  const members = [
    ...[["clerk", "acme"] as const, ["visitor", "acme"] as const, ["other", "other"] as const],
    ...[["few", "few"] as const, ["ended", "acme"] as const, ["leaves", "acme"] as const],
  ];
  const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
  await database.run(
    [
      "SET ROLE app",
      readFileSync(join(comparison, "tables.sql"), "utf8").trimEnd().replace(/;$/u, ""),
      ...Object.keys(tentsOf).map((company) => `INSERT INTO company VALUES (gen_random_uuid(), '${company}')`),
      ...members.flatMap(([person, company]) => [
        `INSERT INTO member SELECT gen_random_uuid(), id, '${person}' FROM company WHERE name = '${company}'`,
        `INSERT INTO token SELECT '${hashOf(tokens[person])}', id, NULL FROM member WHERE name = '${person}'`,
        ...(person === "visitor"
          ? []
          : [`INSERT INTO member_role SELECT id, 'clerk' FROM member WHERE name = '${person}'`]),
      ]),
      ...(["clerk", "other", "few"] as const).map(
        (person) => `WITH made AS (
          INSERT INTO tent (id, company_id, name, created_by, updated_by)
          SELECT gen_random_uuid(), company.id, 'Tent ' || number, member.id, member.id
          FROM member JOIN company ON company.id = member.company_id
          CROSS JOIN generate_series(1, CASE company.name ${Object.entries(tentsOf)
            .map(([company, count]) => `WHEN '${company}' THEN ${count}`)
            .join(" ")} END) AS number
          WHERE member.name = '${person}' RETURNING *)
        INSERT INTO history (company_id, member_id, action, record_id, version, change)
        SELECT company_id, created_by, 'tent.create', id, 1, jsonb_build_object('name', jsonb_build_array(NULL, name)) FROM made`,
      ),
    ].join(";\n"),
    name,
  );
  return tokens;
}

const inSql: Readonly<Record<AskedFor, string>> = {
  "end token": "UPDATE token SET ended_at = now() WHERE member_id = (SELECT id FROM member WHERE name = 'ended')",
  "take role": "DELETE FROM member_role WHERE member_id = (SELECT id FROM member WHERE name = 'leaves')",
};

interface MeasuringOptions extends Pick<BesideOptions, "report"> {
  readonly containers: TrialContainers;
  readonly processors: Processors;
  readonly database: TrialDatabase;
  readonly container: Container;
  readonly tokens: Readonly<Record<Side, Tokens>>;
  readonly password: string;
  readonly app: string;
  readonly others: string;
  readonly environment: Readonly<Record<string, string>>;
}
class Measuring {
  readonly #options: MeasuringOptions;
  #starts = 0;

  constructor(options: MeasuringOptions) {
    this.#options = options;
  }

  /** An app that answers one question wrongly ends the trial. */
  async checkDuties(side: Side): Promise<void> {
    const { containers, database, tokens, report } = this.#options;
    const app = await this.#start(side);
    const before = await this.#historyOf(side);
    const asking: Container = containers.start({
      ...{ name: `duties-${side}`, image: nodeImage, processors: 2, memory: "512m", folder: repository },
      command: ["node", join(import.meta.dirname, "duties.ts")],
      volumes: [`${repository}:${repository}:ro`],
      environment: {
        ...{ [names.address]: app.address, [names.host]: publicHost, [names.tokens]: JSON.stringify(tokens[side]) },
      },
      onLine: async (line) => {
        const { order } = JSON.parse(line);
        if (order !== undefined) {
          await (side === "ours" ? this.#asOwner(order) : database.run(inSql[order as AskedFor], side));
          asking.write("done");
        }
      },
    });
    const { code, output, errors } = await asking.ended;
    if (code !== 0) {
      await containers.stop(app);
      const said = await app.ended;
      throw new Error(
        `The questions to ${side} ended with ${code}:\n${output}\n${errors}\n${said.output}\n${said.errors}`,
      );
    }
    const { problems, saved }: Report = JSON.parse(output.trim().split("\n").at(-1) ?? "");
    const inHistory = (await this.#historyOf(side)) - before;
    const all = [
      ...problems,
      ...(inHistory === saved ? [] : [`${saved} changes were saved, and ${inHistory} are in the history`]),
    ];
    if (all.length > 0) {
      throw new Error(`${side} does not do what the others do:\n${all.join("\n")}`);
    }
    report(`${side} does all that is asked for, with ${saved} entries in the history`);
    await containers.kill(app);
  }

  /** One start of the app with the database as it was before, and each kind of request once. */
  async measure(side: Side): Promise<readonly Measured[]> {
    const { containers, processors, container, tokens, report } = this.#options;
    const app = await this.#start(side);
    const lines = new Lines();
    const callers = containers.start({
      ...{ name: `callers-${this.#starts}`, image: nodeImage, memory: "4g", folder: repository },
      ...placeOf(processors.callers),
      command: ["node", join(import.meta.dirname, "../processes/callers.ts")],
      volumes: [`${repository}:${repository}:ro`],
      environment: {
        ...{ [ofCallers.token]: tokens[side].clerk, [ofCallers.host]: publicHost },
        ...{ [ofCallers.port]: String(serverPort), [ofCallers.people]: String(people) },
      },
      onLine: lines.add,
    });
    const over = callers.ended.then(({ code, errors }) => {
      throw new Error(`The callers ended with ${code}: ${errors}`);
    });
    over.catch(() => {}); // They are stopped after their turn.
    const tell = async (order: Omit<Order, "address">): Promise<Heard> => {
      callers.write(JSON.stringify({ ...order, address: app.address }));
      return JSON.parse(await Promise.race([lines.next(), over]));
    };
    await tell({ seconds: 1 }); // Each person gets a tent of their own.
    const measured: Measured[] = [];
    for (const kind of kinds) {
      const historyBefore = await this.#historyOf(side);
      let warm = 0;
      while (warm < answersBefore) {
        const { count, refused } = await tell({ kind, seconds: secondsAtOnce });
        refuseIfAny(side, kind, refused);
        warm += count;
      }
      const watched = [app, container, callers];
      const workNow = () => Promise.all(watched.map((one) => containers.secondsOfWork(one)));
      const [before, begun] = [await workNow(), performance.now()];
      const heard = await tell({ kind, seconds });
      const [after, took] = [await workNow(), (performance.now() - begun) / 1000];
      const spent = after.map((one, index) => one - (before[index] ?? 0));
      const [ofApp = 0, ofDatabase = 0, ofCallersNow = 0] = spent.map((one) => one / took);
      const inHistory = (await this.#historyOf(side)) - historyBefore;
      const wanted = kind === "change" || kind === "booking" ? warm + heard.count : 0;
      refuseIfAny(side, kind, heard.refused);
      if (inHistory !== wanted) {
        throw new Error(`${side}, ${kind}: of ${wanted} saved ones, ${inHistory} are in the history.`);
      }
      const processorTime = ((spent[0] ?? 0) * 1_000_000) / heard.count;
      const work = { app: ofApp, database: ofDatabase, callers: ofCallersNow };
      measured.push({ ...heard, side, kind, processorTime, work });
      report(`${side}, ${kind}: ${Math.round(heard.answers)} in a second, ${Math.round(processorTime)} µs each`);
    }
    // Neither of the other two listens to a polite stop, and each would take a minute.
    await containers.kill(callers);
    await containers.kill(app);
    return measured;
  }

  /** No SQL does that in our app: the owner of the company does it. */
  async #asOwner(order: AskedFor): Promise<void> {
    const { containers, app, environment, tokens, password } = this.#options;
    const { ended } = containers.start({
      ...{ name: `owner-${order.replace(" ", "-")}`, image: nodeImage, processors: 2, memory: "1g", folder: app },
      environment: { ...environment, [names.password]: password, [names.tokens]: JSON.stringify(tokens.ours) },
      command: ["node", join(import.meta.dirname, "owner.ts"), command, order],
      volumes: [`${repository}:${repository}:ro`, `${app}:${app}`],
    });
    const { code, output, errors } = await ended;
    if (code !== 0) {
      throw new Error(`The owner could not ${order}:\n${output}\n${errors}`);
    }
  }

  async #historyOf(side: Side): Promise<number> {
    const [name, table] = historyOf[side];
    return Number(await this.#options.database.run(`SELECT count(*) FROM ${table}`, name));
  }

  async #start(side: Side): Promise<Container> {
    const { containers, database, processors, app, others, environment } = this.#options;
    for (const name of databasesOf[side]) {
      const owner = side === "ours" ? "migrations" : "app";
      await database.run(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`, "postgres");
      await database.run(`CREATE DATABASE ${name} OWNER ${owner} TEMPLATE ${name}_before`, "postgres");
      await database.run("ANALYZE", name);
    }
    await database.run("CHECKPOINT", "postgres");
    this.#starts += 1;
    const lines = new Lines();
    const { settings } = database;
    const url = `postgres://app:${settings["DATABASE_APP_PASSWORD"]}@${settings["APP__CORE__DATABASE_HOST"]}:5432/${side}`;
    const inOthers = join(others, "comparisons/fastify-and-nestjs/with-packages", side);
    const how =
      side === "ours"
        ? {
            command: ["node", command, "start"],
            folder: app,
            volumes: [`${repository}:${repository}:ro`],
            environment: {
              ...{ ...environment, ...inProduction, APP__CORE__PROCESSES: "1" },
              APP__CORE__DATABASE_CONNECTIONS: String(connections),
            },
          }
        : {
            command: ["node", side === "fastify" ? "server.ts" : "dist/main.js"],
            folder: inOthers,
            volumes: [`${others}:${others}:ro`],
            environment: { DATABASE_URL: url, DATABASE_CONNECTIONS: String(connections), PORT: String(serverPort) },
          };
    const container = containers.start({
      ...{ name: `app-${this.#starts}`, image: nodeImage, memory: "8g", ...placeOf(processors.app) },
      ...{ ...how, environment: { ...how.environment, NODE_ENV: "production" } },
      onLine: lines.add,
    });
    const ended = container.ended.then(({ code, output, errors }) => {
      throw new Error(`${side} ended with ${code}:\n${output}\n${errors}`);
    });
    ended.catch(() => {}); // It is stopped after its turn.
    while (!(await Promise.race([lines.next(), ended])).includes('"event":"app.running"')) {
      // It says something else first.
    }
    return container;
  }
}

/** A refusal is quicker than the work, so a round with one says nothing. */
function refuseIfAny(side: Side, kind: Kind, refused: Heard["refused"]): void {
  if (Object.keys(refused).length > 0) {
    throw new Error(`${side}, ${kind}: this round does not count. Refused: ${JSON.stringify(refused)}.`);
  }
}

/** The middle of all rounds, and how far a round is from it at most. */
function print(
  all: readonly Measured[],
  { version, rounds, processors }: { version: string; rounds: number; processors: Processors },
): void {
  const { app, database, callers } = processors;
  console.log(`\n${version}, Node.js ${process.versions.node}, ${connections} connections and one process each`);
  console.log(`${people} people, ${rounds} rounds of ${seconds} seconds. ${cpus()[0]?.model}:`);
  console.log(`${app.cores} cores for the app, ${database.cores} for the database, ${callers.cores} for the callers`);
  for (const kind of kinds) {
    console.log(`\n${kind}`);
    const rows = sides.map((side) => {
      const own = all.filter((one) => one.side === side && one.kind === kind);
      const middleOf = (of: (one: Measured) => number) => middle(own.map(of));
      const answers = middleOf((one) => one.answers);
      const off = Math.max(...own.map((one) => Math.abs(one.answers / answers - 1)));
      return {
        app: side,
        "answers in a second": Math.round(answers),
        "at most off, of 100": Math.round(off * 100),
        "processor time for one, µs": Math.round(middleOf(({ processorTime }) => processorTime)),
        "half within ms": Number(middleOf(({ half }) => half).toFixed(1)),
        "95 of 100 within ms": Number(middleOf(({ most95 }) => most95).toFixed(1)),
        "processors: app": Number(middleOf(({ work }) => work.app).toFixed(1)),
        database: Number(middleOf(({ work }) => work.database).toFixed(1)),
        callers: Number(middleOf(({ work }) => work.callers).toFixed(1)),
      };
    });
    console.table(rows);
  }
}
