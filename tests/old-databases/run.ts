// node tests/old-databases/run.ts keep --version=1.0.0
// node tests/old-databases/run.ts upgrade [--database=postgres] [--prove]
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  type Change,
  changedExamples,
  command,
  copyApp,
  nodeImage,
  removeApp,
  repository,
} from "../trials/support/app.ts";
import { TrialContainers } from "../trials/support/containers.ts";
import { type Engine, engines, startDatabase, type TrialDatabase } from "../trials/support/database.ts";
import { folderOfTrials } from "../trials/support/servers.ts";
import { type Kept, keptFile, keptOnes, save } from "./kept.ts";

const usage = `node tests/old-databases/run.ts keep --version=1.0.0
    Makes a database with this version, for each server, and keeps it in tests/old-databases/kept/. Do this once for each
    release, then node --run fix, and commit both files of each server.
    The code of its app is in there too. If a later version wants it written in another way, correct it there, as every developer does.

node tests/old-databases/run.ts upgrade [--database=postgres] [--prove]
    Brings each kept database to the version of today, and one that was made just now. Then an app looks for all that was in it.
    --database   one of ${engines.join(" and ")}. Without it, both
    --prove      changes one value in each before. Every one has to be found`;

/** It seems to be so old when it is upgraded: a token still counts, and a job that waits for an hour is due. */
const seemsOldMs = 2 * 3600_000;
const secret = () => randomBytes(24).toString("hex");

/** The example with the invoices, and with tents that are given out once. */
const changes: readonly Change[] = [
  { file: "routes/invoices.ts", from: '{ after: "7 days" }', to: '{ after: "1 hour" }' },
  {
    file: "access/roles.ts",
    from: 'allow("customer.read"),',
    to: [
      "core.token.create",
      "invoice.draft",
      "time.create",
      "project.restore",
      "tent.read",
      "tent.create",
      "booking.read",
    ]
      .concat("booking.create", "customer.read")
      .map((right) => `allow("${right}"),`)
      .join("\n    "),
  },
];

const pathsIn = (folder: string): readonly string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile())
    .map((one) => join(one.parentPath, one.name).slice(folder.length + 1));
/** Those that stood there before the app ran, and its migrations. It can have written others. */
function contentOf(folder: string, before: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    pathsIn(folder)
      .filter((path) => before.includes(path) || path.startsWith("migrations/"))
      .toSorted()
      .map((path) => [path, readFileSync(join(folder, path), "utf8")]),
  );
}

interface Place {
  readonly app: string;
  readonly database: TrialDatabase;
  /** The app fills the database, or reads it. */
  use(what: "fill" | "read", secrets: Kept["secrets"]): Promise<void>;
}
/** An app with a database, and nothing is left of both afterwards. */
async function inPlace<T>(
  engine: Engine,
  write: (app: string) => void,
  work: (place: Place) => Promise<T>,
): Promise<T> {
  const name = `kept-${engine}-${randomBytes(4).toString("hex")}`;
  const app = join(folderOfTrials, name);
  const containers = new TrialContainers(name);
  try {
    await containers.open();
    mkdirSync(folderOfTrials, { recursive: true });
    write(app);
    const { database } = await startDatabase(containers, engine, app);
    const use: Place["use"] = async (what, secrets) => {
      const { ended } = containers.start({
        ...{ name: what, image: nodeImage, processors: 2, memory: "1g", folder: app },
        environment: { ...database.settings, APP__CORE__APP_KEY: "env:APP_KEY", ...secrets },
        command: ["node", join(import.meta.dirname, "use-app.ts"), command, what],
        volumes: [`${repository}:${repository}:ro`, `${app}:${app}`],
      });
      const { code, output, errors } = await ended;
      if (code !== 0) {
        throw new Error(`${output}\n${errors}`.trim());
      }
    };
    return await work({ app, database, use });
  } finally {
    await containers.close();
    removeApp(app);
  }
}

async function make(version: string, engine: Engine): Promise<{ readonly kept: Kept; readonly sql: string }> {
  const secrets = { APP_KEY: secret(), STRIPE_SECRET: secret(), PAYMENT_KEY: secret() };
  const write = (app: string) => {
    copyApp(app, changes);
    for (const name of ["tent", "booking"]) {
      const from = join(repository, `examples/tent-rental/schema/${name}.json`);
      writeFileSync(join(app, `schema/${name}.json`), readFileSync(from));
    }
  };
  return inPlace(engine, write, async ({ app, database, use }) => {
    const before = pathsIn(app);
    await use("fill", secrets);
    const said = JSON.parse(readFileSync(join(app, keptFile), "utf8"));
    const kept = { version, engine, madeAt: Date.now(), secrets, app: contentOf(app, before), said };
    return { kept, sql: await database.copy() };
  });
}

/** Gives what is wrong, or nothing. */
async function upgrade(
  { kept, sql }: Awaited<ReturnType<typeof make>>,
  isChanged: boolean,
): Promise<string | undefined> {
  const movedBy = Date.now() - seemsOldMs - kept.madeAt;
  const write = (app: string) => {
    for (const [path, content] of Object.entries(kept.app)) {
      mkdirSync(dirname(join(app, path)), { recursive: true });
      writeFileSync(join(app, path), content);
    }
    writeFileSync(join(app, keptFile), JSON.stringify({ ...kept, movedBy }));
  };
  return inPlace(kept.engine, write, async ({ database, use }) => {
    await database.change(sql);
    await database.moveTimes(movedBy);
    if (isChanged) {
      await database.change("UPDATE customer SET name = 'Somebody else'");
    }
    return use("read", kept.secrets).then(
      () => undefined,
      (error: Error) => error.message,
    );
  });
}

/** As if the plugins of its app had been those of a version before. No release is there yet that would show what happens then. */
function withOlderPlugins({ kept, sql }: Awaited<ReturnType<typeof make>>): Awaited<ReturnType<typeof make>> {
  const lock = JSON.parse(kept.app["plugins.lock.json"] ?? "");
  for (const plugin of Object.values<{ version: string }>(lock.plugins)) {
    plugin.version = "0.0.0-before";
  }
  return { kept: { ...kept, app: { ...kept.app, "plugins.lock.json": JSON.stringify(lock) } }, sql };
}

async function upgradeAll(chosen: readonly Engine[], isChanged: boolean): Promise<boolean> {
  const today = [];
  for (const engine of chosen) {
    today.push(withOlderPlugins(await make("today", engine)));
  }
  let isRight = true;
  for (const one of [...keptOnes().filter(({ kept }) => chosen.includes(kept.engine)), ...today]) {
    const wrong = await upgrade(one, isChanged);
    const name = `${one.kept.version} on ${one.kept.engine}`;
    const isFound = isChanged && wrong?.includes("/api/v1/customers says something else") === true;
    console.log(wrong === undefined ? `ok      ${name}` : `${isFound ? "FOUND " : "FAILED"}  ${name}\n${wrong}`);
    isRight &&= isChanged ? isFound : wrong === undefined;
  }
  return isRight;
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { version: { type: "string" }, database: { type: "string" }, prove: { type: "boolean", default: false } },
});
const [what] = positionals;
const chosen = engines.filter((engine) => values.database === undefined || values.database === engine);
if (what === "keep" && /^\d+\.\d+\.\d+$/u.test(values.version ?? "")) {
  const changed = changedExamples(repository);
  if (changed !== "") {
    throw new Error(`These files would be published as they are now. Commit them or take the change back:\n${changed}`);
  }
  for (const engine of engines) {
    const { kept, sql } = await make(values.version ?? "", engine);
    save(kept, sql);
  }
} else if (what === "upgrade" && chosen.length > 0) {
  process.exitCode = (await upgradeAll(chosen, values.prove)) ? 0 : 1;
} else {
  console.error(usage);
  process.exitCode = 2;
}
