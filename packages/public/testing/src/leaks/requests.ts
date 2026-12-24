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
  /** The other workspace asks with its input first. Only then can a text be there already that has to be unique. */
  readonly isUsed?: true;
  /** The relation that this one tries, such as `rental.shop`. */
  readonly relation?: string;
  /** `idIn` gives the ID of a new record of the other workspace. */
  make(own: unknown, other: unknown, idIn: (collection: string) => Promise<string>): Promise<Changed>;
}

/** With one setting replaced. A sample can give an input that is no object, and then nothing is replaced. */
const replacing = (own: unknown, name: string, value: unknown): Changed =>
  isObject(own) && value !== undefined
    ? { input: { ...own, [name]: value }, ofOther: [name] }
    : { input: own, ofOther: [] };
const settingOf = (input: unknown, name: string) => (isObject(input) ? input[name] : undefined);

export function changesOf({ name: action, source, target, input }: CatalogAction): readonly Change[] {
  const [collection = ""] = action.split(".");
  const ids = Object.entries(input).filter(([, { type }]) => type === "id");
  const texts = Object.entries(input).filter(([, { type }]) => type === "string" || type === "text");
  const isCreating = source === "collection" && action === `${collection}.create`;
  return [
    ...ids.map(
      ([name, { settings }]): Change => ({
        way: `the ID in ${name}`,
        ...(source === "collection" && name !== target && { relation: `${collection}.${name}` }),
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
    { way: "the whole input", make: async (_, other) => ({ input: other, ofOther: "all" }) },
    ...(isCreating
      ? [
          {
            way: "the ID of a record that is there",
            make: async (own: unknown, _: unknown, idIn: (from: string) => Promise<string>) =>
              replacing(own, "id", await idIn(collection)),
          },
        ]
      : []),
  ];
}

/** With an input of the own workspace alone. */
export const asItIs: Change = { way: "", make: async (own) => ({ input: own, ofOther: [] }) };
