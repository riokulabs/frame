// The tests of an app inside other servers, in tests/servers/. Hono, Express and Next.js are installed only there, by a part
// of CI of their own. So no type check of `check` reads that folder, and nothing outside of it may import from it.
import { type Import, isCode, relativeTarget } from "../source.ts";
import { checkStrict } from "./comparison.ts";

const folder = "tests/servers";
export const serverTestManifest = `${folder}/package.json`;
const settingsFile = `${folder}/tsconfig.json`;
/** The files of the folder that are no code, and that these checks read. */
export const serverTestSettings = [serverTestManifest, settingsFile];

export const inServerTests = (path: string) => path.startsWith(`${folder}/`);

/** Why this file may not reach what it names. For every file of the repository. */
export function checkReachOfServers({ file, from = "" }: Import): string | undefined {
  const target = relativeTarget(file, from);
  return target !== undefined && (target === folder || inServerTests(target)) && !inServerTests(file)
    ? `"${from}" goes into ${folder}/ (server test rule). What stands there needs packages that only its own tests install.`
    : undefined;
}

/** `json` reads one of the files. */
export const checkServerTests = (
  files: Readonly<Record<string, string>>,
  json: (file: string) => Record<string, unknown>,
): string[] =>
  Object.keys(files).some((file) => inServerTests(file) && isCode(file)) || files[settingsFile] !== undefined
    ? checkStrict(settingsFile, files, json)
    : [];
