// The folder in which the code of a migration runs. It has the code and as much of the framework as the code may import, all as
// copies. So a link that somebody put into the framework leads nowhere, and the code stays as it was when it was read.
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The name under which an app imports the framework. */
const framework = "@unpublished/sdk";

export interface CodeFolder {
  readonly path: string;
  /** The code of the migration. */
  readonly code: string;
  /** The same files that the code gets, so that both have the same classes. */
  readonly contracts: string;
  remove(): void;
}

/** Only this account can open the folder. */
export function codeFolder(text: string): CodeFolder {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "migration-code-")));
  const remove = () => rmSync(path, { recursive: true, force: true });
  try {
    const inside = join(path, "node_modules", framework);
    const contracts = join(inside, "contracts", copyContracts(join(inside, "contracts")));
    const settings = { type: "module", exports: "./index.js" };
    writeFileSync(join(inside, "package.json"), JSON.stringify({ name: framework, ...settings }));
    const entry = `./${relative(inside, contracts)}`;
    writeFileSync(
      join(inside, "index.js"),
      `export { changeRecords, Decimal, Money } from ${JSON.stringify(entry)};\n`,
    );
    writeFileSync(join(path, "package.json"), JSON.stringify({ type: "module" }));
    const code = join(path, "next.ts");
    writeFileSync(code, text);
    return { path, code, contracts, remove };
  } catch (error) {
    remove();
    throw error;
  }
}

/** Only ordinary files. Gives the name of the one that is imported. */
function copyContracts(to: string): string {
  const entry = realpathSync(fileURLToPath(import.meta.resolve("@unpublished/contracts")));
  const from = dirname(entry);
  for (const one of readdirSync(from, { recursive: true, withFileTypes: true })) {
    if (one.isFile() && extname(one.name) === extname(entry)) {
      const target = join(to, relative(from, one.parentPath), one.name);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(one.parentPath, one.name), target);
    }
  }
  return relative(from, entry);
}
