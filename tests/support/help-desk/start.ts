// Opens the help desk over HTTP, for this computer alone: with people who are made up, and records in memory.
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Asker, Failure } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import rest from "@unpublished/edge-rest";
import { openServer } from "@unpublished/http";
import { type Kept, type OpenStore, openHelpDesk, personOf, workspaceId } from "./help-desk.ts";

const root = join(import.meta.dirname, "../../..");

/** The app of the guides, in a new folder that finds the packages as a clone of this repository does. */
async function copyOfApp(clone: string): Promise<string> {
  const app = join(clone, "help-desk");
  await mkdir(join(clone, "node_modules"));
  await symlink(join(root, "node_modules/@unpublished"), join(clone, "node_modules/@unpublished"));
  for (const part of ["guide-data", "guide-access", "guide-actions"]) {
    await cp(join(root, "tests/fixtures", part), app, { recursive: true });
  }
  await promisify(execFile)(process.execPath, ["lock.ts"], { cwd: app });
  return app;
}

export interface HelpDesk {
  /** All records, as they are at this moment. */
  readonly kept: readonly Kept[];
  /** The link that a browser needs, because the app runs in development. */
  readonly window: string;
  stop(): Promise<void>;
}

function failureOf(error: unknown): Failure | undefined {
  if (!(error instanceof DataError)) {
    return undefined;
  }
  const { code, message, fields } = error;
  return { code, message, ...(fields.length > 0 ? { fields } : {}) };
}

/** In development, the server answers only this computer, and no page of another website. */
export async function startHelpDesk(port: number, openStore?: OpenStore): Promise<HelpDesk> {
  const clone = await mkdtemp(join(tmpdir(), "help-desk-"));
  const remove = () => rm(clone, { recursive: true });
  try {
    const { kept, runner, actions, described, find } = await openHelpDesk(await copyOfApp(clone), openStore);
    const { answer } = rest;
    if (answer === undefined) {
      throw new Error("The plugin for REST answers nothing.");
    }
    const opened = await openServer<Asker>({
      core: {
        ...{ host: "127.0.0.1", port, workspaces: "one", workspaceHeader: false },
        ...{ allowOrigins: [], bodyLimit: 1_048_576 },
      },
      inDevelopment: true,
      edges: [{ key: rest.key, answers: ["/api/v1"], answer }],
      signInCookies: [],
      whoAsks: async ({ bearer }) => {
        const person = personOf(bearer);
        return person ? { kind: "user", user: person.member } : { kind: "nobody", code: "auth.required" };
      },
      find: async () => ({ id: workspaceId }),
      memberOf: async (member) => ({ kind: "member", member }),
      contextOf: (_edge, { asker, workspaceId: at }) => ({
        ...{ actions, described },
        settings: { get: () => undefined as never },
        use: () => {
          throw new Error("The help desk has no plugin that offers something.");
        },
        find: (question) => find(asker, question),
        get: async (from, id, options) => {
          const where = { field: "id", op: "eq", value: id };
          return (await find(asker, { ...options, from, where, limit: 1 })).records[0];
        },
        history: async () => {
          throw new Error("The help desk keeps no history.");
        },
        failureOf,
        run: (action, input, key) =>
          runner.runAction({
            ...{ workspaceId: at, asker, cause: "request", action, input },
            ...(key === undefined ? {} : { key }),
          }),
      }),
      report: (entry) => {
        if (entry.event === "system.unexpected") {
          console.error(entry.error);
        }
      },
    });
    if (!opened.ok) {
      throw new Error(`${opened.problem.message}\nTo repair it: ${opened.problem.fix}`);
    }
    const { server } = opened;
    server.running();
    return {
      kept,
      window: server.window ?? "",
      async stop() {
        await server.stop();
        await remove();
      },
    };
  } catch (error) {
    await remove();
    throw error;
  }
}

if (import.meta.main) {
  const { window, stop } = await startHelpDesk(3000);
  console.log(`The help desk answers at http://127.0.0.1:3000. Stop it with Ctrl+C.
Ana works there:   Authorization: Bearer ana
Tom is a customer: Authorization: Bearer tom

${window}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, stop);
  }
}
