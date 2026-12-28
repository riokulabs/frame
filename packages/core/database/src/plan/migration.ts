// What a migration file holds (RFC 18 rules 3 to 6, RFC 49 rule 21).
import type { Json } from "@unpublished/contracts";
import { type Collection, type HiddenField, hashOf, type Model, type Place, plainForm } from "@unpublished/schema";
import type { Change } from "./compare.ts";

/** A key that has another package than before (rule 29). */
export interface Adopted {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly confirmed?: true;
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
}

export interface History {
  /** In their order. A name is that of the file without `.json`. */
  readonly finished: readonly { readonly name: string; readonly migration: Migration }[];
  readonly next?: Migration;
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
  readonly code: MigrationCode;
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export type Outcome<T> =
  ({ readonly ok: true } & T) | { readonly ok: false; readonly problems: readonly MigrationProblem[] };

/** Rule 6. It is the same for the same content, however the file is laid out. */
export function hashOfMigration({ hash: _, ...content }: Migration): string {
  return hashOf(plainForm(content as unknown as Json));
}
