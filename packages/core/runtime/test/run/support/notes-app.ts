// An app with notes and tasks on a real database, whose actions a test writes, and which counts their tries.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { makeAccess } from "@unpublished/access";
import { type ActionReport, makeCatalog, makeRunner, type RunnerOptions } from "@unpublished/actions";
import { type ActionContext, allow, defineAction, defineRole } from "@unpublished/contracts";
import { makeRecordStore } from "@unpublished/data";
import {
  type Database,
  type DatabaseOptions,
  type Engine,
  keyOf,
  makeTestDatabase,
  openDatabase,
  tablesOf,
  tryAgain,
} from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { atEnd } from "../../support/at-end.ts";

const { TEST_DATABASE: text } = process.env;
if (text === undefined) {
  throw new Error("TEST_DATABASE is missing. Run these tests with: node --run test:db");
}
const server: { engine: Engine; host: string; port: number; user: string; password: string } = JSON.parse(text);
export const { engine } = server;

/** No two of them have the same code, so whoever takes one that another action just took has to wait. */
const collectionNamed = (name: string): Model["collections"][number] => ({
  ...{ owner: "app", id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", mode: "normal" },
  ...{ extendable: true, indexes: [], pointedAtBy: [] },
  fields: [{ owner: "app", id: "fld_code", name: "code", type: "string", max: 20, required: true, unique: true }],
});
const ref = (id: string) => ({ owner: "app", id });
/** Each stay takes a note as if it were a room, for ever. */
const room = {
  ...{ ...ref("fld_room"), name: "room", type: "relation", target: ref("col_note"), global: false },
  ...{ onDelete: "restrict", required: true, unique: false },
} as unknown as Model["collections"][number]["fields"][number];
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    { ...collectionNamed("note"), pointedAtBy: [{ collection: ref("col_stay"), field: ref("fld_room") }] },
    collectionNamed("task"),
    {
      ...{ ...collectionNamed("stay"), fields: [room], takes: [{ id: "tak_room", thing: ref("fld_room") }] },
    },
  ],
};
export const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
export const workspaceId = uuid("aa");

/** What a try saw before it did anything: the time, and the first new ID. */
interface Try {
  readonly now: string;
  readonly id: string;
}
export type Code = (ctx: ActionContext, id: string) => Promise<unknown>;
export interface More {
  /** As often, a try is undone when all its work is done, as if others had blocked it. */
  readonly collisions?: number;
  /** Waited for in each try when all its work is done, and before it is saved. `count`: which try of all actions it is. */
  readonly beforeSaving?: (count: number) => Promise<unknown> | undefined;
  /** Whoever asks loses their role after the first try. */
  readonly isLeaving?: boolean;
  /** Whoever has it may create all, and read nothing. */
  readonly isMaker?: (member: string) => boolean;
  readonly hooks?: RunnerOptions["hooks"];
  /** The jobs of the app. */
  readonly jobs?: NonNullable<RunnerOptions["jobs"]>;
  /** The clock of the process. */
  readonly now?: () => Date;
}
/** For an action of the model. An action of the test needs none of it. */
export interface Sent {
  readonly input?: object;
  readonly workspace?: string;
  /** Without it, each action has a member of its own. */
  readonly member?: string;
}

async function openFor(t: TestContext) {
  const { host, port, user, password } = server;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, tls: false, password: { reveal: () => password } },
    name: engine === "postgres" ? "postgres" : "mysql",
  };
  const { name, remove, send } = await makeTestDatabase(options, tables);
  atEnd(t, remove);
  const database = await openDatabase({ ...options, name, max: 3, keyOf: keyOf(tables) });
  atEnd(t, () => database.close(AbortSignal.timeout(2000)));
  return { database, send };
}
const built = tablesOf(engine, model);
assert.ok(built.ok, JSON.stringify(built));
const { tables } = built;

/** Each action notes what its try saw, and then runs the code of the test. The role may do all of it. */
function rightsAndActions(code: Readonly<Record<string, Code>>, tries: readonly Try[][]) {
  const definitions = Object.entries(code).map(([name, run], index) =>
    defineAction(name, {
      ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note", "stay"] },
      calls: Object.keys(code).filter((other) => other !== name),
      run: async (ctx: ActionContext) => {
        const one = { now: ctx.now, id: ctx.newId() };
        tries[index]?.push(one);
        await run(ctx, one.id);
        return {};
      },
    }),
  );
  const made = makeCatalog(model, [{ owner: "app", definitions }]);
  assert.ok(made.ok, JSON.stringify(made));
  const { catalog } = made.actions;
  const makes = ["note.create", "task.create", "stay.create"].map((name) => allow(name));
  const grants = [
    ...makes,
    ...["note.read", "task.read", "stay.read", ...Object.keys(code)].map((name) => allow(name)),
  ];
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [
      { file: "access/writer.ts", name: "writer", value: defineRole("writer", { grants }) },
      { file: "access/maker.ts", name: "maker", value: defineRole("maker", { grants: makes }) },
    ],
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return { definitions, actions: made.actions, access: outcome.access };
}

type Attempts = ReturnType<typeof makeRecordStore>["attempt"];
/** Counts the tries, and undoes the first ones when all their work is done, as if others had blocked them. */
function counted(inner: Attempts, { collisions = 0, beforeSaving }: Pick<More, "collisions" | "beforeSaving">) {
  const ended = Promise.withResolvers<void>();
  let count = 0;
  const attempt: Attempts = (workspace, work, signal) =>
    inner(
      workspace,
      async (given) => {
        count += 1;
        const own = count;
        const answer = await work(given);
        await beforeSaving?.(own);
        if (count <= collisions) {
          throw tryAgain(); // The server has all rows of this try, and undoes them.
        }
        return answer;
      },
      signal,
    ).finally(ended.resolve);
  return { attempt, ended: ended.promise, attempts: () => count };
}

const waiting = {
  postgres: "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
  mariadb: `SELECT p.id FROM information_schema.innodb_trx AS t JOIN information_schema.processlist AS p
    ON p.id = t.trx_mysql_thread_id WHERE p.db = DATABASE() AND t.trx_state = 'LOCK WAIT'`,
};

/** The actions of an app, on a database of its own. A member of its own asks for each. */
export async function appWith(
  t: TestContext,
  code: Readonly<Record<string, Code>>,
  { collisions = 0, beforeSaving, isLeaving, isMaker = () => false, hooks = [], jobs = new Map(), now }: More = {},
) {
  const { database, send } = await openFor(t);
  const names = Object.keys(code);
  const tries = names.map((): Try[] => []);
  const { definitions, actions, access } = rightsAndActions(code, tries);
  const store = makeRecordStore(database, { model, tables, access, catalog: actions.catalog });
  const { attempt, ended, attempts } = counted(store.attempt, { collisions, ...(beforeSaving && { beforeSaving }) });
  const reports: ActionReport[] = [];
  const memberOf = (index: number) => uuid(`c${index}`);
  const started = makeRunner({
    ...{ actions, model, plugins: [], hooks, jobs, access },
    run: new Map(definitions.map(({ name, run }) => [name, run])),
    data: { ...store, attempt },
    principalsOf: async (_, asker) => {
      const member = "member" in asker ? asker.member : assert.fail();
      const hasTried = tries.some((one, index) => memberOf(index) === member && one.length > 0);
      return [{ kind: "member", member, roles: isLeaving && hasTried ? [] : [isMaker(member) ? "maker" : "writer"] }];
    },
    contextOf: () => ({ settings: { get: () => assert.fail() }, use: () => assert.fail() }),
    report: (entry) => reports.push(entry),
    ...(now && { now }),
  });
  assert.ok(started.ok);
  const { runner } = started;
  const run = (action: string, { input = {}, workspace = workspaceId, member }: Sent = {}) => {
    const asker = { kind: "member", member: member ?? memberOf(names.indexOf(action)) } as const;
    return runner.runAction({ workspaceId: workspace, asker, cause: "request", action, input });
  };
  /** Until a transaction of this app waits on the server for somebody else. */
  const untilOneWaits = async () => {
    // MariaDB works this out at most every 100 ms.
    while ((await send(waiting[engine])).length === 0) {
      await pause(120);
    }
  };
  return {
    ...{ run, untilOneWaits },
    tries,
    reports,
    database,
    ended,
    attempts,
    saved: (workspace?: string) => savedIn(database, workspace),
  };
}

/** What the tables have: each note, and each action in the history. */
const savedIn = (database: Database, workspace = workspaceId) =>
  database.read(workspace, async ({ build, rows }) => {
    const notes = build.selectFrom("note").select(["id", "code", "created_at"]).orderBy("code");
    const commits = build.selectFrom("sys_commit").select(["action", "at"]).orderBy("action");
    return {
      notes: await rows(notes.where("workspace_id", "=", workspace), {
        id: "id",
        code: "text",
        created_at: "datetime",
      }),
      commits: await rows(commits.where("workspace_id", "=", workspace), { action: "text", at: "datetime" }),
    };
  });
