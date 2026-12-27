// Finds in the bytes between a server and its database when something is saved, and when the database has answered that.
import type { Engine } from "./database.ts";

export interface SavingWatch {
  /** Whether the server asks with this to save. */
  asks(data: Buffer): boolean;
  /** Whether the database has now said that it was saved. */
  hasSaved(data: Buffer): boolean;
}

/** The driver sends one question after the other, so what comes after a COMMIT is its answer. */
const inPostgres = (): SavingWatch => ({
  asks: (data) => data.toString("latin1", 0, 1) === "Q" && data.toString("latin1", 5, 11) === "COMMIT",
  hasSaved: () => true,
});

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

/** The driver sends the text once, and from then on only its number. */
function inMariadb(): SavingWatch {
  const numbers = new Set<number>();
  let isPreparing = false;
  let answersLeft = 0;
  const saves = (packet: Buffer): boolean => {
    const isText = packet.toString("latin1", 1) === "COMMIT";
    if (packet[0] === reset) {
      numbers.clear();
    } else if (packet[0] === prepare) {
      isPreparing = isText;
      answersLeft = isText ? 1 : 0;
    } else if (packet[0] === execute && packet.length >= 5) {
      const number = packet.readUInt32LE(1);
      return number === justPrepared ? isPreparing : numbers.has(number);
    }
    return packet[0] === query && isText;
  };
  return {
    asks(data) {
      const isAsked = [...packetsIn(data)].some(saves);
      answersLeft += isAsked ? 1 : 0;
      return isAsked;
    },
    hasSaved(data) {
      for (const packet of packetsIn(data)) {
        if (isPreparing && packet[0] === 0 && packet.length >= 5) {
          numbers.add(packet.readUInt32LE(1));
          isPreparing = false;
        }
        answersLeft -= 1;
      }
      return answersLeft <= 0;
    },
  };
}

export const watchSaving = (engine: Engine): SavingWatch => (engine === "postgres" ? inPostgres() : inMariadb());
