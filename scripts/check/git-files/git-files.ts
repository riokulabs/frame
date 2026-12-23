// What may not be in git, because the other checks would not see it.
import { gitFiles, listFiles } from "../files.ts";
import type { Result } from "../result.ts";

/** Lint and the search for copies pass over what .gitignore names, so such a file may not be in git. */
export function checkIgnoredFiles(folder: string): Result {
  // Only the .gitignore files of the repository count, not the settings of one computer.
  const problems = listFiles(folder, "--cached", "--ignored", "--exclude-per-directory=.gitignore").map(
    (file) =>
      `${file}: this file is in git, but .gitignore names it, so not every check reads it. ` +
      `Change .gitignore, or take the file out of git: git rm --cached ${file}`,
  );
  return { problems, note: "" };
}

/** A link could lead from one package into another, and the import rules see only the path of the link. */
export function checkLinks(folder: string): Result {
  // Git writes "<mode> <hash> <stage>\t<path>", and a symbolic link has the mode 120000.
  const problems = gitFiles(folder, "--stage")
    .filter((entry) => entry.startsWith("120000 "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1))
    .map((file) => `${file}: symbolic links may not be in git (link rule). Put the file itself here, or import it.`);
  return { problems, note: "" };
}
