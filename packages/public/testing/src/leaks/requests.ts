// What is asked of an action, so that it shows what it knows of another workspace (RFC 33 rules 40, 42 and 44).
import type { CatalogAction } from "@unpublished/contracts";
import { isObject } from "../promises/promises.ts";

/** Who asks. `sample`: the member that the sample of the action gives. */
export type By = "system" | "member" | "sample";

/** The input to send, and which of its settings hold something of the other workspace. */
export interface Changed {
  readonly input: unknown;
  readonly ofOther: readonly string[] | "all";
}
export interface Change {
  /** Tells it apart from the other requests of this action. */
  readonly way: string;
  /** The other workspace asks with its input first. Only then can a value be taken, such as a seat or a unique text. */
  readonly isUsed?: true;
  /** The relation that this one tries, such as `rental.shop`. */
  readonly relation?: string;
  /** `idIn` gives the ID of a new record of the other workspace. */
  make(own: unknown, other: unknown, idIn: (collection: string) => Promise<string>): Promise<Changed>;
}

/** With these settings replaced. A sample can give an input that is no object, and then nothing is replaced. */
function replacingAll(own: unknown, values: readonly (readonly [name: string, value: unknown])[]): Changed {
  const given = values.filter(([, value]) => value !== undefined);
  return isObject(own)
    ? { input: { ...own, ...Object.fromEntries(given) }, ofOther: given.map(([name]) => name) }
    : { input: own, ofOther: [] };
}
const replacing = (own: unknown, name: string, value: unknown) => replacingAll(own, [[name, value]]);
const settingOf = (input: unknown, name: string) => (isObject(input) ? input[name] : undefined);

/** For a new record, its own ID is a setting too: the input leaves it out, and then it gets that of a record that is there. */
export function changesOf({ name: action, source, target, input }: CatalogAction): readonly Change[] {
  const [collection = ""] = action.split(".");
  const ids = Object.entries(input).filter(([, { type }]) => type === "id");
  const values = Object.entries(input).filter(([, { type }]) => type !== "id");
  const texts = values.filter(([, { type }]) => type === "string" || type === "text");
  return [
    ...ids.map(
      ([name, { settings }]): Change => ({
        way: `the ID in ${name}`,
        ...(source === "collection" &&
          name !== target &&
          settings["new"] !== true && { relation: `${collection}.${name}` }),
        async make(own, other, idIn) {
          const id = settingOf(other, name) ?? (await idIn(String(settings["collection"])));
          return replacing(own, name, settings["many"] === true && !Array.isArray(id) ? [id] : id);
        },
      }),
    ),
    ...texts.map(
      ([name]): Change => ({
        way: `the text in ${name}`,
        isUsed: true,
        make: async (own, other) => replacing(own, name, settingOf(other, name)),
      }),
    ),
    // The IDs stay the own ones: with another one, an action often refuses before it looks at a number or a day.
    ...(values.length > texts.length
      ? [
          {
            ...{ way: "the values", isUsed: true as const },
            make: async (own: unknown, other: unknown) =>
              replacingAll(
                own,
                values.map(([name]) => [name, settingOf(other, name)]),
              ),
          },
        ]
      : []),
    { way: "the whole input", make: async (_, other) => ({ input: other, ofOther: "all" }) },
  ];
}

/** With an input of the own workspace alone. */
export const asItIs: Change = { way: "", make: async (own) => ({ input: own, ofOther: [] }) };
