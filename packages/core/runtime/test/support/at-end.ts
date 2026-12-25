// Cleans up after a test in the right order. `t.after` does it in the order in which the steps were given, so a database
// would go before the app that uses it. And after a step that throws, it leaves out all others: what they had to close
// stays open, and the file never ends.
import type { TestContext } from "node:test";

type Step = () => unknown;
const stepsOf = new WeakMap<TestContext, Step[]>();

/** The last one given runs first. All run, and then the test fails if one of them did. */
export function atEnd(t: TestContext, step: Step): void {
  const known = stepsOf.get(t);
  if (known !== undefined) {
    known.push(step);
    return;
  }
  const steps = [step];
  stepsOf.set(t, steps);
  t.after(async () => {
    const errors: unknown[] = [];
    for (const one of steps.reverse()) {
      try {
        await one();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw errors.length === 1 ? errors[0] : new AggregateError(errors, "Several steps of the cleaning up failed.");
    }
  });
}
