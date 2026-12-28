// A statement that comes often has a name on PostgreSQL, so that the server reads its text once for each connection (RFC 16 rules
// 85 to 92).
import { createHash } from "node:crypto";

/** On one connection. Each of them takes memory on the server. */
const mostNames = 100;

/** Whether there are names, for all connections of one database. */
export interface Names {
  mayHave(text: string): boolean;
  /** Not once the server has said that it cannot keep them. */
  areKept(): boolean;
  /**
   * The server refused a statement with a name. True: the reason was the name, and without one it can go through. The caller of the
   * database is not to hear of it.
   */
  refused(code: string | number | undefined, text: string): boolean;
}

/** MariaDB prepares no more statements: all connections of a server together may have only so many (RFC 81 rule 7). */
export const tooManyPrepared = 1461;
/** It does not know the name, or has it already: a program in between gives each transaction another connection. */
const lost: ReadonlySet<unknown> = new Set(["26000", "42P05", tooManyPrepared]);
/** The answer has other columns than when the server read the text, as after a migration. */
const otherForm = "0A000";

/** `onOff` is called once. What it throws is ignored: it must not look like an error of the statement. */
export function namesFor(onOff: () => void = () => {}): Names {
  let isOn = true;
  const without = new Set<string>();
  return {
    mayHave: (text) => isOn && !without.has(text),
    areKept: () => isOn,
    refused(code, text) {
      if (code === otherForm) {
        without.add(text);
        return true;
      }
      if (!lost.has(code)) {
        return false;
      }
      if (isOn) {
        isOn = false;
        void Promise.resolve()
          .then(onOff)
          .catch(() => {});
      }
      return true;
    },
  };
}

/**
 * The names of one connection. It says which text has which name, and not whether the server knows it: the driver notes that when the
 * server says that it has read the text, also if the statement fails afterwards.
 */
export function namesOnLine(names: Names): (text: string) => string | undefined {
  const given = new Map<string, string>();
  return (text) => {
    if (!names.mayHave(text)) {
      return undefined;
    }
    const known = given.get(text);
    if (known !== undefined || given.size >= mostNames) {
      return known;
    }
    // Of the whole text, because PostgreSQL compares no more than 63 characters of a name.
    const name = `s_${createHash("sha256").update(text).digest("hex").slice(0, 40)}`;
    given.set(text, name);
    return name;
  };
}
