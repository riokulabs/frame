// The parts of an address that a route names, each checked and with its type.
import type { CatalogField } from "@unpublished/contracts";
import { checkValue, type ValueShape } from "@unpublished/schema";
import { RouteRefusal } from "./answer.ts";

const numberForm = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

/** In an address everything is a text. One that is no value of the type stays a text, and the check refuses it. */
function valueIn(type: CatalogField["type"], text: string): unknown {
  if (type === "integer" || type === "float") {
    return numberForm.test(text) ? Number(text) : text;
  }
  if (type === "boolean") {
    return text === "true" ? true : text === "false" ? false : text;
  }
  return text;
}

/** Throws a `RouteRefusal` that names each part that is wrong, and never what was sent. */
export function addressValuesFrom(
  fields: Readonly<Record<string, CatalogField>>,
  parts: ReadonlyMap<string, string>,
): Readonly<Record<string, unknown>> {
  const values: [name: string, value: unknown][] = [];
  const faults: { field: string; expected: string }[] = [];
  for (const [name, text] of parts) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (field === undefined) {
      values.push([name, text]);
      continue;
    }
    const shape = { ...field.settings, type: field.type } as ValueShape;
    const checked = checkValue(shape, valueIn(field.type, text));
    if (checked.ok) {
      values.push([name, checked.value]);
    } else {
      faults.push(...checked.faults.map((expected) => ({ field: name, expected })));
    }
  }
  if (faults.length > 0) {
    const message = `This address has a wrong part: ${[...new Set(faults.map(({ field }) => field))].join(", ")}.`;
    throw new RouteRefusal({ code: "input.invalid", message, faults });
  }
  return Object.freeze(Object.fromEntries(values));
}
