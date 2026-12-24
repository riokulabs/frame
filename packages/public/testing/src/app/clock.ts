// The clock of an app under test (RFC 33 rule 11).
import { safeValue } from "@unpublished/contracts";
import { checkValue } from "@unpublished/schema";

/** It stands still until the test sets it. */
export interface TestClock {
  /** The time in UTC, such as `2027-01-06T09:00:00.000Z`. It may also go back. */
  set(time: string): void;
  readonly now: string;
}

export function testClock(): TestClock {
  let now = "2026-01-05T09:00:00.000Z";
  return {
    set(time) {
      const checked = checkValue({ type: "datetime" }, time);
      if (!checked.ok) {
        throw new TypeError(`The clock of a test cannot be set to ${safeValue(time)}. Expected: ${checked.faults[0]}.`);
      }
      now = new Date(time).toISOString();
    },
    get now() {
      return now;
    },
  };
}
