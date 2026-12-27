// What an edge hears about an app, and what it gives back (RFC 37 rule 27).

import type { CatalogAction, CatalogField } from "./action.ts";

export interface DescribedField extends CatalogField {
  /** Also true if the model does not say it. */
  readonly personal: boolean;
  /** The comparisons that a filter may use (RFC 21 rule 4). */
  readonly compares: readonly string[];
  /** A list can be sorted by it (RFC 27 rule 8). */
  readonly sorts: boolean;
}

export interface DescribedCollection {
  readonly name: string;
  readonly owner: string;
  readonly plural: string;
  readonly fields: Readonly<Record<string, DescribedField>>;
  /**
   * By the name that `include` takes. `single` leads to one record. `several` goes through a field with several links, so no
   * condition and no order can go over it.
   */
  readonly relations: Readonly<
    Record<string, { readonly collection: string; readonly single: boolean; readonly several?: true }>
  >;
}

/** It holds nothing from a record, a role or a workspace. */
export interface Described {
  readonly actions: readonly CatalogAction[];
  readonly collections: readonly DescribedCollection[];
  /** Those of the edge itself, without secrets. */
  readonly settings: Readonly<Record<string, unknown>>;
}

/** One address of an edge. */
export interface DescribedRoute {
  /** The method and the whole address, such as "GET /api/v1/tickets/{id}". */
  readonly address: string;
  /** What stands behind it, by its name in the list `offers`. Absent for one that is neither, such as a document. */
  readonly offers?: string;
}

export type Description =
  | {
      readonly ok: true;
      /** The names of actions, and `<collection>.read`. */
      readonly offers: readonly string[];
      /** The JSON of each document, by its name. */
      readonly documents: Readonly<Record<string, string>>;
      /** Every address that it answers. An app can change these. */
      readonly routes: readonly DescribedRoute[];
    }
  | {
      readonly ok: false;
      readonly problems: readonly { readonly code: string; readonly message: string; readonly fix: string }[];
    };
