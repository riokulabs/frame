// Actions as the catalog of an app has them, for tests without an app.
import type { CatalogAction, CatalogField } from "@unpublished/contracts";

export const field = (type: CatalogField["type"], more: Partial<CatalogField> = {}): CatalogField => ({
  ...{ type, settings: {}, required: true, nullable: false, notEmpty: false },
  ...more,
});

export const action = (
  name: string,
  input: CatalogAction["input"],
  more: Partial<CatalogAction> = {},
): CatalogAction => ({
  ...{ name, owner: "app", source: "code", version: 1, summary: name, input, output: {}, permissions: [name] },
  ...{ takesVersion: false, systemWorkspaceOnly: false, risk: "low" },
  ...{ writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {}, calls: [], emits: [] },
  ...more,
});
export const create = (collection: string, input: CatalogAction["input"]) =>
  action(`${collection}.create`, input, { source: "collection" });
