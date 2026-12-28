// The count of an hour in which servers are killed: that of a day, with the lists of this trial and the numbers that it has to reach.
import { countDay, type DayCount, type Lowest } from "../day/count.ts";
import type { TrialLists } from "../support/lists.ts";

/** For 27 kills in one hour. If a trial does not reach one of them, kill more often, and do not lower the number. */
const lowestInAnHour: Lowest = {
  notSaved: 20,
  answerLost: 5,
  letterRepeated: 10,
  jobRepeated: 5,
  readElsewhere: 100,
  faults: { killed: 25 },
};

export function countTrial({ requests, letters, servers, stored }: TrialLists): DayCount {
  const { customers, projects, invoices, history, jobs, countedByApp } = stored;
  const records = [
    ...customers.map((one) => ({ type: "customer" as const, ...one })),
    ...projects.map((one) => ({ type: "project" as const, ...one })),
    ...invoices.map((one) => ({ type: "invoice" as const, ...one })),
  ];
  const sorted = history.toSorted((a, b) =>
    a.record === b.record ? a.version - b.version : a.record < b.record ? -1 : 1,
  );
  const lists = { requests, letters, servers, faults: [], records, history: sorted, jobs, countedByApp };
  return countDay(lists, lowestInAnHour);
}
