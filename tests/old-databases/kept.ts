// A database that an earlier version has made, with what its app said of it.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Engine } from "../trials/support/database.ts";

export interface Kept {
  readonly version: string;
  readonly engine: Engine;
  /** In milliseconds since 1970. */
  readonly madeAt: number;
  /** All of them are invented, and used nowhere else. */
  readonly secrets: Readonly<Record<string, string>>;
  /** The files of its app, with its migrations. */
  readonly app: Readonly<Record<string, string>>;
  readonly said: {
    readonly token: string;
    /** What each address answered. */
    readonly answers: Readonly<Record<string, unknown>>;
    readonly repeated: { readonly key: string; readonly body: object; readonly answer: object };
    readonly inTrash: unknown;
    readonly member: unknown;
  };
}

/** In the folder of the app, for the program in the container. */
export const keptFile = "kept.json";
const folder = join(import.meta.dirname, "kept");
const pathOf = ({ version, engine }: Pick<Kept, "version" | "engine">) => join(folder, `${version}-${engine}`);

/** Never in the place of one that is there: only the version that made it can make it again. */
export function save(kept: Kept, sql: string): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${pathOf(kept)}.json`, `${JSON.stringify(kept, undefined, 2)}\n`, { flag: "wx" });
  writeFileSync(`${pathOf(kept)}.sql.gz`, gzipSync(sql), { flag: "wx" });
}
/** The oldest first. */
export const keptOnes = (): readonly { readonly kept: Kept; readonly sql: string }[] =>
  (existsSync(folder) ? readdirSync(folder) : [])
    .filter((file) => file.endsWith(".json"))
    .map((file): Kept => JSON.parse(readFileSync(join(folder, file), "utf8")))
    .toSorted((a, b) => a.madeAt - b.madeAt)
    .map((kept) => ({ kept, sql: gunzipSync(readFileSync(`${pathOf(kept)}.sql.gz`)).toString() }));

const time = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u;
/** The same, with every time in it moved as the times in the database are. A date without a time stays. */
export function laterBy<T>(value: T, ms: number): T {
  return JSON.parse(JSON.stringify(value), (_, one) =>
    typeof one === "string" && time.test(one) ? new Date(Date.parse(one) + ms).toISOString() : one,
  );
}
