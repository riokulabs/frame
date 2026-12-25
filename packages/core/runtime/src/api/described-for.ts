// What one edge of an app hears about it.
import type { Actions, Described, LoadedApp } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { describedOf } from "./described.ts";

interface DescribedApp {
  readonly app: Pick<LoadedApp, "contextOf">;
  readonly model: Model;
  readonly actions: Actions;
  /** The actions that belong to a route with `writes`. */
  readonly byRoute: ReadonlySet<string>;
}

/** That of a route runs at its address alone, so no edge hears of it. */
export const forEdges = ({ actions, byRoute }: Pick<DescribedApp, "actions" | "byRoute">): Actions => ({
  ...actions,
  catalog: actions.catalog.filter(({ name }) => !byRoute.has(name)),
});

/**
 * What everybody may read who may read the description. A secret among the settings only says that it is one. `name` is
 * that of the package. For the key of a plugin the app gives empty settings, and no error.
 */
export function describedFor({ app, model, actions, byRoute }: DescribedApp, name: string): Described {
  return {
    ...describedOf(model, forEdges({ actions, byRoute })),
    settings: JSON.parse(JSON.stringify(app.contextOf(name).settings)),
  };
}
