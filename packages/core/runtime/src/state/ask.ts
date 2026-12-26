// Asks the processes of an app for their state (RFC 30 rule 46). What comes back is text from another program.
import { connect } from "node:net";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { canHaveSocket, placeIn, socketsIn, usablePath } from "./places.ts";

/** More than an app needs for its looks, one after the other. */
export const mostWaitMs = 12_000;
const mostBytes = 256_000;

/** `gone`: nobody has the socket any more. `silent`: somebody has it, and does not answer as an app does. */
export type Asked = { readonly said: string } | "gone" | "silent";

export async function askSocket(path: string, waitMs = mostWaitMs): Promise<Asked> {
  const first = await askOnce(path, waitMs);
  if (first !== "gone") {
    return first;
  }
  await pause(50); // Between its making and its first listening, it refuses too.
  return askOnce(path, waitMs);
}

/** Any other error, such as too many open files here, says nothing about the other side. */
const isNobody = ({ code }: NodeJS.ErrnoException): boolean => code === "ECONNREFUSED" || code === "ENOENT";

function askOnce(path: string, waitMs: number): Promise<Asked> {
  return new Promise((resolve) => {
    const pieces: Buffer[] = [];
    let bytes = 0;
    let isTaken = false;
    const socket = connect(path);
    const finish = (answer: Asked) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answer);
    };
    const timer = setTimeout(() => finish("silent"), waitMs);
    socket
      .on("connect", () => {
        isTaken = true;
      })
      .on("data", (piece: Buffer) => {
        pieces.push(piece);
        bytes += piece.length;
        if (bytes > mostBytes) {
          finish("silent");
        }
      })
      .on("end", () => finish(bytes === 0 ? "silent" : { said: Buffer.concat(pieces).toString() }))
      .on("error", (error: NodeJS.ErrnoException) => finish(!isTaken && isNobody(error) ? "gone" : "silent"));
  });
}

export interface AskedProcess {
  /** The name of its socket in `.run`. */
  readonly socket: string;
  /** What it said. Absent: it does not answer. */
  readonly said?: string;
}

/** All processes that run in this folder. `undefined`: they cannot be asked. */
export async function askProcesses(
  appFolder: string,
  waitMs = mostWaitMs,
): Promise<readonly AskedProcess[] | undefined> {
  const place = placeIn(appFolder);
  const names = await socketsIn(place);
  const paths = names?.map((name) => ({ name, path: usablePath(join(place, name)) }));
  if (paths === undefined || paths.some(({ path }) => path === undefined)) {
    return undefined;
  }
  const answers = await Promise.all(
    paths.map(async ({ name, path = "" }): Promise<AskedProcess[]> => {
      const answer = await askSocket(path, waitMs);
      if (answer === "gone") {
        return [];
      }
      return [answer === "silent" ? { socket: name } : { socket: name, said: answer.said }];
    }),
  );
  const found = answers.flat();
  return found.length > 0 || (await canHaveSocket(appFolder)) ? found : undefined;
}
