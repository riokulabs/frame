// Plain JavaScript, so that an older Node.js can run it and say what is wrong.
import { readFileSync } from "node:fs";

const needed = readFileSync(new URL("../../.node-version", import.meta.url), "utf8").trim();
const parts = (/** @type {string} */ version) => version.split(".").map(Number);
const [major = 0, minor = 0, patch = 0] = parts(needed);
const [thisMajor = 0, thisMinor = 0, thisPatch = 0] = parts(process.versions.node);

if (thisMajor !== major || thisMinor < minor || (thisMinor === minor && thisPatch < patch)) {
  console.error(
    `This is Node.js ${process.versions.node}. This repository needs ${needed}, or a later ${major}.x. ` +
      `Install it, for example with: nvm install ${needed}`,
  );
  process.exit(1);
}
