// By hand from RFC 14 rule 45: for each field, what `checkInput` takes, what both refuse, and what only `checkInput`
// refuses, because JSON Schema has no words for it. For those, the text of the field says the rule.
import type { CatalogField } from "@unpublished/sdk";

export interface Example {
  readonly type: CatalogField["type"];
  readonly settings?: CatalogField["settings"];
  readonly good: readonly unknown[];
  readonly bad: readonly unknown[];
  readonly unsaid?: readonly (readonly [value: unknown, text: RegExp])[];
}
export const ids = [
  "0197f0c2-0000-7000-8000-000000000005",
  "0197f0c2-0000-7000-8000-000000000006",
  "0197f0c2-0000-7000-bfff-00000000000f",
] as const;
const accent = "e\u0301";
const cleanText: Example["unsaid"] = [
  ["a\u0000", /No zero character/],
  ["\ud800", /no half of a character/],
  [`a${"\u0301".repeat(31)}`, /at most 30 combining marks in a row/],
];
const min = Number.MIN_SAFE_INTEGER;
const max = Number.MAX_SAFE_INTEGER;
const start = "2026-12-23T08:00:00Z";
const existing = /The day has to exist/;

export const examples: readonly Example[] = [
  {
    ...{ type: "string", settings: { max: 5 } },
    good: ["", "abcde", "äöüßé", "日本語日本", "😀😀😀😀😀", accent.repeat(5), `a${"\u0301".repeat(3)}`],
    bad: ["abcdef", "äöüßéa", 5, null, true, [], {}],
    unsaid: [
      ["日本語日本語", /At most 5 characters, counted in the form NFC/],
      [`${accent.repeat(5)}a`, /At most 5 characters/],
      ...cleanText,
    ],
  },
  {
    ...{ type: "text", good: ["", "a\nb", "x".repeat(1_000_000)], bad: [1, null, ["a"]] },
    unsaid: [["é".repeat(500_001), /At most 1,000,000 bytes in UTF-8, counted in the form NFC/], ...cleanText],
  },
  { type: "integer", settings: { min: -2, max: 10 }, good: [-2, -0, 0, 10], bad: [-3, 11, 1.5, "1", null, true] },
  { type: "integer", settings: { min: 1 }, good: [1, max], bad: [0, max + 1] },
  { type: "integer", settings: {}, good: [min, max], bad: [min - 1, max + 1] },
  { type: "float", good: [0, -0, 1.5, -1e300, 5e-324], bad: ["1.5", null, false] },
  {
    ...{ type: "bigint", good: ["0", "-1", "9223372036854775807", "-9223372036854775808"] },
    bad: ["", "-0", "01", "+1", "1.0", "12345678901234567890", 1, null],
    unsaid: [
      ["9223372036854775808", /from -9223372036854775808 to 9223372036854775807/],
      ["-9223372036854775809", /from -9223372036854775808/],
    ],
  },
  {
    ...{ type: "decimal", settings: { precision: 5, scale: 2 } },
    good: ["0", "0.5", "-0.01", "999.99", "1.10"],
    bad: ["1000", "1.234", "01", "1.", ".5", "+1", "", 1.5, null],
    unsaid: [
      ["-0", /Zero has no minus/],
      ["-0.00", /Zero has no minus/],
    ],
  },
  { type: "decimal", settings: { precision: 3, scale: 0 }, good: ["0", "999", "-1"], bad: ["1000", "1.0", "1."] },
  { type: "decimal", settings: { precision: 2, scale: 2 }, good: ["0", "0.99", "-0.1"], bad: ["1", "0.999"] },
  { type: "boolean", good: [true, false], bad: ["true", 1, 0, null] },
  { type: "enum", settings: { options: ["low", "high"] }, good: ["low", "high"], bad: ["", "Low", "medium", 1, null] },
  {
    ...{ type: "date", good: ["1000-01-01", "9999-12-31", "2028-02-29"] },
    bad: ["0999-01-01", "2026-13-01", "2026-00-01", "2026-01-32", "2026-1-1", start, "", 1],
    unsaid: [
      ["2027-02-29", existing],
      ["2026-04-31", existing],
    ],
  },
  { type: "time", good: ["00:00:00", "23:59:59"], bad: ["24:00:00", "12:60:00", "12:00:60", "12:00", "12:00:00Z", ""] },
  {
    ...{ type: "datetime", good: [start, "2026-12-23T08:00:00.1Z", "2026-12-23T23:59:59.123Z"] },
    bad: ["2026-12-23T08:00:00", "2026-12-23T08:00:00+01:00", "2026-12-23T08:00:00.1234Z", "2026-12-23", "", 1],
    unsaid: [["2026-02-30T08:00:00Z", existing]],
  },
  {
    ...{ type: "id", settings: { collection: "ticket" }, good: ids },
    bad: ["", "abc", ids[2].toUpperCase(), ids[0].replace("-7", "-4"), ids[0].replace("-8", "-c"), 1, [ids[0]]],
  },
  {
    ...{
      type: "money",
      good: [
        { amount: "5.0000", currency: "EUR" },
        { amount: "-1", currency: "USD" },
      ],
    },
    bad: [
      ...[{ amount: "5" }, { currency: "EUR" }, {}, { amount: "5", currency: "eur" }, { amount: 5, currency: "EUR" }],
      ...[{ amount: "5.00001", currency: "EUR" }, { amount: "5", currency: "EUR", tax: "1" }, "5 EUR", null, []],
    ],
    unsaid: [[{ amount: "-0", currency: "EUR" }, /Zero has no minus/]],
  },
  {
    ...{ type: "zonedDatetime", good: [{ local: "2026-12-23T08:00:00", zone: "Europe/Berlin" }] },
    bad: [
      ...[{ local: "2026-12-23T08:00:00" }, { local: start, zone: "Europe/Berlin" }, null],
      ...[
        { local: "2026-12-23T08:00:00", zone: "+02:00" },
        { local: "2026-12-23T08:00:00", zone: "UTC", more: 1 },
      ],
    ],
    unsaid: [
      [{ local: "2026-12-23T08:00:00", zone: "Nowhere" }, /The name of a time zone/],
      [{ local: "2026-02-30T08:00:00", zone: "UTC" }, existing],
    ],
  },
  {
    type: "period",
    good: [
      { start, end: null },
      { start, end: "2026-12-23T08:00:00.001Z" },
    ],
    bad: [
      { start },
      { end: start },
      { start: null, end: null },
      { start, end: "tomorrow" },
      { start, end: null, a: 1 },
    ],
    unsaid: [
      [{ start, end: start }, /The end is later than the start/],
      [{ start, end: "2026-12-24T24:00:00Z".replace("T24", "T00").replace("12-24", "02-30") }, existing],
    ],
  },
  { type: "file", settings: { kinds: ["pdf"], maxSize: 5 }, good: [ids[0]], bad: ["a.pdf", null, {}] },
];
