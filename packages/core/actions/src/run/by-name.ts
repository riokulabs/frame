// `data.invoice`: the collections of an app, each by its name, for the code of authors.

/**
 * `collectionOf` is asked for each name, and throws for one that no collection has. So a wrong name gives a sentence, and not
 * "undefined is not a function".
 */
export const byName = <Found>(collectionOf: (name: string) => Found): { readonly [name: string]: Found } =>
  new Proxy<{ readonly [name: string]: Found }>(Object.freeze({}), {
    get(_, name) {
      // JavaScript itself asks for these two, of anything that is returned, awaited or written as JSON.
      return typeof name !== "string" || name === "then" || name === "toJSON" ? undefined : collectionOf(name);
    },
  });

/** As the author writes it, for reports. */
export const writtenAs = (name: string): string =>
  /^[a-z_]\w*$/iu.test(name) ? `ctx.data.${name}` : `ctx.data[${JSON.stringify(name)}]`;
