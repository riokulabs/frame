// For which versions of the framework a plugin says that it is made.
import semver from "semver";

const longest = 100;
/** Whoever fits it promises something about versions that nobody knows yet. */
const farAway = "9999.0.0";

/**
 * Nothing for a text that is no range, that never ends, or that fits a version and leaves out a later repair of it: such a
 * plugin could keep an app from closing a security hole. So each upper end is one before a version whose last number is 0.
 */
export function readRange(text: unknown): semver.Range | undefined {
  if (typeof text !== "string" || [...text].length > longest || semver.validRange(text) === null) {
    return undefined;
  }
  const range = new semver.Range(text);
  const endsRightly = range.set.every((part) => {
    const upper = part.filter(({ operator }) => operator !== ">" && operator !== ">=");
    return upper.length > 0 && upper.every(({ operator, semver: end }) => operator === "<" && end.patch === 0);
  });
  return endsRightly && !range.test(farAway) ? range : undefined;
}

/** A version before a release has what the release will have. */
export const releaseOf = (version: string): string => {
  const { major, minor, patch } = new semver.SemVer(version);
  return `${major}.${minor}.${patch}`;
};

/** What an author writes who has made a plugin with this version. Below 0.1.0, `^` would leave out repairs. */
export const rangeFor = (version: string): string =>
  `${semver.lt(releaseOf(version), "0.1.0") ? "~" : "^"}${releaseOf(version)}`;
