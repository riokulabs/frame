// Where a running app can be asked for its state: `.run` in its folder, with one socket for each process (RFC 30 rules 45 to 48).
import { access, chmod, constants, lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

/** Beside them stand the key of the app and the sockets of `dev`, which nobody touches here. */
const form = /^[0-9a-f]{8}\.sock$/u;
/** The path of a socket takes some more bytes on each system, but not on all of them many more. */
const mostBytes = 100;

export const placeIn = (appFolder: string): string => join(appFolder, ".run");

/** The path as it can be used here. The one from the present folder may fit where the whole one does not. */
export function usablePath(path: string): string | undefined {
  const paths = [path, relative(process.cwd(), path)].toSorted((one, other) => one.length - other.length);
  return paths.find((one) => one !== "" && Buffer.byteLength(one) <= mostBytes);
}

/** Whether it is a folder of whoever runs this. A link is none, wherever it leads: nothing behind it is looked at or changed. */
async function isOwn(place: string): Promise<{ readonly mode: number } | undefined> {
  const status = await lstat(place).catch(() => undefined);
  const isMine = process.getuid === undefined || status?.uid === process.getuid();
  return status?.isDirectory() && isMine ? { mode: status.mode & 0o777 } : undefined;
}

/** Makes the folder, or shuts others out of it. `false`: it cannot be used. */
export async function prepare(place: string): Promise<boolean> {
  try {
    await mkdir(place, { mode: 0o700 }).catch(() => {}); // It is there already, or the next line says that it is not.
    const own = await isOwn(place);
    if (own === undefined) {
      return false;
    }
    if (own.mode !== 0o700) {
      await chmod(place, 0o700);
    }
    await writeFile(join(place, ".gitignore"), "*\n", { flag: "wx" }).catch(() => {}); // It is there already.
    return true;
  } catch {
    return false;
  }
}

/** The names of the sockets of running apps, and of those that were killed. `undefined`: nobody can say. */
export async function socketsIn(place: string): Promise<readonly string[] | undefined> {
  const status = await lstat(place).catch(() => undefined);
  if (status === undefined) {
    return []; // No app ever ran here.
  }
  if ((await isOwn(place)) === undefined) {
    return undefined;
  }
  const names = await readdir(place).catch(() => undefined);
  const found: string[] = [];
  for (const name of names?.filter((one) => form.test(one)) ?? []) {
    if ((await lstat(join(place, name)).catch(() => undefined))?.isSocket()) {
      found.push(name);
    }
  }
  return names && found.toSorted();
}

/** Whether an app that runs here could have made its socket. Without one, somebody who finds none knows nothing. */
export async function canHaveSocket(appFolder: string): Promise<boolean> {
  const place = placeIn(appFolder);
  if (usablePath(join(place, "00000000.sock")) === undefined) {
    return false;
  }
  const isThere = (await lstat(place).catch(() => undefined)) !== undefined;
  return access(isThere ? place : appFolder, constants.W_OK).then(
    () => true,
    () => false,
  );
}
