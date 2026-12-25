// What comes into a route: the parts of its address, what stands behind the `?`, and the body. Each is checked before any
// code of the route runs. It comes from strangers, so no refusal holds a value.
import { inputChecker } from "@unpublished/actions";
import { type CatalogField, type Failure, type StandardSchema, safeText } from "@unpublished/contracts";
import { RouteRefusal } from "./answer.ts";

/** The types of the framework, or a schema of another library. */
export type InputForm =
  | { readonly fields: Readonly<Record<string, CatalogField>> }
  | { readonly schema: StandardSchema; readonly isUnchecked?: true };

export type InputPlace = "params" | "query" | "body";
export type QueryPart = readonly [name: string, value: string];
type Faults = NonNullable<Failure["faults"]>;

const mostFaults = 20;
const longestName = 100;
const wrong: Readonly<Record<InputPlace, string>> = {
  params: "A part of this address is wrong.",
  query: "What stands behind the ? of this address is wrong.",
  body: "The body is not what is needed here.",
};

/** Names some of the faults. `hasMore` if there are others that do not even stand in `faults`. */
function refusal(place: InputPlace, faults: Faults, hasMore = false): RouteRefusal {
  const more = hasMore || faults.length > mostFaults;
  const failure = { code: "input.invalid", message: wrong[place], faults: faults.slice(0, mostFaults) } as const;
  return new RouteRefusal({ ...failure, ...(more && { more }) });
}

/** Throws a `RouteRefusal` that names each field that is wrong. */
export async function checkedInput(place: InputPlace, form: InputForm, given: unknown): Promise<unknown> {
  return "schema" in form ? checkedBySchema(place, form.schema, given) : checkedByTypes(place, form.fields, given);
}

function checkedByTypes(place: InputPlace, input: Readonly<Record<string, CatalogField>>, given: unknown): object {
  const checked = inputChecker([{ name: place, input, source: "code", takesVersion: false }])(place, given);
  if (checked.ok) {
    return Object.freeze(checked.values);
  }
  const { faults, more } = checked.code === "input.invalid" ? checked : { faults: [], more: false };
  throw refusal(
    place,
    faults.map(({ field, message }) =>
      field === undefined
        ? { field: "", expected: "an object with the fields of this route" }
        : { field, expected: message.replace(/^Expected: (.*)\.$/su, "$1") },
    ),
    more,
  );
}

/** What the library says may repeat what was sent, so nothing of it is passed on. */
async function checkedBySchema(place: InputPlace, schema: StandardSchema, given: unknown): Promise<unknown> {
  const result = await schema["~standard"].validate(given);
  if (result.issues === undefined) {
    return result.value;
  }
  const fields = result.issues.map(({ path = [] }) =>
    path.map((part) => String(typeof part === "object" ? part.key : part)).join("."),
  );
  const named = [...new Set(fields.map((field) => field && safeText(field.slice(0, longestName))))];
  throw refusal(
    place,
    named.map((field) => ({ field, expected: "another value" })),
  );
}

const numberForm = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

/** In an address everything is a text. One that is no value of the type stays a text, and the check refuses it. */
function valueIn(type: CatalogField["type"] | undefined, text: string): unknown {
  if (type === "integer" || type === "float" || type === "number") {
    return numberForm.test(text) ? Number(text) : text;
  }
  if (type === "boolean") {
    return text === "true" ? true : text === "false" ? false : text;
  }
  return text;
}

const typedIn = (fields: Readonly<Record<string, CatalogField>>, [name, text]: QueryPart) =>
  [name, valueIn(Object.hasOwn(fields, name) ? fields[name]?.type : undefined, text)] as const;

/** A part of the address without a field is the text that stands there. */
export async function checkedAddress(form: InputForm, parts: ReadonlyMap<string, string>): Promise<unknown> {
  if ("schema" in form) {
    return checkedInput("params", form, Object.fromEntries(parts));
  }
  const { fields } = form;
  const [named, others] = [new Map<string, unknown>(), new Map<string, unknown>()];
  for (const part of parts) {
    const [name, value] = typedIn(fields, part);
    (Object.hasOwn(fields, name) ? named : others).set(name, value);
  }
  const checked = checkedByTypes("params", fields, Object.fromEntries(named));
  return Object.freeze({ ...Object.fromEntries(others), ...checked });
}

export interface QueryRules {
  readonly form: InputForm | undefined;
  /** Values that the route does not name are left out, and are no mistake. */
  readonly ignoresOthers: boolean;
}

/** For a schema of another library, a name that stands several times has a list. */
export async function checkedQuery({ form, ignoresOthers }: QueryRules, sent: readonly QueryPart[]): Promise<unknown> {
  if (form !== undefined && "schema" in form) {
    const texts = [...Map.groupBy(sent, ([name]) => name)].map(([name, all]) => {
      const values = all.map(([, value]) => value);
      return [name, values.length === 1 ? values[0] : values] as const;
    });
    return checkedInput("query", form, Object.fromEntries(texts));
  }
  const fields = form?.fields ?? {};
  const meant = ignoresOthers ? sent.filter(([name]) => Object.hasOwn(fields, name)) : sent;
  const names = meant.map(([name]) => name);
  const twice = [
    ...new Set(names.filter((name, index) => Object.hasOwn(fields, name) && names.indexOf(name) !== index)),
  ];
  if (twice.length > 0) {
    throw refusal(
      "query",
      twice.map((field) => ({ field, expected: "this only once" })),
    );
  }
  const checked = checkedByTypes("query", fields, Object.fromEntries(meant.map((part) => typedIn(fields, part))));
  return form === undefined ? undefined : checked;
}
