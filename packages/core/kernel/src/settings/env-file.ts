// The file `.env` of an app (RFC 26 rule 47). It is read as data: nothing of it gets into the environment of a program.
//
// Not by `parseEnv` of Node.js: that one cuts a value at "#", takes the last of two, and after `A= ` with a space reads the
// next line as the value, all without a word. Here, each of these is a problem or right. No problem holds a text of the
// file but the name of a variable of this app.
import type { LoadProblem } from "@unpublished/contracts";
import { shownPath } from "../shown.ts";
import type { Environment } from "./environment.ts";
import type { SettingsProblem } from "./problem.ts";
import { type LimitedRead, readLimited } from "./read-limited.ts";

/** Why a value cannot be used: the end of a sentence, and what to do. */
export interface Fault {
  readonly reason: string;
  readonly fix: string;
}
export interface EnvFile {
  readonly variables: Environment;
  /** By the name of a variable whose value nobody can be sure of. It is not in `variables`. */
  readonly faults: ReadonlyMap<string, Fault>;
  /** With one of these, what the file says is not known. */
  readonly problems: readonly SettingsProblem[];
}

export const noEnvFile: EnvFile = { variables: {}, faults: new Map(), problems: [] };

const mostBytes = 1024 * 1024;

const refused = (where: LoadProblem["where"][number], message: string, fix: string): SettingsProblem => ({
  ...{ code: "settings.file_not_loaded", plugins: [], message, where: [where], fix: `${fix}.` },
});

function notRead(where: string, read: Exclude<LimitedRead, { ok: true }>, milliseconds: number): EnvFile {
  const broken = (message: string, fix: string): EnvFile => ({
    ...noEnvFile,
    problems: [refused(where, message, `${fix}, or take it away`)],
  });
  switch (read.reason) {
    case "absent":
      return noEnvFile;
    case "folder":
      return broken("This is a folder.", "write a file with this name");
    case "too large":
      return broken("The file has more than 1 MiB.", "make it smaller");
    case "too late":
      return broken(`The file was not read within ${milliseconds / 1000} seconds.`, "write an ordinary file");
    case "unreadable":
      return broken(`The file cannot be read (${read.code}).`, "let whoever starts the app read it");
  }
}

/** Nothing if there is no such file. */
export async function readEnvFile(path: string, milliseconds: number): Promise<EnvFile> {
  const where = shownPath(path);
  const read = await readLimited(path, mostBytes, milliseconds);
  if (!read.ok) {
    return notRead(where, read, milliseconds);
  }
  try {
    // Takes one byte order mark off.
    return readLines(new TextDecoder("utf-8", { fatal: true }).decode(read.bytes), where);
  } catch {
    return { ...noEnvFile, problems: [refused(where, "The file is not UTF-8.", "save it as UTF-8")] };
  }
}

const isBlank = (sign: string | undefined) => sign === " " || sign === "\t";
/** Without the spaces around it. A pattern would take seconds for a line with very many of them. */
function trimmed(text: string): string {
  let [start, end] = [0, text.length];
  while (isBlank(text[start])) {
    start += 1;
  }
  while (end > start && isBlank(text[end - 1])) {
    end -= 1;
  }
  return text.slice(start, end);
}
/** Also with something in front, such as a quotation mark: it was meant for this app. */
const isOurs = (text: string) => /^[^A-Za-z0-9_]*APP__/.test(text);
const nameForm = /^[A-Z0-9_]+$/;

const withHash: Fault = {
  reason: 'the value in .env has a "#" and no quotation marks',
  fix: "put the value in quotation marks, or the comment on a line of its own.",
};
const withQuotes: Fault = {
  reason: "the quotation marks around the value in .env do not fit",
  fix: "write one in front of the value and the same one behind it. If it stands in the value too, take another kind.",
};
const twice: Fault = { reason: "the name stands more than once in .env", fix: "keep one of them." };

export function readLines(given: string, where: string): EnvFile {
  const text = given.replaceAll("\r\n", "\n");
  const found = new Map<string, string | Fault>();
  const problems: SettingsProblem[] = [];
  let line = 0;
  const refuseLine = (message: string, fix: string) => problems.push(refused(`${where}:${line}`, message, fix));
  for (let start = 0; start < text.length; ) {
    line += 1;
    const end = endOfLine(text, start);
    const entry = trimmed(text.slice(start, end)).replace(/^export[ \t]+/, "");
    const equals = entry.indexOf("=");
    const name = trimmed(entry.slice(0, Math.max(equals, 0)));
    const isComment = entry.startsWith("#");
    const isWrong = !isComment && isOurs(entry) && !nameForm.test(name);
    if (entry.includes("\r")) {
      refuseLine("The line has a line end that not every program knows.", "save the file with ordinary line ends");
    } else if (isWrong) {
      const message = "The line begins with APP__, and has no valid name and an equals sign behind it.";
      refuseLine(message, "write the name in capitals, digits and _, then =, then the value");
    }
    if (isComment || name === "") {
      start = end + 1;
      continue;
    }
    const value = valueAt(text, text.indexOf("=", start) + 1);
    if (value.isUnclear) {
      const message = "Behind the quotation mark that ends this value, further down, the line goes on.";
      refuseLine(message, "end the value with the same quotation mark that it begins with");
    }
    // A wrong name may have a secret in it, so nobody else gets to see it.
    if (!isWrong && !entry.includes("\r")) {
      found.set(name, found.has(name) ? twice : value.read);
    }
    line += text.slice(end, value.end).split("\n").length - 1;
    start = value.end + 1;
  }
  const all = [...found];
  return {
    variables: Object.fromEntries(
      all.flatMap(([name, value]): [string, string][] => (typeof value === "string" ? [[name, value]] : [])),
    ),
    faults: new Map(all.flatMap(([name, value]) => (typeof value === "string" ? [] : [[name, value] as const]))),
    problems,
  };
}

function endOfLine(text: string, from: number): number {
  const end = text.indexOf("\n", from);
  return end === -1 ? text.length : end;
}

interface Value {
  readonly read: string | Fault;
  /** The end of its last line. */
  readonly end: number;
  /** Its marks do not fit, and it took further lines with it. They could hold other variables. */
  readonly isUnclear?: true;
}

/** The value that begins here, behind the equals sign. */
function valueAt(text: string, from: number): Value {
  const end = endOfLine(text, from);
  const plain = trimmed(text.slice(from, end));
  const [mark = ""] = plain;
  if (!["'", '"', "`"].includes(mark)) {
    return { read: plain.includes("#") ? withHash : plain, end };
  }
  const first = text.indexOf(mark, from);
  const last = text.indexOf(mark, first + 1);
  if (last === -1) {
    return { read: withQuotes, end };
  }
  const lastEnd = endOfLine(text, last);
  if (!/^[ \t]*(?:#.*)?$/s.test(text.slice(last + 1, lastEnd))) {
    return { read: withQuotes, end: lastEnd, ...(lastEnd === end ? {} : { isUnclear: true }) };
  }
  const inside = text.slice(first + 1, last);
  return { read: mark === '"' ? inside.replaceAll("\\n", "\n") : inside, end: lastEnd };
}
