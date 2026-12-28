// Finds in the bytes between a server and its database when something is saved, and when the database has answered that.
import type { Engine } from "./database.ts";

export interface Question {
  /** Whether it saves what this transaction has written. The end of one that only reads has nothing to save. */
  readonly isSaving: boolean;
  /** Whether it saves a customer or a project that was not there before. */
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

/** Follows the transactions of one connection. */
function follower() {
  let open: "reads" | "writes" | undefined;
  let hasNew = false;
  return (text: string): Question => {
    const before = open;
    // On MariaDB, several writes in one message begin with BEGIN NOT ATOMIC, and that begins no transaction.
    const isBeginning = /^(?:BEGIN(?! NOT ATOMIC)|START TRANSACTION)/u.test(text);
    const isEnd = /^(?:COMMIT|ROLLBACK)/u.test(text);
    if (isBeginning || isEnd) {
      open = isEnd ? undefined : text.includes("READ ONLY") ? "reads" : "writes";
    }
    const isSaving = text.startsWith("COMMIT") && before === "writes";
    const isSavingNew = isSaving && hasNew;
    hasNew = !isBeginning && !isEnd && (hasNew || /insert into ["`]?(?:customer|project)["`]? /iu.test(text));
    return { isSaving, isSavingNew, isWriting: before === "writes" && !isEnd, words: /^\w+(?: \w+)?/u.exec(text)?.[0] ?? "" };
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
