// Makes sure that `dev` runs once for each folder (RFC 55 rule 3).
import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { connect, createServer, type Server } from "node:net";
import { join, relative } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const form = /^dev-[0-9a-f]{8}\.sock$/u;
/** Milliseconds. One that says nothing counts as running. */
const longestAnswer = 1_000;

export interface Alone {
  /** Lets the next one in. */
  end(): Promise<void>;
}

/** Undefined if another one runs here, or began before. */
export async function aloneIn(folder: string): Promise<Alone | undefined> {
  const place = join(folder, ".run");
  await mkdir(place, { mode: 0o700, recursive: true });
  await writeFile(join(place, ".gitignore"), "*\n", { flag: "wx" }).catch(() => {}); // It is there already.
  const name = `dev-${randomBytes(4).toString("hex")}.sock`;
  let says = "begins";
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.end(says);
  });
  if (!(await listens(server, join(place, name)))) {
    return { end: async () => {} }; // The path is too long for the system, for example. Better twice than not at all.
  }
  const end = async () => {
    server.close();
    await rm(join(place, name), { force: true });
  };
  const asked = new Set([name]);
  const others = async () => (await readdir(place)).filter((one) => form.test(one) && !asked.has(one));
  // Again until nobody is new: while this one asks, another one can begin, and find it at its beginning.
  for (let found = await others(); found.length > 0; found = await others()) {
    for (const other of found) {
      asked.add(other);
      const answer = await askIn(join(place, other));
      if (answer === undefined) {
        await rm(join(place, other), { force: true }); // It was killed.
      } else if (answer !== "begins" || other < name) {
        await end();
        return undefined;
      }
    }
  }
  says = "runs";
  return { end };
}

/** A path of a socket has some 100 characters at most, so the shorter one counts. */
function shorter(path: string): string {
  const fromHere = relative(process.cwd(), path);
  return fromHere.length < path.length ? fromHere : path;
}

const listens = (server: Server, path: string): Promise<boolean> =>
  new Promise((resolve) => {
    server.once("error", () => resolve(false)).listen(shorter(path), () => resolve(true));
  });

/** Undefined if nobody has it any more. */
async function askIn(path: string): Promise<string | undefined> {
  const first = await askOnce(path);
  if (first !== undefined) {
    return first;
  }
  await pause(50); // Between its making and its first listening, it refuses too.
  return askOnce(path);
}

function askOnce(path: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    let said = "";
    const socket = connect(shorter(path));
    const finish = (answer: string | undefined) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(longestAnswer, () => finish("runs"));
    socket
      .on("data", (bytes) => {
        said += bytes.toString();
      })
      .on("end", () => finish(said))
      .on("error", () => finish(undefined));
  });
}
