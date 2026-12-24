// The program with a check that waits only two seconds. From `dist`, because there is the file that the child runs.
import { checkWithin } from "../../dist/commands/check.js";
import { main } from "../../dist/main.js";

process.exitCode = await main(process.argv.slice(2), [checkWithin(2000)]);
