// What somebody asks for, and what comes back (RFC 27).
import type { Json } from "../capabilities.ts";

export interface Question {
  readonly from: string;
  readonly where?: unknown; // read by RFC 21
  readonly select?: readonly string[];
  readonly include?: Readonly<Record<string, Omit<Question, "from" | "after" | "offset" | "count" | "strong">>>;
  readonly sort?: readonly string[];
  readonly limit?: number;
  readonly after?: string;
  readonly offset?: number;
  readonly count?: "capped" | "exact";
  /** Also what others saved in the last 5 seconds. */
  readonly strong?: boolean;
}
export interface Page {
  readonly records: readonly FoundRecord[];
  readonly more: boolean;
  readonly next?: string;
  readonly count?: { readonly count: number; readonly more: boolean };
}
export type Unavailable = { readonly unavailable: true };
export interface FoundRecord {
  readonly id: string;
  readonly version: number;
  readonly restricted?: readonly string[];
  /** The fields with several links that point to others too, which somebody may not see. It never says how many. */
  readonly moreHidden?: readonly string[];
  readonly [field: string]:
    | Json
    | Unavailable
    | FoundRecord
    | Omit<Page, "next" | "count">
    | readonly FoundRecord[]
    | readonly string[]
    | undefined;
}
export type Total =
  | { readonly count: "*" | string }
  | { readonly countDistinct: string }
  | { readonly sum: string }
  | { readonly avg: string; readonly digits: number }
  | { readonly min: string }
  | { readonly max: string };
export type GroupPart =
  string | { readonly field: string; readonly by: "day" | "week" | "month" | "year"; readonly zone?: string };
export interface TotalsQuestion {
  readonly from: string;
  readonly where?: unknown;
  readonly groupBy?: readonly GroupPart[];
  readonly totals: Readonly<Record<string, Total>>;
  readonly strong?: boolean;
}
export interface Totals {
  readonly groups: readonly {
    readonly by: readonly (Json | Unavailable)[];
    readonly totals: Readonly<Record<string, Json>>;
  }[];
}
