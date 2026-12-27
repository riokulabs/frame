// The door of this folder: what is checked before an edge gets a request (RFC 36 rule 12).
export { type OwnSites, type SiteRefusal, type Sites, sitesOf, twoWays } from "./cross-site.ts";
export {
  type Checked,
  type EdgeAddresses,
  edgeFinder,
  type FirstChecks,
  type Moment,
  makeFirstChecks,
  type Passed,
  type SigningIn,
} from "./first-checks.ts";
export type {
  FindRoute,
  PassedToRoute,
  RouteCall,
  RouteMatch,
  RouteMember,
  RouteOutcome,
  RouteRequest,
} from "./route-checks.ts";
export { type SignInAddresses, signInAddress } from "./sign-in-address.ts";
export { type Credentials, type Nobody, twice, type Who, type WhoAsks } from "./who.ts";
export {
  type FindMeantWorkspace,
  type FoundWorkspace,
  type KnownAsker,
  type MeantWorkspace,
  makeMeantWorkspace,
  makeNamedWorkspace,
  namesIn,
  splitWorkspace,
  type WorkspaceMismatch,
  type WorkspaceWays,
} from "./workspace.ts";
