// The files of an app that count while somebody works on it (RFC 55 rules 11 and 12).
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

/** By the path from the folder of the app, a mark of the content. */
export type Marks = ReadonlyMap<string, string>;

const ofCode = /\.(?:json|[cm]?[jt]s)$/u;
const notOfApp: ReadonlySet<string> = new Set(["node_modules", "dist", "tests"]);

interface Seen {
  readonly state: string;
  readonly mark: string;
}

export class AppFiles {
  readonly #folder: string;
  /** Beside those in the folder: `.env`, and the file of `APP_SETTINGS_FILE`. */
  readonly #others: readonly string[];
  #seen = new Map<string, Seen>();
  /** Each folder in which a file could count, as of the last look. */
  folders: readonly string[] = [];

  constructor(folder: string, settingsFile: string | undefined) {
    this.#folder = folder;
    this.#others = [join(folder, ".env"), ...(settingsFile === undefined ? [] : [resolve(settingsFile)])];
  }

  /** What is there now. A file whose state is the same is not read again. One that cannot be read is as one that is not there. */
  async look(): Promise<Marks> {
    const real = await realpath(this.#folder).catch(() => this.#folder);
    const folders: string[] = [];
    const paths = [...(await this.#within(this.#folder, real, folders)), ...this.#others];
    this.folders = folders;
    const seen = new Map<string, Seen>();
    for (const path of paths) {
      const found = await this.#mark(path);
      if (found !== undefined) {
        seen.set(path, found);
      }
    }
    this.#seen = seen;
    return new Map([...seen].map(([path, { mark }]) => [relative(this.#folder, path), mark]));
  }

  /**
   * Whether it is worth a look that `folder` said something about `name`. Without this, each line of a log would be one. What
   * comes, goes or is replaced always is: it can be a folder.
   */
  isWorthLook(folder: string, event: string, name: string | null): boolean {
    if (name === null || this.#others.includes(join(folder, name))) {
      return true;
    }
    return !name.startsWith(".") && (event === "rename" || ofCode.test(name));
  }

  async #within(folder: string, real: string, folders: string[]): Promise<string[]> {
    const entries: Dirent[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
    folders.push(folder);
    const found = await Promise.all(
      entries.map(async (entry) => {
        const path = join(folder, entry.name);
        if (entry.name.startsWith(".")) {
          return [];
        }
        if (entry.isDirectory()) {
          return notOfApp.has(entry.name) ? [] : this.#within(path, real, folders);
        }
        // What a link to a folder of the app leads to is found at its own place.
        const counts =
          ofCode.test(entry.name) && (entry.isFile() || (entry.isSymbolicLink() && (await leadsInto(path, real))));
        return counts ? [path] : [];
      }),
    );
    return found.flat();
  }

  async #mark(path: string): Promise<Seen | undefined> {
    try {
      const { size, mtimeNs, ctimeNs, ino } = await stat(path, { bigint: true });
      const state = [size, mtimeNs, ctimeNs, ino].join();
      const before = this.#seen.get(path);
      return before?.state === state
        ? before
        : {
            state,
            mark: createHash("sha256")
              .update(await readFile(path))
              .digest("base64"),
          };
    } catch {
      return undefined;
    }
  }
}

const leadsInto = (path: string, folder: string): Promise<boolean> =>
  realpath(path).then(
    (real) => real.startsWith(folder + sep),
    () => false,
  );

/** The paths whose content is another one, that came or that went, in order. */
export const changedIn = (before: Marks, now: Marks): readonly string[] =>
  [...new Set([...before.keys(), ...now.keys()])].filter((path) => before.get(path) !== now.get(path)).sort();
