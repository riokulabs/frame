// A process of its own. For each message it tries many times at the same moment, and answers how many got through.
import { type DatabaseOptions, openDatabase, type Tries, triesOf } from "@unpublished/database";
import { tryOnce } from "../../../src/accounts/limits.ts";

const { password, times, countsAgain, ...rest } = JSON.parse(process.env.TEST_OPTIONS ?? "");
const options: DatabaseOptions = { ...rest, max: times, password: { reveal: () => password } };
const tries = triesOf(await openDatabase(options));

/** For one try: the second counting sees nobody, as if it were left out. */
function countingOnce(): Tries {
  let counted = 0;
  return { ...tries, countTries: async (about) => (counted++ === 0 ? tries.countTries(about) : 0) };
}

process.on("message", async (about: string) => {
  const limits = [{ about, seconds: 900, most: 10 }];
  const all = Array.from({ length: times }, () => tryOnce(countsAgain ? tries : countingOnce(), limits));
  const through = (await Promise.all(all)).filter((outcome) => outcome !== "reached");
  process.send?.(through.length);
});
process.send?.("ready");
