// The model: all schema files of an app and its plugins, checked and merged into one (RFC 13).
import type { FieldRef, Ref, SystemField } from "@unpublished/contracts";

export type { FieldRef, Ref, SystemField } from "@unpublished/contracts";

export interface Model {
  readonly format: 1;
  readonly hash: string;
  readonly collections: readonly Collection[];
  readonly core: readonly CoreCollection[];
}

export interface Collection extends Ref {
  readonly name: string;
  readonly plural: string;
  readonly scope: "workspace" | "global";
  readonly mode: "normal" | "append-only";
  readonly extendable: boolean;
  readonly title?: Ref;
  readonly fields: readonly Field[];
  readonly indexes: readonly (readonly IndexPart[])[];
  readonly takes?: readonly Take[]; // absent: nothing is given out
  readonly pointedAtBy: readonly FieldRef[];
}

/** One of the framework: `core.member`, with the name of a member as its only field (RFC 50 rule 3). */
export interface CoreCollection extends Collection {
  readonly owner: "core";
}

/** Something that each record takes, so that nobody else gets it (RFC 40). */
export interface Take {
  readonly id: string;
  readonly thing: Ref;
  readonly during?: Ref;
  readonly after?: number; // minutes
  readonly of?: Ref; // a field of the thing
  readonly amount?: Ref;
  readonly value?: Ref;
}

export type IndexPart = { readonly field: Ref } | { readonly system: SystemField };

interface Base extends Ref {
  readonly name: string;
  readonly personal?: boolean; // absent: nobody decided
}

interface Unique {
  readonly unique: boolean;
}

interface Settable extends Base {
  readonly required: boolean;
}

interface Value<T> extends Settable {
  readonly default?: T;
}

export type FileKind =
  | ("jpg" | "png" | "gif" | "webp" | "avif" | "svg" | "pdf" | "txt" | "csv" | "html" | "docx" | "xlsx" | "pptx")
  | ("odt" | "ods" | "zip" | "mp3" | "mp4" | "eml");

export type Field =
  | (Value<string> & Unique & { readonly type: "string"; readonly max: number })
  | (Value<string> & { readonly type: "text" })
  | (Value<number> & Unique & { readonly type: "integer"; readonly min?: number; readonly max?: number })
  | (Value<string> & Unique & { readonly type: "decimal"; readonly precision: number; readonly scale: number })
  | (Value<string> & Unique & { readonly type: "bigint" | "date" | "time" | "datetime" })
  | (Value<number> & { readonly type: "float" })
  | (Value<boolean> & { readonly type: "boolean" })
  | (Value<string> & Unique & { readonly type: "enum"; readonly options: readonly string[] })
  | (Value<Readonly<Record<string, string | null>>> & { readonly type: "money" | "zonedDatetime" | "period" })
  | (Settable &
      Unique & { readonly type: "relation"; readonly target: Ref } & (
        | { readonly global: false; readonly onDelete: "restrict" | "unlink" | "cascade" }
        | { readonly global: true }
      ))
  | (Base & { readonly type: "relation"; readonly many: true; readonly target: Ref } & (
        | { readonly global: false; readonly onDelete: "restrict" | "unlink" }
        | { readonly global: true }
      ))
  | (Settable & {
      readonly type: "file";
      readonly kinds: readonly FileKind[];
      readonly many: boolean;
      readonly maxSize: number; // MB
      readonly sizes: readonly { readonly name: string; readonly width: number; readonly height: number }[];
      readonly public: boolean;
    })
  | (Base & Unique & { readonly type: "number" })
  | (Base & {
      readonly type: "state";
      readonly initial: Ref;
      readonly states: readonly State[];
      readonly transitions: readonly Transition[];
    });
export interface State {
  readonly id: string;
  readonly name: string;
  readonly category: "new" | "active" | "waiting" | "done" | "canceled";
  readonly effects: readonly ("live" | "locked" | "archived")[];
}

export interface Transition {
  readonly action: string;
  readonly from: readonly Ref[];
  readonly to: Ref;
  readonly require: readonly Ref[];
  readonly event?: string;
}
