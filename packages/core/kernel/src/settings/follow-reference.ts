// Gets a secret from the place that its reference names (RFC 10 rules 28 to 31).
import type { Secret } from "@unpublished/contracts";
import { shownPath } from "../shown.ts";
import type { Fault } from "./env-file.ts";
import type { Environment } from "./environment.ts";
import { type LimitedRead, readLimited } from "./read-limited.ts";
import { createSecret } from "./secret.ts";

/** `fix` names the reference. */
export type Followed = { ok: true; secret: Secret } | { ok: false; reason: string; fix: string };

/** Where the variables are. One that is in `faults` is not in `variables`. */
interface Place {
  readonly variables: Environment;
  readonly faults?: ReadonlyMap<string, Fault>;
}

const mostBytes = 64 * 1024;

function readVariable(name: string, { variables: environment, faults }: Place): Followed {
  const fault = faults?.get(name);
  if (fault !== undefined) {
    return { ok: false, ...fault };
  }
  const text = Object.hasOwn(environment, name) ? environment[name] : undefined;
  if (text === undefined) {
    return { ok: false, reason: "there is no such variable", fix: `set env:${name}.` };
  }
  return text === ""
    ? { ok: false, reason: "the variable is empty", fix: `give a value to env:${name}.` }
    : { ok: true, secret: createSecret(text) };
}

function notRead(file: string, read: Exclude<LimitedRead, { ok: true }>): Followed {
  switch (read.reason) {
    case "absent":
      return { ok: false, reason: "there is no such file", fix: `create ${file}.` };
    case "folder":
      return { ok: false, reason: "this is a folder", fix: `name a file, and not ${file}.` };
    case "too large":
      return { ok: false, reason: "the file has more than 64 KiB", fix: `write only the secret into ${file}.` };
    case "too late":
      return { ok: false, reason: "the file was not read in time", fix: `find out why nothing comes from ${file}.` };
    case "unreadable": {
      const reason = `the file cannot be read (${read.code})`;
      return { ok: false, reason, fix: `let whoever starts the app read ${file}.` };
    }
  }
}

async function readFile(path: string, milliseconds: number): Promise<Followed> {
  const file = `file:${shownPath(path)}`;
  const read = await readLimited(path, mostBytes, milliseconds);
  if (!read.ok) {
    return notRead(file, read);
  }
  let text: string;
  try {
    // Takes one byte order mark off.
    text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes).replace(/\r?\n$/, "");
  } catch {
    return { ok: false, reason: "the file is not UTF-8", fix: `save as UTF-8 ${file}.` };
  }
  return text === ""
    ? { ok: false, reason: "the file is empty", fix: `write the secret into ${file}.` }
    : { ok: true, secret: createSecret(text) };
}

/** Follows `references`, which rule 27 accepts, all at the same time. */
export async function followReferences(
  references: Iterable<string>,
  place: Place,
  milliseconds: number,
): Promise<ReadonlyMap<string, Followed>> {
  // Each one once: of two readers of one pipe, each would get a part of the text.
  const followed = [...new Set(references)].map(async (reference) => {
    const name = reference.slice(reference.indexOf(":") + 1);
    const outcome = reference.startsWith("env:") ? readVariable(name, place) : readFile(name, milliseconds);
    return [reference, await outcome] as const;
  });
  return new Map(await Promise.all(followed));
}
