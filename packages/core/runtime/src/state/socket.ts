// The socket at which a running app gives its state (RFC 30 rule 45). Whoever can reach it can read the files of the app anyway.
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import type { AppState } from "@unpublished/contracts";
import { askSocket } from "./ask.ts";
import { placeIn, prepare, socketsIn, usablePath } from "./places.ts";

/** More at once are nobody who wants to know something. */
const mostAtOnce = 100;
/** Also for somebody who does not take the answer. */
const mostOpenMs = 15_000;
/** One that was killed refuses at once. */
const lookMs = 1_000;

export interface StateSocket {
  /** Nobody can ask any more, and whoever is still there is cut off. */
  close(): Promise<void>;
}

/** Nothing if it cannot be made. The app runs all the same. */
export async function openStateSocket(
  appFolder: string,
  ask: () => Promise<AppState>,
): Promise<StateSocket | undefined> {
  const place = placeIn(appFolder);
  const own = join(place, `${randomBytes(4).toString("hex")}.sock`);
  const path = usablePath(own);
  if (path === undefined || !(await prepare(place))) {
    return undefined;
  }
  await removeDead(place);
  const open = new Set<Socket>();
  // Nothing that somebody sends is read.
  const server = createServer({ pauseOnConnect: true }, (socket) => {
    open.add(socket);
    socket
      .on("error", () => {})
      .on("close", () => open.delete(socket))
      .setTimeout(mostOpenMs, () => socket.destroy());
    ask().then(
      (state) => socket.end(`${JSON.stringify(state)}\n`, () => socket.destroy()),
      () => socket.destroy(),
    );
  });
  server.maxConnections = mostAtOnce;
  if (!(await listens(server, path))) {
    return undefined;
  }
  server.unref();
  return {
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of open) {
        socket.destroy();
      }
      await closed;
      await rm(own, { force: true }).catch(() => {});
    },
  };
}

const listens = (server: Server, path: string): Promise<boolean> =>
  new Promise((resolve) => {
    server
      .once("error", () => resolve(false))
      .listen(path, () => {
        server.on("error", () => {}); // One connection that fails must not end the app.
        resolve(true);
      });
  });

/** Of processes that were killed. */
async function removeDead(place: string): Promise<void> {
  await Promise.all(
    ((await socketsIn(place)) ?? []).map(async (name) => {
      const path = usablePath(join(place, name));
      if (path !== undefined && (await askSocket(path, lookMs)) === "gone") {
        await rm(join(place, name), { force: true }).catch(() => {});
      }
    }),
  );
}
