// What stands in a schema file that was checked, and what a relation may point to (RFC 13 rules 37, 46 and 69).
import type { JsonPlace } from "@unpublished/contracts";
import type { Collection, CoreCollection, Field, Ref, State } from "../model.ts";
import type { SchemaVersion } from "../version.ts";

interface TransitionContent {
  readonly action: string;
  readonly from: readonly string[];
  readonly to: string;
  readonly require?: readonly string[];
  readonly event?: string;
}
interface BaseContent {
  readonly id: string;
  readonly name: string;
  readonly personal?: boolean;
}
export interface RelationContent extends BaseContent {
  readonly type: "relation";
  readonly target: string;
  /** The name on the way back, in place of the plural of this collection. */
  readonly inverse?: string;
  readonly many?: boolean;
  readonly required?: boolean;
  readonly unique?: boolean;
  readonly onDelete?: "restrict" | "unlink" | "cascade";
}
export interface StateFieldContent extends BaseContent {
  readonly type: "state";
  readonly initial: string;
  readonly states: readonly (Omit<State, "effects"> & Partial<Pick<State, "effects">>)[];
  readonly transitions: readonly TransitionContent[];
}
interface PlainContent extends BaseContent {
  readonly type: Exclude<Field["type"], "relation" | "state">;
  readonly required?: boolean;
  readonly min?: number;
}
export type FieldContent = RelationContent | StateFieldContent | PlainContent;

export interface TakeContent {
  readonly id: string;
  readonly thing: string;
  readonly during?: string;
  readonly after?: number;
  readonly of?: string;
  readonly amount?: string;
  readonly value?: string;
}

/** A file as `readSchema` lets it through. Whether its names point to something is not checked yet. */
export interface CollectionContent {
  readonly id: string;
  readonly name: string;
  readonly plural: string;
  readonly scope: Collection["scope"];
  readonly title?: string;
  readonly mode?: Collection["mode"];
  readonly extendable?: boolean;
  readonly fields: readonly FieldContent[];
  readonly indexes?: readonly (readonly string[])[];
  readonly takes?: readonly TakeContent[];
}

/** A file in which a mistake can stand. */
export interface Source {
  readonly owner: string;
  /** The name of the plugin's package. The app has none. */
  readonly plugin?: string;
  readonly path: string;
  readonly content: object;
}
/** Where something stands. Without a place, the whole file is meant. */
export interface At {
  readonly file: Source;
  readonly place: JsonPlace;
}

/** A field that a plugin adds to the collection of somebody else. The plugin is its owner (RFC 49 rule 8). */
export interface AddedField extends At {
  readonly owner: string;
  /** Its name in the model. In `content` stands the one from the file. */
  readonly name: string;
  readonly content: FieldContent;
}
export interface AddedIndex extends At {
  readonly owner: string;
  /** As in the file. */
  readonly written: readonly string[];
  /** The same as the model names them. */
  readonly names: readonly string[];
}
export interface CollectionFile extends Source {
  readonly content: CollectionContent;
  /** What plugins add to it, in the order of the model (RFC 49 rule 11). */
  readonly added?: { readonly fields: readonly AddedField[]; readonly indexes: readonly AddedIndex[] };
}

/** A file that adds fields to the collection with the name in `extends` (RFC 49 rule 1). */
export interface AdditionFile extends Source {
  readonly content: Pick<CollectionContent, "fields" | "indexes"> & { readonly extends: string };
}
export type SchemaFile = CollectionFile | AdditionFile;
export const isAddition = (file: SchemaFile): file is AdditionFile => "extends" in file.content;
export const isCollection = (file: SchemaFile): file is CollectionFile => !isAddition(file);
export const manifestPath = "plugin.manifest.json";
export const configPath = "app.config.json";

/** The files of one owner. A version holds only files that were checked, so their content has this form. */
export const filesOf = (owner: string, { files }: SchemaVersion, plugin?: string): SchemaFile[] =>
  files.map(({ file, content }) => {
    const source = { owner, path: file, content, ...(plugin === undefined ? {} : { plugin }) };
    return source as unknown as SchemaFile;
  });

/** `fix` for whoever reads it: an app developer cannot change the files of a plugin. */
export const fixIn = ({ plugin }: Source, fix: string) =>
  plugin === undefined ? fix : `tell the author of the plugin to ${fix}`;

/** A collection that a relation may point to. */
export interface Target {
  readonly ref: Ref;
  readonly scope: Collection["scope"];
}
export type Targets = ReadonlyMap<string, Target>;

/**
 * The members of a workspace (RFC 50 rules 1 and 3). The user, the kind and the state of one are no fields, so nobody can
 * ask for them (rule 8). In the model of an app stands also what points to it.
 */
export const coreMember = {
  owner: "core",
  id: "col_member",
  name: "core.member",
  plural: "members",
  scope: "workspace",
  mode: "normal",
  extendable: false,
  title: { owner: "core", id: "fld_name" },
  fields: [
    {
      owner: "core",
      id: "fld_name",
      name: "name",
      type: "string",
      max: 512,
      required: false,
      unique: false,
      personal: true,
    },
  ],
  indexes: [],
  pointedAtBy: [],
} as const satisfies CoreCollection;

export const targetsIn = (files: readonly CollectionFile[]): Targets =>
  new Map<string, Target>([
    [coreMember.name, { ref: { owner: coreMember.owner, id: coreMember.id }, scope: coreMember.scope }],
    ...files.map(({ owner, content: { id, name, scope } }) => [name, { ref: { owner, id }, scope }] as const),
  ]);
