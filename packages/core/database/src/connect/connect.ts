// What the package says about a database and the values in it (RFC 16). Nothing is connected yet.
import type { Json } from "@unpublished/contracts";
import type { Ref } from "@unpublished/schema";

export type Engine = "postgres" | "mariadb";

/** The forms of values, each with its type in JavaScript. They are the same on both databases (rule 38). */
export interface Forms {
  readonly id: string;
  readonly text: string;
  readonly integer: number;
  readonly bigint: string;
  readonly decimal: string;
  readonly float: number;
  readonly boolean: boolean;
  readonly date: string;
  readonly time: string;
  readonly datetime: string;
  readonly localDatetime: string;
  readonly json: Json;
}

/** The collection and the fields that a constraint of the database is about. */
export interface KeyUse {
  readonly collection: Ref;
  readonly fields: readonly Ref[];
}
