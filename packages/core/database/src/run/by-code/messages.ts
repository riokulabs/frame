// What the run and the closed process say to each other, one line of JSON each.
import type { Json } from "@unpublished/contracts";

/** In the code of the migration. */
export interface CodePlace {
  readonly line: number;
  readonly column: number;
}
export interface CodeChange {
  readonly collection: string;
  readonly from: readonly string[];
  readonly to: readonly string[];
}
export type RecordValues = Readonly<Record<string, Json>>;

export type ChildQuestion =
  | { readonly describe: true }
  /** `turned`: in the opposite order. The results come in the order of the records all the same. */
  | { readonly change: number; readonly records: readonly RecordValues[]; readonly turned: boolean };

export type RecordResult =
  { readonly values: RecordValues } | { readonly left: "threw" | "nothing" | "promise"; readonly at?: CodePlace };
export type ChildAnswer =
  | { readonly changes: readonly CodeChange[] }
  | { readonly results: readonly RecordResult[] }
  | { readonly refused: "import" | "export" | "syntax" | "threw"; readonly at?: CodePlace };
