// The database server that `node --run test:db` starts, and what an app does with it.
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import { atEnd } from "./at-end.ts";
import { type TestServer, testServer } from "./test-server.ts";

export const server = testServer;
export const { engine } = server;
/** The database that each server has from the beginning. */
export const first = { postgres: "postgres", mariadb: "mysql" }[engine];
/** The last message of a client before it goes. Without it, the connection was only cut. */
const goodbye = { postgres: Buffer.from([0x58, 0, 0, 0, 4]), mariadb: Buffer.from([1, 0, 0, 0, 1]) }[engine];
/** How long the message is that begins at `at`. The first one to PostgreSQL has no letter in front. */
const lengthAt = {
  postgres: (sent: Buffer, at: number) => (at === 0 ? sent.readInt32BE(0) : 1 + sent.readInt32BE(at + 1)),
  mariadb: (sent: Buffer, at: number) => 4 + sent.readUIntLE(at, 3),
}[engine];
/** Several messages can arrive as one piece: MariaDB gets one that needs no answer right before the goodbye. */
function saidGoodbye(sent: Buffer): boolean {
  let at = 0;
  while (at + goodbye.length < sent.length) {
    at += lengthAt(sent, at);
  }
  return sent.subarray(at).equals(goodbye);
}

/** The first letter of what the server answers. PostgreSQL: a whole text, however many statements stand in it, and the end of a prepared one. */
const asks: readonly number[] = {
  postgres: [0x51, 0x53], // Q and S
  mariadb: [0x03, 0x16, 0x17, 0x1f], // a text, preparing one, running a prepared one, and cleaning the connection
}[engine];
/** How many messages with an answer of their own begin in this piece. */
function statementsIn(piece: Buffer): number {
  // The first one to PostgreSQL has its length in front and no letter. It asks nothing.
  if (engine === "postgres" && piece[0] === 0) {
    return 0;
  }
  const letterAt = engine === "postgres" ? 0 : 4;
  let count = 0;
  for (let at = 0; at + 4 < piece.length; at += lengthOf(piece, at)) {
    count += asks.includes(piece[at + letterAt] ?? 0) ? 1 : 0;
  }
  return count;
}
const lengthOf = {
  postgres: (piece: Buffer, at: number) => 1 + piece.readUInt32BE(at + 1),
  mariadb: lengthAt,
}[engine];

const { host, port: serverPort, user, password } = server;
export const setup = {
  engine,
  host,
  port: serverPort,
  user,
  password: { reveal: () => password },
  tls: false,
} as const;

interface Hold {
  readonly text: string;
  readonly isHeld: (letGo: () => void) => void;
}
/** Passes on what a client says, until it has to keep it back. */
function passerTo(real: Socket | undefined) {
  let held: Buffer[] | undefined;
  const letGo = () => {
    real?.write(Buffer.concat(held ?? []));
    held = undefined;
  };
  return {
    pass: (data: Buffer) => (held === undefined ? real?.write(data) : held.push(data)),
    hold() {
      held = [];
      return letGo;
    },
  };
}
function destroyAll(sockets: ReadonlySet<Socket>): void {
  for (const socket of sockets) {
    socket.destroy();
  }
}
const asked = (sent: readonly Buffer[], what: RegExp): string[] =>
  Buffer.concat(sent).toString("latin1").match(what) ?? [];

/** Between the app and the server. It sees each connection, whether the client said goodbye, and what it sent. `change` can put
 * other answers in the place of those of the server. */
export async function watched(t: TestContext, target?: TestServer, change = (answer: Buffer) => answer) {
  const seen = { opened: 0, open: 0, goodbyes: 0 };
  const sent: Buffer[] = [];
  const sockets = new Set<Socket>();
  let isAway = false;
  /** Each connection is cut if it goes to this database. A client names it in what it says first. */
  let lost: string | undefined;
  const cutIfLost = new Set<() => void>();
  let cut: string | undefined;
  let hold: Hold | undefined;
  const between = createServer({ noDelay: true }, (client) => {
    if (isAway) {
      client.on("error", () => {}).destroy();
      return;
    }
    seen.opened += 1;
    seen.open += 1;
    sockets.add(client);
    const own: Buffer[] = [];
    const real = target && connect({ port: target.port, host: target.host, noDelay: true });
    const passer = passerTo(real);
    const isLost = () => {
      const goes = lost !== undefined && Buffer.concat(own).includes(lost);
      if (goes) {
        client.destroy();
      }
      return goes;
    };
    cutIfLost.add(isLost);
    client.on("data", (data: Buffer) => {
      own.push(data);
      if (lost !== undefined && isLost()) {
        return;
      }
      sent.push(data);
      if (cut !== undefined && data.includes(cut)) {
        cut = undefined;
        client.destroy();
      }
      if (hold !== undefined && data.includes(hold.text)) {
        hold.isHeld(passer.hold());
        hold = undefined;
      }
      passer.pass(data);
    });
    client
      .on("error", () => {})
      .on("close", () => {
        seen.open -= 1;
        cutIfLost.delete(isLost);
        seen.goodbyes += saidGoodbye(Buffer.concat(own)) ? 1 : 0;
      });
    if (real !== undefined) {
      sockets.add(real);
      real.on("error", () => {}).on("close", () => client.destroy());
      client.on("close", () => real.destroy());
      real.on("data", (data: Buffer) => client.write(change(data)));
    }
  });
  between.listen(0, "127.0.0.1");
  await once(between, "listening");
  const cutAll = () => destroyAll(sockets);
  atEnd(t, () => {
    between.close();
    cutAll();
  });
  /** Cuts every connection, and each new one, until the server is back. */
  const away = (value: boolean) => {
    isAway = value;
    if (value) {
      cutAll();
    }
  };
  /** The same for the connections to one database. Nothing: it is back. */
  const awayFrom = (database: string | undefined) => {
    lost = database;
    for (const cutThis of cutIfLost) {
      cutThis();
    }
  };
  // No boundary in front: the length of a message stands there, and can look like a letter.
  const changes = () =>
    asked(sent, /(?:CREATE|ALTER|DROP) \w+|(?:INSERT INTO|DELETE FROM|UPDATE) \w+(?= SET| WHERE| \()/gi);
  /** Cuts the first connection that sends this, once. */
  const cutAt = (text: string) => {
    cut = text;
  };
  /** Keeps back what the first connection that sends this says from then on. Gives a way to let it go. */
  const holdAt = (text: string) =>
    new Promise<() => void>((isHeld) => {
      hold = { text, isHeld };
    });
  /** What was asked about the rows of the processes, in the order of its arrival. */
  const processes = () => asked(sent, /(?:INSERT INTO|DELETE FROM) sys_process(?: WHERE \w+)?/g);
  const statements = () => sent.reduce((all, piece) => all + statementsIn(piece), 0);
  /** What was asked so far, message by message. A prepared statement of PostgreSQL goes by a name, and stands here with its text. */
  const texts = () => {
    const named = new Map<string, string>();
    for (const [, name = "", text = ""] of Buffer.concat(sent)
      .toString("latin1")
      .matchAll(/(s_[0-9a-f]{40})\0([^\0]+)\0/g)) {
      named.set(name, text);
    }
    return sent
      .filter((piece) => statementsIn(piece) > 0)
      .map((piece) => piece.toString("latin1").replace(/s_[0-9a-f]{40}/g, (name) => named.get(name) ?? name))
      .map((text) => text.replace(/[^ -~]+/g, " "));
  };
  const hasSent = (text: string) => Buffer.concat(sent).includes(text);
  return {
    seen,
    statements,
    texts,
    hasSent,
    changes,
    processes,
    away,
    awayFrom,
    cutAt,
    holdAt,
    port: (between.address() as AddressInfo).port,
  };
}
