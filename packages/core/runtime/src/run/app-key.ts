// The key that an app in development makes for itself and keeps (RFC 31 rule 12).
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import files, { chmod, type FileHandle, lstat, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Secret } from "@unpublished/contracts";
import { shownPath } from "@unpublished/kernel";

export interface KeyWarning {
  readonly code: "security.key_not_kept";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export interface KeptKey {
  readonly key: Secret;
  /** The key is good for this process alone. */
  readonly warning?: KeyWarning;
}

/** 32 bytes in base64url. An editor may have put a line break behind them. */
const keyForm = /^([A-Za-z0-9_-]{43})(?:\r?\n)?$/;
const newKey = () => randomBytes(32).toString("base64url");
/** Longer than each text that is looked for. */
const mostBytes = 64;

/** `state` names exactly this file with this text. It stays the same when another process takes the file away. */
interface Found {
  readonly text: string;
  readonly state: string;
}

const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException).code ?? (error as Error).message);

/** Undefined if there is no such file. A link is not followed, and nothing is waited for, such as the writer of a pipe. */
async function read(path: string): Promise<Found | undefined> {
  let file: FileHandle;
  try {
    file = await files.open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (codeOf(error) === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  try {
    const status = await file.stat({ bigint: true });
    if (!status.isFile()) {
      throw new Error("it is no ordinary file");
    }
    const { buffer, bytesRead } = await file.read(Buffer.alloc(mostBytes), 0, mostBytes, 0);
    const text = buffer.toString("latin1", 0, bytesRead);
    if (keyForm.test(text) && (status.mode & 0o077n) !== 0n) {
      await file.chmod(0o600); // Others could read it so far.
    }
    return { text, state: `${status.ino}-${status.mtimeNs}` };
  } finally {
    await file.close();
  }
}

/** Gives `put` a finished file under a name of its own. So nobody ever reads half a text. */
async function withFile(path: string, text: string, put: (finished: string) => Promise<void>): Promise<void> {
  const finished = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(finished, text, { flag: "wx", mode: 0o600, flush: true });
    await put(finished);
  } finally {
    await rm(finished, { force: true });
  }
}

/** Only one of several processes can make the link. The others go on with what it links to. */
async function linkOnce(from: string, to: string): Promise<void> {
  try {
    await files.link(from, to);
  } catch (error) {
    if (codeOf(error) !== "EEXIST") {
      throw error;
    }
  }
}

async function ignoreAll(folder: string): Promise<void> {
  const path = join(folder, ".gitignore");
  const found = await read(path).catch(() => undefined);
  if (found?.text !== "*\n") {
    await withFile(path, "*\n", (finished) => files.rename(finished, path));
  }
}

/**
 * All who found the same wrong file agree on one key for it, whose name stays. Otherwise a slow process would replace the
 * key that a faster one uses already.
 */
async function replace(path: string, { state }: Found): Promise<void> {
  const agreed = `${path}.${state}`;
  await withFile(path, newKey(), (finished) => linkOnce(finished, agreed));
  const next = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await files.link(agreed, next);
    await files.rename(next, path);
  } finally {
    await rm(next, { force: true }); // Of two links to one file, `rename` leaves both.
  }
}

async function keyIn(folder: string, path: string): Promise<string> {
  await mkdir(folder, { mode: 0o700 }).catch((error) => {
    if (codeOf(error) !== "EEXIST") {
      throw error;
    }
  });
  const status = await lstat(folder);
  if (!status.isDirectory()) {
    throw new Error(".run is no ordinary folder");
  }
  if ((status.mode & 0o022) !== 0) {
    await chmod(folder, status.mode & 0o755); // Others could put a key of their own in the place of this one.
  }
  await ignoreAll(folder); // Before there is a key that could go into Git.
  for (let round = 0; round < 5; round += 1) {
    const found = await read(path);
    const key = keyForm.exec(found?.text ?? "")?.[1];
    if (key !== undefined) {
      return key;
    }
    await (found === undefined
      ? withFile(path, newKey(), (finished) => linkOnce(finished, path))
      : replace(path, found));
  }
  throw new Error("something else changes it all the time");
}

/** Shows nothing of the text, whatever prints it. */
const hidden = (text: string): Secret => Object.freeze({ reveal: () => text });

/** `own` is `core.appKey`, if it is there and safe. Then nothing is read or written. */
export async function appKeyFor(appFolder: string, own?: Secret): Promise<KeptKey> {
  if (own !== undefined) {
    return { key: own };
  }
  const folder = join(resolve(appFolder), ".run");
  const path = join(folder, "app-key");
  try {
    return { key: hidden(await keyIn(folder, path)) };
  } catch (error) {
    const warning: KeyWarning = {
      code: "security.key_not_kept",
      message: `The key of this app could not be kept: ${codeOf(error)}.\nAfter the next start, nothing can read what is encrypted now.`,
      where: [shownPath(path)],
      fix: "let the app write to .run, and take away what is in the place of app-key.",
    };
    return { key: hidden(newKey()), warning };
  }
}
