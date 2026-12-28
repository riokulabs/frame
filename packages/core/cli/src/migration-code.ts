// The code of a migration, for `migrate plan` and `migrate finish`: what it works out, its types, and who would see more by it.
import { safeText } from "@unpublished/contracts";
import {
  beginCode,
  describeCode,
  describePlannedCode,
  type Migration,
  readHistory,
  storedCollections,
  type WorkedOutBy,
  writeUnfinishedTypes,
} from "@unpublished/database";
import { typesOfMigration } from "@unpublished/schema";
import { type CliProblem, type Shown, shown } from "./answer.ts";
import { forAppCode, has, inChild, isProblems } from "./child.ts";

type Readers = { warnings: Shown[] };
const isReaders = (value: unknown): value is Readers => has(value, { warnings: isProblems });
const patience = 60_000;

/** Such as `customer.fullName from first, last`. */
const inWords = ({ collection, field, from }: WorkedOutBy) =>
  `${safeText(collection.name)}.${safeText(field.name)} from ${from.map(({ name }) => safeText(name)).join(", ")}`;

export interface CodeShown {
  readonly workedOut: string[];
  readonly warnings: Shown[];
}

/** Loads the app in a process of its own, only if there is code. If that fails, nobody has looked, and a warning says so. */
export async function showCode(folder: string, workedOut: readonly WorkedOutBy[]): Promise<CodeShown> {
  if (workedOut.length === 0) {
    return { workedOut: [], warnings: [] };
  }
  const answer = await inChild({
    module: new URL("./commands/readers-in-child.js", import.meta.url),
    folder,
    given: JSON.stringify(workedOut),
    patience,
    environment: forAppCode(),
    isResult: isReaders,
  });
  const notLooked: CliProblem = {
    code: "access.wider_field",
    where: ["access/"],
    message: "The app could not be loaded, so nobody has looked whether a role sees more by this code than before.",
    fix: "correct the problems of the app, and look again.",
  };
  const warnings =
    answer.ok && answer.result !== null ? answer.result.warnings : [notLooked, ...answer.problems].map(shown);
  return { workedOut: workedOut.map(inWords), warnings };
}

/**
 * Writes the types for the code of a plan, and with `collection` the beginning of the code. Then says what the code works out, or what is
 * wrong with it. Without code, it writes nothing.
 */
export async function lookAtPlannedCode(folder: string, migration: Migration | undefined, collection?: string) {
  const read = await readHistory(folder);
  if (!read.ok) {
    return { problems: read.problems };
  }
  const { finished, nextCode } = read.history;
  const before = finished.at(-1)?.migration;
  const old = before === undefined ? [] : storedCollections(before);
  const writeTypes = (after: Migration) => writeUnfinishedTypes(folder, typesOfMigration(old, after.model.collections));
  if (collection !== undefined) {
    const beginning = beginningOf(migration, old, collection);
    if ("problem" in beginning) {
      return { problems: [beginning.problem] };
    }
    await writeTypes(beginning.migration);
    // It has nothing in it yet that could be looked at.
    return (await beginCode(folder, beginning.text)) ? { begun: "migrations/next.ts" } : { problems: [codeIsThere] };
  }
  if (migration !== undefined && nextCode !== undefined) {
    await writeTypes(migration);
  }
  const planned = await describePlannedCode(folder, describeCode);
  return planned.ok ? planned : { problems: planned.problems };
}

const codeIsThere: CliProblem = {
  code: "cli.file_exists",
  where: ["migrations/next.ts"],
  message: "This migration has code already.",
  fix: "go on in that file, or take it away first.",
};

const nothingToBegin = (name: string): CliProblem => ({
  code: "cli.invalid_value",
  where: ["command line: --code"],
  message: `This plan adds no field to a collection ${safeText(name)} that was there before.`,
  fix: "name a collection that gets a new field, and that can have records already.",
});

function beginningOf(
  migration: Migration | undefined,
  old: ReturnType<typeof storedCollections>,
  name: string,
): { readonly text: string; readonly migration: Migration } | { readonly problem: CliProblem } {
  const was = old.find((one) => one.name === name);
  const now = migration?.model.collections.find((one) => one.name === name);
  const added = now?.fields.filter(({ owner, id }) =>
    migration?.changes.some(
      ({ change, collection, field, part }) =>
        change === "add" &&
        part === undefined &&
        collection.owner === now.owner &&
        collection.id === now.id &&
        field?.owner === owner &&
        field.id === id,
    ),
  );
  if (migration === undefined || was === undefined || added === undefined || added.length === 0) {
    return { problem: nothingToBegin(name) };
  }
  const listOf = (names: readonly string[]) => `[${names.map((one) => JSON.stringify(one)).join(", ")}]`;
  const results = added.map((field) => `${JSON.stringify(field.name)}: null`).join(", ");
  const text = `import { changeRecords } from "@unpublished/sdk";
import type { After, Before } from "./next.types.ts";

// Name in "from" what is read, and give a value for each field in "to". It is called for one record after the other.
export default changeRecords<Before, After>()(${JSON.stringify(name)}, {
  from: ${listOf(was.fields.slice(0, 1).map((field) => field.name))},
  to: ${listOf(added.map((field) => field.name))},
  change(record) {
    return { ${results} };
  },
});
`;
  return { text, migration };
}
