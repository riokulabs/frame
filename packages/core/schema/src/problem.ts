// What is wrong in schema files, and where (RFC 13).

export type SchemaCode =
  | "schema.closed_collection"
  | "schema.collection_too_large"
  | "schema.duplicate_id"
  | "schema.duplicate_key"
  | "schema.duplicate_name"
  | "schema.inverse_needed"
  | "schema.duplicate_state"
  | "schema.duplicate_transition"
  | "schema.index_too_large"
  | "schema.invalid_addition"
  | "schema.invalid_json"
  | "schema.invalid_target"
  | "schema.invalid_value"
  | "schema.manifest_mismatch"
  | "schema.many_states"
  | "schema.missing_key"
  | "schema.name_too_long"
  | "schema.needs_yes"
  | "schema.personal_not_set"
  | "schema.required_addition"
  | "schema.reserved_name"
  | "schema.too_many_fields"
  | "schema.unexpected_file"
  | "schema.unknown_collection"
  | "schema.unknown_field"
  | "schema.unknown_key"
  | "schema.unknown_state"
  | "schema.unreadable_file"
  | "schema.unsupported_format"
  | "schema.wrong_owner";

export interface SchemaProblem {
  readonly code: SchemaCode;
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export interface Place {
  readonly plugin?: string; // its package name
  readonly file?: string;
  readonly place?: string;
}
