// Names the actions of the app that nobody can use, because no role allows them. The author would hear of it only when
// somebody is refused.
import type { EntryProblem } from "@unpublished/contracts";
import type { Catalog } from "./catalog.ts";
import type { OwnCode } from "./own-code.ts";

interface About {
  readonly catalog: Pick<Catalog, "actions" | "byRoute">;
  readonly own: OwnCode["entries"];
  /** The schema file of each collection of the app, by the name of the collection. */
  readonly schemaFiles: ReadonlyMap<string, string>;
  /** Whether a role of the app or of a plugin allows it. */
  readonly isAllowed: (action: string) => boolean;
}

/**
 * Only the steps of a state and the actions in code: somebody wrote them to be used. That nobody may delete a record can well
 * be meant. An action of a route is named with its route.
 */
export function notesOnUnused({ catalog, own, schemaFiles, isAllowed }: About): readonly EntryProblem[] {
  const unused = catalog.actions.catalog.filter(
    ({ name, owner, source, risk }) =>
      owner === "app" &&
      source !== "collection" &&
      !catalog.byRoute.has(name) &&
      risk !== "forbidden" && // That nobody may do it is said there already.
      !isAllowed(name),
  );
  const [first] = unused;
  if (first === undefined) {
    return [];
  }
  const inCode = new Map(own.filter(({ kind }) => kind === "action").map(({ name, file }) => [name, file]));
  const files = unused.map(({ name }) => inCode.get(name) ?? schemaFiles.get(name.slice(0, name.lastIndexOf("."))));
  return [
    {
      code: "access.unused_action",
      message: `No role allows these actions, so nobody can use them: ${unused.map(({ name }) => name).join(", ")}.`,
      where: [...new Set(files.filter((file) => file !== undefined))],
      fix: `give a role a grant for each, such as allow("${first.name}"), or remove it.`,
    },
  ];
}
