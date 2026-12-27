// Whether the pages in site/reference/ say what the code does. It needs the built packages.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { explain, type Result } from "../check/result.ts";
import { listsIn } from "./from-code.ts";
import { type Made, makePages, type Texts } from "./pages.ts";

export const pagesFolder = "site/reference";

export async function makeReference(root: string): Promise<Made> {
  const textOf = (name: keyof Texts) => readFileSync(join(root, `scripts/reference/texts/${name}.md`), "utf8");
  const texts = {
    ...{ settings: textOf("settings"), commands: textOf("commands") },
    ...{ events: textOf("events"), types: textOf("types") },
  };
  return makePages(await listsIn(root), texts);
}

export async function checkReference(root: string): Promise<Result> {
  try {
    const { pages, problems } = await makeReference(root);
    return { problems: [...problems, ...oldPages(root, pages)], note: `${pages.size} pages` };
  } catch (error) {
    return { problems: [`cannot read the lists: ${explain(error)}`], note: "" };
  }
}

export const oldPages = (root: string, pages: Made["pages"]): string[] =>
  [...pages]
    .filter(([path, page]) => {
      const file = join(root, pagesFolder, path);
      return !existsSync(file) || readFileSync(file, "utf8") !== page;
    })
    .map(
      ([path]) => `${pagesFolder}/${path} is not what the code says. Write it anew: node scripts/reference/write.ts`,
    );
