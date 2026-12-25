// The name of the program and its version. They stand in one place: the package.json of this package.
import { readFileSync } from "node:fs";

const { bin, version }: { bin: Record<string, string>; version: string } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
export const [program = ""] = Object.keys(bin);
export { version };
