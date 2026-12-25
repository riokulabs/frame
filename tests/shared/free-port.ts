// The one way in which tests choose a port at which something else will listen.
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

/** A file for each port that a test has chosen. Many test files run at the same time, each in a process of its own. */
const chosen = join(tmpdir(), `frame-ports-${userInfo().uid}`);
const ours: string[] = [];
process.once("exit", () => {
  for (const file of ours) {
    rmSync(file, { force: true });
  }
});

/** Below the ports that the system gives out by itself. */
const anyPort = async () => randomInt(20_000, 32_000);

/**
 * A port at which nobody listens, and that no other test gets until this process ends. So no test takes it before it is
 * opened, although it is closed again here, and an app may stop and start again there.
 */
export async function freePort(choose = anyPort): Promise<number> {
  for (;;) {
    const port = await choose();
    if (isOurs(port) && (await isFree(port))) {
      return port;
    }
  }
}

function isOurs(port: number): boolean {
  const file = join(chosen, String(port));
  mkdirSync(chosen, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" }); // Only one can make it.
  } catch (error) {
    if (!isError(error, "EEXIST")) {
      throw error;
    }
    removeIfLeftBehind(file); // For the next one who chooses this port.
    return false;
  }
  ours.push(file);
  return true;
}

/**
 * One process after another. If two saw at the same time that the owner is gone, the second one could remove the file
 * that a third one has made since.
 */
function removeIfLeftBehind(file: string): void {
  const turn = join(chosen, "turn");
  if (!isLeftBehind(file)) {
    return;
  }
  try {
    writeFileSync(turn, "", { flag: "wx" });
  } catch {
    return; // It is somebody else's turn.
  }
  if (isLeftBehind(file)) {
    rmSync(file, { force: true });
  }
  rmSync(turn, { force: true });
}

/** Whoever made it was ended hard, and could not remove it. */
function isLeftBehind(file: string): boolean {
  try {
    const owner = Number(readFileSync(file, "utf8"));
    return owner > 0 && !isRunning(owner);
  } catch {
    return false; // Its owner has just ended, and removed it.
  }
}

/** The signal 0 is never sent. The system only says whether there is such a process. */
function isRunning(owner: number): boolean {
  try {
    return process.kill(owner, 0);
  } catch (error) {
    return !isError(error, "ESRCH");
  }
}

async function isFree(port: number): Promise<boolean> {
  const other = createServer();
  try {
    await once(other.listen(port, "::"), "listening");
  } catch (error) {
    if (isError(error, "EADDRINUSE")) {
      return false;
    }
    throw error;
  }
  await new Promise((closed) => other.close(closed));
  return true;
}

const isError = (error: unknown, code: string) => error instanceof Error && "code" in error && error.code === code;
