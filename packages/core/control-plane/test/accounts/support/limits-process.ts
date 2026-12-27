// A process of its own. For each message it tries many times at the same moment, and answers how many got through.
import { type DatabaseOptions, openDatabase, triesOf } from "@unpublished/database";
import { tryOnce } from "../../../src/accounts/limits.ts";

const { password, times, ...rest } = JSON.parse(process.env.TEST_OPTIONS ?? "");
const options: DatabaseOptions = { ...rest, max: times, password: { reveal: () => password } };
const tries = triesOf(await openDatabase(options));

process.on("message", async (about: string) => {
  const limits = [{ about, seconds: 900, most: 10 }];
  const all = Array.from({ length: times }, () => tryOnce(tries, limits));
  const through = (await Promise.all(all)).filter((outcome) => outcome !== "reached");
  process.send?.(through.length);
});
process.send?.("ready");
