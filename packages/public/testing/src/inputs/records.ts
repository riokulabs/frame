// Makes inputs and records that fit their definition (RFC 33 rule 24).
import type { CatalogAction, CatalogField } from "@unpublished/contracts";
import type { TestWorkspace } from "../app/app.ts";
import { validValues } from "./values.ts";

/** Whose values these are. No value of one side is one of the other, but for types with too few values. */
export type Side = "Acme" | "Birch";

/** There is no input. `why` says more when it is not the definition alone. */
export class NoInput extends Error {
  readonly why: string;
  constructor(why = "no input") {
    super(why);
    this.why = why;
  }
}

export interface Records {
  /** A new record of this collection, in which each field has a value. Gives its ID, or throws `NoInput`. */
  make(collection: string): Promise<string>;
  /** For this action. `needed`: only the settings that are required. Throws `NoInput`. */
  inputFor(action: CatalogAction, needed?: "needed"): Promise<Readonly<Record<string, unknown>>>;
  /** This action succeeded. If it deletes records, no later input points to one that was made before. */
  done(action: string): void;
}

type Fields = CatalogAction["input"];
type Create = (collection: string) => CatalogAction | undefined;
/** The one of the framework (RFC 50). It has no action to create it. */
const member = "core.member";

const targetOf = ({ type, settings }: CatalogField): string | undefined =>
  type === "id" ? String(settings["collection"]) : undefined;

/** The collections of which a record can be made: their required relations end somewhere. */
function makeableIn(createOf: Create): (collection: string) => boolean {
  const known = new Map<string, boolean>([[member, true]]);
  const canMake = (collection: string): boolean => {
    const before = known.get(collection);
    if (before !== undefined) {
      return before;
    }
    known.set(collection, false); // Whoever comes here again on the way went round in a circle.
    const create = createOf(collection);
    const makes =
      create !== undefined && Object.values(create.input).every((field) => !field.required || hasValue(field));
    known.set(collection, makes);
    return makes;
  };
  const hasValue = (field: CatalogField) => {
    const target = targetOf(field);
    return target === undefined ? field.type !== "file" : canMake(target);
  };
  return canMake;
}

/** Gives the ID for a field that points to this collection, or nothing to leave the field out. */
type Link = (name: string, target: string, field: CatalogField) => Promise<string | undefined>;
interface Turn {
  /** Which input of its workspace it is for, counted from 0. */
  readonly at: number;
  readonly side: Side;
}

/** Acme has every other value, and Birch those between. */
function ownValue({ type, settings }: CatalogField, { at, side }: Turn): unknown {
  const shape = { ...settings, type } as Parameters<typeof validValues>[0];
  const values = validValues(shape, 2 * (at + 1));
  const own = values.filter((_, place) => place % 2 === (side === "Acme" ? 0 : 1));
  const from = own.length > 0 ? own : values;
  return from[at % from.length];
}

async function valuesFor(fields: Fields, turn: Turn, link: Link): Promise<Readonly<Record<string, unknown>>> {
  const values: [name: string, value: unknown][] = [];
  for (const [name, field] of Object.entries(fields)) {
    if (field.settings["new"] === true) {
      continue; // The framework chooses the ID. That of a record made for it would be taken.
    }
    const target = targetOf(field);
    if (target !== undefined) {
      const id = await link(name, target, field);
      if (id !== undefined) {
        values.push([name, field.settings["many"] === true ? [id] : id]);
      }
    } else if (field.type !== "file") {
      values.push([name, ownValue(field, turn)]);
    } else if (field.required) {
      throw new NoInput();
    }
  }
  return Object.fromEntries(values);
}

export function recordsOf(catalog: readonly CatalogAction[], workspace: TestWorkspace, side: Side = "Acme"): Records {
  const actions = new Map(catalog.map((action) => [action.name, action]));
  const createOf: Create = (collection) => actions.get(`${collection}.create`);
  const canMake = makeableIn(createOf);
  const made = new Map<string, string[]>();
  /** By the ID of a record. An action that changes it asks which version was seen. */
  const versions = new Map<string, unknown>();
  /** Which relation points to which record already. One that has to be unique can do that only once. */
  const linked = new Set<string>();
  let count = 0;
  const nextTurn = (): Turn => {
    count += 1;
    return { at: count - 1, side };
  };

  async function make(collection: string, way: readonly string[]): Promise<string> {
    if (collection === member) {
      const { member: id } = await workspace.member({ roles: [], name: `${side} ${nextTurn().at + 1}` });
      return keep(collection, id);
    }
    const create = createOf(collection);
    if (create === undefined || !canMake(collection)) {
      throw new NoInput();
    }
    const input = await valuesFor(create.input, nextTurn(), (name, target, field) =>
      linkTo(`${create.name}.${name}`, target, field, [...way, collection]),
    );
    const answer = await workspace.system.tryRun(create.name, input);
    if (!answer.ok) {
      throw new NoInput(`no input: ${create.name} gives ${answer.code}`);
    }
    const id = keep(collection, answer.output["id"]);
    versions.set(id, answer.output["version"]);
    return id;
  }

  function keep(collection: string, id: unknown): string {
    if (typeof id !== "string") {
      throw new NoInput(`no input: a new record of ${collection} has no ID`);
    }
    made.set(collection, [...(made.get(collection) ?? []), id]);
    return id;
  }

  /** Only a record that is deleted can be restored. */
  async function putAway(id: string, collection: string): Promise<void> {
    const name = `${collection}.delete`;
    const answer = await workspace.system.tryRun(name, { id });
    if (!answer.ok) {
      throw new NoInput(`no input: ${name} gives ${answer.code}`);
    }
    made.clear();
  }

  /** Takes a record that is there already, so that collections which point to each other need only a few. */
  async function linkTo(relation: string, target: string, { required }: CatalogField, way: readonly string[]) {
    const isFree = (one: string) => !linked.has(`${relation} ${one}`);
    const there = made.get(target)?.find(isFree);
    if (there === undefined && !required && (way.includes(target) || !canMake(target))) {
      return undefined;
    }
    const id = there ?? (await make(target, way));
    linked.add(`${relation} ${id}`);
    return id;
  }

  return {
    make: (collection) => make(collection, []),
    done(action) {
      if ((actions.get(action)?.deletes.length ?? 0) > 0) {
        made.clear(); // Nobody says which records went along.
      }
    },
    async inputFor({ input, target: record, takesVersion, source, restores }, needed) {
      const fields = Object.entries(input).filter(([, { required }]) => needed === undefined || required);
      const values = await valuesFor(Object.fromEntries(fields), nextTurn(), async (_, target, { required }) =>
        required || canMake(target) ? make(target, []) : undefined,
      );
      const target = record === undefined ? undefined : input[record];
      if (source === "collection" && restores.length > 0 && record !== undefined && target !== undefined) {
        await putAway(String(values[record]), String(targetOf(target)));
      }
      const version = takesVersion && record !== undefined ? versions.get(String(values[record])) : undefined;
      return version === undefined ? values : { ...values, version };
    },
  };
}
