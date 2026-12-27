// The words for parts of the model and for values that several packages share (RFC 13, RFC 16 and RFC 21).
import type { Json } from "./capabilities.ts";

export interface Ref {
  readonly owner: string; // "app", "core" or a plugin's key
  readonly id: string;
}

export interface FieldRef {
  readonly collection: Ref;
  readonly field: Ref;
  /** The name on the way back, if the schema file gives one. */
  readonly inverse?: string;
}

export type SystemField = "id" | "version" | "createdAt" | "createdBy" | "updatedAt" | "updatedBy";

/** The forms of values, each with its type in JavaScript. They are the same on both databases (RFC 16 rule 38). */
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

export type Form = keyof Forms;
