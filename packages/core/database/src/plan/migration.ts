// What a migration file holds (RFC 18 rules 3 to 6, RFC 49 rule 21).
import type { Json } from "@unpublished/contracts";
import {
  type Collection,
  type HiddenField,
  hashOf,
  type Model,
  type Place,
  plainForm,
  type Ref,
} from "@unpublished/schema";
import type { Change, ChangeRef } from "./compare.ts";

/** A key that has another package than before (rule 29). */
export interface Adopted {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly confirmed?: true;
}

/** A new field that code works out, and from which ones. */
export interface CodeField {
  readonly collection: Ref;
  readonly field: Ref;
  readonly from: readonly Ref[];
  /** Something personal goes into a field that does not count as personal, and somebody said yes to it. */
  readonly confirmed?: true;
}
/** What the file of a migration says of its code. The code itself stands beside it. */
export interface RecordedCode {
  readonly hash: string;
  readonly fields: readonly CodeField[];
}

export interface Migration {
  readonly format: 1;
  readonly after: string | null;
  readonly changes: readonly Change[];
  readonly adopted: readonly Adopted[];
  readonly packages: Readonly<Record<string, string>>; // the key of a plugin and its package
  readonly model: Model;
  readonly hidden: readonly Collection[];
  readonly hiddenFields?: readonly HiddenField[]; // absent if there is none
  readonly hash?: string; // only once it is finished
  readonly code?: RecordedCode; // only once it is finished, and only with code
}

export interface FinishedMigration {
  readonly name: string;
  readonly migration: Migration;
  /** The text of its code, which was compared with what its file says. */
  readonly code?: string;
}

export interface History {
  /** In their order. A name is that of the file without `.json`. */
  readonly finished: readonly FinishedMigration[];
  readonly next?: Migration;
  /** The text of `next.ts`, also without a plan. */
  readonly nextCode?: string;
}

export type MigrationCode =
  | "migration.blocked"
  | "migration.changed"
  | "migration.confirm_loss"
  | "migration.confirm_package"
  | "migration.given_out_twice"
  | "migration.invalid_code"
  | "migration.invalid_file"
  | "migration.invalid_fill"
  | "migration.lost_lease"
  | "migration.shared_connection"
  | "migration.missing"
  | "migration.name_in_use"
  | "migration.not_allowed"
  | "migration.not_applied"
  | "migration.parts_missing"
  | "migration.records_left"
  | "migration.release_too_old"
  | "migration.running"
  | "migration.still_in_use"
  | "migration.too_early"
  | "migration.too_large"
  | "migration.too_slow"
  | "migration.unknown_version"
  | "migration.version_skipped"
  | "migration.unfinished"
  | "migration.unknown_change"
  | "migration.unknown_table"
  | "migration.unsupported_change"
  | "migration.wrong_start"
  | "workspace.list_elsewhere"
  | "workspace.moved_before"
  | "workspace.other_app";

export interface MigrationProblem {
  /** Which change a yes would be for, if that is all that is missing. */
  readonly change?: ChangeRef;
  readonly code: MigrationCode;
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export type Outcome<T> =
  ({ readonly ok: true } & T) | { readonly ok: false; readonly problems: readonly MigrationProblem[] };

/**
 * It is the same for the same content, however the file is laid out. The code does not count: somebody can correct it, and for a database
 * and for the migrations that follow, this is still the same one.
 */
export function hashOfMigration({ hash: _, code: __, ...content }: Migration): string {
  return hashOf(plainForm(content as unknown as Json));
}
