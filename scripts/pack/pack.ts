// `node scripts/pack/pack.ts`: writes the packages that people will install to the folder "packed", which Git ignores.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { packAll } from "./pack-all.ts";
import { root } from "./sources.ts";

const out = join(root, "packed");
rmSync(out, { recursive: true, force: true });
const { problems } = await packAll(out);
for (const problem of problems) {
  console.error(problem);
}
console.log(problems.length === 0 ? "The packages are in packed/." : "These packages are not right.");
process.exitCode = problems.length === 0 ? 0 : 1;
