// The names of relations from their other side: which ones need one of their own, and whether a name is free there.
import { isUsedByJavaScript, type JsonPlace } from "@unpublished/contracts";
import { keepsLongName } from "../conditions/conditions.ts";
import { isFieldOfFramework } from "../names/names.ts";
import { listOf, shownValue } from "../shown.ts";
import { type CollectionFile, coreMember, fixIn, type RelationContent } from "./collection-file.ts";
import { type At, compareFiles, type Found } from "./found.ts";

interface WayBack extends At {
  readonly owner: string;
  /** The collection that has the relation. */
  readonly from: CollectionFile;
  readonly field: RelationContent;
  readonly to: CollectionFile;
}

/** Of a relation to a collection that is not there, another check tells. */
export function checkWaysBack(files: readonly CollectionFile[]): Found[] {
  const byName = new Map(files.map((file) => [file.content.name, file]));
  const all = files.flatMap(relationsIn);
  const ways = all.flatMap(({ target, ...way }): WayBack[] => {
    const to = byName.get(target);
    return to === undefined || keepsLongName(way.owner, to.owner) ? [] : [{ ...way, to }];
  });
  const isShort = new Set(ways.map(({ field }) => field));
  const refused = all.filter(
    ({ field, target }) =>
      field.inverse !== undefined && !isShort.has(field) && (byName.has(target) || target === coreMember.name),
  );
  const unnamed = groupsWithoutName(ways);
  const isUnnamed = new Set(unnamed.flat());
  return [
    ...refused.map(cannotHaveOne),
    ...unnamed.map(needsOne),
    ...[...Map.groupBy(ways, ({ to }) => to)].flatMap(([to, some]) =>
      takenNames(
        to,
        some.filter((way) => !isUnnamed.has(way)),
      ),
    ),
  ];
}

const relationsIn = (from: CollectionFile) => {
  const own = from.content.fields.map((field, index) => ({
    ...{ owner: from.owner, file: from, place: ["fields", index] as JsonPlace, field },
  }));
  const added = (from.added?.fields ?? []).map(({ owner, file, place, content }) => ({
    ...{ owner, file, place, field: content },
  }));
  return [...own, ...added].flatMap(({ field, ...where }) =>
    field.type === "relation" ? [{ ...where, field, from, target: field.target }] : [],
  );
};

const nameOf = ({ field, from }: WayBack): string => field.inverse ?? from.content.plural;
const at = ({ file, place }: At, key: string): At => ({ file, place: [...place, key] });
/** Where its name comes from. */
const placeOf = (way: WayBack): At =>
  way.field.inverse === undefined ? { file: way.from, place: ["plural"] } : at(way, "inverse");

const cannotHaveOne = (way: At & { readonly field: RelationContent }): Found => ({
  code: "schema.invalid_value",
  where: [at(way, "inverse")],
  message:
    way.field.target === coreMember.name
      ? 'A relation to a member has no "inverse".'
      : 'A relation of a plugin to a collection that is not its own has no "inverse".',
  fix: fixIn(way.file, "take it out."),
});

/** Two relations of one collection to the same one, both without a name, or one to its own collection. */
const groupsWithoutName = (ways: readonly WayBack[]): WayBack[][] =>
  [
    ...Map.groupBy(
      ways.filter(({ field }) => field.inverse === undefined),
      ({ from, to }) => JSON.stringify([from.content.name, to.content.name]),
    ).values(),
  ].filter(([first, ...others]) => first !== undefined && (others.length > 0 || first.from === first.to));

function needsOne(group: readonly WayBack[]): Found {
  const [first, ...others] = group.toSorted((a, b) => compareFiles(a.file, b.file));
  if (first === undefined) {
    throw new Error("Nobody asks for a name.");
  }
  const { from, to } = first;
  const names = listOf(group.map(({ field }) => field.name));
  const target = shownValue(to.content.name);
  const isOwn = from === to;
  return {
    code: "schema.inverse_needed",
    where: [at(first, "name"), ...others.map((one) => at(one, "name"))],
    message: isOwn
      ? `From the other side, a relation of ${target} to itself has no name yet: ${names}.`
      : `These relations of ${shownValue(from.content.name)} lead to ${target}, and from there they have one name: ${names}.`,
    fix: fixIn(
      first.file,
      isOwn
        ? 'give it an "inverse", such as "inverse": "children".'
        : 'give all but one of them an "inverse", which is the name from the other side.',
    ),
  };
}

/** What stands in the collection already, and what every answer uses. */
function takenNames(to: CollectionFile, ways: readonly WayBack[]): Found[] {
  const fields = [
    ...to.content.fields.map(({ name }, index) => ({ name, at: { file: to, place: ["fields", index, "name"] } as At })),
    ...(to.added?.fields ?? []).map(({ name, file, place }) => ({ name, at: at({ file, place }, "name") })),
  ];
  return [...Map.groupBy(ways, nameOf)].flatMap(([name, same]): Found[] => {
    const field = fields.find((one) => one.name === name);
    const [first, ...others] = [...same.map(placeOf), ...(field === undefined ? [] : [field.at])];
    if (first === undefined) {
      return [];
    }
    const relations = listOf(same.map((way) => `${way.from.content.name}.${way.field.name}`));
    const shown = `${shownValue(name)} is the name of ${relations} from ${shownValue(to.content.name)}`;
    const fix = fixIn(same[0]?.file ?? to, 'give the relation another "inverse".');
    if (isFieldOfFramework(name) || isUsedByJavaScript(name)) {
      const message = `${shown}, and ${isFieldOfFramework(name) ? "the framework" : "JavaScript"} uses it itself.`;
      return [{ code: "schema.reserved_name", where: [first, ...others], message, fix }];
    }
    if (others.length === 0) {
      return [];
    }
    const message =
      field === undefined ? `${shown}. Only one can have it.` : `${shown}, and a field there has it already.`;
    return [{ code: "schema.duplicate_name", where: [first, ...others], message, fix }];
  });
}
