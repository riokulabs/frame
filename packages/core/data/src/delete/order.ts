// The order in which records leave their tables, so that none goes while another one points to it (RFC 25 rule 20).
import type { Json } from "@unpublished/contracts";
import type { Collection, Field } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { byPlace } from "./reach.ts";

export interface Leaving {
  readonly collection: Collection;
  readonly id: string;
  readonly values: ReadonlyMap<Field, Json>;
}
/** A link that is taken out of its row first. The trash has it all the same. */
export interface Loosened {
  readonly collection: Collection;
  readonly id: string;
  readonly field: Field;
}
export interface Order<One> {
  readonly loosened: readonly Loosened[];
  /** Of those in one step, none points to another one of the same step. */
  readonly steps: readonly (readonly One[])[];
}

interface Link {
  readonly from: string;
  readonly to: string;
  readonly field: Field;
}

export function orderOf<One extends Leaving>(records: readonly One[]): Order<One> {
  const left = new Map(records.map((one) => [one.id, one]));
  const all = records.flatMap((one) => linksOf(one, left));
  // MariaDB lets no record go that points to itself.
  const loosened: Loosened[] = all.filter(isToItself).map((link) => loosenedIn([link], left).one);
  let links = all.filter((link) => !isToItself(link));
  const steps: One[][] = [];
  while (left.size > 0) {
    const pointedAt = new Set(links.map(({ to }) => to));
    const free = [...left.values()].filter(({ id }) => !pointedAt.has(id));
    if (free.length > 0) {
      steps.push(free);
      for (const { id } of free) {
        left.delete(id);
      }
      links = links.filter(({ from }) => left.has(from));
    } else {
      const { link, one } = loosenedIn(circleIn(links), left);
      loosened.push(one);
      links = links.filter((other) => other !== link);
    }
  }
  return { loosened, steps };
}

const isToItself = ({ from, to }: Link) => from === to;

/** Those to a record of the same deletion. */
const linksOf = ({ id: from, values }: Leaving, all: ReadonlyMap<string, Leaving>): readonly Link[] =>
  [...values].flatMap(([field, to]) =>
    field.type === "relation" && typeof to === "string" && all.has(to) ? [{ from, to, field }] : [],
  );

/** Something points to each record that is left, so whoever goes back from one to the next comes round. */
function circleIn(links: readonly Link[]): readonly Link[] {
  const way: Link[] = [];
  const places = new Map<string, number>();
  for (let link = links[0]; link !== undefined; ) {
    const known = places.get(link.to);
    if (known !== undefined) {
      return way.slice(known);
    }
    places.set(link.to, way.length);
    way.push(link);
    const { from } = link;
    link = links.find(({ to }) => to === from);
  }
  throw new TypeError("Records are left that nothing points to.");
}

/** Nobody can create a circle in which no link may be empty. It is left when a relation was made required later. */
function loosenedIn(
  circle: readonly Link[],
  all: ReadonlyMap<string, Leaving>,
): { readonly link: Link; readonly one: Loosened } {
  const link = circle.find(({ field }) => "required" in field && !field.required);
  const one = link && all.get(link.from);
  if (link !== undefined && one !== undefined) {
    return { link, one: { collection: one.collection, id: one.id, field: link.field } };
  }
  const [first] = circle.flatMap(({ from }) => all.get(from) ?? []).sort(byPlace);
  const name = first?.collection.name;
  const message =
    circle.length === 1
      ? `A record of ${name} needs itself. Let it point to another record first.`
      : `A record of ${name} needs another one that needs it too. Let one of them point to another record first.`;
  throw new RaisedDataError("data.in_use", message);
}
