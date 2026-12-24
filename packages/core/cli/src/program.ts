// The name of the program. It is not decided yet, so it stands in one place: the package.json of this package.
import { readFileSync } from "node:fs";

const { bin }: { bin: Record<string, string> } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
export const [program = ""] = Object.keys(bin);
