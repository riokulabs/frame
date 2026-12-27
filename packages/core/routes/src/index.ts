// Routes that the code of an app brings: their addresses, who may call them, and what they answer.

export { linkToWith, type RouteAnswer, RouteRefusal, UnsendableAnswer } from "./answer.ts";
export {
  alwaysCovers,
  aroundKind,
  type KnownRule,
  type RouteRules,
  type RuledRun,
  runWithRules,
} from "./around/around.ts";
export {
  changeKinds,
  type ExtendedAnswer,
  type Extension,
  extendAnswer,
  type PluginAddresses,
  pluginRoutesIn,
} from "./changes/changes.ts";
export { makeRequestCounts, type RequestCounts } from "./limits/limits.ts";
export type { OpenedByApp } from "./opened.ts";
export { isOpenChange, type KnownRoute } from "./read-route.ts";
export { type RoutedApp, routeKind } from "./route-kind.ts";
export type { FoundRoute, Router, WrongMethod } from "./router.ts";
export type { RouteChanges } from "./run-change.ts";
export {
  type ReceivedByRoute,
  type RequestLife,
  type RoleRights,
  type RouteCaller,
  readingWith,
  runRoute,
  type ToListen,
} from "./run-route.ts";
export {
  type MessageContext,
  type MessageId,
  secretKey,
  secretNamedBy,
  settingNamedBy,
  signedHeaders,
  type WhyNotSigned,
} from "./signed/signed.ts";
