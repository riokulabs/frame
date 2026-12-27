// Stands between the servers of a trial and their database, and cuts a connection when the trial says so. Each line that it hears is an
// order: "any", or "saving" for the next connection that says COMMIT. Each cut is a line of its output.
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { createInterface } from "node:readline";
import type { Engine } from "./database.ts";

/** `unheard`: the database never heard the COMMIT. `unanswered`: it has saved, and only the server does not know it. */
export type CutMoment = "any" | "unheard" | "unanswered";
export interface Cut {
  readonly at: number;
  /** The address of the server that lost its connection. */
  readonly server: string;
  readonly moment: CutMoment;
}
export interface Line {
  readonly port: number;
  /** Cuts one that is open now. Gives whether there was one. */
  cutAny(): boolean;
  /** Cuts the next one that saves. In turns before the database hears it, and after it has saved. */
  cutNextSaving(): void;
  close(): void;
}

const says = /(?:^|[^A-Za-z])COMMIT(?:[^A-Za-z]|$)/u;

export async function openLine(
  {
    engine,
    host,
    port,
    listen = 0,
  }: { readonly engine: Engine; readonly host: string; readonly port: number; readonly listen?: number },
  onCut: (cut: Cut) => void,
): Promise<Line> {
  // The driver of MariaDB sends the text first, waits for an answer, and then lets the server do it.
  const answersBefore = engine === "mariadb" ? 1 : 0;
  const open = new Set<Socket>();
  let ordered = 0;
  let savings = 0;
  const cut = (client: Socket, moment: CutMoment) => {
    onCut({ at: Date.now(), server: (client.remoteAddress ?? "").replace(/^::ffff:/u, ""), moment });
    client.destroy();
  };
  const server: Server = createServer((client) => {
    const database = connect(port, host);
    open.add(client);
    /** Counts down to the answer that says that it was saved. */
    let answersLeft: number | undefined;
    client.on("data", (data) => {
      if (ordered > 0 && answersLeft === undefined && says.test(data.toString("latin1"))) {
        ordered -= 1;
        savings += 1;
        if (savings % 2 === 1) {
          answersLeft = answersBefore;
        } else {
          cut(client, "unheard");
          return;
        }
      }
      database.write(data);
    });
    database.on("data", (data) => {
      if (answersLeft === 0) {
        cut(client, "unanswered");
      } else {
        answersLeft = answersLeft === undefined ? undefined : answersLeft - 1;
        client.write(data);
      }
    });
    client
      .on("error", () => {})
      .on("close", () => {
        open.delete(client);
        database.destroy();
      });
    database.on("error", () => {}).on("close", () => client.destroy());
  });
  await new Promise<void>((resolve) => server.listen(listen, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    cutAny() {
      const all = [...open];
      const one = all[Math.floor(Math.random() * all.length)];
      if (one !== undefined) {
        cut(one, "any");
      }
      return one !== undefined;
    },
    cutNextSaving() {
      ordered += 1;
    },
    close() {
      server.close();
      for (const one of open) {
        one.destroy();
      }
    },
  };
}

if (import.meta.main) {
  const [, , engine, host = "", port] = process.argv;
  const address = { engine: engine as Engine, host, port: Number(port), listen: Number(port) };
  const line = await openLine(address, (one) => console.log(JSON.stringify({ cut: one })));
  console.log(JSON.stringify({ ready: true }));
  for await (const order of createInterface({ input: process.stdin })) {
    if (order === "saving") {
      line.cutNextSaving();
    } else if (!line.cutAny()) {
      console.log(JSON.stringify({ nobody: true }));
    }
  }
}
