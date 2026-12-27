// What the rest of this package may use from here (RFC 27).
export { DataError, type DataErrorCode, madeByFramework } from "./data-error.ts";
export { type Each, eachOf, takesFewer } from "./each.ts";
export type { Author, HistoryEntry, HistoryField, HistoryOptions, HistoryPage } from "./history.ts";
export type { FoundRecord, GroupPart, Page, Question, Total, Totals, TotalsQuestion, Unavailable } from "./question.ts";
export { checkList, checkPage, type ListQuestion, type PageQuestion } from "./whole-or-page.ts";
