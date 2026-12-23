// What the package says about a database and the values in it (RFC 16). Nothing is connected yet.
import type { Ref } from "@unpublished/schema";

export type { Forms } from "@unpublished/contracts";

export type Engine = "postgres" | "mariadb";

/** The collection and the fields that a constraint of the database is about. */
export interface KeyUse {
  readonly collection: Ref;
  readonly fields: readonly Ref[];
}
