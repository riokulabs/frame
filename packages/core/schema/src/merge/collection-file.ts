// What stands in a schema file that was checked, and what a relation may point to (RFC 13 rules 37, 46 and 69).
import type { Collection, Field, Ref, State } from "../model.ts";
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
export interface CollectionFile extends Source {
  readonly content: CollectionContent;
}
export const manifestPath = "plugin.manifest.json";
export const configPath = "app.config.json";

/** The files of one owner. A version holds only files that were checked, so their content has this form. */
export const filesOf = (owner: string, { files }: SchemaVersion, plugin?: string): CollectionFile[] =>
  files.map(({ file, content }) => ({
    ...{ owner, path: file, content: content as unknown as CollectionContent },
    ...(plugin === undefined ? {} : { plugin }),
  }));

/** `fix` for whoever reads it: an app developer cannot change the files of a plugin. */
export const fixIn = ({ plugin }: Source, fix: string) =>
  plugin === undefined ? fix : `tell the author of the plugin to ${fix}`;

/** A collection that a relation may point to. */
export interface Target {
  readonly ref: Ref;
  readonly scope: Collection["scope"];
}
export type Targets = ReadonlyMap<string, Target>;

export const member = { owner: "core", id: "col_member", name: "core.member", scope: "workspace" } as const;

export const targetsIn = (files: readonly CollectionFile[]): Targets =>
  new Map<string, Target>([
    [member.name, { ref: { owner: member.owner, id: member.id }, scope: member.scope }],
    ...files.map(({ owner, content: { id, name, scope } }) => [name, { ref: { owner, id }, scope }] as const),
  ]);
