// Locks an app again and again, in turn with two configurations, until somebody ends it. It says when each round begins.
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { lockApp } from "@unpublished/kernel";

const [, , folder = "", before] = process.argv;
const inApp = (name: string) => join(folder, name);

const isLarge = () =>
  existsSync(inApp("plugins.lock.json")) && readFileSync(inApp("plugins.lock.json"), "utf8").includes('"key": "a"');

// Never the one that is locked already: then nothing would be written.
for (let next = isLarge() ? "small" : "large"; ; next = next === "small" ? "large" : "small") {
  copyFileSync(inApp(`${next}.json`), inApp("next.json"));
  renameSync(inApp("next.json"), inApp("app.config.json")); // Whole at every moment: only the lock file is tested.
  if (before === "no lock file") {
    rmSync(inApp("plugins.lock.json"), { force: true });
  }
  writeSync(1, "round\n");
  const outcome = await lockApp(folder);
  if (!outcome.ok) {
    throw new Error(JSON.stringify(outcome));
  }
}
