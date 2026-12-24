// Checks a model that was kept in a file, such as in a migration (RFC 13 rules 74 to 76, RFC 49 rule 21).
import type { Json, JsonPlace } from "@unpublished/contracts";
import { buildModel, findBetween, problemsFrom, type Target, targetsIn } from "../merge/merge.ts";
import type { Collection, Model } from "../model.ts";
import type { SchemaProblem } from "../problem.ts";
import { shownValue } from "../shown.ts";
import { frozen } from "../version.ts";
import { type Difference, differences } from "./differences.ts";
import { isObject } from "./from-model.ts";
import { checkHiddenFields, type HiddenField } from "./hidden-fields.ts";
import { type Entry, placed, readEntries, takenKeys } from "./model-collections.ts";
import { modelPlace } from "./model-place.ts";
import { plainCopy } from "./plain-copy.ts";

export type CheckOutcome =
  | {
      readonly ok: true;
      readonly model: Model;
      readonly further: readonly Collection[];
      readonly hiddenFields: readonly HiddenField[];
    }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] };

const refused = (problems: readonly SchemaProblem[]): CheckOutcome => ({ ok: false, problems });

function problem({ code, place, message, fix }: Difference): SchemaProblem {
  return { code, message, where: [place.length === 0 ? {} : { place: modelPlace(place) }], fix };
}

/**
 * Gives copies of all that nobody can change, or what is wrong. Each step needs that the one before found nothing: the
 * outer form, each collection by itself, what stands between them, what follows from them, and the hidden fields.
 */
export function checkModel(model: unknown, further: unknown, hiddenFields: unknown = []): CheckOutcome {
  const [ofModel, ofFurther, ofHidden] = [plainCopy(model), plainCopy(further), plainCopy(hiddenFields)];
  const outer = [
    ...outerProblems("The model", ofModel, checkOuter),
    ...outerProblems("The list", ofFurther, checkList("further collections")),
    ...outerProblems("The list of hidden fields", ofHidden, checkList("hidden fields")),
  ];
  if (outer.length > 0 || "refused" in ofModel || "refused" in ofFurther || "refused" in ofHidden) {
    return refused(outer.map(problem));
  }
  const whole = ofModel.value as unknown as Model;
  const more = ofFurther.value as unknown as readonly Collection[];
  const entries: Entry[] = [
    ...whole.collections.map((value, at) => ({ isFurther: false, place: ["collections", at], value })),
    ...more.map((value, at) => ({ isFurther: true, place: [at], value })),
  ];
  const { files, missing, problems } = readEntries(entries);
  if (problems.length > 0) {
    return refused(problems);
  }
  const all = files.map(({ file }) => file);
  const targets = new Map<string, Target>([...targetsIn(all), ...missing]);
  const between = problemsFrom([...takenKeys(files), ...findBetween(all, targets)]);
  if (between.length > 0) {
    return refused(between.map((one) => placed(one, entries)));
  }
  const own = files.filter(({ entry }) => !entry.isFurther).map(({ file }) => file);
  // Of a further collection, `pointedAtBy` holds only further ones: nothing in the model can point to it.
  const ownNames = new Set(own.map(({ content }) => content.name));
  const built = buildModel(all, targets).collections.filter(({ name }) => !ownNames.has(name));
  const wrong = [...compareModel(buildModel(own, targets), whole), ...compareCollections(built, more, [])];
  if (wrong.length > 0) {
    return refused(wrong.map(problem));
  }
  const hidden = ofHidden.value as readonly Json[];
  const ofFields = hidden.length === 0 ? [] : checkHiddenFields(hidden, entries);
  return ofFields.length > 0
    ? refused(ofFields)
    : {
        ...{ ok: true, model: frozen(whole), further: frozen(more) },
        hiddenFields: frozen(hidden as unknown as readonly HiddenField[]),
      };
}

const invalid = (place: JsonPlace, message: string, fix: string): Difference => ({
  ...{ code: "schema.invalid_value", place, message, fix },
});

/** `what` begins the message, because a problem of the whole value has no place. */
function outerProblems(what: string, copy: ReturnType<typeof plainCopy>, check: (value: Json) => Difference[]) {
  if (!("refused" in copy)) {
    return check(copy.value);
  }
  const message = `${what} holds something here that is no plain data, or lies too deep.`;
  return [invalid(copy.refused, message, "give what JSON can hold.")];
}

function checkOuter(model: Json): Difference[] {
  if (!isObject(model)) {
    return [invalid([], `The model is ${shownValue(model)}. It has to be an object.`, "give a model.")];
  }
  if (Object.hasOwn(model, "format") && model.format !== 1) {
    const message = `The format is ${shownValue(model.format)}. This version of the framework reads the format 1.`;
    const fix = "write 1, or update the framework.";
    return [{ code: "schema.unsupported_format", place: ["format"], message, fix }];
  }
  if (Array.isArray(model.collections)) {
    return [];
  }
  return Object.hasOwn(model, "collections")
    ? [invalid(["collections"], `${shownValue(model.collections)} is no list of collections.`, "write such a list.")]
    : [
        {
          ...{ code: "schema.missing_key", place: [], fix: 'add "collections".' },
          message: '"collections" is missing. It has to be a list of collections.',
        },
      ];
}

const checkList =
  (what: string) =>
  (list: Json): Difference[] =>
    Array.isArray(list)
      ? []
      : [invalid([], `The ${what} are ${shownValue(list)}. They have to be a list.`, "give a list.")];

type Collections = readonly Collection[];

function compareCollections(built: Collections, given: Collections, place: JsonPlace): Difference[] {
  const wrong = built.findIndex(({ name }, at) => name !== given[at]?.name);
  return wrong === -1
    ? differences(built as unknown as Json, given as unknown as Json, place)
    : [
        invalid(
          [...place, wrong],
          `${shownValue(given[wrong]?.name)} stands here, but ${shownValue(built[wrong]?.name)} comes first.`,
          "sort the collections by their names.",
        ),
      ];
}

/** The hash is compared last: whatever else is wrong would change it too. */
function compareModel(built: Model, given: Model): Difference[] {
  const { collections, hash, ...rest } = built;
  const { collections: givenCollections, hash: givenHash, ...givenRest } = given;
  const found = [
    ...differences(rest as unknown as Json, givenRest as unknown as Json),
    ...compareCollections(collections, givenCollections, ["collections"]),
  ];
  return found.length > 0 ? found : differences({ hash }, givenHash === undefined ? {} : { hash: givenHash });
}
