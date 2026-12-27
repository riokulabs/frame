// Locks an app with the other one of two configurations, and stands still at one step of writing the lock file, until somebody
// ends it. It says when it is there. So each end hits that step, however fast the computer is.
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { lockApp } from "@unpublished/kernel";

const [, , folder = "", before, step] = process.argv;
const inApp = (name: string) => join(folder, name);

function standStillAt(name: string): void {
  if (name === step) {
    writeSync(1, "here\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
}

const unfinished = () => readdirSync(folder).filter((name) => name.endsWith(".tmp"));
/** Those of processes that were ended before. */
const older = unfinished();

/** The lock file is written through a file handle, and these are its steps. */
async function watchFileHandles(): Promise<void> {
  const some = await open(inApp("app.config.json"));
  const handle = Object.getPrototypeOf(some) as FileHandle;
  await some.close();
  const { writeFile, sync } = handle;
  handle.writeFile = async function (this: FileHandle, text: string) {
    standStillAt("opened");
    if (step === "half written") {
      await writeFile.call(this, text.slice(0, text.length / 2));
      standStillAt("half written");
    }
    await writeFile.call(this, text);
    standStillAt("written");
  };
  handle.sync = async function (this: FileHandle) {
    await sync.call(this);
    if (step === "rename fails") {
      for (const name of unfinished().filter((one) => !older.includes(one))) {
        rmSync(inApp(name));
      }
    }
    standStillAt("on the disk");
  };
}

const isLarge =
  existsSync(inApp("plugins.lock.json")) && readFileSync(inApp("plugins.lock.json"), "utf8").includes('"key": "a"');
// Never the one that is locked already: then nothing would be written.
copyFileSync(inApp(isLarge ? "small.json" : "large.json"), inApp("next.json"));
renameSync(inApp("next.json"), inApp("app.config.json")); // Whole at every moment: only the lock file is tested.
if (before === "no lock file") {
  rmSync(inApp("plugins.lock.json"), { force: true });
}
await watchFileHandles();
const outcome = await lockApp(folder);
if (!outcome.ok && outcome.problems.every(({ code }) => code === "app.lock_not_written")) {
  standStillAt("rename fails");
}
if (!outcome.ok) {
  throw new Error(JSON.stringify(outcome));
}
standStillAt("renamed");
throw new Error(`The lock file was written without the step "${step}".`);
