// Whether a pull request changed something that the tests inside other servers look at.

/**
 * What takes a request or makes its answer, and what the tests are made of. The packages further down, such as `data` and
 * `kernel`, are left out on purpose: they know no server, and nearly every pull request would install all of this. The price
 * is that a fault from there shows only in the next pull request that changes one of these.
 */
const watched = [
  ...["packages/core/http/", "packages/core/routes/", "packages/core/runtime/", "packages/public/app/"],
  ...["tests/servers/", "tests/support/"],
  ...["scripts/check/servers/", ".github/workflows/ci.yml"],
];

/** What nobody knows counts as changed. */
export const isNeeded = (changed: readonly string[] | undefined): boolean =>
  changed === undefined || changed.some((file) => watched.some((place) => file.startsWith(place)));
