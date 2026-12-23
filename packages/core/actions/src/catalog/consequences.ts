// What else a delete changes and deletes. Nothing is added yet.
import type { CatalogAction } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";

export const withConsequences = (_model: Model, action: CatalogAction): CatalogAction => action;
