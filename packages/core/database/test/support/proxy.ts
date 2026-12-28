// Stands between the code under test and the server, and breaks or hangs when a test says so.
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";

interface Plan {
  /** The statement that starts it. It must not have been sent before on the same connection: MariaDB remembers its text. */
  readonly at: RegExp;
  /**
   * `cut` breaks the connection. `hold` keeps this answer and all later ones back. `delay` keeps the statement itself back,
   * and all that this client says after it: as if its computer stood still right before it.
   */
  readonly does: "cut" | "hold" | "delay";
  /** For `cut`: the client still hears the answer up to the end of this. */
  readonly after?: string;
}

/** Stands behind the 4 bytes at the head of each message to MariaDB. */
const prepare = 0x16;
/** The driver of MariaDB prepares a statement that has values: the server answers to its text first, and does it later. */
export const answersBefore = ({ engine }: Pick<DatabaseOptions, "engine">, said: Buffer): number =>
  engine === "mariadb" && said[4] === prepare ? 1 : 0;

/** Gives the client another number for its connection than the server did, as a program does that shares connections. */
function giveNumber(engine: Engine | undefined, server: Socket): void {
  const change = (said: Buffer) => {
    // PostgreSQL has a message for it, with its length. MariaDB writes it behind the version, which ends with a zero.
    const at = engine === "postgres" ? said.indexOf("K\0\0\0\f", 0, "latin1") + 5 : said.indexOf(0, 5) + 1;
    if (at >= 5) {
      said.writeUInt8(said.readUInt8(at) ^ 1, at);
      server.off("data", change);
    }
  };
  if (engine !== undefined) {
    server.on("data", change); // Before whoever passes it on.
  }
}

function cutAfter(client: Socket, answer: Buffer, after: string | undefined): void {
  if (after === undefined) {
    client.destroy();
  } else {
    client.end(answer.subarray(0, answer.indexOf(after) + after.length));
  }
}

/**
 * The same server at another port. But for `delay`, it passes on what the client says. The plan begins when the server has done the
 * statement, so its answer is there, and only the client does not know it.
 */
export async function proxyTo(t: TestContext, options: DatabaseOptions, isShared = false) {
  const lines = new Set<readonly [Socket, Socket]>();
  const held: (() => void)[] = [];
  const said: string[] = [];
  let plan: Plan | undefined;
  const server = createServer((client) => {
    const real = connect(Number(options.port), options.host);
    const line = [client, real] as const;
    lines.add(line);
    giveNumber(isShared ? options.engine : undefined, real);
    /** Settled when the statement passes: a test can take its plan back before the server has answered. */
    let due: (Omit<Plan, "at"> & { answersLeft: number }) | undefined;
    let isHeld = false;
    let isDelayed = false;
    client.on("data", (data: Buffer) => {
      said.push(data.toString("latin1"));
      const isMeant = plan?.at.test(data.toString("latin1")) === true;
      isDelayed ||= isMeant && plan?.does === "delay";
      if (isDelayed) {
        held.push(() => real.write(data));
        return;
      }
      if (plan !== undefined && isMeant) {
        due = { ...plan, answersLeft: answersBefore(options, data) };
      }
      real.write(data);
    });
    real.on("data", (data: Buffer) => {
      if (isHeld) {
        held.push(() => client.write(data));
      } else if (due === undefined) {
        client.write(data);
      } else if (due.answersLeft > 0) {
        due.answersLeft -= 1;
        client.write(data);
      } else if (due.does === "cut") {
        cutAfter(client, data, due.after);
      } else {
        isHeld = true;
        held.push(() => client.write(data));
      }
    });
    for (const [one, other] of [line, line.toReversed()] as [Socket, Socket][]) {
      one.on("error", () => {});
      one.on("close", () => {
        other.destroy();
        lines.delete(line);
      });
    }
  });
  const cut = () => {
    for (const [client] of lines) {
      client.destroy();
    }
  };
  t.after(() => {
    server.close();
    cut();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    options: { ...options, host: "127.0.0.1", port },
    /** Breaks every connection now. */
    cut,
    plan(next: Plan | undefined) {
      plan = next;
    },
    /** Everything that clients said, in its order. */
    said: () => said.join("\0"),
    /** How many answers were kept back until now. */
    kept: () => held.length,
    /** Gives the answers that were kept back. */
    letGo() {
      for (const give of held.splice(0)) {
        give();
      }
    },
  };
}

/** Between two uses of a connection. On one that others get, it only sets back what nobody there may rely on. */
export const cleaning =
  "CLOSE ALL; SET SESSION AUTHORIZATION DEFAULT; RESET ALL; UNLISTEN *; SELECT pg_catalog.pg_advisory_unlock_all(); " +
  "DISCARD TEMP; DISCARD SEQUENCES";
