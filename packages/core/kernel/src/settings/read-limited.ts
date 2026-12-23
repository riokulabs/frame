// Reads a file, or a pipe, that may be too large or may never end (RFC 10 rule 29).
import { constants } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";

/** `code` is the word of the system, such as EACCES. */
export type LimitedRead =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "absent" | "folder" | "too large" | "too late" }
  | { ok: false; reason: "unreadable"; code: string };

const pause = 10;
const codeOf = (error: unknown) => String((error as NodeJS.ErrnoException).code);

/** Undefined while nobody has written yet. */
async function readSome(file: FileHandle, into: Uint8Array): Promise<number | undefined> {
  try {
    return (await file.read(into, 0, into.length, null)).bytesRead;
  } catch (error) {
    if (codeOf(error) === "EAGAIN") {
      return undefined;
    }
    throw error;
  }
}

async function readAll(path: string, mostBytes: number, late: AbortSignal): Promise<LimitedRead> {
  // Without waiting: a read that never ends would keep the process from ending.
  const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const status = await file.stat();
    if (status.isDirectory()) {
      return { ok: false, reason: "folder" };
    }
    const buffer = new Uint8Array(mostBytes + 1);
    let length = 0;
    while (!late.aborted) {
      const count = await readSome(file, buffer.subarray(length));
      // As long as nothing has come from a pipe, its end only means that nobody writes yet.
      if (count === undefined || (count === 0 && length === 0 && status.isFIFO())) {
        await wait(pause);
      } else if (count === 0) {
        return { ok: true, bytes: buffer.slice(0, length) };
      } else {
        length += count;
        if (length > mostBytes) {
          return { ok: false, reason: "too large" };
        }
      }
    }
    return { ok: false, reason: "too late" };
  } finally {
    await file.close();
  }
}

export async function readLimited(path: string, mostBytes: number, milliseconds: number): Promise<LimitedRead> {
  const late = new AbortController();
  const { promise, resolve } = Promise.withResolvers<LimitedRead>();
  const timer = setTimeout(() => {
    late.abort();
    resolve({ ok: false, reason: "too late" });
  }, milliseconds);
  try {
    // Opening a file on a network drive can hang too.
    return await Promise.race([readAll(path, mostBytes, late.signal), promise]);
  } catch (error) {
    const code = codeOf(error);
    return code === "ENOENT" ? { ok: false, reason: "absent" } : { ok: false, reason: "unreadable", code };
  } finally {
    clearTimeout(timer);
  }
}
