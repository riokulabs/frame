// Runs one part of the tests, so that CI can run them on several machines at once. `node --run test` runs all of them.
import { partOfTests } from "./installed-steps.ts";

const part = process.env["TEST_PART"];
const { problems, note } = partOfTests(part);
console.log(problems.length === 0 ? `Part ${part} passed: ${note}` : problems.join("\n"));
process.exitCode = problems.length === 0 ? 0 : 1;
