// Finds in the bytes between a server and its database when something is saved, and when the database has answered that.
import type { Engine } from "./database.ts";

export interface Question {
  /** Whether it saves what this transaction has written. The end of one that only reads has nothing to save. */
  readonly isSaving: boolean;
  /**
   * Whether it saves a new customer without a repeat key. With a key, the server looks up by itself what was saved, and nobody hears that an
   * answer got lost.
   */
  readonly isSavingNew: boolean;
  /** Whether it belongs to a transaction that can write, and is neither its beginning nor its end. */
  readonly isWriting: boolean;
  /** Its first words, without a value. */
  readonly words: string;
}
export interface SavingWatch {
  /** What the server asks with this. */
  asks(data: Buffer): Question;
  /** Whether the database has now answered it. */
  hasAnswered(data: Buffer): boolean;
}

type Kind = "begins" | "ends" | "asks";
/**
 * On MariaDB, a transaction of the app begins with the statement behind its settings, of which one is `autocommit`. Several writes in one
 * message begin with BEGIN NOT ATOMIC there, and that begins no transaction.
 */
const beginning = /^(?:BEGIN(?! NOT ATOMIC)|START TRANSACTION|SET .*autocommit = 0)/su;
const kindOf = (text: string): Kind =>
  beginning.test(text) ? "begins" : /^(?:COMMIT|ROLLBACK)/u.test(text) ? "ends" : "asks";
const onlyReads = (text: string) => /READ ONLY|transaction_read_only = 1/u.test(text);
const makesCustomer = (text: string) => /insert into ["`]?customer["`]? /iu.test(text);
const claimsKey = (text: string) => /insert into ["`]?sys_request_key["`]? /iu.test(text);

/** Follows the transactions of one connection. */
function follower() {
  let canWrite = false;
  let hasNew = false;
  let hasKey = false;
  return (text: string): Question => {
    const kind = kindOf(text);
    const isSaving = text.startsWith("COMMIT") && canWrite;
    const question = {
      ...{ isSaving, isSavingNew: isSaving && hasNew && !hasKey, isWriting: canWrite && kind !== "ends" },
      words: /^\w+(?: \w+)?/u.exec(text)?.[0] ?? "",
    };
    if (kind === "asks") {
      hasNew ||= makesCustomer(text);
      hasKey ||= claimsKey(text);
    } else {
      canWrite = kind === "begins" && !onlyReads(text);
      hasNew = false;
      hasKey = false;
    }
    return question;
  };
}

/**
 * `Q` has the text, and `P` has the name of the statement in front of it. From then on, `B` has only the name, behind that of its place.
 * The driver sends one question after the other.
 */
function inPostgres(): SavingWatch {
  const follow = follower();
  const texts = new Map<string, string>();
  return {
    asks(data) {
      const sent = data.toString("latin1");
      const [, name, text] = /^P....([^\0]*)\0([^\0]*)/su.exec(sent) ?? [];
      if (name !== undefined && text !== undefined) {
        texts.set(name, text);
        return follow(text);
      }
      const [, known] = /^B....[^\0]*\0([^\0]*)/su.exec(sent) ?? [];
      const [, whole = ""] = /^Q....([^\0]*)/su.exec(sent) ?? [];
      return follow(known === undefined ? whole : (texts.get(known) ?? ""));
    },
    hasAnswered: () => true,
  };
}

const [query, prepare, execute, reset] = [0x03, 0x16, 0x17, 0x1f];
/** The statement that was prepared in the same message. */
const justPrepared = 0xffffffff;

/** Each packet has its length in three bytes, a number, and then what it says. */
function* packetsIn(data: Buffer): Iterable<Buffer> {
  for (let at = 0; at + 4 < data.length; ) {
    const end = at + 4 + data.readUIntLE(at, 3);
    yield data.subarray(at + 4, end);
    at = end;
  }
}

/** The driver sends the text of a statement once, and from then on only its number. */
function inMariadb(): SavingWatch {
  const follow = follower();
  const texts = new Map<number, string>();
  let prepared: string | undefined;
  /** Until its number is known. */
  let isNew = false;
  const textOf = (packet: Buffer): string | undefined => {
    if (packet[0] === query) {
      return packet.toString("latin1", 1);
    }
    if (packet[0] === execute && packet.length >= 5) {
      const number = packet.readUInt32LE(1);
      return number === justPrepared ? prepared : texts.get(number);
    }
    return undefined;
  };
  return {
    asks(data) {
      let last: Question = { isSaving: false, isSavingNew: false, isWriting: false, words: "" };
      for (const packet of packetsIn(data)) {
        if (packet[0] === reset) {
          texts.clear();
        } else if (packet[0] === prepare) {
          prepared = packet.toString("latin1", 1);
          isNew = true;
        } else {
          last = follow(textOf(packet) ?? "");
        }
      }
      return last;
    },
    hasAnswered(data) {
      const [first, ...others] = packetsIn(data);
      if (isNew && prepared !== undefined && first?.[0] === 0 && first.length >= 5) {
        texts.set(first.readUInt32LE(1), prepared);
        isNew = false;
        // The number comes first, and what the statement did behind it, perhaps in another piece.
        return others.length > 0;
      }
      return true;
    },
  };
}

export const watchSaving = (engine: Engine): SavingWatch => (engine === "postgres" ? inPostgres() : inMariadb());
