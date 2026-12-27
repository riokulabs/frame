// What code gets of the history of a record (RFC 25).
import type { Json } from "../capabilities.ts";
import type { Unavailable } from "./question.ts";

/** Who made a change. Never more than this: which roles somebody had, or what their token may do, is not said. */
export type Author =
  | { readonly kind: "member"; readonly member: string }
  | { readonly kind: "token"; readonly token: string; readonly member: string }
  /** `agents` goes from the first to the one that asked. */
  | { readonly kind: "agent"; readonly agents: readonly string[]; readonly member: string }
  | { readonly kind: "service"; readonly service: string; readonly token?: string }
  | { readonly kind: "system" };

export interface HistoryField {
  /**
   * Its name, as `get` gives it. A member has `core.roles` and `core.tokens` besides: there, `old` lists what they lost and
   * `new` what they got, and not all that they had.
   */
  readonly field: string;
  /** Both are absent if the values are not kept any more. A link to a record that is hidden or gone is unavailable. */
  readonly old?: Json | Unavailable;
  readonly new?: Json | Unavailable;
  /**
   * In place of `old` and `new`, a field with several links has the IDs that came and those that went. Both hold only
   * records that whoever asks may read today.
   */
  readonly added?: readonly string[];
  readonly removed?: readonly string[];
  /** There were other links in this change, to records that are hidden or gone. It never says how many. */
  readonly unavailable?: true;
}

/** One change of the record. Later versions can add more to it, so pass over what you do not know. */
export interface HistoryEntry {
  readonly at: string;
  /** The one that the record had afterwards. */
  readonly version: number;
  readonly kind: "create" | "update" | "delete" | "restore" | "remove";
  /** The name of the action or of the hook. */
  readonly action: string;
  /** Absent: nobody asked, as in a migration. */
  readonly by?: Author;
  /** By which way it came. With "command", `by` is the one for whom the command ran. */
  readonly cause: "request" | "job" | "import" | "command" | "migration" | "sign_up";
  /** The action that ran this one. */
  readonly causedBy?: { readonly action: string; readonly by?: Author; readonly cause: HistoryEntry["cause"] };
  /** Something changed that this release does not know. */
  readonly other?: true;
  /** False if a field in `fields` has lost its values, because it is too long ago or somebody removed them. */
  readonly kept: boolean;
  readonly fields: readonly HistoryField[];
}

export interface HistoryPage {
  /** The newest first. */
  readonly entries: readonly HistoryEntry[];
  /**
   * With `next` as `before`, the next call goes on. It can happen that a page is empty and there is more. One page gives at
   * most 10,000 IDs in `added` and `removed`, so it can also have fewer entries than `limit`.
   */
  readonly more: boolean;
  readonly next?: number;
}

export interface HistoryOptions {
  /** Only what is older than this version. */
  readonly before?: number | undefined;
  /** From 1 to 100. */
  readonly limit?: number | undefined;
  /** Also what others saved in the last 5 seconds. */
  readonly strong?: boolean;
}
