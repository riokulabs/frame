// For the tests in which no release has decided about work at fixed times: nobody asks when anything is due.
import assert from "node:assert/strict";
import type { ScheduleTimes } from "@unpublished/database";

export const noTimes: ScheduleTimes = {
  after: () => assert.fail("There is no work at fixed times here."),
  firstAfter: () => assert.fail("There is no work at fixed times here."),
};
