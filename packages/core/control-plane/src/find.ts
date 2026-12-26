// Finds a workspace in the directory, and keeps what it found for a while (RFC 35 rules 7, 8 and 11 to 13).
import type { PlaceOf } from "@unpublished/contracts";
import type { Directory, DirectoryRow } from "@unpublished/database";
import { checkValue } from "@unpublished/schema";

export interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly isolated: boolean;
  readonly state: "provisioning" | "active";
}

/** `only`: the one that an app without a list of workspaces has. */
export type By = { readonly id: string } | { readonly name: string } | "only";

/** Its message names no database, no server and no account. */
export class WorkspaceError extends Error {
  readonly code: "workspace.unavailable";

  constructor(cause: unknown) {
    super("This workspace cannot be used right now. Try again later.", { cause });
    this.name = "WorkspaceError";
    this.code = "workspace.unavailable";
  }
}

/** Whoever looked for its records on the main server would find none, and save new ones where nobody finds them. */
export class UnknownPlacementError extends Error {
  readonly code = "workspace.unavailable";

  constructor({ name, placement }: Pick<DirectoryRow, "name" | "placement">) {
    super(
      `The workspace ${JSON.stringify(name)} lies on the server ${JSON.stringify(placement)}, and this release knows only one server.`,
    );
    this.name = "UnknownPlacementError";
  }
}

export interface FinderOptions {
  readonly directory: Pick<Directory, "home" | "find">;
  /** The setting of RFC 35 rule 1. */
  readonly workspaces: "one" | "many";
  /** Milliseconds that only rise, from any beginning. */
  readonly now: () => number;
  /** In which queue whoever asks now waits for the directory. Only those in the same one share a question. */
  readonly queue?: () => string | undefined;
  /** Runs what nobody waits for, so that it takes no turn of whoever asks now. */
  readonly beside?: <T>(run: () => T) => T;
}

export interface Finder {
  /** `undefined`: `workspace.not_found`, whatever the reason is. */
  find(by: By): Promise<Workspace | undefined>;
  readonly placeOf: PlaceOf;
}

/** The name of the only workspace that an app with `one` has (rule 6). */
export const defaultName = "default";
const askAgainAfter = 15_000;
const keepFor = 60_000;
const keepMissingFor = 5000;
const mostMissing = 10_000;

/** One question to the directory. A later one has a higher number. */
interface Asked {
  readonly at: number;
  readonly number: number;
}
type Key = `id:${string}` | `name:${string}`;

/** So that it fits into an address. */
export const isWorkspaceName = (value: unknown) => typeof value === "string" && /^[a-z][a-z0-9-]{0,62}$/.test(value);

/** Nothing, when no workspace can have this ID or name. Then the directory is not asked. */
function keyOf(by: Exclude<By, "only">): Key | undefined {
  if ("id" in by) {
    return checkValue({ type: "id" }, by.id).ok ? `id:${by.id}` : undefined;
  }
  return isWorkspaceName(by.name) ? `name:${by.name}` : undefined;
}

export function makeFinder({
  directory,
  workspaces,
  now,
  queue = () => undefined,
  beside = (run) => run(),
}: FinderOptions): Finder {
  const kept = new Kept();
  const open = new Map<string, Promise<DirectoryRow | undefined>>();
  let questions = 0;

  async function ask(key: Key): Promise<DirectoryRow | undefined> {
    questions += 1;
    const asked = { at: now(), number: questions };
    let row: DirectoryRow | undefined;
    try {
      row = await directory.find(key.startsWith("id:") ? { id: key.slice(3) } : { name: key.slice(5) });
    } catch (error) {
      throw new WorkspaceError(error);
    }
    const active = row?.state === "active" ? row : undefined;
    kept.put(key, active, asked);
    return active;
  }

  /** Those who want the same at the same moment share one question. A member never waits behind strangers for it. */
  function askTogether(key: Key): Promise<DirectoryRow | undefined> {
    const shared = `${queue() ?? ""} ${key}`;
    const begun = open.get(shared);
    if (begun !== undefined) {
      return begun;
    }
    const answer = ask(key).finally(() => open.delete(shared));
    open.set(shared, answer);
    return answer;
  }

  /** Not as one that is missing: whoever runs the app would look for a mistake in the name. */
  async function rowOf(key: Key | undefined, fresh: boolean): Promise<DirectoryRow | undefined> {
    const row = await lastRowOf(key, fresh);
    if (row?.placement !== undefined) {
      throw new WorkspaceError(new UnknownPlacementError(row));
    }
    return row;
  }

  async function lastRowOf(key: Key | undefined, fresh: boolean): Promise<DirectoryRow | undefined> {
    if (key === undefined) {
      return undefined;
    }
    if (fresh) {
      // Not together with others: their question may have begun before the reason for this one.
      return ask(key);
    }
    const found = kept.found(key);
    const age = found === undefined ? keepFor : now() - found.asked.at;
    if (found === undefined || age >= keepFor) {
      return kept.isMissing(key, now()) ? undefined : askTogether(key);
    }
    if (age >= askAgainAfter) {
      // While the directory is away, what was kept goes on to count.
      beside(() => askTogether(key)).catch(() => {});
    }
    return found.row;
  }

  return {
    async find(by) {
      if (by === "only" && workspaces === "many") {
        return undefined;
      }
      const row = await rowOf(keyOf(by === "only" ? { name: defaultName } : by), false);
      return row && { id: row.id, name: row.name, isolated: row.database !== undefined, state: row.state };
    },
    async placeOf(workspaceId, fresh) {
      const row = await rowOf(keyOf({ id: workspaceId }), fresh);
      if (row === undefined) {
        return undefined;
      }
      const { database, epoch } = row;
      return database === undefined ? { epoch } : { epoch, isolated: { database, home: directory.home } };
    },
  };
}

/** What the directory said last, by ID and by name. */
class Kept {
  readonly #found = new Map<Key, { readonly row: DirectoryRow; readonly asked: Asked }>();
  /** The oldest first. */
  readonly #missing = new Map<Key, Asked>();

  found(key: Key) {
    return this.#found.get(key);
  }

  isMissing(key: Key, now: number): boolean {
    const asked = this.#missing.get(key);
    return asked !== undefined && now - asked.at < keepMissingFor;
  }

  put(key: Key, row: DirectoryRow | undefined, asked: Asked): void {
    if (row !== undefined) {
      for (const one of keysOf(row)) {
        if (this.#isNewer(one, asked)) {
          this.#found.set(one, { row, asked });
        }
      }
      return;
    }
    const before = this.#found.get(key)?.row;
    for (const one of new Set([key, ...(before === undefined ? [] : keysOf(before))])) {
      if (this.#isNewer(one, asked)) {
        this.#found.delete(one);
        this.#missing.delete(one);
        this.#missing.set(one, asked);
      }
    }
    for (const oldest of this.#missing.keys()) {
      if (this.#missing.size <= mostMissing) {
        break;
      }
      this.#missing.delete(oldest);
    }
  }

  /** An answer that comes late must not replace that of a later question. */
  #isNewer(key: Key, asked: Asked): boolean {
    const before = this.#found.get(key)?.asked ?? this.#missing.get(key);
    return before === undefined || before.number < asked.number;
  }
}

const keysOf = ({ id, name }: DirectoryRow): readonly Key[] => [`id:${id}`, `name:${name}`];
