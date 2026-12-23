// Checks what only a field for files has (RFC 13 rules 80 and 82 to 84). The form of its settings: see field-types.ts.
import type { JsonPlace } from "@unpublished/contracts";
import type { FieldEntry } from "./field.ts";
import { checkEntriesAt, checkValueAt, fileKind, pictureKinds, type Setting, wholeNumber } from "./field-types.ts";
import type { FileCheck, Keys } from "./file-check.ts";
import { checkName, formOf } from "./names.ts";
import { type Entry, entriesIn, objectsIn, refuseReserved, sameAt } from "./transitions.ts";

const points = wholeNumber(1, 10_000);
const lengths: Readonly<Record<string, Setting>> = { width: points, height: points };
const ofSize: Keys = {
  needed: { name: formOf("field"), width: points.allowed, height: points.allowed },
  optional: {},
};

/** `usable` are the settings with the right form. What is wrong inside of one is not compared with another one. */
export function checkFileField(file: FileCheck, { place, value }: FieldEntry, usable: ReadonlySet<string>): void {
  const refuse = (key: string, message: string, fix: string) =>
    file.refuse("schema.invalid_value", [[...place, key]], message, fix);
  const hasRightKinds = usable.has("kinds") && checkEntriesAt(file, [...place, "kinds"], value.kinds, fileKind);
  const hasRightSizes =
    usable.has("sizes") && checkSizes(file, entriesIn(file, { place: [...place, "sizes"], value: value.sizes }, 1, ""));
  const kinds = hasRightKinds ? (value.kinds as string[]) : [];
  const pictures = pictureKinds.map((kind) => `"${kind}"`).join(", ");
  if (hasRightKinds && hasRightSizes && !kinds.some((kind) => pictureKinds.includes(kind))) {
    refuse(
      "sizes",
      `Sizes are made only of pictures, and "kinds" has none of these: ${pictures}.`,
      'add one to "kinds", or take the sizes out.',
    );
  }
  if (usable.has("public") && value.public === true) {
    if (!Object.hasOwn(value, "sizes")) {
      refuse("public", 'true cannot stand here: a field that is public needs "sizes".', 'add "sizes", or write false.');
    } else if (!kinds.every((kind) => pictureKinds.includes(kind))) {
      const message = `true cannot stand here: "kinds" has more than pictures, which are ${pictures}.`;
      refuse("public", message, 'take the others out of "kinds", or write false.');
    }
  }
}

/** Whether all of them are right. */
function checkSizes(file: FileCheck, entries: readonly Entry[]): boolean {
  const sizes = objectsIn(file, entries, 'size. A size is an object with "name", "width" and "height"');
  refuseReserved(file, sizes, "name", "field");
  for (const [first, ...others] of sameAt(file, sizes, "name")) {
    if (first !== undefined) {
      const nameOf = ({ place }: Entry): JsonPlace => [...place, "name"];
      const message = `${others.length + 1} sizes of this field have the same name.`;
      file.refuse("schema.invalid_value", [nameOf(first), ...others.map(nameOf)], message, "give each its own name.");
    }
  }
  for (const { place, value } of sizes) {
    for (const key of file.keysOf(place, value, ofSize)) {
      const setting = lengths[key];
      if (setting === undefined) {
        checkName(file, [...place, key], "field", value[key]);
      } else {
        checkValueAt(file, [...place, key], value[key], setting);
      }
    }
  }
  const isRight = ({ place, value }: (typeof sizes)[number]) =>
    [...Object.keys(ofSize.needed), ...Object.keys(value)].every(
      (key) => Object.hasOwn(value, key) && !file.isClosed([...place, key]),
    );
  return sizes.length === entries.length && sizes.every(isRight);
}
