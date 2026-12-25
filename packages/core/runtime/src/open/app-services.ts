// What `use` finds in one running app: its services, and what it has made once. Routes, actions and hooks get the same.
import { type AppServices, type Fake, serviceKind, singletonKind, withFakes } from "@unpublished/contracts";
import { errorShower } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { makeSingletons, type SingletonOptions, type Singletons } from "./singletons.ts";

export interface RunningServices extends AppServices, Pick<Singletons, "close"> {}

/** Call it once for each app that runs. */
export function servicesOf(
  { app, entries, secrets }: Pick<PreparedApp, "app" | "entries" | "secrets">,
  { outsideRequests, failed }: Pick<SingletonOptions, "outsideRequests" | "failed">,
  fakes: readonly Fake[] = [],
): RunningServices {
  const services = withFakes(
    entries.of(serviceKind),
    fakes.flatMap((fake) => ("service" in fake ? [fake] : [])),
  );
  const singletons = makeSingletons({
    ...{ known: entries.of(singletonKind), secrets, outsideRequests, failed, show: errorShower(app) },
    fakes: fakes.flatMap((fake) => ("singleton" in fake ? [fake] : [])),
    settingsOf: (key) => app.contextOf(app.plugins.find((plugin) => plugin.key === key)?.name ?? key).settings,
  });
  const running: RunningServices = {
    ...services,
    ...singletons,
    of(owner) {
      if (owner === "app") {
        return running;
      }
      const { find } = services.of(owner);
      return { find, give: (singleton) => singletons.give(singleton, owner), of: running.of };
    },
  };
  return running;
}
