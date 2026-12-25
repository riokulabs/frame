// Notes what the functions that define something give, so that whoever loads files finds what nobody handed over.

export interface Notes<T> {
  /** Notes each one from now on, until the function that it gives is called. */
  watch(): () => readonly T[];
  noted<One extends T>(one: One): One;
}

export function makeNotes<T>(): Notes<T> {
  const watchers = new Set<T[]>();
  return {
    watch() {
      const made: T[] = [];
      watchers.add(made);
      return () => {
        watchers.delete(made);
        return made;
      };
    },
    noted(one) {
      for (const made of watchers) {
        made.push(one);
      }
      return one;
    },
  };
}

/** What `defineAction`, `defineHook`, `defineJob` or `route` gave. Nobody has checked it yet. */
export interface Defined {
  readonly kind: "action" | "hook" | "job" | "route";
  readonly definition: object;
  /** The name of an action or a job, the ID of a hook, or the address of a route. */
  readonly name: unknown;
}
const definitions = makeNotes<Defined>();
/**
 * So whoever loads the files of an app or a plugin finds a definition that nobody handed over: a hook that is lost
 * without a word leaves open what it should protect.
 */
export const watchDefinitions = definitions.watch;
export function noteDefinition<T extends object>(kind: Defined["kind"], name: unknown, definition: T): T {
  definitions.noted({ kind, definition, name });
  return definition;
}
