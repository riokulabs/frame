// What an app changes at the addresses of its plugins. The rest of this package may use what stands here.
export { type ChangedAddresses, changedAddresses } from "./changed-addresses.ts";
export {
  type ChangedApp,
  changeKinds,
  isBelowEdge,
  notesOnChanges,
  problemsOfChanges,
  replaceableIn,
} from "./check-changes.ts";
export { type PluginAddresses, type PluginRoute, pluginRoutesIn } from "./plugin-routes.ts";
export { type ExtendedAnswer, type Extension, extendAnswer } from "./run-after.ts";
