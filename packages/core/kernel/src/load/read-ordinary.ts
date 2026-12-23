// Reads a file of somebody else's app or plugin. A link in its place could lead to something that never ends, or to a
// private file of whoever checks the app.
import { constants } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";

const mostBytes = 1024 * 1024;

/** `code` is the word of the system, such as EACCES. */
export type OrdinaryRead =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "absent" | "folder" | "not ordinary" | "too large" }
  | { ok: false; reason: "unreadable"; code: string };

/** It needs no time limit, as a secret does (RFC 10 rule 29): an ordinary file has an end. */
async function readOpen(file: FileHandle): Promise<OrdinaryRead> {
  const status = await file.stat();
  if (!status.isFile()) {
    return { ok: false, reason: status.isDirectory() ? "folder" : "not ordinary" };
  }
  // Not by the size that it states: a file of the system can state 0 and hold more.
  const buffer = new Uint8Array(mostBytes + 1);
  let length = 0;
  for (let count = 1; count > 0 && length <= mostBytes; length += count) {
    count = (await file.read(buffer, length)).bytesRead;
  }
  return length > mostBytes ? { ok: false, reason: "too large" } : { ok: true, bytes: buffer.slice(0, length) };
}

/** With `mayBeLink`, a link to an ordinary file counts as one. */
export async function readOrdinary(path: string, { mayBeLink }: { mayBeLink: boolean }): Promise<OrdinaryRead> {
  // Without waiting for somebody who writes into a pipe. Windows knows neither of the two.
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (mayBeLink ? 0 : (constants.O_NOFOLLOW ?? 0));
  try {
    const file = await open(path, flags);
    try {
      return await readOpen(file);
    } finally {
      await file.close();
    }
  } catch (error) {
    const code = String((error as NodeJS.ErrnoException).code);
    return code === "ENOENT" ? { ok: false, reason: "absent" } : { ok: false, reason: "unreadable", code };
  }
}
