// What a report must not show (RFC 33 rule 47).
import { readFileSync } from "node:fs";
import { join } from "node:path";

const readOr = (file: string): string => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** The secrets to which the settings of the app point, in its configuration and in the variables. */
export function secretsOf(app: string, environment: NodeJS.ProcessEnv): readonly string[] {
  const given = Object.entries(environment).flatMap(([name, value = ""]) => (name.startsWith("APP__") ? [value] : []));
  const inFile = [...readOr(join(app, "app.config.json")).matchAll(/"((?:env|file):[^"]+)"/g)].map(
    ([, one = ""]) => one,
  );
  return [...given, ...inFile].flatMap((one) => {
    const place = one.slice(one.indexOf(":") + 1);
    const secret = one.startsWith("env:")
      ? (environment[place] ?? "")
      : one.startsWith("file:")
        ? readOr(place).replace(/\r?\n$/, "")
        : "";
    return secret === "" ? [] : [secret];
  });
}
