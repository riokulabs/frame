// What `use` finds in one running app: its services, and what it has made once. Routes, actions and hooks get the same.
import { type AppServices, type Fake, serviceKind, singletonKind, withFakes } from "@unpublished/contracts";
import {
  type AppEntry,
  errorShower,
  type MeasureTold,
  makeAppLog,
  makeMeasure,
  type OnlyForWindow,
} from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { knownToApp, type LoggingApp } from "./known-to-app.ts";
import { makeSingletons, type SingletonOptions, type Singletons } from "./singletons.ts";

export interface RunningServices extends AppServices, Pick<Singletons, "close"> {}

export interface ServicesOptions extends Pick<SingletonOptions, "outsideRequests" | "failed"> {
  /** Hears of each line that the code of the app writes to its log, or that of a plugin. */
  readonly logged: (entry: AppEntry, more: { readonly plugin?: string; readonly leftOut?: OnlyForWindow }) => void;
  readonly measured?: MeasureTold | undefined;
}

/** Call it once for each app that runs. */
export function servicesOf(
  { entries, secrets, ...prepared }: LoggingApp & Pick<PreparedApp, "entries" | "secrets">,
  { outsideRequests, failed, logged, measured }: ServicesOptions,
  fakes: readonly Fake[] = [],
): RunningServices {
  const { app } = prepared;
  const show = errorShower(app);
  const known = knownToApp(prepared, show);
  const measure = makeMeasure(known, measured);
  const logOf = (owner: string) =>
    makeAppLog({
      ...{ known, mayShow: owner === "app", isDevelopment: app.mode.mode === "development" },
      write: (entry, leftOut) =>
        logged(entry, { ...(owner !== "app" && { plugin: owner }), ...(leftOut !== undefined && { leftOut }) }),
    });
  const services = withFakes(
    entries.of(serviceKind),
    fakes.flatMap((fake) => ("service" in fake ? [fake] : [])),
  );
  const singletons = makeSingletons({
    ...{ known: entries.of(singletonKind), secrets, outsideRequests, failed, show, logOf, measure },
    fakes: fakes.flatMap((fake) => ("singleton" in fake ? [fake] : [])),
    settingsOf: (key) => app.contextOf(app.plugins.find((plugin) => plugin.key === key)?.name ?? key).settings,
  });
  const running: RunningServices = {
    ...services,
    ...singletons,
    log: logOf("app"),
    measure,
    of(owner) {
      if (owner === "app") {
        return running;
      }
      const { find } = services.of(owner);
      return {
        find,
        give: (singleton) => singletons.give(singleton, owner),
        log: logOf(owner),
        measure,
        of: running.of,
      };
    },
  };
  return running;
}
