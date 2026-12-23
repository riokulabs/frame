/** What stands behind an input that code gets. Such an input counts as plain, so `ctx.run` takes it as it is. */
const behindInputs = new WeakSet<object>();
export const markPlain = (prototype: object): void => {
  behindInputs.add(prototype);
};

export function isPlain(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null || behindInputs.has(prototype as object);
}
