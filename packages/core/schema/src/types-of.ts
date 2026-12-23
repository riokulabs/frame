// The names of an app's collections as a text for TypeScript (RFC 46 rules 6 and 7).
import type { Model } from "./model.ts";

const sdk = "@unpublished/sdk";

/** The text of `.types/app.d.ts`. It depends on the model alone, and not on the order of its files. */
export function typesOf({ collections, core }: Model): string {
  const names = [...collections, ...core].map(({ name }) => name).sort();
  return [
    "// Written from the schema files. Do not edit it: the next start writes it again.",
    `import ${JSON.stringify(sdk)};`,
    `declare module ${JSON.stringify(sdk)} {`,
    "  interface Registry {",
    ...names.map((name) => `    ${JSON.stringify(name)}: unknown;`),
    "  }",
    "}",
    "",
  ].join("\n");
}
