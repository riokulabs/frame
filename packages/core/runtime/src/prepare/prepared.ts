// What preparing an app gives: the result, or every problem of each step that could run (RFC 20 rules 1 to 3).
import type { AccessProblem } from "@unpublished/access";
import type { HookProblem } from "@unpublished/actions";
import type {
  ActionProblem,
  EntryProblem,
  LoadedApp,
  LoadProblem,
  LockProblem,
  ResolveProblem,
} from "@unpublished/contracts";
import type { DatabaseProblem, MigrationProblem } from "@unpublished/database";
import type { JobProblem } from "@unpublished/jobs";
import type { SchemaProblem } from "@unpublished/schema";

export type Step = "app" | "schema" | "migrations" | "plugins" | "code" | "tables" | "actions" | "access";
/** The file with the names for TypeScript could not be written (RFC 46 rule 12). An app runs without it. */
export interface TypesProblem {
  readonly code: "app.types_not_written";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export type AppProblem =
  | LoadProblem
  | ResolveProblem
  | LockProblem
  | SchemaProblem
  | MigrationProblem
  | DatabaseProblem
  | ActionProblem
  | HookProblem
  | JobProblem
  | AccessProblem
  | EntryProblem
  | TypesProblem;

export type Prepared<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      /** In the order of the steps. */
      readonly problems: readonly AppProblem[];
      /** The steps that need one that has a problem. */
      readonly notRun: readonly Step[];
      /** Folders that nobody reads, if there are any. One of them can be the cause of a problem. */
      readonly warnings?: readonly LoadProblem[];
      /** Only from `prepareApp`, and absent if it could not find the mode (RFC 46 rule 14). */
      readonly mode?: LoadedApp["mode"];
    };
