// What a capability promises (RFC 12): what the rest of the package may use from this folder.
export { type Found, findPromises, type Search } from "./find-promises.ts";
export {
  baseOf,
  type Declared,
  isObject,
  type Package,
  type PromisesRead,
  readPromises,
  type Since,
} from "./read-promises.ts";
