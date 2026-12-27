// The history of records (RFC 24 rules 33 to 43): what the rest of the package may use from this folder.

export { type AddedMember, writeAddedMember } from "./added-member.ts";
export { changedSince } from "./changed-since.ts";
export { type Collected, collect, type FieldChange, type RecordChange } from "./collect.ts";
export { asKept, hashOfChange, type Kept } from "./hash.ts";
export { agoFrom, type KeptFor, usuallyKept } from "./kept-for.ts";
export { keptValues, lookThrough } from "./read-history.ts";
export {
  type Reader,
  readerOf,
  type StoredValues,
  shownEntry,
  type Target,
  targetsIn,
  visibleIn,
  withinPage,
} from "./shown-entry.ts";
export { type WrittenEvent, writeHistory } from "./write-history.ts";
