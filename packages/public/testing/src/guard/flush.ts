// With `--permission`, Node.js refuses each `fsync`, also where files may be written, and opening an app needs it.
import fs from "node:fs";
import { open } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

/** Lets them succeed and do nothing. What a test writes does not have to survive a power cut. */
export async function skipFlush(): Promise<void> {
  const later = (_: number, done: (error: null) => void) => process.nextTick(done, null);
  Object.assign(fs, { fsync: later, fdatasync: later, fsyncSync() {}, fdatasyncSync() {} });
  const file = await open(process.execPath); // Node.js gives the class of its files nowhere else.
  await file.close();
  Object.assign(Object.getPrototypeOf(file), { async sync() {}, async datasync() {} });
  syncBuiltinESMExports();
}
