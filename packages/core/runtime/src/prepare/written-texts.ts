// The texts and words that stand in the code of an app. Only these can be the text or a name in its log: any other was made
// while the app ran, perhaps from what somebody typed.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface WrittenInCode {
  readonly texts: ReadonlySet<string>;
  readonly words: ReadonlySet<string>;
}

const isCode = (name: string) => /\.[cm]?[jt]sx?$/u.test(name);
/** Packages are not the code of the app. Other folders with a dot in front can hold what a tool has built of it, but `.types` only repeats the model. */
const isSkipped = (name: string) => ["node_modules", ".git", ".types"].includes(name);
/** Nobody writes a longer one for a log. Without an end to the search, a file with one long text would hold up the start. */
const longest = 10_000;

/** Reads each file with code once. One that cannot be read has no texts, so what it logs is left out. No link is followed. */
export async function readWritten(folder: string): Promise<WrittenInCode> {
  const [texts, words] = [new Set<string>(), new Set<string>()];
  const look = async (path: string): Promise<void> => {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const file = join(path, entry.name);
      if (entry.isDirectory() && !isSkipped(entry.name)) {
        await look(file);
      } else if (entry.isFile() && isCode(entry.name)) {
        const code = await readFile(file, "utf8").catch(() => "");
        addTexts(code, texts);
        for (const [word] of code.matchAll(/[A-Za-z_$][\w$]*/gu)) {
          words.add(word);
        }
      }
    }
  };
  await look(folder);
  return { texts, words };
}

/**
 * Every quote may begin a text, also one that ends another, but not one behind a backslash. So nothing has to know what is a comment or a regular expression,
 * and no text is missed. What stands between two texts gets in as well, which is code too, and nothing that somebody typed.
 */
export function addTexts(code: string, texts: Set<string>): void {
  for (const { index, 0: quote } of code.matchAll(/["'`]/gu)) {
    if (isEscaped(code, index)) {
      continue; // Without this, each quote inside a long text would search to the end of it.
    }
    const end = endOf(code, index + 1, quote);
    const raw = code.slice(index + 1, end);
    if (end !== undefined && !(quote === "`" && /(?<!\\)\$\{/u.test(raw))) {
      texts.add(read(raw));
    }
  }
}

function isEscaped(code: string, index: number): boolean {
  let before = index;
  while (code[before - 1] === "\\") {
    before -= 1;
  }
  return (index - before) % 2 === 1;
}

function endOf(code: string, from: number, quote: string): number | undefined {
  for (let at = from; at < code.length && at <= from + longest; at += 1) {
    const unit = code[at];
    if (unit === quote) {
      return at;
    }
    if (unit === "\\") {
      at += 1;
    } else if (unit === "\n" && quote !== "`") {
      return undefined;
    }
  }
  return undefined;
}

const escapes: Readonly<Record<string, string>> = {
  ...{ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" },
  ...{ "\n": "", "\r\n": "" }, // The text goes on in the next line.
};

/** As JavaScript reads it. */
const read = (raw: string): string =>
  raw
    .replaceAll("\r\n", "\n")
    .replace(
      /\\(?:u\{([\da-fA-F]{1,6})\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|([\s\S]))/gu,
      (_, point: string | undefined, four: string | undefined, two: string | undefined, other: string) => {
        const code = Number.parseInt(point ?? four ?? two ?? "", 16);
        if (Number.isNaN(code)) {
          return escapes[other] ?? other;
        }
        return code > 0x10ffff ? "" : String.fromCodePoint(code);
      },
    );
